# Project Context for Coding Agents

## Project identity

This repository is a local-first, ChatGPT-style RAG application. It supports normal conversations and questions grounded in user-uploaded PDFs and images.

The product name is not fixed yet. Do not invent a public brand name without asking first.

## Product requirements

- User-facing UI text must be professional English.
- README and developer documentation must be English.
- UI must be simple, clean, responsive, and low-noise.
- Users can create and switch between multiple conversations.
- A conversation can contain ordinary questions and document-grounded questions.
- Users can upload PDFs and images.
- PDFs may contain selectable text or scanned pages.
- Images and scanned pages require OCR.
- Uploaded images and PDFs may also require direct Gemini visual analysis for figures, diagrams, and charts.
- Document answers should include source information where available.
- Data is local for the initial version.
- The application may be hosted later without introducing unnecessary infrastructure now.

## Confirmed technology decisions

- Python backend with FastAPI
- LangChain for the RAG orchestration layer
- Gemini API as the LLM provider
- Official `google-genai` SDK for Gemini integration
- Hugging Face embeddings using lightweight `BAAI/bge-small-en-v1.5`, selected for Mac CPU development and Render-compatible hosting
- PyMuPDF for PDF parsing
- Tesseract or PaddleOCR for OCR; choose based on implementation feasibility and document quality
- ChromaDB for a persistent local vector index
- Browser `localStorage` for lightweight chat state, conversation metadata, and preferences
- Browser IndexedDB for original uploaded document files and larger client-side data
- React + Vite + Tailwind CSS for the frontend
- Local filesystem for temporary backend processing artifacts and the local vector index

## Gemini integration rules

- Read the API key from `GEMINI_API_KEY`.
- Keep the key exclusively on the backend.
- Keep the model configurable through `GEMINI_MODEL`.
- Use streaming responses for the chat experience when supported by the selected SDK/API path.
- Send the original uploaded document attachments to Gemini when visual understanding is needed; OCR text alone is not sufficient for figures.
- Keep Gemini-specific code in a dedicated service; routes should not contain provider-specific request logic.
- Gemini may later be used for optional visual understanding, but the first document pipeline should remain reliable with PDF parsing plus OCR.

## Storage rules

The initial version intentionally does not use SQLite. Use browser `localStorage` for lightweight chat state and conversation metadata. Use IndexedDB for original PDF/image blobs; do not put PDFs or images into `localStorage`.

Browser storage is device-specific and can be cleared by the user. It must never contain `GEMINI_API_KEY` or any other secret.

The backend may use temporary local files and a local ChromaDB index while processing the active request/session. Uploaded files are not the permanent source of truth: the browser stores originals in IndexedDB, sends them to the backend for processing/visual analysis as needed, and the backend removes its temporary upload copy after indexing. Keep this storage behind a service boundary so it can later be replaced with durable storage if required.

Use local directories for binary and index data:

```text
storage/
├── uploads/
└── chroma/
```

Do not add PostgreSQL, Redis, S3, or another hosted service unless the user explicitly requests it.

Hosting caveat: browser storage remains on the user's device, while backend temporary files may disappear when a hosted instance restarts. If durable multi-device history or multiple backend replicas are required, propose a storage migration before implementing it.

## Expected RAG behavior

```text
Upload → validate → parse/OCR → clean → chunk → embed → index → retain document reference
Question → retrieve relevant chunks → attach original files → build grounded prompt → Gemini → stream answer
```

Every indexed chunk should preserve:

- conversation or document scope
- original filename
- page number when applicable
- source type
- chunk identifier

Retrieval must be scoped to the current conversation or its selected documents. Never leak context from another conversation.

## Documentation and communication rules

- Keep all product copy, errors, labels, buttons, and README content in English.
- Explain implementation decisions clearly in pull-request or handoff notes.
- Update `README.md` when setup, architecture, or supported features change.
- Update this file only when a durable project decision changes.
- Do not document secrets or put real API keys in tracked files.

## Agent workflow

Before changing code:

1. Read this file and `README.md`.
2. Inspect the existing repository and preserve unrelated user changes.
3. Prefer small, focused changes.
4. Add or update tests for behavior that can be tested locally.
5. Validate changed files and report any environment-dependent checks that could not run.

When a requirement conflicts with this document, the latest explicit user instruction wins. If the change affects storage, providers, privacy, or deployment assumptions, update this file after confirming the decision.

## Current implementation status

The local MVP is implemented:

- FastAPI app with health and Gemini chat endpoints
- Official `google-genai` service wrapper with streaming support
- React/Vite frontend with clean chat layout
- Tailwind CSS utility-based styling
- Browser `localStorage` conversation persistence
- Streaming assistant responses rendered as Markdown/GFM
- PDF/image upload with page extraction, OCR fallback, chunking, embeddings, and ChromaDB indexing
- Conversation-scoped retrieval with source filenames and page numbers
- Browser IndexedDB storage for original uploaded files
- Per-conversation document list and document removal
- Direct Gemini visual attachments for uploaded images and PDFs
- Backend syntax validation and frontend production build passing
- Render blueprint with separate backend and frontend services
- Configurable `FRONTEND_ORIGIN` and `VITE_API_BASE_URL` for hosted deployment

The local MVP and deployment baseline are complete. Remaining production milestones are durable hosted vector storage, authentication, rate limiting, and broader end-to-end/browser coverage.

