#!/bin/bash
set -euo pipefail
export PATH=/usr/bin:/bin
[[ ${SSH_ORIGINAL_COMMAND:-} =~ ^pull-prepare\ ([0-9a-f]{40})$ ]] || exit 64
sha=${BASH_REMATCH[1]}
exec flock -s -n /etc/azerothcms/promotion.lock /usr/local/libexec/azerothcms-deploy-cnb prepare "$sha"
