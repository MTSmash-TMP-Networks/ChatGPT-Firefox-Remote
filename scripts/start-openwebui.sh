#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

export BRIDGE_HOST="${BRIDGE_HOST:-0.0.0.0}"

if [ -z "${BRIDGE_TOKEN:-}" ]; then
  echo "WARNING: BRIDGE_TOKEN is empty while BRIDGE_HOST=${BRIDGE_HOST}." >&2
  echo "Set a token before exposing the bridge beyond loopback, e.g.:" >&2
  echo "  BRIDGE_TOKEN='change-me' ./scripts/start-openwebui.sh" >&2
else
  echo "BRIDGE_TOKEN is enabled." >&2
  echo "Firefox extension: Settings -> Bridge token must contain the same token." >&2
fi

exec ./scripts/start.sh
