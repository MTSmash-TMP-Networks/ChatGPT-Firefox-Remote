from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any


class SessionStore:
    """Tiny persistent mapping: external chat/session id -> ChatGPT conversation URL."""

    def __init__(self, path: str) -> None:
        self.path = Path(path).expanduser()
        self.urls: dict[str, str] = {}
        self._load()

    def _load(self) -> None:
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                self.urls = {
                    str(key): str(value)
                    for key, value in raw.items()
                    if isinstance(key, str) and isinstance(value, str)
                }
        except FileNotFoundError:
            self.urls = {}
        except Exception:
            # Corrupt state must never prevent the local bridge from starting.
            self.urls = {}

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(self.path.suffix + ".tmp")
        tmp.write_text(json.dumps(self.urls, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, self.path)

    def get(self, session_id: str | None) -> str | None:
        if not session_id:
            return None
        return self.urls.get(session_id)

    def set(self, session_id: str, url: str) -> None:
        self.urls[str(session_id)] = str(url)
        self._save()

    def delete(self, session_id: str) -> None:
        if session_id in self.urls:
            del self.urls[session_id]
            self._save()

    def snapshot(self) -> dict[str, Any]:
        return dict(self.urls)
