import asyncio
from io import BytesIO

from fastapi import UploadFile
from PIL import Image

from app.config import Settings
from app.services.document_service import DocumentService
from app.services.rag_service import RagService


def make_png() -> bytes:
    image = Image.new("RGB", (40, 40), "white")
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def test_image_without_ocr_text_is_still_stored_for_visual_analysis(tmp_path, monkeypatch):
    monkeypatch.setattr(DocumentService, "_try_ocr", staticmethod(lambda image: ""))
    service = DocumentService(Settings(upload_dir=str(tmp_path)))
    upload = UploadFile(file=BytesIO(make_png()), filename="figure.png")

    document = asyncio.run(service.store_and_extract(upload))

    assert document.filename == "figure.png"
    assert document.pages[0].text == ""
    assert document.path.exists()

    service.cleanup(document.path)
    assert not document.path.exists()


def test_text_cleanup_collapses_excess_whitespace():
    assert DocumentService._clean("one\n\n\n two\t three") == "one\n\n two three"


def test_rag_document_removal_scopes_to_conversation():
    class FakeStore:
        def __init__(self):
            self.where = None

        def delete(self, *, where):
            self.where = where

    service = object.__new__(RagService)
    store = FakeStore()
    service._store = store

    service.delete_document("document-1", "conversation-1")

    assert store.where == {
        "$and": [
            {"document_id": "document-1"},
            {"conversation_id": "conversation-1"},
        ]
    }
