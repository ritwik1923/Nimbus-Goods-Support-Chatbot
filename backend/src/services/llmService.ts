import { env } from "../config/env.js";
import type { ChatMessage } from "../domain/types.js";
import { getKnowledgeBlock } from "./knowledge.js";

// All knowledge of the LLM provider is contained in this module. Swapping
// providers (or channels — WhatsApp, IG) means changing only this file: the
// rest of the app calls generateReply() and gets a string back.
//
// We call Mistral's OpenAI-compatible Chat Completions REST endpoint directly
// via fetch (Node 20+ has global fetch), which keeps the dependency surface
// small and gives us precise control over the request timeout.

const MISTRAL_URL = "https://api.mistral.ai/v1/chat/completions";

/** Categorised LLM failure so callers can react (e.g. escalate to a human). */
export type LlmErrorKind =
  | "auth"
  | "rate_limit"
  | "timeout"
  | "network"
  | "bad_request"
  | "overloaded"
  | "unknown";

export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  constructor(kind: LlmErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LlmError";
    this.kind = kind;
  }
}

/** User-facing, friendly message for a given failure kind. */
export function friendlyMessage(kind: LlmErrorKind): string {
  switch (kind) {
    case "rate_limit":
    case "overloaded":
      return "We're getting a lot of requests right now. Please try again in a moment.";
    case "timeout":
      return "That took longer than expected. Please try sending your message again.";
    case "network":
      return "We're having trouble reaching our assistant right now. Please try again in a moment.";
    case "auth":
    case "bad_request":
    case "unknown":
    default:
      return "Sorry, something went wrong on our end. Please try again shortly.";
  }
}

interface ApiMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

function buildSystemPrompt(knowledge: string): string {
  return [
    "You are a friendly, concise customer support agent for an online store called Nimbus Goods.",
    "Answer the customer's questions clearly and in a warm, helpful tone. Keep replies short — a few sentences at most unless detail is genuinely needed.",
    "Only use the store information below. If a question falls outside it (e.g. the status of a specific order, account-specific issues, or anything you cannot verify), say you're not certain and offer to connect them with a human agent. Never invent policies, prices, or order details.",
    "",
    "=== STORE INFORMATION ===",
    knowledge,
    "=== END STORE INFORMATION ===",
  ].join("\n");
}

// Map the conversation history to the chat-completions format. The DB stores
// "user" | "ai" | "system"; here system rows (our internal error markers) are
// dropped and ai -> assistant.
function toApiMessages(
  knowledge: string,
  history: ChatMessage[],
  userMessage: string,
): ApiMessage[] {
  const messages: ApiMessage[] = [{ role: "system", content: buildSystemPrompt(knowledge) }];
  for (const m of history) {
    if (m.sender === "user") messages.push({ role: "user", content: m.text });
    else if (m.sender === "ai") messages.push({ role: "assistant", content: m.text });
  }
  messages.push({ role: "user", content: userMessage });
  return messages;
}

function classifyStatus(status: number): LlmErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limit";
  if (status === 400 || status === 422) return "bad_request";
  if (status >= 500) return "overloaded";
  return "unknown";
}

/**
 * Generate an assistant reply for `userMessage` given prior `history`.
 * Throws {@link LlmError} on any provider failure so the caller can decide how
 * to surface it (friendly message, retry, human handoff).
 */
export async function generateReply(
  history: ChatMessage[],
  userMessage: string,
): Promise<string> {
  const knowledge = await getKnowledgeBlock();

  let response: Response;
  try {
    response = await fetch(MISTRAL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.MISTRAL_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.MISTRAL_MODEL,
        max_tokens: env.LLM_MAX_TOKENS,
        messages: toApiMessages(knowledge, history, userMessage),
      }),
      signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
    });
  } catch (err) {
    // AbortSignal.timeout fires a TimeoutError; any other fetch rejection is a
    // connection-level failure (DNS, refused, network down). Both are retryable
    // but distinct, so the user sees an accurate friendly message.
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    throw new LlmError(
      isTimeout ? "timeout" : "network",
      isTimeout ? "LLM request timed out." : "Could not reach the LLM provider.",
      { cause: err },
    );
  }

  if (!response.ok) {
    const kind = classifyStatus(response.status);
    const detail = await response.text().catch(() => "");
    throw new LlmError(kind, `Mistral API error ${response.status}: ${detail.slice(0, 300)}`);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch (err) {
    throw new LlmError("unknown", "Could not parse LLM response.", { cause: err });
  }

  const text = extractText(data);
  if (!text) {
    throw new LlmError("unknown", "LLM returned an empty response.");
  }
  return text;
}

function extractText(data: unknown): string {
  const choices = (data as { choices?: Array<{ message?: { content?: unknown } }> }).choices;
  const content = choices?.[0]?.message?.content;
  // Mistral returns a string; defensively handle the array-of-chunks variant.
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((c) => (typeof c === "string" ? c : ((c as { text?: string }).text ?? "")))
      .join("")
      .trim();
  }
  return "";
}
