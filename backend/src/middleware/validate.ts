import { z } from "zod";
import { env } from "../config/env.js";

// Input schema for POST /chat/message. Rejects empty/whitespace messages,
// enforces a sane upper bound (the service also truncates as a backstop), and
// validates the optional sessionId shape.
export const chatMessageSchema = z.object({
  message: z
    .string({ required_error: "message is required" })
    .trim()
    .min(1, "message cannot be empty")
    // Generous hard cap to reject abusive payloads outright; normal-but-long
    // messages are truncated downstream to MAX_MESSAGE_CHARS.
    .max(env.MAX_MESSAGE_CHARS * 5, "message is too long"),
  sessionId: z.string().uuid("sessionId must be a valid UUID").optional(),
});

export type ChatMessageInput = z.infer<typeof chatMessageSchema>;
