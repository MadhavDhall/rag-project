from typing import Literal

from pydantic import BaseModel, Field


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=20_000)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=100)
    conversation_id: str | None = None
    document_ids: list[str] = Field(default_factory=list, max_length=10)


class ChatResponse(BaseModel):
    message: ChatMessage
    provider: str
    sources: list[dict[str, str | int]] = Field(default_factory=list)


class DocumentResponse(BaseModel):
    document_id: str
    filename: str
    chunks: int
    pages: int
    ocr_used: bool

