// Single source of truth for domain types shared across services.

export const SENDERS = ["user", "ai", "system"] as const;
export type Sender = (typeof SENDERS)[number];

export function isSender(value: unknown): value is Sender {
  return typeof value === "string" && (SENDERS as readonly string[]).includes(value);
}

export const ATTACHMENT_KINDS = ["image", "document", "text"] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/**
 * An attachment as sent by the client. `data` is a base64 data URI for images
 * ("data:image/png;base64,…") and documents ("data:application/pdf;base64,…"),
 * or the raw UTF-8 contents for text files.
 */
export interface IncomingAttachment {
  name: string;
  mimeType: string;
  kind: AttachmentKind;
  data: string;
}

/** Attachment metadata persisted with a message and returned to clients (no bytes). */
export interface AttachmentMeta {
  name: string;
  mimeType: string;
  kind: AttachmentKind;
}

/** A message as exposed to clients and used when building LLM context. */
export interface ChatMessage {
  id: string;
  sender: Sender;
  text: string;
  createdAt: string; // ISO string
  attachments?: AttachmentMeta[];
}

/** Shape returned by POST /chat/message. */
export interface ChatReply {
  reply: string;
  sessionId: string;
  needsHuman: boolean;
}
