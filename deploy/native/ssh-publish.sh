#!/bin/bash
set -euo pipefail
[[ ${SSH_ORIGINAL_COMMAND:-} =~ ^publish\ ([0-9a-f]{40})$ ]] || exit 64
exec /usr/bin/sudo -n /usr/bin/systemctl start "azerothcms-publish@${BASH_REMATCH[1]}.service"
