#!/bin/bash
# Execute only from the reviewed, root-owned offline installation.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 022
base=/opt/azerothcms-publisher
etc=/etc/azerothcms
cd "$base/deploy/native"
[[ $EUID == 0 && $(realpath "$base") == "$base" && $(realpath "$0") == "$base/deploy/native/install-publisher.sh" ]]
[[ -z $(find "$base" ! -type l \( ! -user root -o -perm /022 -o \( -type f -links +1 \) \) -print -quit) ]]
find "$base" -type l -print0 | while IFS= read -r -d '' link; do
  [[ $(realpath -e "$link") == "$base/"* ]]
done
[[ $(stat -c %u "$etc") == 0 && ! -L $etc ]]
[[ -x /usr/local/libexec/azerothcms-deploy && -x /usr/local/libexec/azerothcms-deploy-cnb ]]
command -v setfacl >/dev/null
[[ -f "$etc/mysql-public.pem" && ! -L "$etc/mysql-public.pem" && $(stat -c %u "$etc/mysql-public.pem") == 0 ]]
for u in azpublisher azupgrade azrequest; do
  shell=/usr/sbin/nologin
  if [[ $u == azrequest ]]; then shell=/bin/sh; fi
  useradd --system --user-group --home-dir "/var/lib/$u" --no-create-home --shell "$shell" "$u"
done
setfacl -m u:azpublisher:--x,u:azupgrade:--x "$etc"
if ! runuser -u azdeploy -- test -x "$etc"; then setfacl -m u:azdeploy:--x "$etc"; fi
setfacl -m u:azpublisher:r--,u:azupgrade:r-- "$etc/mysql-public.pem"
install -d -o root -g root -m 0755 /var/lib/azrequest /var/lib/azrequest/.ssh "$etc/migrations"
install -d -o root -g root -m 0700 /var/backups/azerothcms
install -m 0644 /dev/null "$etc/promotion.lock"
install -m 0750 promote.sh /usr/local/sbin/azerothcms-promote
install -m 0755 ssh-prepare.sh /usr/local/libexec/azerothcms-prepare
install -m 0755 ssh-publish.sh /usr/local/libexec/azerothcms-publish
install -m 0644 azerothcms-publish@.service /etc/systemd/system/
visudo -cf publisher.sudoers
install -m 0440 publisher.sudoers /etc/sudoers.d/azerothcms-publisher
systemctl daemon-reload
echo "Configure credentials and SSH public keys before enabling approval"
