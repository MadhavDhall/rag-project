from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import json
import mimetypes
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from app.config import Settings, get_settings
from app.schemas import ChatMessage, ChatRequest, ChatResponse, DocumentResponse
from app.services.document_service import DocumentProcessingError, DocumentService
from app.services.rag_service import RagService
from app.services.gemini_service import (
    GeminiConfigurationError,
    GeminiRequestError,
    GeminiService,
)


def create_app(settings: Settings | None = None) -> FastAPI:
    app_settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        Path(app_settings.upload_dir).mkdir(parents=True, exist_ok=True)
        Path(app_settings.chroma_dir).mkdir(parents=True, exist_ok=True)
        yield

    app = FastAPI(
        title="RAG Chat Assistant API",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[origin.strip() for origin in app_settings.frontend_origin.split(",") if origin.strip()],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def get_gemini_service() -> GeminiService:
        return GeminiService(app_settings)

    def get_document_service() -> DocumentService:
        return DocumentService(app_settings)

    def parse_chat_form(payload: str) -> ChatRequest:
        try:
            return ChatRequest.model_validate_json(payload)
        except Exception as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    async def read_visual_attachments(files: list[UploadFile]) -> list[tuple[bytes, str]]:
        attachments: list[tuple[bytes, str]] = []
        for file in files:
            content = await file.read()
            if content:
                mime_type = file.content_type or mimetypes.guess_type(file.filename or "")[0]
                if mime_type and (mime_type.startswith("image/") or mime_type == "application/pdf"):
                    attachments.append((content, mime_type))
        return attachments

    @app.get("/api/health")
    async def health() -> dict[str, str | bool]:
        return {
            "status": "ok",
            "gemini_configured": bool(app_settings.gemini_api_key),
        }

    @app.post("/api/chat", response_model=ChatResponse)
    async def chat(
        request: ChatRequest,
        service: GeminiService = Depends(get_gemini_service),
    ) -> ChatResponse:
        retrieval = None
        if request.conversation_id:
            try:
                retrieval = RagService(app_settings).retrieve(
                    request.messages[-1].content,
                    request.conversation_id,
                )
            except Exception as error:
                raise HTTPException(
                    status_code=503,
                    detail=f"Document retrieval failed: {error}",
                ) from error
        try:
            answer = await service.generate(
                request.messages,
                retrieval.context if retrieval else "",
            )
        except (GeminiConfigurationError, GeminiRequestError) as error:
            raise HTTPException(status_code=503, detail=str(error)) from error
        return ChatResponse(
            message=ChatMessage(role="assistant", content=answer),
            provider="gemini",
            sources=retrieval.sources if retrieval else [],
        )

    @app.post("/api/documents/upload", response_model=DocumentResponse)
    async def upload_document(
        conversation_id: str = Form(...),
        file: UploadFile = File(...),
        document_service: DocumentService = Depends(get_document_service),
    ) -> DocumentResponse:
        try:
            document = await document_service.store_and_extract(file)
            try:
                chunks = RagService(app_settings).index(document, conversation_id)
            finally:
                document_service.cleanup(document.path)
        except DocumentProcessingError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        except Exception as error:
            raise HTTPException(
                status_code=503,
                detail=f"Document indexing failed: {error}",
            ) from error
        return DocumentResponse(
            document_id=document.document_id,
            filename=document.filename,
            chunks=chunks,
            pages=len(document.pages),
            ocr_used=any(page.ocr_used for page in document.pages),
        )

    @app.delete("/api/documents/{document_id}")
    async def delete_document(document_id: str, conversation_id: str) -> dict[str, bool]:
        try:
            RagService(app_settings).delete_document(document_id, conversation_id)
        except Exception as error:
            raise HTTPException(
                status_code=503,
                detail=f"Document removal failed: {error}",
            ) from error
        return {"deleted": True}

    @app.post("/api/chat/stream")
    async def stream_chat(
        request: str = Form(...),
        files: list[UploadFile] = File(default=[]),
        service: GeminiService = Depends(get_gemini_service),
    ) -> StreamingResponse:
        chat_request = parse_chat_form(request)
        attachments = await read_visual_attachments(files)
        retrieval = None
        if chat_request.conversation_id:
            try:
                retrieval = RagService(app_settings).retrieve(
                    chat_request.messages[-1].content,
                    chat_request.conversation_id,
                )
            except Exception as error:
                async def retrieval_error() -> AsyncIterator[str]:
                    yield f"event: error\ndata: {json.dumps({'detail': f'Document retrieval failed: {error}'})}\n\n"

                return StreamingResponse(retrieval_error(), media_type="text/event-stream")

        async def event_stream() -> AsyncIterator[str]:
            try:
                async for token in service.stream(
                    chat_request.messages,
                    retrieval.context if retrieval else "",
                    attachments,
                ):
                    yield f"data: {json.dumps({'token': token})}\n\n"
                if retrieval and retrieval.sources:
                    yield f"data: {json.dumps({'sources': retrieval.sources})}\n\n"
                yield "data: [DONE]\n\n"
            except (GeminiConfigurationError, GeminiRequestError) as error:
                yield f"event: error\ndata: {json.dumps({'detail': str(error)})}\n\n"

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
        )

    return app


app = create_app()

