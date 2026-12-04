# RAG Assistant

RAG Assistant is a local-first, ChatGPT-style knowledge workspace for normal conversations and questions about user-uploaded PDFs and images.

The application combines a React/Tailwind frontend, a FastAPI backend, Gemini for conversational and visual analysis, Hugging Face embeddings for semantic search, and ChromaDB for the local vector index.

## Product flow at a glance

```mermaid
flowchart LR
    U[User] --> FE[React frontend]
    FE -->|normal message or document upload| API[FastAPI backend]
    API --> PROC[Parse and OCR]
    PROC --> CHUNK[Clean and split text into chunks]
    CHUNK --> EMB[Hugging Face embeddings]
    EMB --> VDB[(Chroma vector index)]
    FE -->|question with conversation_id| API
    API --> RET[Conversation-scoped retrieval]
    RET --> PROMPT[Conversation history + retrieved context]
    PROMPT --> GEM[Gemini API]
    FE <-->|streamed tokens and sources| GEM
```

There are two separate paths after the frontend sends a request:

1. Document ingestion: validate the file, extract text, run OCR when needed, create chunks, generate embeddings, and store vectors.
2. Chat generation: retrieve relevant chunks for the current conversation, send the context and conversation history to Gemini, and stream the answer back to the frontend.

## System architecture

```text
┌─────────────────────────────────────────────────────────────────────┐
│ Browser                                                             │
│  React + Vite + Tailwind                                            │
│  ├── Conversation state and streaming Markdown renderer             │
│  ├── localStorage: conversations and messages                      │
│  └── IndexedDB: original PDF/image blobs                           │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ HTTP / multipart / Server-Sent Events
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│ FastAPI backend                                                     │
│  ├── DocumentService: validation, PDF parsing, OCR, cleanup         │
│  ├── RagService: chunking, embeddings, Chroma retrieval             │
│  └── GeminiService: Gemini requests and streaming                   │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ HTTPS
                               ▼
                       ┌────────────────┐
                       │ Gemini API     │
                       │ LLM + vision   │
                       └────────────────┘
```

The Gemini API key is used only by the backend. It is never sent to or stored in the browser.

## Document ingestion flow

The original file is first saved in the browser's IndexedDB. A temporary copy is then sent to the backend for processing. The backend does not become the permanent source of truth for the original file.

### PDF flow

```mermaid
flowchart TD
    A[PDF selected in browser] --> B[Save original PDF in IndexedDB]
    B --> C[Send temporary multipart copy to FastAPI]
    C --> D[Validate PDF and write temporary backend file]
    D --> E[Extract text page by page with PyMuPDF]
    E --> F{Does page contain usable text?}
    F -->|Yes| G[Clean extracted page text]
    F -->|No| H[Render page as image]
    H --> I[Tesseract OCR]
    I --> G
    G --> J[Split page text into overlapping chunks]
    J --> K[Generate BGE-small embeddings]
    K --> L[Store chunks and metadata in ChromaDB]
    L --> M[Delete backend temporary file]
    M --> N[Return document ID, page count, and chunk count]
```

### Image flow

```mermaid
flowchart TD
    A[Image selected in browser] --> B[Save original image in IndexedDB]
    B --> C[Send temporary multipart copy to FastAPI]
    C --> D[Open and validate image]
    D --> E[Tesseract OCR]
    E --> F{Readable text found?}
    F -->|Yes| G[Clean OCR text]
    F -->|No| H[Keep image as visual-only document]
    G --> I[Split OCR text into chunks]
    I --> J[Generate embeddings]
    J --> K[Store searchable chunks in ChromaDB]
    H --> L[Store document reference with zero text chunks]
    K --> M[Delete backend temporary file]
    L --> M
    M --> N[Return document result to frontend]
```

For each text chunk, the index preserves `conversation_id`, `document_id`, filename, page number, and chunk number. An image with no OCR-readable text is still accepted for visual Gemini analysis, so figures, diagrams, and charts are not discarded.

### Ingestion behavior

- Selectable-text PDFs are parsed directly before OCR is considered.
- Scanned PDF pages are rendered and sent through OCR when extracted text is empty.
- Images are always eligible for OCR.
- Images with no OCR-readable text remain available as visual attachments.
- Backend upload files are temporary and are deleted after indexing.
- Original files remain in browser IndexedDB.
- ChromaDB stores searchable text chunks and metadata, not original binary files.

## Chat and RAG flow

```mermaid
sequenceDiagram
    participant User
    participant Browser
    participant API as FastAPI
    participant Chroma
    participant Gemini

    User->>Browser: Ask a question
    Browser->>Browser: Read conversation and local document blobs
    Browser->>API: POST /api/chat/stream
    API->>Chroma: Similarity search using conversation_id
    Chroma-->>API: Relevant chunks and source metadata
    API->>Gemini: History + retrieved context + visual attachments
    loop Streaming response
        Gemini-->>API: Token
        API-->>Browser: SSE data event
    end
    API-->>Browser: Source event and DONE event
    Browser->>Browser: Render Markdown and persist conversation
```

The request can be:

- A normal question with no document context.
- A question grounded in indexed text retrieved for the current conversation.
- A visual question where the original PDF or image is attached to Gemini alongside OCR/text context.

The backend returns source filenames and page numbers when retrieval produces matching chunks. If no relevant indexed text is found, Gemini may answer normally; the UI must not claim that such an answer came from a document.

## Storage model

```text
Browser localStorage  → conversation IDs, titles, messages, document references
Browser IndexedDB      → original uploaded PDF/image blobs
Backend temporary disk → temporary upload copies during processing
Chroma directory       → embedded text chunks and metadata
```

SQLite is intentionally not used. `localStorage` is suitable for lightweight metadata, while IndexedDB is required for binary files because `localStorage` is string-only and has a small quota.

Trade-offs:

- Browser data is specific to one browser and device.
- Clearing browser data can remove conversations and uploaded originals.
- A hosted instance may lose its local Chroma index after restart or redeploy.
- Multi-device history and durable hosted files require a later storage migration.

## Technology stack

### Frontend

- React 19 and TypeScript
- Vite
- Tailwind CSS v4
- `react-markdown` and `remark-gfm`
- Lucide icons
- `localStorage` and IndexedDB

### Backend

- Python and FastAPI
- LangChain text splitters and Chroma integration
- Official `google-genai` SDK
- Gemini for conversational generation and visual analysis
- PyMuPDF for PDF parsing
- Tesseract through `pytesseract` for OCR
- `sentence-transformers` through `langchain-huggingface`
- `BAAI/bge-small-en-v1.5` embeddings
- ChromaDB

## Environment configuration

Copy the template:

```bash
cp .env.example .env
```

Required values:

```env
GEMINI_API_KEY=your_gemini_api_key
HF_TOKEN=your_huggingface_token
```

Important settings:

```env
GEMINI_MODEL=gemini-3.5-flash-lite
HF_EMBEDDING_MODEL=BAAI/bge-small-en-v1.5
FRONTEND_ORIGIN=http://localhost:5173
UPLOAD_DIR=./storage/uploads
CHROMA_DIR=./storage/chroma
CHUNK_SIZE=1000
CHUNK_OVERLAP=150
TOP_K=5
```

Never commit `.env`, API keys, or Hugging Face tokens.

## Run locally

### Backend

From the repository root:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
python -m uvicorn app.main:app --app-dir backend --reload --port 8000
```

On macOS, install the Tesseract executable for scanned PDFs and image OCR:

```bash
brew install tesseract
```

### Frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` requests to `http://127.0.0.1:8000`. For a separately hosted frontend, set `VITE_API_BASE_URL` to the public backend URL before building.

## API surface

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Backend health and Gemini configuration status |
| `POST` | `/api/chat` | Non-streaming chat request |
| `POST` | `/api/chat/stream` | Streaming chat using Server-Sent Events |
| `POST` | `/api/documents/upload` | Parse, OCR, chunk, embed, and index a PDF/image |
| `DELETE` | `/api/documents/{document_id}` | Remove conversation-scoped document chunks from Chroma |

The API routes are implemented in [`backend/app/main.py`](./backend/app/main.py), and request/response models are in [`backend/app/schemas.py`](./backend/app/schemas.py).

## Render deployment

The repository contains [`render.yaml`](./render.yaml), which defines two separate Render services from the same repository:

```text
GitHub repository
├── Render Web Service: rag-assistant-api
│   ├── installs backend/requirements.txt
│   ├── runs FastAPI with Uvicorn
│   └── exposes /api/*
│
└── Render Static Site: rag-assistant-frontend
    ├── runs npm install && npm run build
    └── publishes frontend/dist
```

Render does not merge the folders into one application. The blueprint tells Render to build and run the backend and frontend independently, then the frontend calls the backend over HTTPS.

### Exact Render commands

If Render asks for manual service settings, use these values.

Backend web service:

```text
Root Directory:    .
Runtime:           Python
Build Command:     python -m pip install -r backend/requirements.txt
Start Command:     python -m uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port $PORT
Health Check Path: /api/health
```

The free native Python service does not install system packages. `pytesseract` remains in the dependency list, but the Tesseract executable is optional at runtime. Selectable-text PDFs, normal chat, embeddings, retrieval, and Gemini visual attachments work without it. Scanned PDFs and image OCR require a runtime with Tesseract installed; otherwise those files are retained for visual analysis but produce zero searchable OCR chunks.

Frontend static site:

```text
Root Directory:    .
    Build Command:     cd frontend && npm install && npm run build
Publish Directory:  frontend/dist
```

The frontend is a Static Site, so it has no start command. Render serves the generated `frontend/dist` files automatically. The backend is the only service that needs a start command.

### Render environment variables

Set these on the backend service:

```env
GEMINI_API_KEY=...
HF_TOKEN=...
FRONTEND_ORIGIN=https://your-frontend.onrender.com
```

Set this on the frontend static site before its build:

```env
VITE_API_BASE_URL=https://your-backend.onrender.com
```

Deployment sequence:

1. Push the repository to GitHub.
2. In Render, choose **New → Blueprint** and select the repository.
3. Render reads [`render.yaml`](./render.yaml) and creates the backend and frontend services.
4. Add secret environment variables in the Render dashboard.
5. Deploy the backend and copy its public URL.
6. Set `VITE_API_BASE_URL` on the frontend to that backend URL and redeploy the frontend.
7. Set `FRONTEND_ORIGIN` on the backend to the final frontend URL and redeploy the backend.
8. Verify `/api/health`, normal chat, PDF upload, and image upload from the frontend URL.

### Render limitations for this MVP

- The free/ephemeral filesystem is not durable storage.
- Chroma indexes may disappear after a restart or redeploy.
- Temporary uploaded files are intentionally deleted after processing.
- Native free Render does not include the Tesseract executable, so scanned-document OCR is unavailable there unless the backend moves to Docker or another runtime with system packages.
- Free services may sleep when inactive, so the first request can be slow.

For production, add durable storage for uploaded files and the vector index before enabling multi-user accounts or multiple backend replicas.

## Testing and validation

Backend tests:

```bash
pytest backend/tests -q
```

Frontend production build:

```bash
cd frontend
npm run build
```

Current validation covers document cleanup, visual-only image acceptance, conversation-scoped vector deletion, TypeScript compilation, and the production Vite build.

## Project structure

```text
.
├── backend/
│   ├── app/
│   │   ├── main.py                    # FastAPI routes and SSE stream
│   │   ├── config.py                  # Environment-backed settings
│   │   ├── schemas.py                 # API models
│   │   └── services/
│   │       ├── document_service.py    # PDF parsing, image handling, OCR
│   │       ├── gemini_service.py      # Gemini SDK wrapper
│   │       └── rag_service.py         # Chunking, embeddings, Chroma retrieval
│   ├── requirements.txt
│   └── tests/
├── frontend/
│   ├── src/
│   │   ├── App.tsx                    # Workspace UI and chat behavior
│   │   ├── documentStore.ts           # IndexedDB document persistence
│   │   └── styles.css                 # Tailwind theme and Markdown styling
│   └── package.json
├── storage/
│   ├── uploads/                       # Temporary local processing files
│   └── chroma/                        # Local vector index
├── .env.example
├── CONTEXT.md                          # Instructions for future coding agents
├── render.yaml                         # Render backend/frontend services
└── README.md
```

## Current status and next production work

The local-first MVP and Render deployment baseline are complete. Remaining production work is intentionally outside the first local build:

- Durable hosted vector storage and object storage
- Authentication and per-user authorization
- Rate limiting and request quotas
- Browser end-to-end tests
- Better OCR packaging for the chosen hosting runtime
- Observability, structured logs, and error tracking

Until those are added, treat the hosted deployment as a demo or personal-use deployment rather than a multi-user production system.
