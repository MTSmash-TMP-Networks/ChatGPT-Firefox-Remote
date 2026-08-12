from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class BrowserOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")

    new_chat: bool = False
    focus: bool = True
    target: Literal["chatgpt", "mock"] = "chatgpt"
    timeout: float | None = Field(default=None, gt=1, le=1800)


class ChatRequest(BrowserOptions):
    prompt: str = Field(min_length=1, max_length=200_000)
    wait: bool = True

    @field_validator("prompt")
    @classmethod
    def prompt_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("prompt must not be blank")
        return value


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra="allow")

    role: str
    content: Any = ""


class ChatCompletionRequest(BrowserOptions):
    model_config = ConfigDict(extra="allow")

    model: str = "chatgpt-browser"
    messages: list[ChatMessage] = Field(min_length=1)
    stream: bool = False

    # Common OpenAI/Open WebUI fields. They are accepted for compatibility,
    # but the visible ChatGPT browser session decides the actual generation settings.
    temperature: float | None = None
    top_p: float | None = None
    max_tokens: int | None = None
    max_completion_tokens: int | None = None
    stop: Any = None
    seed: int | None = None
    user: str | None = None
    tools: Any = None
    tool_choice: Any = None


class CancelResponse(BaseModel):
    id: str
    status: str
