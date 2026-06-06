// Single source of truth for domain types shared across services.

export const SENDERS = ["user", "ai", "system"] as const;
export type Sender = (typeof SENDERS)[number];

export function isSender(value: unknown): value is Sender {
  return typeof value === "string" && (SENDERS as readonly string[]).includes(value);
}

/** A message as exposed to clients and used when building LLM context. */
export interface ChatMessage {
  id: string;
  sender: Sender;
  text: string;
  createdAt: string; // ISO string
}

/** Shape returned by POST /chat/message. */
export interface ChatReply {
  reply: string;
  sessionId: string;
  needsHuman: boolean;
}
