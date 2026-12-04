from collections.abc import AsyncIterator

from google import genai
from google.genai import types

from app.config import Settings
from app.schemas import ChatMessage


class GeminiConfigurationError(RuntimeError):
    """Raised when Gemini cannot be used because configuration is missing."""


class GeminiRequestError(RuntimeError):
    """Raised when Gemini rejects or cannot complete a request."""


class GeminiService:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._client = (
            genai.Client(api_key=settings.gemini_api_key)
            if settings.gemini_api_key
            else None
        )

    def _require_client(self) -> genai.Client:
        if self._client is None:
            raise GeminiConfigurationError(
                "GEMINI_API_KEY is not configured. Add it to the backend .env file."
            )
        return self._client

    @staticmethod
    def _to_contents(
        messages: list[ChatMessage],
        attachments: list[tuple[bytes, str]] | None = None,
    ) -> list[types.Content]:
        contents = [
            types.Content(
                role="user" if message.role == "user" else "model",
                parts=[types.Part(text=message.content)],
            )
            for message in messages
        ]
        if attachments:
            last_user_index = next(
                (index for index in range(len(contents) - 1, -1, -1) if messages[index].role == "user"),
                len(contents) - 1,
            )
            contents[last_user_index].parts.extend(
                types.Part.from_bytes(data=data, mime_type=mime_type)
                for data, mime_type in attachments
            )
        return contents

    @staticmethod
    def _config(context: str) -> types.GenerateContentConfig | None:
        if not context:
            return None
        return types.GenerateContentConfig(
            system_instruction=(
                "You are a helpful assistant in a document-aware chat application. "
                "Use the provided document context when it is relevant. Do not invent "
                "facts that are not supported by the context. If the context does not "
                "answer the question, say so clearly and then answer normally if possible. "
                "When uploaded images or PDFs are attached, inspect their visual content "
                "directly, including figures, diagrams, charts, and layout.\n\n"
                f"DOCUMENT CONTEXT:\n{context}"
            )
        )

    async def generate(
        self,
        messages: list[ChatMessage],
        context: str = "",
        attachments: list[tuple[bytes, str]] | None = None,
    ) -> str:
        client = self._require_client()
        try:
            response = await client.aio.models.generate_content(
                model=self._settings.gemini_model,
                contents=self._to_contents(messages, attachments),
                config=self._config(context),
            )
        except Exception as error:
            raise GeminiRequestError(f"Gemini request failed: {error}") from error
        return response.text or "I could not generate a response."

    async def stream(
        self,
        messages: list[ChatMessage],
        context: str = "",
        attachments: list[tuple[bytes, str]] | None = None,
    ) -> AsyncIterator[str]:
        client = self._require_client()
        try:
            response = await client.aio.models.generate_content_stream(
                model=self._settings.gemini_model,
                contents=self._to_contents(messages, attachments),
                config=self._config(context),
            )
            async for chunk in response:
                if chunk.text:
                    yield chunk.text
        except Exception as error:
            raise GeminiRequestError(f"Gemini request failed: {error}") from error

