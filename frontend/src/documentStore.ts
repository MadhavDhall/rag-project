const DATABASE_NAME = "rag-chat-storage";
const DATABASE_VERSION = 1;
const DOCUMENT_STORE = "documents";

type StoredDocument = {
  documentId: string;
  filename: string;
  blob: Blob;
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DOCUMENT_STORE)) {
        request.result.createObjectStore(DOCUMENT_STORE, { keyPath: "documentId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open browser document storage."));
  });
}

export async function saveDocument(documentId: string, file: File): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(DOCUMENT_STORE, "readwrite");
    transaction.objectStore(DOCUMENT_STORE).put({
      documentId,
      filename: file.name,
      blob: file,
    } satisfies StoredDocument);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the document locally."));
  });
  database.close();
}

export async function getDocuments(documentIds: string[]): Promise<StoredDocument[]> {
  if (documentIds.length === 0) return [];
  const database = await openDatabase();
  const documents = await new Promise<StoredDocument[]>((resolve, reject) => {
    const transaction = database.transaction(DOCUMENT_STORE, "readonly");
    const request = transaction.objectStore(DOCUMENT_STORE).getAll();
    request.onsuccess = () => {
      const requested = new Set(documentIds);
      resolve((request.result as StoredDocument[]).filter((document) => requested.has(document.documentId)));
    };
    request.onerror = () => reject(request.error ?? new Error("Could not read local documents."));
  });
  database.close();
  return documents;
}

export async function deleteDocument(documentId: string): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(DOCUMENT_STORE, "readwrite");
    transaction.objectStore(DOCUMENT_STORE).delete(documentId);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not remove the local document."));
  });
  database.close();
}
