// Thin API client for the chat backend. Keeps fetch/JSON details in one place.

const BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3001").replace(/\/$/, "");

export type Sender = "user" | "ai" | "system";
export type AttachmentKind = "image" | "document" | "text";

/** Per-file upload limits — kept in sync with the backend defaults. */
export const MAX_FILES = 4;
export const MAX_FILE_BYTES = 8_000_000; // 8 MB

export interface AttachmentMeta {
  name: string;
  mimeType: string;
  kind: AttachmentKind;
}

/** What we send to the server: metadata + the file payload. */
export interface OutgoingAttachment extends AttachmentMeta {
  // base64 data URI for image/document; raw UTF-8 text for text files
  data: string;
}

export interface ChatMessage {
  id: string;
  sender: Sender;
  text: string;
  createdAt: string;
  attachments?: AttachmentMeta[];
}

export interface SendResult {
  reply: string;
  sessionId: string;
  needsHuman: boolean;
}

export interface Conversation {
  sessionId: string;
  needsHuman: boolean;
  messages: ChatMessage[];
}

/** Extract a clean error message from a non-2xx response. */
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

export async function sendMessage(
  message: string,
  sessionId?: string,
  attachments: OutgoingAttachment[] = [],
): Promise<SendResult> {
  const res = await fetch(`${BASE_URL}/chat/message`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, sessionId, attachments }),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as SendResult;
}

// File-type detection. Images go to the vision model, PDFs to document
// understanding, and a known set of text/code formats are read as plain text.
const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "log", "json", "xml", "yaml", "yml",
  "html", "htm", "css", "js", "jsx", "ts", "tsx", "py", "java", "c", "h",
  "cpp", "cc", "cs", "go", "rs", "rb", "php", "sh", "sql", "ini", "toml", "env",
]);

function classify(file: File): AttachmentKind | null {
  const type = file.type;
  if (type.startsWith("image/")) return "image";
  if (type === "application/pdf") return "document";
  if (type.startsWith("text/") || type === "application/json") return "text";
  // Fall back to extension when the browser reports no/odd MIME type.
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (TEXT_EXTENSIONS.has(ext)) return "text";
  if (ext === "pdf") return "document";
  return null;
}

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * Convert a browser File into an OutgoingAttachment, or throw a user-friendly
 * error if the type is unsupported or it exceeds the size limit.
 */
export async function fileToAttachment(file: File): Promise<OutgoingAttachment> {
  const kind = classify(file);
  if (!kind) {
    throw new Error(`"${file.name}" is an unsupported file type.`);
  }
  if (file.size > MAX_FILE_BYTES) {
    const mb = (MAX_FILE_BYTES / 1_000_000).toFixed(0);
    throw new Error(`"${file.name}" is too large (max ${mb} MB).`);
  }
  const data = kind === "text" ? await file.text() : await readAsDataURL(file);
  return { name: file.name, mimeType: file.type || "application/octet-stream", kind, data };
}

export async function fetchConversation(sessionId: string): Promise<Conversation | null> {
  const res = await fetch(`${BASE_URL}/chat/${sessionId}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as Conversation;
}
