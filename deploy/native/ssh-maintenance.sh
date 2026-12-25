#!/bin/bash
set -euo pipefail
[[ ${SSH_ORIGINAL_COMMAND:-} =~ ^(history|preview|cleanup)\ ([a-f0-9]{40})$ ]] || exit 64
action=${BASH_REMATCH[1]}
sha=${BASH_REMATCH[2]}
case "$(/usr/bin/id -un):$action" in
  azhistoryctl:history|azcleanupctl:preview|azcleanupctl:cleanup) ;;
  *) exit 64 ;;
esac
exec /usr/bin/sudo -n /usr/bin/systemctl start "azerothcms-maintenance@$action-$sha.service"
