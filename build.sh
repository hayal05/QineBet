#!/usr/bin/env bash
# Render runs this from the repository root.
set -euo pipefail
cd "$(dirname "$0")/poets-hub"
exec bash ./build.sh
