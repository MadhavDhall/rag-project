from dataclasses import dataclass
from pathlib import Path
import re
from uuid import uuid4

import pymupdf
from fastapi import UploadFile
from PIL import Image
import pytesseract

from app.config import Settings


@dataclass
class ExtractedPage:
    text: str
    page_number: int
    ocr_used: bool


@dataclass
class StoredDocument:
    document_id: str
    filename: str
    pages: list[ExtractedPage]
    path: Path


class DocumentProcessingError(RuntimeError):
    """Raised when a document cannot be stored or extracted."""


class DocumentService:
    ALLOWED_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp"}

    def __init__(self, settings: Settings) -> None:
        self._upload_dir = Path(settings.upload_dir)
        self._upload_dir.mkdir(parents=True, exist_ok=True)

    async def store_and_extract(self, upload: UploadFile) -> StoredDocument:
        filename = Path(upload.filename or "upload").name
        extension = Path(filename).suffix.lower()
        if extension not in self.ALLOWED_EXTENSIONS:
            raise DocumentProcessingError("Only PDF and image files are supported.")

        document_id = str(uuid4())
        target = self._upload_dir / f"{document_id}{extension}"
        contents = await upload.read()
        if not contents:
            raise DocumentProcessingError("The uploaded file is empty.")
        target.write_bytes(contents)

        try:
            pages = self._extract_pdf(target) if extension == ".pdf" else [self._extract_image(target)]
        except Exception as error:
            target.unlink(missing_ok=True)
            raise DocumentProcessingError(f"Could not process {filename}: {error}") from error

        if not any(page.text.strip() for page in pages) and extension == ".pdf":
            raise DocumentProcessingError(
                "No readable text was found. Check that the file contains text or install Tesseract OCR."
            )
        return StoredDocument(document_id, filename, pages, target)

    @staticmethod
    def cleanup(path: Path) -> None:
        path.unlink(missing_ok=True)

    def _extract_pdf(self, path: Path) -> list[ExtractedPage]:
        pages: list[ExtractedPage] = []
        with pymupdf.open(path) as document:
            for index, page in enumerate(document):
                text = page.get_text("text").strip()
                ocr_used = False
                # Use OCR only when the page has no extractable text. A short
                # text page is still a valid text PDF and should not require
                # the optional Tesseract system dependency.
                if not text:
                    pixmap = page.get_pixmap(matrix=pymupdf.Matrix(1.5, 1.5), alpha=False)
                    image = Image.frombytes("RGB", [pixmap.width, pixmap.height], pixmap.samples)
                    text = self._try_ocr(image)
                    ocr_used = bool(text)
                pages.append(ExtractedPage(self._clean(text), index + 1, ocr_used))
        return pages

    def _extract_image(self, path: Path) -> ExtractedPage:
        text = self._try_ocr(Image.open(path))
        return ExtractedPage(self._clean(text), 1, bool(text))

    @staticmethod
    def _try_ocr(image: Image.Image) -> str:
        try:
            return pytesseract.image_to_string(image).strip()
        except pytesseract.TesseractNotFoundError:
            return ""

    @staticmethod
    def _clean(text: str) -> str:
        return re.sub(r"\n{3,}", "\n\n", re.sub(r"[ \t]+", " ", text)).strip()
