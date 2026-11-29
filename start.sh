#!/usr/bin/env bash
# Render runs this from the repository root.
set -euo pipefail
cd "$(dirname "$0")/poets-hub"
exec gunicorn config.wsgi:application --bind "0.0.0.0:${PORT:-10000}"
