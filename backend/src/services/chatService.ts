import { prisma } from "../db/client.js";
import { env } from "../config/env.js";
import { isSender, type ChatMessage, type ChatReply, type Sender } from "../domain/types.js";
import { generateReply, friendlyMessage, LlmError } from "./llmService.js";

// After this many recent LLM failures in a conversation, stop retrying the bot
// and hand off to a human — storing a short summary of the conversation so the
// human has context. (Requested behaviour: repeated failure -> ask a human.)
const FAILURE_THRESHOLD = 2;

function toChatMessage(m: {
  id: string;
  sender: string;
  text: string;
  createdAt: Date;
}): ChatMessage {
  return {
    id: m.id,
    // The DB column is a plain string; validate it back into the domain enum at
    // the boundary rather than trusting it with an unchecked cast. Unknown
    // values fall back to "system" (rendered as an informational bubble).
    sender: isSender(m.sender) ? m.sender : "system",
    text: m.text,
    createdAt: m.createdAt.toISOString(),
  };
}

async function persistMessage(conversationId: string, sender: Sender, text: string) {
  return prisma.message.create({
    data: { conversationId, sender, text },
  });
}

/** Build a plain-text summary handed to a human agent on escalation. */
function buildHandoffSummary(history: ChatMessage[], latestUserMessage: string): string {
  const recentUser = [...history.filter((m) => m.sender === "user"), { text: latestUserMessage }]
    .slice(-5)
    .map((m) => `- ${m.text}`)
    .join("\n");
  return `The AI agent could not answer after repeated attempts. Recent customer messages:\n${recentUser}`;
}

/**
 * Failure/escalation policy for a single LLM error: record the failure as a
 * system message, and if failures have repeated recently, hand off to a human
 * (persisting a context summary). Returns the reply to surface to the user.
 * Kept separate from the happy-path orchestration in {@link handleUserMessage}.
 */
async function handleLlmFailure(
  conversationId: string,
  history: ChatMessage[],
  message: string,
  err: unknown,
  alreadyEscalated: boolean,
): Promise<ChatReply> {
  const kind = err instanceof LlmError ? err.kind : "unknown";
  console.error(`LLM failure (${kind}) for conversation ${conversationId}:`, err);

  // Record the failure as a system message so it shows up on reload.
  const friendly = friendlyMessage(kind);
  await persistMessage(conversationId, "system", friendly);

  // If we've already handed off to a human, don't re-escalate on every
  // subsequent failure — that would spam duplicate handoff messages. Just
  // surface the friendly failure and keep the conversation flagged.
  if (alreadyEscalated) {
    return { reply: friendly, sessionId: conversationId, needsHuman: true };
  }

  // Count recent failures to decide whether to escalate to a human.
  const recentSystemFailures = await prisma.message.count({
    where: {
      conversationId,
      sender: "system",
      createdAt: { gte: new Date(Date.now() - 10 * 60_000) }, // last 10 min
    },
  });

  if (recentSystemFailures >= FAILURE_THRESHOLD) {
    const summary = buildHandoffSummary(history, message);
    await prisma.conversation.update({
      where: { id: conversationId },
      data: { needsHuman: true, handoffSummary: summary },
    });
    const escalation =
      "I'm having trouble answering right now, so I'm connecting you with a human agent who can help. They'll have the context of our conversation.";
    await persistMessage(conversationId, "system", escalation);
    return { reply: escalation, sessionId: conversationId, needsHuman: true };
  }

  return { reply: friendly, sessionId: conversationId, needsHuman: false };
}

/** Fetch the full message history for a conversation (used to render on reload). */
export async function getConversation(
  sessionId: string,
): Promise<{ sessionId: string; needsHuman: boolean; messages: ChatMessage[] } | null> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: sessionId },
    include: { messages: { orderBy: { createdAt: "asc" } } },
  });
  if (!conversation) return null;
  return {
    sessionId: conversation.id,
    needsHuman: conversation.needsHuman,
    messages: conversation.messages.map(toChatMessage),
  };
}

/**
 * Core orchestration for a single inbound user message:
 * validate-truncate -> persist -> call LLM -> persist reply, with graceful
 * failure handling and human escalation after repeated failures.
 */
export async function handleUserMessage(
  rawMessage: string,
  sessionId?: string,
): Promise<ChatReply> {
  // Defensive truncation (route also validates). Keep working on long input
  // rather than rejecting it.
  const message = rawMessage.slice(0, env.MAX_MESSAGE_CHARS);

  // Resolve or create the conversation.
  const conversation = sessionId
    ? await prisma.conversation.findUnique({ where: { id: sessionId } })
    : null;
  const conversationId = conversation
    ? conversation.id
    : (await prisma.conversation.create({ data: {} })).id;

  // Persist the user's message first so it is never lost, even if the LLM fails.
  await persistMessage(conversationId, "user", message);

  // Load recent context (most recent N messages) for the LLM.
  const recent = await prisma.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: "desc" },
    take: env.HISTORY_LIMIT,
  });
  const ordered = recent.reverse().map(toChatMessage);
  // The last entry is the message we just stored; pass the rest as history.
  const history = ordered.slice(0, -1);

  try {
    const reply = await generateReply(history, message);
    await persistMessage(conversationId, "ai", reply);
    // A successful reply clears any prior escalation state.
    if (conversation?.needsHuman) {
      await prisma.conversation.update({
        where: { id: conversationId },
        data: { needsHuman: false, handoffSummary: null },
      });
    }
    return { reply, sessionId: conversationId, needsHuman: false };
  } catch (err) {
    return handleLlmFailure(conversationId, history, message, err, conversation?.needsHuman ?? false);
  }
}
