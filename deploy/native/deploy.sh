#!/usr/bin/env bash
set -Eeuo pipefail
umask 027
export PATH=/opt/nvm/versions/node/v26.15.1/bin:/usr/local/bin:/usr/bin:/bin

readonly root=/www/azerothcms
readonly repository="$root/repository.git"
readonly releases="$root/releases"
readonly url=https://github.com/azerothcms/azerothcms.git
readonly unit=azerothcms-web.service

die() { echo "$*" >&2; exit 1; }
[[ $# == 2 ]] || die "Usage: $0 prepare|deploy|rollback <40-character SHA>"
mode=$1
sha=$2
[[ "$mode" == prepare || "$mode" == deploy || "$mode" == rollback ]] || die "Invalid mode"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "Invalid commit SHA"
[[ "$(id -un)" == azdeploy ]] || die "Run as azdeploy, not root"
[[ -d "$releases" && -w "$root" ]] || die "Initialize /www/azerothcms first"
[[ "$(node --version)" == v26.15.1 && "$(pnpm --version)" == 11.25.0 ]] || die "Unexpected Node/pnpm version"

exec 9>"$root/deploy.lock"
flock -n 9 || die "Another deployment is running"
release="$releases/$sha"
stage=
cleanup() {
  if [[ -n "$stage" && "$stage" == "$releases/.$sha.part."* && -d "$stage" ]]; then
    rm -rf -- "$stage"
  fi
}
trap cleanup EXIT

if [[ "$mode" != rollback ]]; then
  [[ -d "$repository" ]] || git init --bare "$repository"
  git --git-dir="$repository" fetch --no-tags "$url" refs/heads/main
  [[ "$(git --git-dir="$repository" rev-parse FETCH_HEAD)" == "$sha" ]] || die "Requested SHA is no longer the current main tip"
  if [[ ! -f "$release/.deploy-ready" ]]; then
    [[ ! -e "$release" && ! -L "$release" ]] || die "Incomplete release exists; investigate before retrying"
    stage=$(mktemp -d "$releases/.$sha.part.XXXXXXXX")
    git --git-dir="$repository" archive "$sha" | tar -x -C "$stage"
    (
      cd "$stage"
      pnpm install --frozen-lockfile
      pnpm --filter web build
      pnpm --filter docs build
      printf '%s\n' "$sha" > .deploy-ready
    )
    chmod -R g+rX "$stage"
    chmod 750 "$stage"
    mv -T "$stage" "$release"
    stage=
  fi
fi

[[ -f "$release/.deploy-ready" && "$(cat "$release/.deploy-ready")" == "$sha" ]] || die "No verified prepared release"
printf 'Prepared %s\n' "$release"
[[ "$mode" != prepare ]] || exit 0

old=
if [[ -L "$root/current" ]]; then
  old=$(readlink -f "$root/current")
  [[ -n "$old" && "$old" == "$releases/"* && -f "$old/.deploy-ready" ]] || die "Unexpected current target"
elif [[ -e "$root/current" ]]; then
  die "Current is not a symlink; refusing to replace"
fi
if [[ -n "$old" && "$old" != "$release" ]] && ! diff -qr "$old/packages/database/migrations" "$release/packages/database/migrations" >/dev/null; then
  [[ -f "/etc/azerothcms/migrations/$sha" ]] || die "Migration changed; back up and migrate manually, then approve this SHA as root"
fi

switch_to() {
  local target=$1 link
  link="$root/.current.$$"
  [[ ! -e "$link" && ! -L "$link" ]] || die "Temporary pointer exists"
  ln -s "$target" "$link"
  mv -Tf "$link" "$root/current"
}
healthy() {
  for _ in {1..30}; do
    if curl -fsS --max-time 3 http://127.0.0.1:3000/api/health 2>/dev/null | grep -qx '{"status":"ok"}'; then
      return 0
    fi
    sleep 2
  done
  return 1
}

switch_to "$release"
if sudo -n /usr/bin/systemctl restart "$unit" && healthy; then
  printf 'Active %s; health OK\n' "$sha"
  exit 0
fi

echo "New release failed health check; restoring previous state" >&2
if [[ -n "$old" ]]; then
  switch_to "$old"
  if sudo -n /usr/bin/systemctl restart "$unit" && healthy; then
    echo "Previous release restored" >&2
  else
    echo "Previous release also unhealthy; investigate immediately" >&2
  fi
else
  sudo -n /usr/bin/systemctl stop "$unit" || true
  [[ -L "$root/current" && "$(readlink -f "$root/current")" == "$release" ]] && rm -- "$root/current"
fi
exit 1
