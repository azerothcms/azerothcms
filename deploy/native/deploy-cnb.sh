#!/usr/bin/env bash
set -Eeuo pipefail
umask 027
export PATH=/opt/nvm/versions/node/v26.15.1/bin:/usr/local/bin:/usr/bin:/bin

readonly root=/www/azerothcms
readonly releases="$root/releases"
readonly repository="$root/cnb-repository.git"
readonly mirror=https://cnb.cool/lei/azerothcms.git
readonly registry=https://mirrors.cloud.tencent.com/npm/
readonly activator=/usr/local/libexec/azerothcms-deploy

die() { echo "$*" >&2; exit 1; }
[[ $# == 2 ]] || die "Usage: $0 prepare|receive SHA"
mode=$1
sha=$2
[[ "$mode" == prepare || "$mode" == receive ]] || die "Invalid mode"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "Invalid commit SHA"
[[ "$(id -un)" == azdeploy ]] || die "Run as azdeploy, not root"
[[ -d "$root" && ! -L "$root" && -d "$releases" && ! -L "$releases" && -w "$root" && -w "$releases" ]] || die "Initialize /www/azerothcms first"
[[ "$(node --version)" == v26.15.1 ]] || die "Expected Node v26.15.1"
[[ "$(pnpm --version)" == 11.25.0 ]] || die "Expected pnpm 11.25.0"
if [[ "$mode" == receive ]]; then
  [[ -x "$activator" ]] || die "Install the release activator first"
fi

# Share the lock with streamed releases and activation.
[[ ! -L "$root/deploy.lock" ]] || die "Unexpected deployment lock symlink"
exec 9>"$root/deploy.lock"
flock -n 9 || die "Another deployment is running"

release="$releases/$sha"
stage=
cleanup() {
  if [[ -n "$stage" && "$stage" == "$releases/.$sha.part."* && -d "$stage" && ! -L "$stage" ]]; then
    rm -rf -- "$stage"
  fi
}
trap cleanup EXIT

export GIT_TERMINAL_PROMPT=0
if [[ ! -e "$repository" && ! -L "$repository" ]]; then
  git init --bare --initial-branch=main "$repository"
fi
[[ -d "$repository" && ! -L "$repository" ]] || die "Invalid mirror repository"
[[ "$(git --git-dir="$repository" rev-parse --is-bare-repository)" == true ]] || die "Expected a bare mirror repository"

# Fetch only the public mirror's main; never trust an arbitrary SHA or fallback.
git -c http.sslVerify=true --git-dir="$repository" fetch --no-tags --force "$mirror" refs/heads/main:refs/heads/main || die "CNB main fetch failed"
actual=$(git --git-dir="$repository" rev-parse --verify 'refs/heads/main^{commit}')
[[ "$actual" == "$sha" ]] || die "CNB main is $actual, not requested $sha; sync the mirror first"

verify_links() {
  local directory=$1 link target resolved
  find "$directory" -type l -print0 |
    while IFS= read -r -d '' link; do
      target=$(readlink -- "$link")
      [[ "$target" != /* ]] || die "Absolute package symlink: $link"
      resolved=$(realpath -e -- "$link") || die "Broken package symlink: $link"
      [[ "$resolved" == "$directory/"* ]] || die "External package symlink: $link"
    done
}

verify_build() {
  local directory=$1
  [[ -f "$directory/.release-sha" && ! -L "$directory/.release-sha" && "$(cat "$directory/.release-sha")" == "$sha" ]] || die "Release commit mismatch"
  [[ -f "$directory/apps/web/.next/BUILD_ID" && -f "$directory/apps/docs/.next/BUILD_ID" &&
     -f "$directory/apps/web/node_modules/next/dist/bin/next" &&
     -f "$directory/apps/docs/node_modules/next/dist/bin/next" &&
     -f "$directory/packages/database/scripts/cli.ts" &&
     -f "$directory/apps/sync/src/cli.ts" ]] || die "Release missing required build/runtime files"
  verify_links "$directory"
}

if [[ -d "$release" && ! -L "$release" && -f "$release/.deploy-ready" && ! -L "$release/.deploy-ready" ]]; then
  [[ "$(cat "$release/.deploy-ready")" == "$sha" ]] || die "Existing release ready marker does not match"
  verify_build "$release"
  printf 'Reuse verified release %s\n' "$sha"
else
  [[ ! -e "$release" && ! -L "$release" ]] || die "Incomplete release exists; investigate before retrying"
  stage=$(mktemp -d "$releases/.$sha.part.XXXXXXXX")
  [[ "$(stat -c %G "$stage")" == azweb ]] || die "Releases must inherit the azweb group"
  chmod 2750 "$stage"
  git --git-dir="$repository" archive --format=tar "$sha" |
    tar --no-same-owner --no-same-permissions -xf - -C "$stage"
  [[ ! -e "$stage/.release-sha" && ! -L "$stage/.release-sha" && ! -e "$stage/.deploy-ready" && ! -L "$stage/.deploy-ready" ]] || die "Unexpected release markers in source"
  verify_links "$stage"
  # Tar restores directory modes; keep setgid to preserve the runtime group.
  chgrp -R -h azweb "$stage"
  find "$stage" -type d -exec chmod g+s {} +

  (
    cd "$stage"
    # Build without inherited database credentials; no migrations run here.
    unset DATABASE_URL NODE_ENV
    export CI=1 NEXT_TELEMETRY_DISABLED=1
    export NODE_OPTIONS=--max-old-space-size=1536
    export npm_config_registry="$registry"
    export npm_config_child_concurrency=2
    # Copies preserve release group ownership, unlike links to a private shared store.
    pnpm install --frozen-lockfile --prod=false --network-concurrency=4 --config.enable-global-virtual-store=false --config.package-import-method=copy || die "Frozen dependency installation failed"
    pnpm --filter web build || die "Web build failed"
    pnpm --filter docs build || die "Docs build failed"
  )

  printf '%s\n' "$sha" > "$stage/.release-sha"
  verify_build "$stage"
  # Never chmod or chgrp an inode that is shared with the private pnpm store.
  [[ -z "$(find "$stage" -type f -links +1 -print -quit)" ]] || die "Build contains hard-linked files; use pnpm copy mode"
  chgrp -R -h azweb "$stage"
  [[ -z "$(find "$stage" ! -group azweb -print -quit)" ]] || die "Build files must belong to the azweb group"
  printf '%s\n' "$sha" > "$stage/.deploy-ready"
  chmod -R g+rX "$stage"
  chmod 750 "$stage"
  mv -T "$stage" "$release"
  stage=
fi

printf 'Prepared %s\n' "$release"
if [[ "$mode" == prepare ]]; then
  exit 0
fi

# The existing activator reacquires the same lock, validates migration approvals,
# switches the current pointer and rolls back if service health fails.
exec 9>&-
exec "$activator" deploy "$sha"
