# Project Context for Coding Agents

Read this file before changing code. It is the durable handoff document for agents working without the previous chat history. Also read [`README.md`](./README.md) for architecture diagrams, setup, and deployment details.

## 1. Product identity and goal

This repository contains **RAG Assistant**, a local-first ChatGPT-style knowledge workspace. Users can:

- Have normal conversations with Gemini.
- Create, switch between, and delete multiple conversations.
- Upload PDFs and images.
- Ask questions about uploaded documents.
- Use OCR text and direct visual analysis for figures, diagrams, charts, and layouts.
- See source filenames and page numbers when text retrieval returns sources.

The product should feel like a professional knowledge/research workspace, not an AI-themed dashboard.

All user-facing text, errors, buttons, labels, README content, and developer documentation must remain professional English.

## 2. Non-negotiable product decisions

- Do not introduce SQLite for the initial version.
- Do not expose `GEMINI_API_KEY`, `HF_TOKEN`, or any other secret to the browser.
- Keep original uploaded files in browser IndexedDB.
- Use browser `localStorage` only for lightweight conversation metadata and messages.
- Backend upload copies are temporary processing artifacts and must be cleaned up.
- Keep the frontend and backend API contract stable unless the user explicitly approves a breaking change.
- Preserve normal chat, document-grounded chat, PDF uploads, image uploads, OCR, visual attachments, streaming, source display, conversation history, document removal, and timeout/error handling.
- If a requirement conflicts with this document, the latest explicit user instruction wins.

## 3. Current technology stack

### Frontend

- React 19
- TypeScript
- Vite
- Tailwind CSS v4
- `react-markdown` with `remark-gfm`
- Lucide icons
- `localStorage` for conversation state
- IndexedDB for original PDF/image blobs

### Backend

- Python
- FastAPI
- LangChain text splitters and Chroma integration
- Official `google-genai` SDK
- Gemini for LLM responses and visual analysis
- PyMuPDF for PDF parsing
- Tesseract via `pytesseract` for OCR
- `sentence-transformers` through `langchain-huggingface`
- `BAAI/bge-small-en-v1.5` for lightweight embeddings
- ChromaDB for the local vector index

The actual OCR implementation is Tesseract. `pytesseract` is only the Python wrapper; the Tesseract executable must also exist on the machine/runtime.

## 4. Repository map

```text
backend/app/main.py                    FastAPI app, routes, SSE stream, CORS
backend/app/config.py                  Environment-backed Settings
backend/app/schemas.py                 Chat/document request and response models
backend/app/services/document_service.py
                                       PDF parsing, image validation, OCR, cleanup
backend/app/services/gemini_service.py Gemini SDK wrapper and streaming
backend/app/services/rag_service.py    Chunking, Hugging Face embeddings, Chroma
backend/tests/test_document_service.py Focused backend behavior tests
backend/requirements.txt               Python dependencies

frontend/src/App.tsx                   Main UI, conversations, uploads, chat stream
frontend/src/documentStore.ts          IndexedDB document persistence
frontend/src/styles.css                Tailwind theme and editorial Markdown styles
frontend/package.json                  Frontend scripts and dependencies
frontend/vite.config.ts                Vite, Tailwind, and local /api proxy

.env.example                            Configuration template
README.md                               Full architecture and deployment guide
render.yaml                             Separate Render backend and frontend services
```

## 5. End-to-end document flow

### PDF

```text
Frontend file picker
  → save original PDF in IndexedDB
  → POST multipart file to /api/documents/upload
  → backend validates and writes a temporary file
  → PyMuPDF extracts text page by page
  → empty pages are rendered and sent through Tesseract OCR
  → text is cleaned and split into overlapping chunks
  → BGE-small generates embeddings
  → Chroma stores chunks plus conversation/document/page metadata
  → temporary backend file is deleted
  → document ID and chunk count return to frontend
```

### Image

```text
Frontend file picker
  → save original image in IndexedDB
  → POST multipart file to /api/documents/upload
  → backend validates image and runs Tesseract OCR
  → OCR text, if any, is cleaned, chunked, embedded, and indexed
  → if OCR finds no text, the image is still accepted as visual-only
  → temporary backend file is deleted
  → original image is later attached to Gemini for visual questions
```

Never remove visual-only image support just because its searchable chunk count is zero. Figures and diagrams may have no OCR text but are still valuable to Gemini's vision capability.

## 6. Current RAG behavior

```text
Question from frontend
  → include conversation history and conversation_id
  → backend retrieves top-k Chroma matches filtered by conversation_id
  → backend builds context with filename/page metadata
  → backend sends history + context + optional original PDF/image attachments to Gemini
  → backend streams SSE token events
  → backend sends sources event when available
  → frontend renders Markdown and persists the message locally
```

Important current behavior:

- Chroma retrieval is scoped by `conversation_id`.
- `document_ids` is included in the frontend chat payload schema for future narrowing, but the current backend retrieval implementation does not filter by it yet.
- Do not claim that retrieval is selected-document-scoped until `RagService.retrieve()` and its callers actually implement that filter.
- Source metadata contains filename and page where page information exists.
- If no relevant chunks are retrieved, Gemini may answer as a normal assistant.
- The UI must not falsely claim that an answer came from a document when no source context was retrieved.
- The frontend sends original locally stored files with chat requests when visual analysis is needed.

## 7. API contract

Current routes in [`backend/app/main.py`](./backend/app/main.py):

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health status and Gemini configuration flag |
| `POST` | `/api/chat` | Non-streaming chat |
| `POST` | `/api/chat/stream` | Multipart chat request with SSE response |
| `POST` | `/api/documents/upload` | Multipart PDF/image ingestion and indexing |
| `DELETE` | `/api/documents/{document_id}` | Delete chunks for document + conversation |

The stream endpoint emits:

```text
data: {"token": "..."}
data: {"sources": [...]}
data: [DONE]
```

Errors are emitted as an SSE `error` event with JSON data. Keep this format stable when changing frontend or backend behavior.

The chat form contains:

- `request`: JSON-encoded `ChatRequest`
- `files`: optional PDF/image attachments

## 8. Storage and privacy rules

```text
Browser localStorage
  conversation IDs, titles, messages, document references

Browser IndexedDB
  original uploaded PDF/image blobs

Backend temporary filesystem
  request-time processing files only

Backend Chroma directory
  text embeddings, chunks, and metadata
```

Browser data is device-specific and may be cleared by the user. Hosted backend local files and Chroma data may disappear after a Render restart/redeploy because the current deployment does not configure durable storage.

Do not add PostgreSQL, Redis, S3, a hosted vector database, or another infrastructure dependency unless the user explicitly approves a storage/deployment change. If multi-user or multi-device persistence is requested, first propose a migration covering authentication, authorization, object storage, vector storage, and data isolation.

## 9. Configuration

The root `.env` is loaded by Pydantic Settings. Use [`.env.example`](./.env.example) as the template:

```env
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-3.5-flash-lite
HF_TOKEN=...
HF_EMBEDDING_MODEL=BAAI/bge-small-en-v1.5
FRONTEND_ORIGIN=http://localhost:5173
UPLOAD_DIR=./storage/uploads
CHROMA_DIR=./storage/chroma
CHUNK_SIZE=1000
CHUNK_OVERLAP=150
TOP_K=5
```

For a hosted frontend, `VITE_API_BASE_URL` is a frontend build-time variable. It is not a backend secret and is used by [`frontend/src/App.tsx`](./frontend/src/App.tsx) to prefix `/api` calls.

## 10. Local development commands

From the repository root:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
python -m uvicorn app.main:app --app-dir backend --reload --port 8000
```

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` to `http://127.0.0.1:8000` when `VITE_API_BASE_URL` is empty.

For local OCR on macOS:

```bash
brew install tesseract
```

## 11. Tests and validation

Run backend tests with the project interpreter:

```bash
"$PWD/.venv/bin/python" -m pytest backend/tests -q
```

Build the frontend:

```bash
cd frontend
npm run build
```

Known current validation:

- Backend focused tests pass.
- TypeScript compilation and Vite production build pass.
- Tests cover text cleanup, visual-only image acceptance, temporary-file cleanup, and conversation-scoped document deletion.
- Browser end-to-end coverage is not implemented yet.

## 12. Render deployment

[`render.yaml`](./render.yaml) defines two services from the same repository:

1. `rag-assistant-api`: Python web service running FastAPI/Uvicorn.
2. `rag-assistant-frontend`: static site built from `frontend/` and published from `frontend/dist`.

The services are separate. Render uses the same repository but runs each service's own build command and output directory.

Exact Render commands:

```text
Backend runtime:  Python
Backend build:    python -m pip install -r backend/requirements.txt
Backend start:    python -m uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port $PORT
Backend health:   /api/health
Frontend build:   cd frontend && npm install && npm run build
Frontend publish: frontend/dist
```

The frontend is a Static Site and does not need a start command. The backend uses Render's native Python runtime so it can stay on the free plan. Do not add `apt-get` to the Python build command: Render's native build filesystem is read-only. Tesseract OCR is therefore optional on this deployment; scanned documents without extractable text remain available for Gemini visual analysis but have no searchable OCR chunks.

Backend Render variables:

```env
GEMINI_API_KEY=...
HF_TOKEN=...
FRONTEND_ORIGIN=https://your-frontend.onrender.com
```

Frontend Render variable:

```env
VITE_API_BASE_URL=https://your-backend.onrender.com
```

Deploy backend first, set the frontend API URL, deploy the frontend, then set the final frontend URL in backend `FRONTEND_ORIGIN` and redeploy the backend. Verify health, normal chat, PDF upload, and image upload.

Render caveats:

- The current filesystem and Chroma directory are not durable.
- Native free Render does not include the Tesseract executable; use Docker or another system-package-capable runtime when searchable OCR for scanned documents is required.
- Free services can sleep and make the first request slow.
- Treat the hosted version as demo/personal-use until durable storage and authentication exist.

## 13. UI direction

The current UI is an Editorial / Paper & Forest workspace:

- Warm paper background and muted sidebar.
- Deep forest primary color.
- Clean fixed desktop sidebar and mobile drawer.
- Professional English copy.
- User messages use a restrained forest treatment.
- Assistant messages use an editorial Markdown layout.
- Avoid purple/blue gradients, neon colors, glassmorphism, excessive shadows, and decorative AI graphics.

When changing the UI, preserve the current functionality and keep responsive behavior working at laptop and mobile widths.

## 14. Agent workflow

Before changing code:

1. Read this file and [`README.md`](./README.md).
2. Inspect the relevant frontend/backend files and current API behavior.
3. Check for unrelated user changes and preserve them.
4. Prefer small, focused patches.
5. Add or update tests for behavior that can be tested locally.
6. Run the focused backend tests and frontend build after changes.
7. Update [`README.md`](./README.md) when architecture, setup, supported behavior, or deployment changes.
8. Update this file only when a durable product or engineering decision changes.

Do not silently change provider, storage model, API contract, model choice, or deployment topology. Explain the trade-off and update documentation when such a change is approved.

## 15. Current status and approved next work

Implemented:

- FastAPI health, chat, streaming, upload, and delete endpoints.
- Gemini service wrapper using the official `google-genai` SDK.
- React/Vite/Tailwind chat workspace with responsive mobile drawer.
- Multiple conversations, deletion, blank-conversation reuse, and local persistence.
- PDF parsing, image handling, Tesseract OCR fallback, chunking, embeddings, Chroma indexing, and retrieval.
- Original browser IndexedDB files and Gemini visual attachments.
- Markdown/GFM rendering, source references, upload status, timeout/error handling.
- Configurable CORS and hosted API base URL.
- Render blueprint for separate frontend/backend services.

Remaining production work:

- Durable hosted uploads and vector storage.
- Authentication and per-user authorization.
- Rate limiting and quotas.
- Browser end-to-end tests.
- Reliable Tesseract packaging in the selected hosting runtime.
- Observability and structured error reporting.
