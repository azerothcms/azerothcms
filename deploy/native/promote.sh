#!/bin/bash
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
cd /
die() { echo "$*" >&2; exit 1; }
[[ $# == 1 && $1 =~ ^[a-f0-9]{40}$ && $EUID == 0 ]] || die "Expected SHA from systemd"
sha=$1
root=/www/azerothcms
etc=/etc/azerothcms
backup=/var/backups/azerothcms
worker=/opt/azerothcms-publisher
node=/opt/nvm/versions/node/v26.15.1/bin/node
as_user() { local user=$1; shift; runuser -u "$user" -- env -i PATH="$PATH" "$@"; }
deploy() { as_user azdeploy "$@"; }
active() { [[ $(deploy readlink -e "$root/current") == "$root/releases/$1" ]]; }
activate() { deploy /usr/local/libexec/azerothcms-deploy "$@"; }
health() {
  local url code
  for url in http://127.0.0.1:3000/api/health http://127.0.0.1:3001/ https://db.lei.cool/api/health https://docs.lei.cool/; do
    code=$(curl -q -fsS --max-time 15 --retry 2 --output /dev/null --write-out '%{http_code}' "$url") || return 1
    [[ $code == 200 ]] || return 1
  done
}
exec 8<"$etc/promotion.lock"
flock -n 8 || die "Deployment in progress"
old=$(deploy readlink -e "$root/current")
old=${old##*/}
[[ $old =~ ^[0-9a-f]{40}$ ]] && active "$old" || die "Unexpected current"
systemctl is-enabled --quiet azerothcms-docs.service || die "Docs must be enabled"
health || die "Existing site unhealthy"

# Fetch an independent bare copy into the unit's private /tmp. No checkout or hooks.
repo=$(as_user azrequest mktemp -d)
mirror=https://cnb.cool/lei/azerothcms.git
source_git() { as_user azrequest git --git-dir="$repo" "$@"; }
source_git init --bare
source_git -c fetch.fsckObjects=true fetch --no-tags --depth=1 "$mirror" refs/heads/main
[[ $(source_git rev-parse 'FETCH_HEAD^{commit}') == "$sha" ]] || die "Superseded SHA"
[[ $(source_git rev-parse "$sha:packages/database/migrations") == 077bbf7037fc340938f267aa0e9700c5f54161b2 ]] || die "Unapproved migration tree"
release="$root/releases/$sha"
for marker in .deploy-ready .release-sha; do
  [[ $(deploy cat "$release/$marker") == "$sha" ]] || die "Release not prepared"
done
deploy diff -qr --no-dereference "$worker/packages/database/migrations" "$release/packages/database/migrations"
case "$old" in
  4250217e481966ad065e2acb20394e145685cd51|b8b2950947658c78bdb136d52e90634099b242db|360a9497e050204f95464325982382693b0944f2|4ad93946639a6989ed5f109fce44d32a690fa151) ;;
  *) deploy diff -qr --no-dereference "$worker/packages/database/migrations" "$root/releases/$old/packages/database/migrations" ;;
esac
manifest=$(source_git show "$sha:deploy/native/products.txt" | head -c 1025)
(( ${#manifest} < 1025 )) || die "Oversized manifest"
mapfile -t targets <<< "$manifest"
as_user azpublisher env PLAN_ONLY=1 "$node" "$worker/deploy/native/promote.mjs" "${targets[@]}"
[[ ! -L $backup && $(stat -c %u:%a "$backup") == 0:700 ]] || die "Unsafe backup directory"
[[ $(stat -c %u:%a "$etc/backup.cnf") == 0:600 ]] || die "Unsafe backup configuration"
file=$(mktemp "$backup/pre-$sha.XXXXXXXX.sql.gz")
mysqldump --defaults-file="$etc/backup.cnf" --no-login-paths --single-transaction --quick --skip-lock-tables --no-tablespaces --skip-triggers --set-gtid-purged=OFF --hex-blob --databases azerothcms | gzip -c > "$file"
gzip -t "$file"
sha256sum "$file" > "$file.sha256"
sha256sum -c "$file.sha256"
as_user azupgrade "$node" --env-file="$etc/upgrade.env" "$worker/deploy/native/upgrade.mjs"

# Keep advisory locks through activation. EOF or any other reply aborts publication.
coproc SYNC { as_user azpublisher "$node" --env-file="$etc/publisher.env" "$worker/deploy/native/promote.mjs" "${targets[@]}"; }
sync_pid=$SYNC_PID
read -r ready <&"${SYNC[0]}" && [[ $ready == READY ]] || die "Candidate data failed; site unchanged"
undo=false
created=()
recover() {
  if [[ $undo == true && $sha != "$old" ]] && active "$sha"; then
    activate rollback "$old" && health || echo "URGENT: verify rollback and both sites" >&2
  fi
  for marker in "${created[@]}"; do rm -f -- "$marker"; done
}
trap recover EXIT
trap 'exit 130' INT TERM HUP
active "$old" || die "Current changed"
[[ $(source_git ls-remote "$mirror" refs/heads/main | cut -f1) == "$sha" ]] || die "Superseded SHA"
if [[ $sha != "$old" ]]; then
  for id in "$sha" "$old"; do
    marker="$etc/migrations/$id"
    if [[ ! -e $marker && ! -L $marker ]]; then
      install -m 0600 /dev/null "$marker"
      created+=("$marker")
    fi
  done
  undo=true
  activate deploy "$sha"
fi
active "$sha" && health || die "Activation failed"
printf 'COMMIT\n' >&"${SYNC[1]}"
wait "$sync_pid" || die "Check database pointers before retrying"
active "$sha" && health || die "Check database pointers before retrying"
undo=false
printf "%s\n" "$sha" > "$etc/verified-release.next"
mv -T "$etc/verified-release.next" "$etc/verified-release"
echo "Healthy $sha"
