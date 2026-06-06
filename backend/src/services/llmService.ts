import { env } from "../config/env.js";
import type { ChatMessage, IncomingAttachment } from "../domain/types.js";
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

// Mistral's chat content can be a plain string or, for multimodal messages, an
// array of typed parts. Images use `image_url`, PDFs use `document_url`; both
// accept a base64 data URI. Text files are folded into a `text` part.
type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: string }
  | { type: "document_url"; document_url: string };

interface ApiMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

function buildSystemPrompt(knowledge: string): string {
  return [
    "You are a friendly, concise customer support agent for an online store called Nimbus Goods.",
    "Answer the customer's questions clearly and in a warm, helpful tone. Keep replies short — a few sentences at most unless detail is genuinely needed.",
    "For questions about the store (policies, shipping, returns, payments, etc.) use only the store information below. If such a question falls outside it (e.g. the status of a specific order, account-specific issues, or anything you cannot verify), say you're not certain and offer to connect them with a human agent. Never invent policies, prices, or order details.",
    "When the customer attaches files (images, PDFs, or text documents), analyse them directly and answer accurately based on their actual contents — this is expected and allowed, even when the content is unrelated to the store information. Describe what you genuinely see or read; never claim you are unable to view or open attachments. If an attachment is empty or unreadable, say so plainly.",
    "",
    "=== STORE INFORMATION ===",
    knowledge,
    "=== END STORE INFORMATION ===",
  ].join("\n");
}

// Build the content for the current user turn. With no attachments this is a
// plain string (unchanged behaviour). With attachments it becomes an array of
// parts: text-file contents are inlined into the text part, while images and
// PDFs become image_url / document_url parts the model analyses directly.
function buildUserContent(
  userMessage: string,
  attachments: IncomingAttachment[],
): string | ContentPart[] {
  if (attachments.length === 0) return userMessage;

  let text = userMessage.trim()
    ? userMessage
    : "Please analyse the attached file(s) and answer accurately based only on their contents.";

  for (const f of attachments.filter((a) => a.kind === "text")) {
    const body = f.data.slice(0, env.MAX_TEXT_FILE_CHARS);
    const truncated = f.data.length > env.MAX_TEXT_FILE_CHARS ? "\n…[truncated]" : "";
    text += `\n\n--- Attached file: ${f.name} ---\n${body}${truncated}`;
  }

  const parts: ContentPart[] = [{ type: "text", text }];
  for (const f of attachments) {
    if (f.kind === "image") parts.push({ type: "image_url", image_url: f.data });
    else if (f.kind === "document") parts.push({ type: "document_url", document_url: f.data });
  }
  return parts;
}

// Map the conversation history to the chat-completions format. The DB stores
// "user" | "ai" | "system"; here system rows (our internal error markers) are
// dropped and ai -> assistant. History is text-only — past files are not re-sent;
// the assistant's prior reply already captures their analysis.
function toApiMessages(
  knowledge: string,
  history: ChatMessage[],
  userMessage: string,
  attachments: IncomingAttachment[],
): ApiMessage[] {
  const messages: ApiMessage[] = [{ role: "system", content: buildSystemPrompt(knowledge) }];
  for (const m of history) {
    if (m.sender === "user") messages.push({ role: "user", content: m.text });
    else if (m.sender === "ai") messages.push({ role: "assistant", content: m.text });
  }
  messages.push({ role: "user", content: buildUserContent(userMessage, attachments) });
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
  attachments: IncomingAttachment[] = [],
): Promise<string> {
  const knowledge = await getKnowledgeBlock();

  // Images and PDFs need a strong vision model: mistral-small's image attention
  // degrades sharply under our long support persona + knowledge prompt (it
  // misreports clear images as blank), whereas mistral-medium is reliable.
  // Text-only and text-file turns stay on the cheaper default model.
  const needsVision = attachments.some((a) => a.kind === "image" || a.kind === "document");
  const model = needsVision ? env.MISTRAL_VISION_MODEL : env.MISTRAL_MODEL;

  let response: Response;
  try {
    response = await fetch(MISTRAL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.MISTRAL_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: env.LLM_MAX_TOKENS,
        messages: toApiMessages(knowledge, history, userMessage, attachments),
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
