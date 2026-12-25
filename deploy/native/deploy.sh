#!/usr/bin/env bash
set -Eeuo pipefail
umask 027
export PATH=/opt/nvm/versions/node/v26.15.1/bin:/usr/local/bin:/usr/bin:/bin

readonly root=/www/azerothcms
readonly releases="$root/releases"
readonly unit=azerothcms-web.service
readonly docs_unit=azerothcms-docs.service

die() { echo "$*" >&2; exit 1; }
[[ $# -ge 2 ]] || die "Usage: $0 prepare|receive SHA SHA256 size < archive.tar.gz; or deploy|rollback SHA"
mode=$1
sha=$2
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "Invalid commit SHA"
case "$mode" in
  prepare|receive)
    [[ $# == 4 && "$3" =~ ^[0-9a-f]{64}$ && "$4" =~ ^[1-9][0-9]{0,9}$ ]] || die "Expected SHA256 and byte count"
    digest=$3
    size=$4
    (( size <= 2147483648 )) || die "Archive exceeds 2 GiB"
    ;;
  deploy|rollback) [[ $# == 2 ]] || die "Unexpected arguments" ;;
  *) die "Invalid mode" ;;
esac
[[ "$(id -un)" == azdeploy ]] || die "Run as azdeploy, not root"
[[ -d "$releases" && -w "$root" ]] || die "Initialize /www/azerothcms first"
[[ "$(node --version)" == v26.15.1 ]] || die "Unexpected Node version"

exec 9>"$root/deploy.lock"
flock -n 9 || die "Another deployment is running"
release="$releases/$sha"
stage=
archive=
cleanup() {
  if [[ -n "$stage" && "$stage" == "$releases/.$sha.part."* && -d "$stage" ]]; then
    rm -rf -- "$stage"
  fi
  if [[ -n "$archive" && "$archive" == "$root/.bundle.$sha."* && -f "$archive" ]]; then
    rm -- "$archive"
  fi
}
trap cleanup EXIT

if [[ "$mode" == prepare || "$mode" == receive ]]; then
  archive=$(mktemp "$root/.bundle.$sha.XXXXXXXX")
  head -c "$((size+1))" > "$archive"
  [[ "$(wc -c < "$archive")" -eq "$size" ]] || die "Incomplete or oversized transfer"
  [[ "$(sha256sum "$archive" | cut -d ' ' -f 1)" == "$digest" ]] || die "Archive SHA256 mismatch"
  if [[ -f "$release/.deploy-ready" ]]; then
    [[ "$(cat "$release/.bundle-sha256")" == "$digest" ]] || die "This SHA already has a different verified archive"
  else
    [[ ! -e "$release" && ! -L "$release" ]] || die "Incomplete release exists; investigate before retrying"
    stage=$(mktemp -d "$releases/.$sha.part.XXXXXXXX")
    tar --no-same-owner --no-same-permissions -xzf "$archive" -C "$stage"
    [[ -f "$stage/.release-sha" && "$(cat "$stage/.release-sha")" == "$sha" ]] || die "Archive commit mismatch"
    [[ -f "$stage/apps/web/.next/BUILD_ID" && -f "$stage/apps/docs/.next/BUILD_ID" && -f "$stage/apps/web/node_modules/next/dist/bin/next" && -f "$stage/packages/database/scripts/cli.ts" && -f "$stage/apps/sync/src/cli.ts" ]] || die "Release missing required build/runtime files"
    while IFS= read -r -d '' link; do
      target=$(realpath -e "$link")
      [[ "$target" == "$stage/"* ]] || die "External package symlink"
    done < <(find "$stage" -type l -print0)
    printf '%s\n' "$digest" > "$stage/.bundle-sha256"
    printf '%s\n' "$sha" > "$stage/.deploy-ready"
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
docs_enabled=false
if /usr/bin/systemctl is-enabled --quiet "$docs_unit" 2>/dev/null; then
  docs_enabled=true
fi

healthy() {
  local docs_status
  for _ in {1..30}; do
    if curl -fsS --max-time 3 http://127.0.0.1:3000/api/health 2>/dev/null | grep -qx '{"status":"ok"}'; then
      # Docs has PartOf=web, so restart and rollback require no extra sudo.
      if [[ "$docs_enabled" == false ]]; then
        return 0
      fi
      if docs_status=$(curl -fsS --max-time 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:3001/ 2>/dev/null) && [[ "$docs_status" == 200 ]]; then
        return 0
      fi
    fi
    sleep 2
  done
  return 1
}

switch_to "$release"
if sudo -n /usr/bin/systemctl restart "$unit" && healthy; then
  printf 'Active %s; health OK\n' "$sha"
  if [[ "$docs_enabled" == true ]]; then
    printf 'Documentation health OK\n'
  fi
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
