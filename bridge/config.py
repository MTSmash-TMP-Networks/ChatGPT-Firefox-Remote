from __future__ import annotations

import os
from dataclasses import dataclass


def _env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() not in {"0", "false", "no", "off", ""}


@dataclass(frozen=True)
class Settings:
    host: str = os.getenv("BRIDGE_HOST", "127.0.0.1")
    port: int = int(os.getenv("BRIDGE_PORT", "8765"))
    token: str = os.getenv("BRIDGE_TOKEN", "")
    default_timeout: float = float(os.getenv("BRIDGE_TIMEOUT", "300"))
    session_file: str = os.getenv("BRIDGE_SESSION_FILE", ".bridge_sessions.json")
    # The ChatGPT website has no real system-role injection API. On the first
    # browser turn we can optionally fold Open WebUI's system/developer text into
    # the visible user prompt as private conversation instructions.
    forward_system_prompt: bool = _env_bool("BRIDGE_FORWARD_SYSTEM_PROMPT", True)
    # If Open WebUI custom session headers are missing, derive a best-effort
    # stable session key from the initial conversation messages.
    auto_session_fallback: bool = _env_bool("BRIDGE_AUTO_SESSION_FALLBACK", True)
    # Browser DOM is mutable while ChatGPT is streaming. Keep a sizeable tail
    # uncommitted and require several snapshots before bytes are exposed through
    # OpenAI-compatible SSE. Higher values trade latency for correctness.
    stream_safety_tail: int = max(32, int(os.getenv("BRIDGE_STREAM_SAFETY_TAIL", "512")))
    stream_stable_snapshots: int = max(2, min(8, int(os.getenv("BRIDGE_STREAM_STABLE_SNAPSHOTS", "3"))))
    sse_heartbeat_seconds: float = max(2.0, float(os.getenv("BRIDGE_SSE_HEARTBEAT_SECONDS", "8")))


settings = Settings()
