#!/usr/bin/env bash
# Render runs this from the repository root when Root Directory is blank.
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/poets-hub" && pwd)"
export PYTHONPATH="$PROJECT_DIR${PYTHONPATH:+:$PYTHONPATH}"
cd "$PROJECT_DIR"

exec gunicorn --chdir "$PROJECT_DIR" config.wsgi:application --bind "0.0.0.0:${PORT:-10000}"
