#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import urllib.request


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("prompt")
    parser.add_argument("--mock", action="store_true")
    args = parser.parse_args()

    payload = {
        "model": "chatgpt-browser",
        "messages": [{"role": "user", "content": args.prompt}],
        "stream": True,
        "target": "mock" if args.mock else "chatgpt",
    }
    req = urllib.request.Request(
        "http://127.0.0.1:8765/v1/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    token = os.getenv("BRIDGE_TOKEN", "")
    if token:
        req.add_header("Authorization", f"Bearer {token}")

    with urllib.request.urlopen(req, timeout=360) as response:
        for raw in response:
            line = raw.decode("utf-8").strip()
            if not line.startswith("data: "):
                continue
            data = line[6:]
            if data == "[DONE]":
                print()
                return
            event = json.loads(data)
            if "error" in event:
                raise SystemExit(event["error"])
            for choice in event.get("choices", []):
                delta = choice.get("delta", {}).get("content", "")
                if delta:
                    print(delta, end="", flush=True)


if __name__ == "__main__":
    main()
