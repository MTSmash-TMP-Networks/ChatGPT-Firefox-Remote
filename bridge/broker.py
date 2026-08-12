from __future__ import annotations

import asyncio
import logging
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncIterator
from urllib.parse import urlparse

from fastapi import WebSocket

from .config import settings
from .session_store import SessionStore

TERMINAL_STATES = {"completed", "failed", "canceled"}
_ALLOWED_CHATGPT_HOSTS = {"chatgpt.com", "www.chatgpt.com", "chat.openai.com"}
_STREAM_SAFETY_TAIL = settings.stream_safety_tail
_STREAM_STABLE_SNAPSHOTS = settings.stream_stable_snapshots
_UTILITY_DISPATCH_DELAY = 0.65
logger = logging.getLogger("uvicorn.error")


def _longest_common_prefix(left: str, right: str) -> str:
    limit = min(len(left), len(right))
    index = 0
    while index < limit and left[index] == right[index]:
        index += 1
    return left[:index]


def _longest_common_prefix_many(values: list[str]) -> str:
    if not values:
        return ""
    prefix = values[0]
    for value in values[1:]:
        prefix = _longest_common_prefix(prefix, value)
        if not prefix:
            break
    return prefix


def _safe_conversation_url(url: str | None) -> str | None:
    if not url:
        return None
    try:
        parsed = urlparse(url)
    except Exception:
        return None
    if parsed.scheme != "https" or parsed.hostname not in _ALLOWED_CHATGPT_HOSTS:
        return None
    return url


@dataclass
class Job:
    id: str
    prompt: str
    new_chat: bool
    focus: bool
    target: str
    timeout: float
    conversation_url: str | None = None
    session_id: str | None = None
    openwebui_task: str | None = None
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    status: str = "queued"
    answer: str = ""
    stream_previous_snapshot: str = ""
    stream_snapshot_history: list[str] = field(default_factory=list)
    stream_committed: str = ""
    error: str | None = None
    url: str | None = None
    events: list[dict[str, Any]] = field(default_factory=list)
    condition: asyncio.Condition = field(default_factory=asyncio.Condition, repr=False)

    def public_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "status": self.status,
            "prompt": self.prompt,
            "answer": self.answer,
            "error": self.error,
            "url": self.url,
            "target": self.target,
            "new_chat": self.new_chat,
            "focus": self.focus,
            "session_id": self.session_id,
            "conversation_url": self.conversation_url,
            "openwebui_task": self.openwebui_task,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


class BridgeBroker:
    def __init__(self, *, session_file: str | None = None) -> None:
        self.jobs: dict[str, Job] = {}
        self.queue: list[str] = []
        self.active_job_id: str | None = None
        self.extension: WebSocket | None = None
        self.extension_meta: dict[str, Any] = {}
        self._lock = asyncio.Lock()
        self._watchdogs: dict[str, asyncio.Task] = {}
        self.sessions = SessionStore(session_file or settings.session_file)

    @property
    def extension_connected(self) -> bool:
        return self.extension is not None

    def get_session_url(self, session_id: str | None) -> str | None:
        return _safe_conversation_url(self.sessions.get(session_id))

    def forget_session(self, session_id: str | None) -> None:
        if session_id:
            self.sessions.delete(session_id)

    async def attach_extension(self, websocket: WebSocket) -> None:
        async with self._lock:
            old = self.extension
            self.extension = websocket
            self.extension_meta = {}
            if old is not None and old is not websocket:
                try:
                    await old.close(code=1012)
                except Exception:
                    pass
        # Dispatch starts after the extension sends its hello message. This gives
        # a reconnecting extension a chance to flush buffered terminal events first.

    async def detach_extension(self, websocket: WebSocket) -> None:
        async with self._lock:
            if self.extension is websocket:
                self.extension = None
                self.extension_meta = {}
                active_id = self.active_job_id
                self.active_job_id = None
                if active_id and active_id in self.jobs:
                    job = self.jobs[active_id]
                    if job.status not in TERMINAL_STATES:
                        job.status = "queued"
                        job.updated_at = time.time()
                        if active_id not in self.queue:
                            self.queue.insert(0, active_id)
                        await self._publish_locked(
                            job,
                            {"type": "status", "status": "queued", "reason": "extension_disconnected"},
                        )

    async def create_job(
        self,
        *,
        prompt: str,
        new_chat: bool,
        focus: bool,
        target: str,
        timeout: float,
        conversation_url: str | None = None,
        session_id: str | None = None,
        openwebui_task: str | None = None,
    ) -> Job:
        job = Job(
            id=f"job_{uuid.uuid4().hex[:16]}",
            prompt=prompt,
            new_chat=new_chat,
            focus=focus,
            target=target,
            timeout=timeout,
            conversation_url=_safe_conversation_url(conversation_url),
            session_id=session_id,
            openwebui_task=openwebui_task,
        )
        async with self._lock:
            self.jobs[job.id] = job
            self.queue.append(job.id)
            await self._publish_locked(job, {"type": "status", "status": "queued"})

        # Open WebUI can fire a title/tag helper request almost simultaneously
        # with the user's first real chat request. Give utility work a tiny
        # debounce window and always prefer a normal conversation job. Otherwise
        # a title request that wins the HTTP race can steal the visible browser
        # focus before the actual user message has even reached ChatGPT.
        if job.openwebui_task:
            asyncio.create_task(self._delayed_try_dispatch(_UTILITY_DISPATCH_DELAY))
        else:
            await self._try_dispatch()
        return job

    async def _delayed_try_dispatch(self, delay: float) -> None:
        await asyncio.sleep(delay)
        await self._try_dispatch()

    async def _try_dispatch(self) -> None:
        job: Job | None = None
        ws: WebSocket | None = None
        async with self._lock:
            if self.extension is None or self.active_job_id is not None:
                return
            while self.queue:
                # Prefer the first non-utility job, while preserving FIFO order
                # inside each class. Stale/terminal entries are removed first.
                self.queue = [
                    job_id for job_id in self.queue
                    if (self.jobs.get(job_id) is not None and self.jobs[job_id].status not in TERMINAL_STATES)
                ]
                if not self.queue:
                    break
                chosen_index = next(
                    (index for index, queued_id in enumerate(self.queue)
                     if not self.jobs[queued_id].openwebui_task),
                    0,
                )
                job_id = self.queue.pop(chosen_index)
                job = self.jobs.get(job_id)
                if job is None or job.status in TERMINAL_STATES:
                    continue
                self.active_job_id = job_id
                job.status = "dispatched"
                job.updated_at = time.time()
                await self._publish_locked(job, {"type": "status", "status": "dispatched"})
                command = {
                    "type": "command",
                    "action": "chat",
                    "job_id": job.id,
                    "prompt": job.prompt,
                    "new_chat": job.new_chat,
                    "focus": job.focus,
                    "target": job.target,
                    "conversation_url": job.conversation_url,
                    "session_id": job.session_id,
                    "openwebui_task": job.openwebui_task,
                    "timeout_ms": int(job.timeout * 1000),
                }
                ws = self.extension
                break

        if job is None or ws is None:
            return
        self._ensure_watchdog(job)
        try:
            await ws.send_json(command)
        except Exception as exc:
            async with self._lock:
                if self.active_job_id == job.id:
                    self.active_job_id = None
                if job.status not in TERMINAL_STATES:
                    job.status = "queued"
                    job.updated_at = time.time()
                    self.queue.insert(0, job.id)
                    await self._publish_locked(
                        job,
                        {"type": "status", "status": "queued", "reason": f"dispatch_failed: {exc}"},
                    )
                if self.extension is ws:
                    self.extension = None

    def _ensure_watchdog(self, job: Job) -> None:
        task = self._watchdogs.get(job.id)
        if task is None or task.done():
            self._watchdogs[job.id] = asyncio.create_task(self._watchdog(job.id, job.timeout + 15))

    async def _watchdog(self, job_id: str, delay: float) -> None:
        try:
            await asyncio.sleep(delay)
            ws = None
            should_dispatch = False
            async with self._lock:
                job = self.jobs.get(job_id)
                if job is None or job.status in TERMINAL_STATES:
                    return
                job.status = "failed"
                job.error = f"Browser job exceeded its {job.timeout:.0f}s timeout or lost its target tab."
                job.updated_at = time.time()
                await self._publish_locked(job, {"type": "error", "error": job.error})
                if self.active_job_id == job_id:
                    self.active_job_id = None
                    ws = self.extension
                    should_dispatch = True
                if job_id in self.queue:
                    self.queue = [x for x in self.queue if x != job_id]
            if ws is not None:
                try:
                    await ws.send_json({"type": "command", "action": "cancel", "job_id": job_id})
                except Exception:
                    pass
            if should_dispatch:
                await self._try_dispatch()
        finally:
            self._watchdogs.pop(job_id, None)

    async def handle_extension_message(self, payload: dict[str, Any]) -> None:
        msg_type = payload.get("type")
        if msg_type == "hello":
            async with self._lock:
                self.extension_meta = {
                    "extension_version": payload.get("extension_version"),
                    "user_agent": payload.get("user_agent"),
                }
            await self._try_dispatch()
            return
        if msg_type != "job_event":
            return

        job_id = str(payload.get("job_id") or "")
        event = str(payload.get("event") or "")
        job = self.jobs.get(job_id)
        if job is None:
            return

        dispatch_next = False
        async with self._lock:
            job.updated_at = time.time()
            if event == "status":
                status = str(payload.get("status") or "working")
                job.status = status
                logger.info("browser job %s task=%s status=%s", job.id, job.openwebui_task or "chat", status)
                await self._publish_locked(job, {"type": "status", "status": status})
            elif event == "snapshot":
                content = str(payload.get("content") or "")
                job.answer = content
                job.stream_previous_snapshot = content
                job.stream_snapshot_history.append(content)
                if len(job.stream_snapshot_history) > _STREAM_STABLE_SNAPSHOTS:
                    job.stream_snapshot_history = job.stream_snapshot_history[-_STREAM_STABLE_SNAPSHOTS:]

                # Browser-rendered answers are not append-only. Citation cards,
                # Markdown formatting and tool/reasoning phases can rewrite a
                # sizeable part of the latest DOM. Require several independently
                # observed snapshots to agree and keep a deliberately large mutable
                # tail out of SSE. This makes Open WebUI slightly lag behind the
                # browser, but prevents half-rendered links/formatting from becoming
                # irreversible bytes in the client stream.
                if len(job.stream_snapshot_history) >= _STREAM_STABLE_SNAPSHOTS:
                    stable = _longest_common_prefix_many(job.stream_snapshot_history)
                    safe_length = max(0, len(stable) - _STREAM_SAFETY_TAIL)
                    safe_prefix = stable[:safe_length]
                else:
                    safe_prefix = ""

                if safe_prefix.startswith(job.stream_committed):
                    delta = safe_prefix[len(job.stream_committed):]
                else:
                    # A DOM rewrite reached text that was already emitted. This
                    # should be rare with the safety tail; do not compound the
                    # problem by emitting a second incompatible prefix.
                    delta = ""

                if delta:
                    job.stream_committed += delta
                    await self._publish_locked(
                        job,
                        {"type": "delta", "delta": delta, "snapshot": content, "reset": False},
                    )
            elif event == "completed":
                logger.info("browser job %s task=%s completed", job.id, job.openwebui_task or "chat")
                final = str(payload.get("content") or job.answer)
                job.answer = final
                if final.startswith(job.stream_committed):
                    remaining = final[len(job.stream_committed):]
                    if remaining:
                        job.stream_committed = final
                        await self._publish_locked(
                            job,
                            {"type": "delta", "delta": remaining, "snapshot": final, "reset": False},
                        )
                job.url = _safe_conversation_url(payload.get("url")) or payload.get("url") or job.url
                job.status = "completed"
                if job.session_id:
                    safe_url = _safe_conversation_url(job.url)
                    if safe_url:
                        try:
                            self.sessions.set(job.session_id, safe_url)
                        except Exception:
                            # Session persistence is convenience state; a filesystem
                            # problem must not turn a completed browser answer into an error.
                            pass
                await self._publish_locked(job, {"type": "completed", "content": final, "url": job.url})
                if self.active_job_id == job.id:
                    self.active_job_id = None
                    dispatch_next = True
            elif event == "canceled":
                job.status = "canceled"
                await self._publish_locked(job, {"type": "canceled"})
                if self.active_job_id == job.id:
                    self.active_job_id = None
                    dispatch_next = True
            elif event == "error":
                job.error = str(payload.get("error") or "Unknown extension error")
                logger.error("browser job %s task=%s failed: %s", job.id, job.openwebui_task or "chat", job.error)
                job.status = "failed"
                await self._publish_locked(job, {"type": "error", "error": job.error})
                if self.active_job_id == job.id:
                    self.active_job_id = None
                    dispatch_next = True

        if dispatch_next:
            await self._try_dispatch()

    async def _publish_locked(self, job: Job, event: dict[str, Any]) -> None:
        event = {**event, "job_id": job.id, "ts": time.time()}
        job.events.append(event)
        async with job.condition:
            job.condition.notify_all()

    async def cancel_job(self, job_id: str) -> Job:
        dispatch_next = False
        ws: WebSocket | None = None
        async with self._lock:
            job = self.jobs.get(job_id)
            if job is None:
                raise KeyError(job_id)
            if job.status in TERMINAL_STATES:
                return job
            if job_id in self.queue:
                self.queue = [x for x in self.queue if x != job_id]
                job.status = "canceled"
                job.updated_at = time.time()
                await self._publish_locked(job, {"type": "canceled"})
                return job
            if self.active_job_id == job_id:
                ws = self.extension
                job.status = "canceling"
                job.updated_at = time.time()
                await self._publish_locked(job, {"type": "status", "status": "canceling"})
            else:
                job.status = "canceled"
                await self._publish_locked(job, {"type": "canceled"})
                dispatch_next = True

        if ws is not None:
            try:
                await ws.send_json({"type": "command", "action": "cancel", "job_id": job_id})
            except Exception:
                async with self._lock:
                    job.status = "canceled"
                    if self.active_job_id == job_id:
                        self.active_job_id = None
                        dispatch_next = True
                    await self._publish_locked(job, {"type": "canceled"})
        if dispatch_next:
            await self._try_dispatch()
        return job

    async def wait_terminal(self, job: Job, timeout: float) -> Job:
        deadline = asyncio.get_running_loop().time() + timeout
        while job.status not in TERMINAL_STATES:
            remaining = deadline - asyncio.get_running_loop().time()
            if remaining <= 0:
                raise TimeoutError(job.id)
            async with job.condition:
                try:
                    await asyncio.wait_for(job.condition.wait(), timeout=remaining)
                except asyncio.TimeoutError as exc:
                    raise TimeoutError(job.id) from exc
        return job

    async def iter_events(self, job: Job, start_index: int = 0) -> AsyncIterator[dict[str, Any]]:
        index = start_index
        while True:
            while index < len(job.events):
                event = job.events[index]
                index += 1
                yield event
                if event.get("type") in {"completed", "error", "canceled"}:
                    return
            if job.status in TERMINAL_STATES:
                return
            async with job.condition:
                try:
                    await asyncio.wait_for(job.condition.wait(), timeout=settings.sse_heartbeat_seconds)
                except asyncio.TimeoutError:
                    # Keep reverse proxies/Open WebUI from treating a long ChatGPT
                    # browsing/tool pause as a dead SSE connection.
                    yield {"type": "heartbeat", "job_id": job.id, "ts": time.time()}


broker = BridgeBroker()
