from dataclasses import dataclass
from functools import lru_cache
from uuid import uuid4

from langchain_chroma import Chroma
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.config import Settings
from app.services.document_service import StoredDocument


@dataclass
class RetrievalResult:
    context: str
    sources: list[dict[str, str | int]]


class RagService:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._splitter = RecursiveCharacterTextSplitter(
            chunk_size=settings.chunk_size,
            chunk_overlap=settings.chunk_overlap,
            separators=["\n\n", "\n", ". ", " ", ""],
        )
        self._store = Chroma(
            collection_name="rag_documents",
            persist_directory=settings.chroma_dir,
            embedding_function=self._embeddings(
                settings.hf_embedding_model,
                settings.hf_token,
            ),
        )

    @staticmethod
    @lru_cache(maxsize=2)
    def _embeddings(model_name: str, token: str) -> HuggingFaceEmbeddings:
        return HuggingFaceEmbeddings(
            model_name=model_name,
            model_kwargs={"token": token or None},
            encode_kwargs={"normalize_embeddings": True},
        )

    def index(self, document: StoredDocument, conversation_id: str) -> int:
        texts: list[str] = []
        metadatas: list[dict[str, str | int]] = []
        for page in document.pages:
            if not page.text:
                continue
            chunks = self._splitter.split_text(page.text)
            for chunk_index, chunk in enumerate(chunks):
                texts.append(chunk)
                metadatas.append(
                    {
                        "conversation_id": conversation_id,
                        "document_id": document.document_id,
                        "filename": document.filename,
                        "page": page.page_number,
                        "chunk": chunk_index,
                    }
                )
        if texts:
            self._store.add_texts(
                texts=texts,
                metadatas=metadatas,
                ids=[str(uuid4()) for _ in texts],
            )
        return len(texts)

    def retrieve(self, query: str, conversation_id: str | None) -> RetrievalResult:
        if not conversation_id:
            return RetrievalResult("", [])
        matches = self._store.similarity_search_with_relevance_scores(
            query,
            k=self._settings.top_k,
            filter={"conversation_id": conversation_id},
        )
        if not matches:
            return RetrievalResult("", [])

        sources: list[dict[str, str | int]] = []
        context_parts: list[str] = []
        seen_sources: set[tuple[str, int]] = set()
        for document, score in matches:
            metadata = document.metadata
            context_parts.append(
                f"Source: {metadata['filename']} (page {metadata['page']})\n{document.page_content}"
            )
            source_key = (str(metadata["filename"]), int(metadata["page"]))
            if source_key not in seen_sources:
                sources.append(
                    {
                        "filename": source_key[0],
                        "page": source_key[1],
                        "score": round(float(score), 3),
                    }
                )
                seen_sources.add(source_key)
        return RetrievalResult("\n\n---\n\n".join(context_parts), sources)

    def delete_document(self, document_id: str, conversation_id: str) -> None:
        self._store.delete(
            where={
                "$and": [
                    {"document_id": document_id},
                    {"conversation_id": conversation_id},
                ]
            }
        )
