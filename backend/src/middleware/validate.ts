import { z } from "zod";
import { env } from "../config/env.js";
import { ATTACHMENT_KINDS } from "../domain/types.js";

// A single uploaded attachment. `data` is generously capped here as a coarse
// abuse guard; the service enforces per-kind limits. The char cap allows for
// base64 inflation (~33%) on top of MAX_FILE_BYTES.
const attachmentSchema = z.object({
  name: z.string().trim().min(1, "attachment name is required").max(255),
  mimeType: z.string().trim().min(1, "attachment mimeType is required").max(150),
  kind: z.enum(ATTACHMENT_KINDS),
  data: z
    .string()
    .min(1, "attachment data is required")
    .max(Math.ceil(env.MAX_FILE_BYTES * 1.5), "attachment is too large"),
});

// Input schema for POST /chat/message. A request must carry a non-empty message
// or at least one attachment. Validates sessionId shape and attachment count.
export const chatMessageSchema = z
  .object({
    message: z
      .string()
      .trim()
      // Generous hard cap to reject abusive payloads outright; normal-but-long
      // messages are truncated downstream to MAX_MESSAGE_CHARS.
      .max(env.MAX_MESSAGE_CHARS * 5, "message is too long")
      .optional()
      .default(""),
    sessionId: z.string().uuid("sessionId must be a valid UUID").optional(),
    attachments: z
      .array(attachmentSchema)
      .max(env.MAX_FILES, `at most ${env.MAX_FILES} files per message`)
      .optional()
      .default([]),
  })
  .refine((d) => d.message.trim().length > 0 || d.attachments.length > 0, {
    message: "Provide a message or attach at least one file.",
    path: ["message"],
  });

export type ChatMessageInput = z.infer<typeof chatMessageSchema>;
