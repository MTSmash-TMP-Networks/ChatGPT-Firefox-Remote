#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import urllib.request


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("prompt")
    parser.add_argument("--new-chat", action="store_true")
    parser.add_argument("--mock", action="store_true")
    args = parser.parse_args()

    body = json.dumps({
        "prompt": args.prompt,
        "new_chat": args.new_chat,
        "target": "mock" if args.mock else "chatgpt",
        "wait": True,
    }).encode("utf-8")
    req = urllib.request.Request(
        "http://127.0.0.1:8765/v1/chat",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    token = os.getenv("BRIDGE_TOKEN", "")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=360) as response:
        result = json.load(response)
    print(result["answer"])
    print(f"\njob={result['id']} url={result.get('url')}")


if __name__ == "__main__":
    main()
