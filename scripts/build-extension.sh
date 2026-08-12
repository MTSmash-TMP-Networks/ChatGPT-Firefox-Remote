#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
rm -f chatgpt-remote-control-extension.zip
(
  cd extension
  zip -qr ../chatgpt-remote-control-extension.zip .
)
echo "Created chatgpt-remote-control-extension.zip"
