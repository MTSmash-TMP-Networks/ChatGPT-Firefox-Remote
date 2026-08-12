#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -x .venv/bin/python ]; then
  echo "Missing .venv. Run ./scripts/install.sh first." >&2
  exit 1
fi
. .venv/bin/activate
exec python -m bridge.run
