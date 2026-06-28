import { Router } from "express";
import { z } from "zod";
import { handleUserMessage, getConversation } from "../services/chatService.js";
import { chatMessageSchema } from "../middleware/validate.js";
import { rateLimiter } from "../middleware/rateLimiter.js";
import { HttpError } from "../middleware/errorHandler.js";

export const chatRouter = Router();

// POST /chat/message — accept a user message, return the AI reply.
// Async errors are forwarded to the central error handler via next().
chatRouter.post("/message", rateLimiter(), async (req, res, next) => {
  try {
    const parsed = chatMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? "Invalid request";
      throw new HttpError(400, msg);
    }
    const { message, sessionId } = parsed.data;
    const result = await handleUserMessage(message, sessionId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// GET /chat/:sessionId — fetch full history so the UI can rehydrate on reload.
const sessionIdSchema = z.string().uuid();

chatRouter.get("/:sessionId", async (req, res, next) => {
  try {
    const parsed = sessionIdSchema.safeParse(req.params.sessionId);
    if (!parsed.success) {
      throw new HttpError(400, "sessionId must be a valid UUID");
    }
    const conversation = await getConversation(parsed.data);
    if (!conversation) {
      throw new HttpError(404, "Conversation not found");
    }
    res.json(conversation);
  } catch (err) {
    next(err);
  }
});
