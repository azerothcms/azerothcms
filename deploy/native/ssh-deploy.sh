#!/usr/bin/env bash
set -euo pipefail
# Install as a root-owned forced command for the dedicated GitHub Actions SSH key.
sha=${SSH_ORIGINAL_COMMAND:-}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a Git commit SHA" >&2; exit 1; }
exec /usr/local/libexec/azerothcms-deploy deploy "$sha"
