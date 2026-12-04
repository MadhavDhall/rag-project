import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import { BookOpen, FileText, Menu, Plus, Send, Trash2, Upload, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { deleteDocument, getDocuments, saveDocument } from "./documentStore";

type Role = "user" | "assistant";

type Message = {
  id: string;
  role: Role;
  content: string;
  sources?: Source[];
};

type Source = {
  filename: string;
  page: number;
  score?: number;
};

type DocumentReference = {
  documentId: string;
  filename: string;
};

type Conversation = {
  id: string;
  title: string;
  messages: Message[];
  documents?: DocumentReference[];
};

type ApiErrorDetail = string | Array<{ loc?: Array<string | number>; msg?: string }>;

type ApiPayload = {
  detail?: ApiErrorDetail;
};

const STORAGE_KEY = "rag-chat-conversations";
const CHAT_TIMEOUT_MS = 60_000;
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const newConversation = (): Conversation => ({
  id: crypto.randomUUID(),
  title: "New conversation",
  messages: [],
});

const initialConversation = newConversation();

function formatApiDetail(detail: ApiErrorDetail | undefined, fallback: string): string {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    return detail
      .map((item) => {
        const location = item.loc?.join(".");
        return location ? `${location}: ${item.msg ?? "Invalid value"}` : item.msg ?? "Invalid value";
      })
      .join("; ");
  }
  return fallback;
}

function loadConversations(): Conversation[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? (JSON.parse(stored) as Conversation[]) : [initialConversation];
  } catch {
    return [initialConversation];
  }
}

export default function App() {
  const [conversations, setConversations] = useState(loadConversations);
  const [activeId, setActiveId] = useState(conversations[0].id);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState("");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeId) ?? conversations[0],
    [activeId, conversations],
  );

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
  }, [conversations]);

  const updateActive = (update: (conversation: Conversation) => Conversation) => {
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === activeConversation.id ? update(conversation) : conversation,
      ),
    );
  };

  const startConversation = () => {
    setMobileSidebarOpen(false);
    const existingEmptyConversation = conversations.find((conversation) => conversation.messages.length === 0);
    if (existingEmptyConversation) {
      setActiveId(existingEmptyConversation.id);
      setInput("");
      setSelectedFile(null);
      setUploadStatus("");
      return;
    }
    const conversation = newConversation();
    setConversations((current) => [conversation, ...current]);
    setActiveId(conversation.id);
    setInput("");
    setSelectedFile(null);
    setUploadStatus("");
  };

  const openConversation = (conversationId: string) => {
    setActiveId(conversationId);
    setMobileSidebarOpen(false);
  };

  const deleteConversation = async (conversationId: string) => {
    const conversation = conversations.find((item) => item.id === conversationId);
    if (!conversation) return;

    await Promise.allSettled(
      (conversation.documents ?? []).map(async (document) => {
        await deleteDocument(document.documentId);
        const params = new URLSearchParams({ conversation_id: conversationId });
        await fetch(apiUrl(`/api/documents/${encodeURIComponent(document.documentId)}?${params}`), { method: "DELETE" });
      }),
    );

    const remaining = conversations.filter((item) => item.id !== conversationId);
    const nextConversations = remaining.length > 0 ? remaining : [newConversation()];
    setConversations(nextConversations);
    if (activeId === conversationId) {
      setActiveId(nextConversations[0].id);
      setInput("");
      setSelectedFile(null);
      setUploadStatus("");
    }
  };

  const removeDocument = async (documentId: string) => {
    try {
      const params = new URLSearchParams({ conversation_id: activeConversation.id });
        const response = await fetch(apiUrl(`/api/documents/${encodeURIComponent(documentId)}?${params}`), { method: "DELETE" });
      const contentType = response.headers.get("content-type") ?? "";
      const payload = contentType.includes("application/json")
        ? (await response.json() as ApiPayload)
        : { detail: await response.text() };
      if (!response.ok) throw new Error(formatApiDetail(payload.detail, "Document removal failed."));
      await deleteDocument(documentId);
      updateActive((conversation) => ({
        ...conversation,
        documents: (conversation.documents ?? []).filter((document) => document.documentId !== documentId),
      }));
      setUploadStatus("Document removed.");
    } catch (error) {
      setUploadStatus(error instanceof Error ? error.message : "Document removal failed.");
    }
  };

  const handleFileSelect = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    setIsUploading(true);
    setUploadStatus("Processing document...");
    try {
      const formData = new FormData();
      formData.append("conversation_id", activeConversation.id);
      formData.append("file", file);
      const response = await fetch(apiUrl("/api/documents/upload"), { method: "POST", body: formData });
      const contentType = response.headers.get("content-type") ?? "";
      const payload = contentType.includes("application/json")
        ? (await response.json() as { document_id?: string; filename?: string; chunks?: number; pages?: number; ocr_used?: boolean } & ApiPayload)
        : { detail: await response.text() };
      if (!response.ok) throw new Error(formatApiDetail(payload.detail, "Document processing failed."));
      const documentId = payload.document_id;
      const filename = payload.filename;
      if (documentId && filename) {
        await saveDocument(documentId, file);
        updateActive((conversation) => ({
          ...conversation,
          documents: [
            ...(conversation.documents ?? []).filter((document) => document.documentId !== documentId),
            { documentId, filename },
          ],
        }));
      }
      setUploadStatus(`${payload.filename} ready · ${payload.chunks ?? 0} searchable chunks${payload.ocr_used ? " · OCR used" : " · visual analysis available"}`);
    } catch (error) {
      setUploadStatus(error instanceof Error ? error.message : "Document processing failed.");
    } finally {
      setIsUploading(false);
    }
  };

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    const content = input.trim();
    if (!content || isSending) return;

    const userMessage: Message = { id: crypto.randomUUID(), role: "user", content };
    const nextMessages = [...activeConversation.messages, userMessage];
    const assistantId = crypto.randomUUID();
    updateActive((conversation) => ({
      ...conversation,
      title: conversation.messages.length === 0 ? content.slice(0, 34) : conversation.title,
      messages: [...nextMessages, { id: assistantId, role: "assistant", content: "" }],
    }));
    setInput("");
    setIsSending(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
    const apiMessages = nextMessages
      .filter((message) => typeof message.content === "string" && message.content.trim().length > 0)
      .map(({ role, content: messageContent }) => ({ role, content: messageContent.trim() }));

    try {
      const documentIds = activeConversation.documents?.map((document) => document.documentId) ?? [];
      const localDocuments = await getDocuments(documentIds);
      const formData = new FormData();
      formData.append("request", JSON.stringify({
        messages: apiMessages,
        conversation_id: activeConversation.id,
        document_ids: documentIds,
      }));
      for (const document of localDocuments) {
        formData.append("files", document.blob, document.filename);
      }

      const response = await fetch(apiUrl("/api/chat/stream"), {
        method: "POST",
        signal: controller.signal,
        body: formData,
      });
      if (!response.ok) {
        const contentType = response.headers.get("content-type") ?? "";
        const payload = contentType.includes("application/json")
          ? ((await response.json()) as ApiPayload)
          : { detail: await response.text() };
        throw new Error(formatApiDetail(payload.detail, "Unable to get a response."));
      }

      if (!response.body) throw new Error("The response stream was unavailable.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let completed = false;

      while (!completed) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const event of events) {
          const data = event.split("\n").find((line) => line.startsWith("data:"))?.slice(5).trim();
          if (!data) continue;
          if (data === "[DONE]") {
            completed = true;
            break;
          }
          const parsed = JSON.parse(data) as { token?: string; detail?: string; sources?: Source[] };
          if (parsed.detail) throw new Error(parsed.detail);
          if (parsed.token) {
            updateActive((conversation) => ({
              ...conversation,
              messages: conversation.messages.map((message) =>
                message.id === assistantId
                  ? { ...message, content: message.content + parsed.token }
                  : message,
              ),
            }));
          }
          if (parsed.sources) {
            updateActive((conversation) => ({
              ...conversation,
              messages: conversation.messages.map((message) =>
                message.id === assistantId ? { ...message, sources: parsed.sources } : message,
              ),
            }));
          }
        }
        if (done) break;
      }
    } catch (error) {
      const errorMessage =
        error instanceof DOMException && error.name === "AbortError"
          ? "The response took too long. Please try again."
          : error instanceof Error
            ? error.message
            : "Something went wrong.";

      updateActive((conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.id === assistantId
            ? { ...message, content: errorMessage }
            : message,
        ),
      }));
    } finally {
      window.clearTimeout(timeoutId);
      setIsSending(false);
    }
  };

  return (
    <div className="flex h-screen max-h-screen overflow-hidden bg-paper font-sans text-ink">
      <aside className={`flex h-screen max-h-screen w-[276px] shrink-0 flex-col overflow-hidden border-r border-line bg-sidebar p-5 max-[720px]:fixed max-[720px]:inset-y-0 max-[720px]:left-0 max-[720px]:z-30 max-[720px]:w-[min(300px,85vw)] max-[720px]:shadow-xl max-[720px]:transition-transform max-[720px]:duration-200 ${mobileSidebarOpen ? "max-[720px]:translate-x-0" : "max-[720px]:-translate-x-full"}`}>
        <div className="flex items-center gap-3 px-1 pb-7 pt-0.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-forest text-paper"><BookOpen size={18} strokeWidth={1.8} /></div>
          <div className="min-w-0 max-[500px]:hidden">
            <p className="m-0 text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Personal workspace</p>
            <span className="block truncate text-[15px] font-bold tracking-[-0.02em] text-ink">RAG Assistant</span>
          </div>
          <button className="ml-auto hidden rounded-lg p-2 text-muted transition hover:bg-white hover:text-forest max-[720px]:grid" onClick={() => setMobileSidebarOpen(false)} aria-label="Close conversations menu"><X size={18} /></button>
        </div>
        <button className="flex items-center justify-center gap-2 rounded-xl border border-forest bg-forest px-3 py-2.5 font-semibold text-paper shadow-sm transition hover:bg-forest-deep max-[500px]:px-0" onClick={startConversation}><Plus size={17} /> <span className="max-[500px]:hidden">New conversation</span></button>
        <div className="mt-8 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-color:#b7c6ba_transparent] [scrollbar-width:thin]">
          <p className="mb-2 px-2 text-[10px] font-bold uppercase tracking-[0.16em] text-muted max-[500px]:hidden">Conversations</p>
          {conversations.map((conversation) => (
            <div
              className={`group flex items-center rounded-xl text-sm transition ${conversation.id === activeId ? "bg-tint font-semibold text-forest" : "text-muted hover:bg-white hover:text-ink"}`}
              key={conversation.id}
            >
              <button
                className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap border-0 bg-transparent px-3 py-2.5 text-left max-[500px]:px-2 max-[500px]:text-center"
                onClick={() => openConversation(conversation.id)}
                type="button"
              >
                <span>{conversation.title}</span>
              </button>
              <button
                className="mr-1 grid shrink-0 rounded-md p-1.5 text-muted opacity-0 transition hover:bg-white hover:text-red-700 group-hover:opacity-100 focus:opacity-100 max-[500px]:hidden"
                onClick={() => void deleteConversation(conversation.id)}
                aria-label={`Delete ${conversation.title}`}
                type="button"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
        <p className="mt-auto px-1 pt-6 text-[11px] leading-relaxed text-muted max-[500px]:hidden">Your conversations are stored locally in this browser.</p>
      </aside>

      {mobileSidebarOpen && (
        <button
          className="fixed inset-0 z-20 bg-ink/20 max-[720px]:block min-[721px]:hidden"
          onClick={() => setMobileSidebarOpen(false)}
          aria-label="Close conversations menu"
          type="button"
        />
      )}

      <main className="flex h-screen min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex shrink-0 items-center justify-between border-b border-line px-[5vw] py-5 max-[720px]:px-[22px]">
          <div>
            <button className="mb-3 hidden items-center gap-2 text-xs font-semibold text-forest max-[720px]:flex" onClick={() => setMobileSidebarOpen(true)} type="button" aria-label="Open conversations menu" aria-expanded={mobileSidebarOpen}><Menu size={17} /> Conversations</button>
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Workspace</p>
            <h1 className="m-0 text-[17px] font-semibold tracking-[-0.02em] text-ink">{activeConversation.title}</h1>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-muted"><span className="size-1.5 rounded-full bg-forest" /> Ready</div>
        </header>

        {(activeConversation.documents?.length ?? 0) > 0 && (
          <div className="mx-auto flex w-[min(820px,calc(100%-40px))] shrink-0 flex-wrap gap-2 border-b border-line px-1 py-3 max-[720px]:w-[calc(100%-28px)]">
            {activeConversation.documents?.map((document) => (
              <div className="flex max-w-full items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-muted" key={document.documentId}>
                <FileText size={14} className="shrink-0 text-forest" />
                <span className="max-w-[220px] overflow-hidden text-ellipsis whitespace-nowrap">{document.filename}</span>
                <button
                  className="rounded p-0.5 text-muted transition hover:bg-tint hover:text-forest"
                  onClick={() => void removeDocument(document.documentId)}
                  aria-label={`Remove ${document.filename}`}
                  type="button"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        <section className="mx-auto min-h-0 w-[min(820px,calc(100%-40px))] flex-1 overflow-x-hidden overflow-y-auto overscroll-contain py-10 [scrollbar-color:#b7c6ba_transparent] [scrollbar-width:thin] max-[720px]:w-[calc(100%-28px)]" aria-live="polite">
          {activeConversation.messages.length === 0 ? (
            <div className="mx-auto mt-[10vh] max-w-[510px] text-center">
              <div className="mx-auto mb-5 grid size-[48px] place-items-center rounded-2xl bg-tint text-forest"><BookOpen size={23} strokeWidth={1.8} /></div>
              <h2 className="m-0 text-[26px] font-semibold tracking-[-0.045em] text-forest">What would you like to explore?</h2>
              <p className="mx-auto my-3 mb-7 leading-relaxed text-muted">Ask a question, or upload a PDF or image to work with your own content.</p>
              <div className="grid grid-cols-2 gap-2.5">
                <button className="rounded-xl border border-line bg-surface p-3 text-[13px] text-muted transition hover:border-forest hover:bg-tint hover:text-forest" onClick={() => setInput("Summarize the key points from my document.")}>Summarize a document</button>
                <button className="rounded-xl border border-line bg-surface p-3 text-[13px] text-muted transition hover:border-forest hover:bg-tint hover:text-forest" onClick={() => setInput("Explain this topic in simple terms.")}>Explain a topic</button>
              </div>
            </div>
          ) : (
            activeConversation.messages.map((message) => (
              <article className={`mb-8 flex ${message.role === "user" ? "justify-end" : "justify-start"}`} key={message.id}>
                <div className={`max-w-[82%] leading-relaxed max-[720px]:max-w-[92%] ${message.role === "user" ? "whitespace-pre-wrap rounded-2xl rounded-br-md bg-forest px-4 py-3 text-paper" : "flex gap-3 text-ink"}`}>
                  {message.role === "assistant" ? (
                    <>
                      <div className="mt-1 grid size-7 shrink-0 place-items-center rounded-lg bg-tint text-forest"><BookOpen size={14} strokeWidth={1.8} /></div>
                      <div className="min-w-0 flex-1">
                        <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Assistant</p>
                        <div className="editorial-markdown">
                          {message.content ? <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown> : <span className="inline-flex gap-1 py-1"><span className="size-1.5 animate-bounce rounded-full bg-forest" /><span className="size-1.5 animate-bounce rounded-full bg-forest [animation-delay:120ms]" /><span className="size-1.5 animate-bounce rounded-full bg-forest [animation-delay:240ms]" /></span>}
                        </div>
                      {message.sources && message.sources.length > 0 && (
                        <div className="mt-4 border-t border-line pt-2 text-xs text-muted">
                          <span className="font-semibold text-forest">Sources:</span>{" "}
                          {message.sources.map((source) => `${source.filename} · page ${source.page}`).join(", ")}
                        </div>
                      )}
                      </div>
                    </>
                  ) : message.content}
                </div>
              </article>
            ))
          )}
        </section>

        <div className="mx-auto mb-5 w-[min(820px,calc(100%-40px))] shrink-0 max-[720px]:w-[calc(100%-28px)]">
          {selectedFile && <div className="mb-2 flex w-fit max-w-full items-center gap-2 rounded-lg border border-line bg-tint px-2 py-1.5 text-xs text-forest"><FileText size={15} /><span className="overflow-hidden text-ellipsis whitespace-nowrap">{selectedFile.name}</span><button className="grid text-muted transition hover:text-forest" onClick={() => { setSelectedFile(null); setUploadStatus(""); }} aria-label="Remove file"><X size={14} /></button></div>}
          {uploadStatus && <p className="mb-2 text-xs text-muted">{uploadStatus}</p>}
          <form className="flex items-center gap-2 rounded-2xl border border-line bg-surface p-2 transition focus-within:border-forest" onSubmit={sendMessage}>
            <label className="relative grid cursor-pointer rounded-xl p-2 text-muted transition hover:bg-tint hover:text-forest" aria-label="Attach a file">
              <Upload size={19} />
              <input className="absolute inset-0 size-full cursor-pointer opacity-0" type="file" accept=".pdf,image/*" onChange={handleFileSelect} />
            </label>
            <input className="min-w-0 flex-1 border-0 bg-transparent px-1.5 py-2 outline-none placeholder:text-muted" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Ask about your documents or anything else..." aria-label="Message" />
            <button className="grid size-9 place-items-center rounded-xl bg-forest text-paper transition hover:bg-forest-deep disabled:cursor-default disabled:bg-line disabled:text-muted" type="submit" disabled={!input.trim() || isSending || isUploading} aria-label="Send message"><Send size={18} /></button>
          </form>
          <p className="mt-2 text-center text-[11px] text-muted">RAG Assistant can make mistakes. Check important information.</p>
        </div>
      </main>
    </div>
  );
}

