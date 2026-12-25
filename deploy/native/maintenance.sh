#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
cd /
[[ $EUID == 0 && $# == 1 && $1 =~ ^(history|preview|cleanup)-([0-9a-f]{40})$ ]] || exit 64
action=${BASH_REMATCH[1]}
sha=${BASH_REMATCH[2]}
etc=/etc/azerothcms
worker=/opt/azerothcms-publisher
backup=/var/backups/azerothcms
node=/opt/nvm/versions/node/v26.15.1/bin/node
exec 8<"$etc/promotion.lock"
flock -n 8 || { echo "Publish or sync busy"; exit 75; }
[[ -f $etc/verified-release && ! -L $etc/verified-release && $(stat -c %u "$etc/verified-release") == 0 ]]
[[ ! -L $backup && $(stat -c %u:%a "$backup") == 0:700 && $(stat -c %u:%a "$etc/backup.cnf") == 0:600 ]]
check_release() {
  [[ $(cat "$etc/verified-release") == "$sha" ]]
  [[ $(runuser -u azdeploy -- readlink -e /www/azerothcms/current) == "/www/azerothcms/releases/$sha" ]]
  for url in http://127.0.0.1:3000/api/health http://127.0.0.1:3001/ https://db.lei.cool/api/health https://docs.lei.cool/; do
    code=$(curl -q -fsS --max-time 15 --retry 2 -o /dev/null -w '%{http_code}' "$url")
    [[ $code == 200 ]]
  done
  runuser -u azpublisher -- env -i PATH="$PATH" VERIFY_ONLY=1 "$node" --env-file="$etc/publisher.env" "$worker/deploy/native/promote.mjs" wowf:1.60.1.71619:12
}
check_release
if [[ $action == history ]]; then
  # Only the dedicated history approval key can request this operation.
  printf '%s\n' "$sha" > "$etc/history.approved"
  systemctl enable --now azerothcms-history.timer
  exit 0
fi
run_cleanup() {
  runuser -u azpurge -- env -i PATH="$PATH" "$node" --env-file="$etc/purge.env" "$worker/packages/database/scripts/cleanup-cli.ts" "$@"
}
if [[ $action == preview ]]; then
  run_cleanup
  printf '%s\n' "$sha" > "$etc/cleanup-preview"
  exit 0
fi
[[ $(cat "$etc/cleanup-preview") == "$sha" ]]
file=$(mktemp "$backup/pre-cleanup-$sha.XXXXXXXX.sql.gz")
mysqldump --defaults-file="$etc/backup.cnf" --no-login-paths --single-transaction --quick --skip-lock-tables --no-tablespaces --skip-triggers --set-gtid-purged=OFF --hex-blob --databases azerothcms | gzip -c > "$file"
gzip -t "$file"
sha256sum "$file" > "$file.sha256"
sha256sum -c "$file.sha256"
check_release
mv -T "$etc/cleanup-preview" "$etc/cleanup-consumed"
run_cleanup --apply --confirm=DELETE-NON-WOWF
check_release
