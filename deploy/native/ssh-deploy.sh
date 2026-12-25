#!/usr/bin/env bash
set -euo pipefail
# A restricted key may only pull a verified CNB main commit or stream a validated bundle.
command=${SSH_ORIGINAL_COMMAND:-}
if [[ "$command" =~ ^pull-(prepare|receive)\ ([0-9a-f]{40})$ ]]; then
  exec /usr/local/libexec/azerothcms-deploy-cnb "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
fi
if [[ "$command" =~ ^(prepare|receive)\ ([0-9a-f]{40})\ ([0-9a-f]{64})\ ([1-9][0-9]{0,9})$ ]]; then
  exec /usr/local/libexec/azerothcms-deploy "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}" "${BASH_REMATCH[4]}"
fi
echo "Expected pull-prepare|pull-receive SHA or prepare|receive SHA SHA256 size" >&2
exit 1
