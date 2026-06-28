// Thin API client for the chat backend. Keeps fetch/JSON details in one place.

const BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3001").replace(/\/$/, "");

export type Sender = "user" | "ai" | "system";

export interface ChatMessage {
  id: string;
  sender: Sender;
  text: string;
  createdAt: string;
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

export interface AppConfig {
  maxMessageChars: number;
}

/** Extract a clean error message from a non-2xx response. */
async function errorMessage(res: Response): Promise<string> {
  const fallback = `Request failed (${res.status})`;
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? fallback;
  } catch {
    return fallback;
  }
}

export async function sendMessage(message: string, sessionId?: string): Promise<SendResult> {
  const res = await fetch(`${BASE_URL}/chat/message`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, sessionId }),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as SendResult;
}

export async function fetchConversation(sessionId: string): Promise<Conversation | null> {
  const res = await fetch(`${BASE_URL}/chat/${sessionId}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as Conversation;
}

export async function fetchConfig(): Promise<AppConfig> {
  const res = await fetch(`${BASE_URL}/config`);
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as AppConfig;
}
