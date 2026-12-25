#!/bin/bash
# Invoke a reviewed local copy of this bootstrap from a root-only directory.
set -euo pipefail
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $EUID == 0 && $# == 1 && $1 =~ ^[a-f0-9]{40}$ ]]
sha=$1
review=$(dirname "$(realpath "$0")")/review.git
[[ $review == /root/* && ! -L $review && $(stat -c %u "$review") == 0 ]]
git --git-dir="$review" merge-base --is-ancestor "$sha" FETCH_HEAD
git --git-dir="$review" show "$sha:deploy/native/bootstrap-publisher.sh" | cmp - "$0"
for f in backup.cnf publisher.env upgrade.env; do
  [[ ! -e /etc/azerothcms/$f && ! -L /etc/azerothcms/$f ]] || exit 1
done
base=/opt/azerothcms-publisher
home=/var/lib/azseal
[[ ! -e $base && ! -L $base && ! -e $home && ! -L $home ]]
command -v pgrep >/dev/null
command -v setfacl >/dev/null
useradd --system --create-home --home-dir "$home" --shell /usr/sbin/nologin azseal
cd "$home"
runuser -u azseal -- env -i HOME="$home" PATH="/opt/nvm/versions/node/v26.15.1/bin:$PATH" /bin/bash -seu -o pipefail -- "$sha" <<'BUILD'
umask 022
[[ $(node -v) == v26.15.1 && $(pnpm --version) == 11.25.0 ]]
git init --bare source.git
git --git-dir=source.git -c fetch.fsckObjects=true fetch --no-tags https://cnb.cool/lei/azerothcms.git refs/heads/main
git --git-dir=source.git merge-base --is-ancestor "$1" FETCH_HEAD
[[ $(git --git-dir=source.git rev-parse "$1:packages/database/migrations") == 077bbf7037fc340938f267aa0e9700c5f54161b2 ]]
mkdir stage
git --git-dir=source.git archive "$1" | tar -xf - -C stage
cd stage
export npm_config_registry=https://mirrors.cloud.tencent.com/npm/
pnpm --filter @workspace/sync... install --frozen-lockfile --ignore-scripts --network-concurrency=4 --config.ignore-pnpmfile=true --config.enable-global-virtual-store=false --config.package-import-method=copy
BUILD
if pgrep -u azseal >/dev/null; then echo "Unexpected remaining build processes" >&2; exit 1; fi
[[ -d stage && ! -L stage ]]
install -d -m 0700 "$base"
cp -RP --no-preserve=ownership,mode stage/. "$base/"
cd "$base"
chmod -R go-w,a+rX .
[[ -z $(find . ! -type l \( ! -user root -o -perm /022 -o -perm /6000 \) -print -quit) ]]
[[ ! -L deploy && ! -L deploy/native ]]
for f in deploy/native/* apps/sync/src/*.ts packages/database/src/*.ts packages/database/scripts/*.ts packages/database/migrations/*.sql; do
  [[ -f $f && ! -L $f && $(realpath "$f") == "$base/$f" ]]
  git --git-dir="$review" show "$sha:$f" | cmp - "$f"
done
cd deploy/native
[[ -f install-publisher.sh && ! -L install-publisher.sh && -f configure-publisher.sh && ! -L configure-publisher.sh ]]
sha256sum install-publisher.sh configure-publisher.sh publisher-grants.sql promote.sh upgrade.mjs promote.mjs ssh-*.sh publisher.sudoers azerothcms-publish@.service
echo "Compare the sealed files to reviewed commit $sha before installation."
read -r -p "Confirm the full reviewed SHA: " confirmed </dev/tty
[[ $confirmed == "$sha" ]]
bash install-publisher.sh
systemd-analyze verify /etc/systemd/system/azerothcms-maintenance@.service /etc/systemd/system/azerothcms-publish@.service /etc/systemd/system/azerothcms-history.{service,timer}
bash configure-publisher.sh
