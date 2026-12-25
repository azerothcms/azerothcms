#!/usr/bin/env bash
set -Eeuo pipefail
umask 027
[[ $# == 2 && "$1" =~ ^[0-9a-f]{40}$ && "$2" == /* ]] || { echo "Usage: pack.sh SHA /absolute/output.tar.gz" >&2; exit 1; }
sha=$1
archive=$2
[[ "$(uname -s):$(uname -m)" == Linux:x86_64 ]] || { echo "Build the production package on Linux x86_64" >&2; exit 1; }
[[ "$(git rev-parse HEAD)" == "$sha" ]] || { echo "Unexpected checkout SHA" >&2; exit 1; }
[[ "$(node --version)" == v26.15.1 && "$(pnpm --version)" == 11.25.0 ]] || exit 1
[[ ! -e "$archive" && ! -e "$archive.sha256" ]] || exit 1
stage=$(mktemp -d)
pid=
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf -- "$stage"
}
trap cleanup EXIT
git archive "$sha" | tar -x -C "$stage"
# Include Linux-installed dependencies and the exact tested build outputs.
cp -a node_modules "$stage/"
for workspace in apps/* packages/*; do
  if [[ -d "$workspace/node_modules" ]]; then
    cp -a "$workspace/node_modules" "$stage/$workspace/"
  fi
done
for app in apps/web apps/docs; do
  [[ -f "$app/.next/BUILD_ID" ]] || exit 1
  cp -a "$app/.next" "$stage/$app/"
done
printf '%s\n' "$sha" > "$stage/.release-sha"
# No absolute or external dependency symlinks: a release must be relocatable.
while IFS= read -r -d '' link; do
  target=$(realpath -e "$link")
  [[ "$target" == "$stage/"* ]] || { echo "External package symlink: $link" >&2; exit 1; }
done < <(find "$stage" -type l -print0)
tar --exclude='./apps/web/.next/cache' --exclude='./apps/docs/.next/cache' -czf "$archive" -C "$stage" .
# Re-extract and exercise production commands from a different absolute path.
rm -rf -- "$stage"
stage=$(mktemp -d)
tar -xzf "$archive" -C "$stage"
(
  cd "$stage"
  node packages/database/scripts/cli.ts check
  node apps/sync/src/cli.ts status --product wow
)
(
  cd "$stage/apps/web"
  exec node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3100
) > "$stage/web-smoke.log" 2>&1 &
pid=$!
ready=false
for _ in {1..30}; do
  response=$(curl -sS --max-time 3 http://127.0.0.1:3100/api/health 2>/dev/null || true)
  if [[ "$response" == '{"status":"not-ready"}' || "$response" == '{"status":"ok"}' ]]; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then cat "$stage/web-smoke.log" >&2; exit 1; fi
curl -fsS --max-time 10 http://127.0.0.1:3100/retail >/dev/null
printf 'Relocated release smoke: %s\n' "$response"
(
  cd "$(dirname "$archive")"
  sha256sum "$(basename "$archive")" > "$(basename "$archive").sha256"
)
