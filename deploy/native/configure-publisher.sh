#!/bin/bash
# Run once from the reviewed root-owned installation. Never print SQL or passwords.
set +x
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset MYSQL_PWD MYSQL_HOST MYSQL_TCP_PORT MYSQL_UNIX_PORT
export MYSQL_HISTFILE=/dev/null
etc=/etc/azerothcms
base=/opt/azerothcms-publisher/deploy/native
[[ $EUID == 0 && $# == 0 && -t 0 && $(realpath "$0") == "$base/configure-publisher.sh" ]]
cd "$etc"
[[ $(pwd -P) == "$etc" && $(stat -c %u .) == 0 && -z $(find . -maxdepth 0 -perm /022 -print) ]]
exec 8<promotion.lock
flock -n 8
for file in backup.cnf upgrade.env publisher.env purge.env; do
  [[ ! -e $file && ! -L $file ]] || { echo "Refusing to overwrite $file" >&2; exit 1; }
done
[[ -f mysql-public.pem && ! -L mysql-public.pem && $(stat -c %u mysql-public.pem) == 0 ]]
openssl pkey -pubin -in mysql-public.pem -noout
for account in azupgrade azpublisher azpurge; do
  runuser -u "$account" -- test -r "$etc/mysql-public.pem"
done
runuser -u azdeploy -- test -r "$etc/promotion.lock"
[[ -s $base/publisher-grants.sql ]]
backup=Aa9_$(openssl rand -hex 32)
upgrade=Aa9_$(openssl rand -hex 32)
purge=Aa9_$(openssl rand -hex 32)
publisher=Aa9_$(openssl rand -hex 32)
set -C
printf '[client]\nuser=azbackup\npassword=%s\nhost=127.0.0.1\nport=3306\nprotocol=tcp\n' "$backup" > backup.cnf
write_env() {
  printf 'DATABASE_URL=mysql://%s:%s@127.0.0.1:3306/azerothcms\nDATABASE_SERVER_PUBLIC_KEY_FILE=%s/mysql-public.pem\n' "$1" "$2" "$etc" > "$3"
  chown "root:$1" "$3"
  chmod 0640 "$3"
}
write_env azupgrade "$upgrade" upgrade.env
write_env azpublisher "$publisher" publisher.env
write_env azpurge "$purge" purge.env
set +C
echo "Enter local MySQL root password at the terminal. Generated files are retained on failure."
{
  printf "CREATE USER 'azbackup'@'127.0.0.1' IDENTIFIED BY '%s', 'azupgrade'@'127.0.0.1' IDENTIFIED BY '%s', 'azpublisher'@'127.0.0.1' IDENTIFIED BY '%s', 'azpurge'@'127.0.0.1' IDENTIFIED BY '%s' ACCOUNT LOCK;\n" "$backup" "$upgrade" "$publisher" "$purge"
  cat "$base/publisher-grants.sql" || exit 1
  printf "ALTER USER 'azbackup'@'127.0.0.1', 'azupgrade'@'127.0.0.1', 'azpublisher'@'127.0.0.1', 'azpurge'@'127.0.0.1' ACCOUNT UNLOCK;\n"
} | mysql --no-defaults --no-login-paths --protocol=socket --batch --silent -uroot -p azerothcms 2> >(sed -nE 's/^(ERROR [0-9]+).*/\1/p' >&2)
echo "Publisher accounts provisioned"
