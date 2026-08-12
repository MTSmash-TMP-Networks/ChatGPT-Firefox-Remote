from __future__ import annotations

import pytest

from bridge.broker import BridgeBroker


class DummySocket:
    def __init__(self):
        self.sent = []
        self.closed = False

    async def send_json(self, payload):
        self.sent.append(payload)

    async def close(self, code=1000):
        self.closed = True


@pytest.mark.asyncio
async def test_job_dispatch_snapshot_and_complete(tmp_path):
    broker = BridgeBroker(session_file=str(tmp_path / "sessions.json"))
    ws = DummySocket()
    await broker.attach_extension(ws)
    await broker.handle_extension_message({"type": "hello", "extension_version": "test"})
    job = await broker.create_job(prompt="hello", new_chat=False, focus=True, target="chatgpt", timeout=30)

    assert broker.active_job_id == job.id
    assert ws.sent[-1]["action"] == "chat"
    assert ws.sent[-1]["prompt"] == "hello"

    await broker.handle_extension_message({"type": "job_event", "job_id": job.id, "event": "snapshot", "content": "Hel"})
    await broker.handle_extension_message({"type": "job_event", "job_id": job.id, "event": "snapshot", "content": "Hello"})
    assert job.answer == "Hello"

    await broker.handle_extension_message({"type": "job_event", "job_id": job.id, "event": "completed", "content": "Hello", "url": "https://chatgpt.com/c/test"})
    assert job.status == "completed"
    assert broker.active_job_id is None
    assert job.url.endswith("/test")


@pytest.mark.asyncio
async def test_session_url_is_persisted_and_routed(tmp_path):
    session_file = str(tmp_path / "sessions.json")
    broker = BridgeBroker(session_file=session_file)
    ws = DummySocket()
    await broker.attach_extension(ws)
    await broker.handle_extension_message({"type": "hello", "extension_version": "test"})

    first = await broker.create_job(
        prompt="first",
        new_chat=True,
        focus=True,
        target="chatgpt",
        timeout=30,
        session_id="owui-chat-1",
    )
    await broker.handle_extension_message(
        {
            "type": "job_event",
            "job_id": first.id,
            "event": "completed",
            "content": "answer",
            "url": "https://chatgpt.com/c/saved-thread",
        }
    )
    assert broker.get_session_url("owui-chat-1") == "https://chatgpt.com/c/saved-thread"

    reloaded = BridgeBroker(session_file=session_file)
    assert reloaded.get_session_url("owui-chat-1") == "https://chatgpt.com/c/saved-thread"


@pytest.mark.asyncio
async def test_fifo_queue_dispatches_next_job(tmp_path):
    broker = BridgeBroker(session_file=str(tmp_path / "sessions.json"))
    ws = DummySocket()
    await broker.attach_extension(ws)
    await broker.handle_extension_message({"type": "hello", "extension_version": "test"})
    first = await broker.create_job(prompt="one", new_chat=False, focus=True, target="chatgpt", timeout=30)
    second = await broker.create_job(prompt="two", new_chat=False, focus=True, target="chatgpt", timeout=30)
    assert broker.active_job_id == first.id
    assert second.status == "queued"

    await broker.handle_extension_message({"type": "job_event", "job_id": first.id, "event": "completed", "content": "1"})
    assert broker.active_job_id == second.id
    assert ws.sent[-1]["job_id"] == second.id


@pytest.mark.asyncio
async def test_cancel_queued_job(tmp_path):
    broker = BridgeBroker(session_file=str(tmp_path / "sessions.json"))
    first = await broker.create_job(prompt="one", new_chat=False, focus=True, target="chatgpt", timeout=30)
    second = await broker.create_job(prompt="two", new_chat=False, focus=True, target="chatgpt", timeout=30)
    assert first.status == "queued"
    canceled = await broker.cancel_job(second.id)
    assert canceled.status == "canceled"
    assert second.id not in broker.queue


@pytest.mark.asyncio
async def test_openwebui_utility_job_does_not_steal_first_dispatch(tmp_path):
    broker = BridgeBroker(session_file=str(tmp_path / "sessions.json"))
    ws = DummySocket()
    await broker.attach_extension(ws)
    await broker.handle_extension_message({"type": "hello", "extension_version": "test"})

    utility = await broker.create_job(
        prompt="make title", new_chat=True, focus=True, target="chatgpt", timeout=30, openwebui_task="title"
    )
    assert utility.status == "queued"
    assert broker.active_job_id is None

    chat = await broker.create_job(
        prompt="real user message", new_chat=True, focus=True, target="chatgpt", timeout=30, session_id="chat-1"
    )
    assert broker.active_job_id == chat.id
    assert ws.sent[-1]["job_id"] == chat.id
    assert ws.sent[-1]["openwebui_task"] is None

    await broker.handle_extension_message({
        "type": "job_event", "job_id": chat.id, "event": "completed", "content": "answer",
        "url": "https://chatgpt.com/c/main-thread"
    })
    assert broker.active_job_id == utility.id
    assert ws.sent[-1]["job_id"] == utility.id
    assert ws.sent[-1]["openwebui_task"] == "title"

@pytest.mark.asyncio
async def test_sse_event_iterator_emits_keepalive_heartbeat(tmp_path):
    from bridge.config import settings

    broker = BridgeBroker(session_file=str(tmp_path / "sessions.json"))
    job = await broker.create_job(prompt="long browsing pause", new_chat=False, focus=True, target="chatgpt", timeout=30)
    old = settings.sse_heartbeat_seconds
    object.__setattr__(settings, "sse_heartbeat_seconds", 0.05)
    try:
        iterator = broker.iter_events(job, start_index=len(job.events))
        event = await __import__("asyncio").wait_for(anext(iterator), timeout=0.5)
        assert event["type"] == "heartbeat"
        assert event["job_id"] == job.id
    finally:
        object.__setattr__(settings, "sse_heartbeat_seconds", old)
