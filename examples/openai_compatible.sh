#!/usr/bin/env bash
set -euo pipefail
BASE_URL="${BASE_URL:-http://127.0.0.1:8765/v1}"
TOKEN="${BRIDGE_TOKEN:-}"
AUTH=()
if [ -n "$TOKEN" ]; then AUTH=(-H "Authorization: Bearer $TOKEN"); fi

curl -N "$BASE_URL/chat/completions" \
  "${AUTH[@]}" \
  -H 'Content-Type: application/json' \
  -H 'X-OpenWebUI-Chat-Id: curl-demo-chat' \
  -d '{
    "model": "chatgpt-browser",
    "messages": [{"role": "user", "content": "Antworte kurz: OpenAI-kompatible Browser-Bridge funktioniert."}],
    "stream": true
  }'
