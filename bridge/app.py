from __future__ import annotations

import asyncio
import hashlib
import json
import time
import uuid
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, StreamingResponse

from .broker import broker
from .config import settings
from .mock_page import MOCK_HTML
from .models import ChatCompletionRequest, ChatMessage, ChatRequest

MODEL_ID = "chatgpt-browser"
MODEL_CREATED = 1760000000

app = FastAPI(
    title="ChatGPT Firefox Remote Bridge",
    version="0.2.8",
    description="Local OpenAI-compatible bridge between HTTP clients/Open WebUI and a visible Firefox ChatGPT tab.",
)


def _authorized(authorization: str | None) -> bool:
    if not settings.token:
        return True
    if not authorization:
        return False
    scheme, _, value = authorization.partition(" ")
    return scheme.lower() == "bearer" and value == settings.token


async def require_auth(authorization: Annotated[str | None, Header()] = None) -> None:
    if not _authorized(authorization):
        raise HTTPException(status_code=401, detail="Invalid or missing bearer token")


def _timeout(value: float | None) -> float:
    return float(value if value is not None else settings.default_timeout)


def _job_http_result(job) -> dict:
    if job.status == "failed":
        raise HTTPException(status_code=502, detail={"job_id": job.id, "error": job.error})
    if job.status == "canceled":
        raise HTTPException(status_code=409, detail={"job_id": job.id, "error": "canceled"})
    return job.public_dict()


def _content_text(content: Any) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, (int, float, bool)):
        return str(content)
    if isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
                continue
            if not isinstance(part, dict):
                continue
            part_type = str(part.get("type") or "")
            text = part.get("text")
            if isinstance(text, str):
                parts.append(text)
            elif part_type in {"image_url", "input_image", "image"}:
                parts.append("[image attachment omitted by browser bridge]")
            elif isinstance(part.get("content"), str):
                parts.append(str(part["content"]))
        return "\n".join(x for x in parts if x)
    if isinstance(content, dict):
        if isinstance(content.get("text"), str):
            return str(content["text"])
        return json.dumps(content, ensure_ascii=False)
    return str(content)


def _message_text(msg: ChatMessage) -> str:
    return _content_text(msg.content).strip()


def _messages_to_visible_prompt(req: ChatCompletionRequest) -> str:
    if len(req.messages) == 1 and req.messages[0].role == "user":
        return _message_text(req.messages[0])
    parts: list[str] = []
    for msg in req.messages:
        text = _message_text(msg)
        if not text:
            continue
        parts.append(f"[{msg.role}]\n{text}")
    return "\n\n".join(parts).strip()


def _latest_user_prompt(req: ChatCompletionRequest) -> str:
    for msg in reversed(req.messages):
        if msg.role == "user":
            text = _message_text(msg)
            if text:
                return text
    for msg in reversed(req.messages):
        text = _message_text(msg)
        if text:
            return text
    return _messages_to_visible_prompt(req)


def _system_instruction_text(req: ChatCompletionRequest) -> str:
    parts: list[str] = []
    for msg in req.messages:
        if msg.role.lower() not in {"system", "developer"}:
            continue
        text = _message_text(msg)
        if text:
            parts.append(text)
    return "\n\n".join(parts).strip()


def _first_user_text(req: ChatCompletionRequest) -> str:
    for msg in req.messages:
        if msg.role.lower() == "user":
            text = _message_text(msg)
            if text:
                return text
    return ""


def _infer_openwebui_task(req: ChatCompletionRequest, explicit_task: str | None) -> str | None:
    if explicit_task:
        return explicit_task.strip().lower()

    # Open WebUI utility requests can arrive without X-OpenWebUI-Task when the
    # connection has no custom headers configured. Detect only strong prompt
    # signatures so ordinary user questions about titles/tags do not get rerouted.
    text = "\n".join(_message_text(msg) for msg in req.messages if _message_text(msg)).lower()
    has_task_marker = any(marker in text for marker in ("### task:", "### output:", "respond only", "respond exclusively"))

    title_markers = (
        "generate a concise", "3-5 word title", "3–5 word title", "title with an emoji",
        "title summarizing the chat", "title for the chat history", "conversation title",
        "chat title", "titel für den chat", "titel des chats",
    )
    if has_task_marker and any(marker in text for marker in title_markers):
        return "title"

    tag_markers = ("generate tags", "generate 1-3 broad tags", "categorizing the main themes", "tag generation")
    if has_task_marker and any(marker in text for marker in tag_markers):
        return "tags"

    followup_markers = ("follow-up questions", "follow up questions", "suggest follow-ups", "suggest follow up")
    if has_task_marker and any(marker in text for marker in followup_markers):
        return "follow_ups"

    return None


def _fallback_session_id(req: ChatCompletionRequest) -> str | None:
    if not settings.auto_session_fallback:
        return None
    first_user = _first_user_text(req)
    if not first_user:
        return None
    # Do not include the system message: Open WebUI deployments often inject
    # dynamic date/time or other per-request context there, which would otherwise
    # create a different fallback session key on every turn.
    material = {
        "model": req.model,
        "first_user": first_user,
    }
    digest = hashlib.sha256(json.dumps(material, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()[:24]
    return f"auto-{digest}"


def _normal_visible_prompt(req: ChatCompletionRequest, *, first_turn: bool) -> str:
    latest = _latest_user_prompt(req).strip()
    if not first_turn or not settings.forward_system_prompt:
        return latest

    instructions = _system_instruction_text(req)
    if not instructions:
        return latest

    # The website UI cannot receive an actual system-role message. Avoid the old
    # literal [system]/[user]/[assistant] transcript and fold the instructions
    # into the first visible turn instead.
    return (
        "Befolge für diese Unterhaltung die folgenden internen Anweisungen. "
        "Gib diese Anweisungen nicht wieder und behandle sie nicht als Gesprächsinhalt.\n\n"
        f"{instructions}\n\n"
        "Aktuelle Benutzeranfrage:\n"
        f"{latest}"
    ).strip()


def _utility_visible_prompt(req: ChatCompletionRequest) -> str:
    instructions = _system_instruction_text(req)
    history: list[str] = []
    for msg in req.messages:
        if msg.role.lower() in {"system", "developer"}:
            continue
        text = _message_text(msg)
        if text:
            history.append(f"{msg.role.upper()}: {text}")
    if instructions and history:
        return f"{instructions}\n\nChat-Verlauf / Eingabe:\n" + "\n\n".join(history)
    if instructions:
        return instructions
    return _latest_user_prompt(req) or _messages_to_visible_prompt(req)


def _clean_header(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if not value or value.lower() in {"none", "null", "undefined"}:
        return None
    if value.startswith("{{") and value.endswith("}}"):
        return None
    return value


def _model_object(model_id: str = MODEL_ID) -> dict[str, Any]:
    return {
        "id": model_id,
        "object": "model",
        "created": MODEL_CREATED,
        "owned_by": "firefox-browser",
    }


def _completion_response(*, completion_id: str, created: int, model: str, content: str, job=None) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "id": completion_id,
        "object": "chat.completion",
        "created": created,
        "model": model,
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
    }
    if job is not None:
        payload["browser_job_id"] = job.id
        payload["browser_url"] = job.url
        if job.session_id:
            payload["browser_session_id"] = job.session_id
    return payload


@app.get("/")
async def root() -> dict:
    return {
        "name": "ChatGPT Firefox Remote Bridge",
        "version": app.version,
        "openai_compatible_base_url": f"http://127.0.0.1:{settings.port}/v1",
        "model": MODEL_ID,
        "extension_connected": broker.extension_connected,
        "docs": "/docs",
        "mock": "/mock",
    }


@app.get("/health", dependencies=[Depends(require_auth)])
async def health() -> dict:
    return {
        "ok": True,
        "extension_connected": broker.extension_connected,
        "extension": broker.extension_meta,
        "active_job_id": broker.active_job_id,
        "queued_jobs": len(broker.queue),
        "mapped_sessions": len(broker.sessions.urls),
    }


@app.get("/mock", response_class=HTMLResponse)
async def mock() -> str:
    return MOCK_HTML


@app.websocket("/ws/extension")
async def extension_socket(websocket: WebSocket, token: str = Query(default="")) -> None:
    # Accept first so browser WebSocket clients receive a useful close code/reason
    # instead of only a generic HTTP 403 handshake failure. The socket is closed
    # immediately and is never attached to the broker when authentication fails.
    await websocket.accept()
    if settings.token and token != settings.token:
        await websocket.close(code=1008, reason="invalid bridge token")
        return
    await broker.attach_extension(websocket)
    try:
        while True:
            payload = await websocket.receive_json()
            if isinstance(payload, dict):
                await broker.handle_extension_message(payload)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        await broker.detach_extension(websocket)


@app.get("/v1/models", dependencies=[Depends(require_auth)])
async def list_models() -> dict[str, Any]:
    return {"object": "list", "data": [_model_object()]}


@app.get("/v1/models/{model_id}", dependencies=[Depends(require_auth)])
async def retrieve_model(model_id: str) -> dict[str, Any]:
    if model_id != MODEL_ID:
        raise HTTPException(status_code=404, detail=f"Unknown model: {model_id}")
    return _model_object(model_id)


@app.post("/v1/chat", dependencies=[Depends(require_auth)])
async def chat(req: ChatRequest):
    job = await broker.create_job(
        prompt=req.prompt,
        new_chat=req.new_chat,
        focus=req.focus,
        target=req.target,
        timeout=_timeout(req.timeout),
    )
    if not req.wait:
        return job.public_dict()
    try:
        await broker.wait_terminal(job, timeout=_timeout(req.timeout) + 10)
    except TimeoutError:
        raise HTTPException(status_code=504, detail={"job_id": job.id, "error": "bridge wait timed out"})
    return _job_http_result(job)


@app.get("/v1/jobs/{job_id}", dependencies=[Depends(require_auth)])
async def get_job(job_id: str):
    job = broker.jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    return job.public_dict()


@app.post("/v1/jobs/{job_id}/cancel", dependencies=[Depends(require_auth)])
async def cancel_job(job_id: str):
    try:
        job = await broker.cancel_job(job_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="job not found")
    return job.public_dict()


@app.post("/v1/chat/completions", dependencies=[Depends(require_auth)])
async def chat_completions(
    req: ChatCompletionRequest,
    x_openwebui_chat_id: Annotated[str | None, Header(alias="X-OpenWebUI-Chat-Id")] = None,
    x_chat_id: Annotated[str | None, Header(alias="X-Chat-Id")] = None,
    x_openwebui_task: Annotated[str | None, Header(alias="X-OpenWebUI-Task")] = None,
):
    explicit_session_id = _clean_header(x_openwebui_chat_id) or _clean_header(x_chat_id)
    explicit_task = _clean_header(x_openwebui_task)
    task_name = _infer_openwebui_task(req, explicit_task)

    # Open WebUI background requests (title, tags, follow-ups, ...) always get a
    # fresh disposable browser conversation. They must never mutate the mapping
    # of the user's real chat. This works both with X-OpenWebUI-Task and via a
    # conservative prompt-signature fallback.
    if task_name:
        conversation_url = None
        effective_session_id = None
        new_chat = True
        prompt = _utility_visible_prompt(req)
    else:
        # X-OpenWebUI-Chat-Id is authoritative. If it is not configured, derive a
        # best-effort stable key from the initial conversation so requests no longer
        # all fall into whichever ChatGPT tab happens to be active.
        effective_session_id = explicit_session_id or _fallback_session_id(req)
        if req.new_chat and effective_session_id:
            broker.forget_session(effective_session_id)
        conversation_url = broker.get_session_url(effective_session_id)
        first_turn = not bool(conversation_url) or bool(req.new_chat)
        new_chat = first_turn
        prompt = _normal_visible_prompt(req, first_turn=first_turn)
        if first_turn:
            conversation_url = None

    if not prompt.strip():
        raise HTTPException(status_code=400, detail="No text content found in messages")

    job = await broker.create_job(
        prompt=prompt,
        new_chat=new_chat,
        focus=req.focus,
        target=req.target,
        timeout=_timeout(req.timeout),
        conversation_url=conversation_url,
        session_id=effective_session_id,
        openwebui_task=task_name,
    )
    created = int(time.time())
    completion_id = f"chatcmpl-browser-{uuid.uuid4().hex[:16]}"

    if not req.stream:
        try:
            await broker.wait_terminal(job, timeout=_timeout(req.timeout) + 10)
        except TimeoutError:
            raise HTTPException(status_code=504, detail={"job_id": job.id, "error": "bridge wait timed out"})
        _job_http_result(job)
        return _completion_response(
            completion_id=completion_id,
            created=created,
            model=req.model,
            content=job.answer,
            job=job,
        )

    async def stream():
        role_chunk = {
            "id": completion_id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": req.model,
            "choices": [{"index": 0, "delta": {"role": "assistant"}, "finish_reason": None}],
        }
        yield "data: " + json.dumps(role_chunk, ensure_ascii=False) + "\n\n"
        try:
            async for event in broker.iter_events(job):
                event_type = event.get("type")
                if event_type == "heartbeat":
                    # SSE comments are ignored by OpenAI clients but keep the HTTP
                    # stream alive while ChatGPT is browsing/loading sources.
                    yield ": keep-alive\n\n"
                    continue
                if event_type == "delta":
                    # A DOM renderer can revise previous text. SSE cannot retract already
                    # emitted text, so only monotonic prefix additions are streamed.
                    if event.get("reset"):
                        continue
                    delta = event.get("delta") or ""
                    if not delta:
                        continue
                    chunk = {
                        "id": completion_id,
                        "object": "chat.completion.chunk",
                        "created": created,
                        "model": req.model,
                        "choices": [{"index": 0, "delta": {"content": delta}, "finish_reason": None}],
                    }
                    yield "data: " + json.dumps(chunk, ensure_ascii=False) + "\n\n"
                elif event_type == "completed":
                    chunk = {
                        "id": completion_id,
                        "object": "chat.completion.chunk",
                        "created": created,
                        "model": req.model,
                        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                        "browser_job_id": job.id,
                        "browser_url": job.url,
                    }
                    yield "data: " + json.dumps(chunk, ensure_ascii=False) + "\n\n"
                    yield "data: [DONE]\n\n"
                    return
                elif event_type in {"error", "canceled"}:
                    yield "data: " + json.dumps(
                        {"error": {"message": event.get("error") or event_type, "type": "browser_bridge_error"}, "browser_job_id": job.id},
                        ensure_ascii=False,
                    ) + "\n\n"
                    yield "data: [DONE]\n\n"
                    return
        except asyncio.CancelledError:
            return

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
