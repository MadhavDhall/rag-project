# RAG Chat Assistant

A professional, ChatGPT-style retrieval-augmented chat application for asking questions about uploaded PDFs and images as well as having normal conversations.

The application is designed to run locally first, with a simple path to deployment later. User-facing copy and documentation are written in English.

## Planned capabilities

- Multiple independent conversations
- Normal chat with Gemini
- PDF upload and text extraction
- Scanned PDF and image OCR
- Visual analysis of uploaded images and PDFs, including figures and diagrams
- Semantic search over uploaded content
- Answers grounded in retrieved document context
- Source references with filenames and page numbers
- Local persistence for chats, messages, documents, and vector indexes
- Clean, minimal, responsive chat interface
- Streaming assistant responses with Markdown rendering

## Architecture

```text
React frontend
       |
       v
FastAPI backend
       |
       +-- Gemini API: conversational LLM and optional visual understanding
       +-- PyMuPDF: PDF text extraction
       +-- OCR: scanned PDFs and images
       +-- Hugging Face embeddings: semantic indexing
       +-- ChromaDB: persistent local vector search during backend sessions
       +-- Browser localStorage: lightweight chat state and conversation metadata
       +-- Browser IndexedDB: original uploaded files and larger client-side data
       +-- Local filesystem: temporary backend processing artifacts only
```

## Browser storage strategy

The first version will not use SQLite. Lightweight chat state and conversation metadata are stored in the browser using `localStorage`. Original uploaded-file blobs are stored in browser `IndexedDB`, because `localStorage` is string-only and has a small browser quota.

This keeps the initial application simple and avoids a database server. The trade-offs are:

- Data stays on the current browser and device only.
- Clearing browser data can remove local chats and cached files.
- Data is not automatically available on another device or browser.
- Browser storage is not a secure place for API keys.
- The backend still needs temporary request storage while parsing, OCR, embedding, and retrieving document content.

The Gemini API key will remain server-side. Uploaded files are sent to the backend only when they need to be parsed, indexed, or analysed by Gemini. The backend uses a temporary processing copy and removes it after indexing; the browser remains the source of truth for original documents. Chroma stores searchable embeddings and metadata, not the original files. If durable multi-device history is needed later, a server database and object storage can be added behind the same API.

## Technology choices

- Backend: Python, FastAPI, LangChain
- LLM: Gemini API through the official `google-genai` SDK
- Default LLM: configurable through `GEMINI_MODEL`
- Embeddings: Hugging Face `BAAI/bge-small-en-v1.5` for lightweight local and Render-compatible CPU inference
- PDF parsing: PyMuPDF
- OCR: Tesseract or PaddleOCR, selected during implementation
- Vector store: ChromaDB
- Browser persistence: localStorage for conversation metadata and IndexedDB for original document files
- Frontend: React, Vite, and Tailwind CSS

The Gemini API key must remain on the backend. It must never be exposed to the browser.

## Configuration

Copy `.env.example` to `.env` and provide the required credentials:

```bash
cp .env.example .env
```

At minimum:

```env
GEMINI_API_KEY=your_gemini_api_key
HF_TOKEN=your_huggingface_token
```

## Run locally

Start the backend:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cd ..
python -m uvicorn app.main:app --app-dir backend --reload --port 8000
```

If the shell has multiple Python environments active, use the project interpreter explicitly:

```bash
./.venv/bin/python -m uvicorn app.main:app --app-dir backend --reload --port 8000
```

In a second terminal, start the frontend:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. The Gemini chat endpoint requires `GEMINI_API_KEY` in the project `.env` file.

For scanned PDFs and image OCR on macOS, install the Tesseract command-line tool once:

```bash
brew install tesseract
```

## Deployment outline

The repository includes a [`render.yaml`](./render.yaml) blueprint for a separate Render backend service and frontend static site.

Before deploying:

1. Set `GEMINI_API_KEY` and `HF_TOKEN` as secret environment variables on the backend service.
2. Set `FRONTEND_ORIGIN` on the backend to the deployed frontend URL.
3. Set `VITE_API_BASE_URL` on the frontend to the deployed backend URL, then trigger a new frontend build.
4. Install Tesseract in the backend runtime if OCR for scanned PDFs and images is required.

The current Chroma index and temporary upload directory use the instance filesystem. On hosted platforms with ephemeral disks, indexed documents can be lost after a restart or redeploy. This is acceptable for the local-first MVP; durable hosted usage requires a persistent disk or managed vector storage before production rollout.

## RAG flow

1. A user uploads a PDF or image; the original file is saved in browser IndexedDB.
2. The backend receives a temporary processing copy and validates it.
3. Text is extracted from the PDF; OCR is used when text is unavailable or an image is uploaded.
4. Extracted content is cleaned, split into chunks, and tagged with source metadata.
5. Lightweight Hugging Face embeddings are generated and stored in ChromaDB.
6. A user asks a question in a conversation.
7. Relevant chunks are retrieved for that conversation.
8. The backend sends Gemini the conversation history, retrieved context, and the original uploaded image/PDF attachments when visual analysis is needed.
9. Gemini returns a streamed answer grounded in text context and visual content.
10. The answer and source references are returned to the UI.

The document upload endpoint supports PDF and common image formats. Text is extracted page-by-page, with Tesseract OCR used as a fallback for scanned pages and images. Chunks are embedded with the configured Hugging Face model and stored in ChromaDB with conversation and page metadata. If an image has no OCR-readable text, it is still accepted and sent to Gemini as a visual attachment, so figures, diagrams, and charts can be analysed.

If no relevant document context is found, Gemini may answer as a normal assistant. The UI should make it clear when an answer is based on uploaded sources.

## Development principles

- Keep user-facing text in professional English.
- Keep the UI simple, clean, and low-noise.
- Keep secrets in environment variables.
- Keep provider-specific code behind service interfaces.
- Preserve source metadata through the entire ingestion and retrieval pipeline.
- Do not silently claim that an answer came from a document when no relevant context was retrieved.
- Prefer small, testable services over a large monolithic route handler.
- Do not introduce SQLite, a hosted database, or external file storage until multi-device persistence or deployment scale requires it.

## Project status

The local MVP is implemented: FastAPI health/chat endpoints, Gemini streaming, React/Tailwind chat UI, multiple browser-local conversations, IndexedDB document storage, PDF/image ingestion, OCR fallback, lightweight Hugging Face embeddings, ChromaDB retrieval, visual Gemini attachments, source references, document removal, and timeout/error handling.

The local MVP and deployment baseline are complete. Remaining production upgrades are durable hosted vector storage, authentication, rate limiting, and broader end-to-end/browser test coverage.

