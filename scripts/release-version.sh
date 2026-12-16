#!/usr/bin/env bash
# Set or verify the public release number and the versions used by each packager.
set -euo pipefail
cd "$(dirname "$0")/.."
exec node scripts/release-version.mjs "$@"
