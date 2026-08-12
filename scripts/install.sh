#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r bridge/requirements.txt
printf '\nInstalled. Start with: ./scripts/start.sh\n'
