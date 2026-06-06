import { prisma } from "../db/client.js";

// Loads the store's FAQ/domain knowledge from the DB and formats it for the
// system prompt. Cached in memory for a short TTL so we don't hit the DB on
// every message; the knowledge set changes rarely.
let cache: { value: string; expiresAt: number } | null = null;
const TTL_MS = 60_000;

const FALLBACK =
  "Nimbus Goods is a small online store. If you are unsure about a policy, say so and offer to connect the customer with a human agent.";

export async function getKnowledgeBlock(): Promise<string> {
  if (cache && cache.expiresAt > Date.now()) {
    return cache.value;
  }

  try {
    const items = await prisma.knowledgeItem.findMany({ orderBy: { topic: "asc" } });
    const value = items.length
      ? items.map((i) => `## ${i.topic}\n${i.content}`).join("\n\n")
      : FALLBACK;
    cache = { value, expiresAt: Date.now() + TTL_MS };
    return value;
  } catch (err) {
    // Knowledge is best-effort; never let a DB hiccup take down a reply.
    console.error("Failed to load knowledge items, using fallback:", err);
    return FALLBACK;
  }
}
