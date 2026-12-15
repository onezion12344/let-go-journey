#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
exec "${PYTHON:-python3}" backend/app.py "${1:-5099}"
