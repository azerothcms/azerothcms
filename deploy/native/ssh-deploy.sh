#!/usr/bin/env bash
set -euo pipefail
# A restricted key may only stream a digest-checked release, never arbitrary commands.
command=${SSH_ORIGINAL_COMMAND:-}
[[ "$command" =~ ^(prepare|receive)\ ([0-9a-f]{40})\ ([0-9a-f]{64})\ ([1-9][0-9]{0,9})$ ]] || { echo "Expected prepare|receive SHA SHA256 size" >&2; exit 1; }
exec /usr/local/libexec/azerothcms-deploy "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}" "${BASH_REMATCH[4]}"
