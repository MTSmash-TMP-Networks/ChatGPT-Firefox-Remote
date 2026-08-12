#!/usr/bin/env bash
set -euo pipefail

curl -sS http://127.0.0.1:8765/v1/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Erklaere in zwei Saetzen, was ein WebSocket ist.","wait":true}'
