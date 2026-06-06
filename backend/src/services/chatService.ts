import { prisma } from "../db/client.js";
import { env } from "../config/env.js";
import type { ChatMessage, ChatReply, Sender } from "../domain/types.js";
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
    sender: m.sender as Sender,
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
    const kind = err instanceof LlmError ? err.kind : "unknown";
    console.error(`LLM failure (${kind}) for conversation ${conversationId}:`, err);

    // Record the failure as a system message so it shows up on reload.
    const friendly = friendlyMessage(kind);
    await persistMessage(conversationId, "system", friendly);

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
}
