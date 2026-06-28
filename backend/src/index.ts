import express from "express";
import cors from "cors";
import { env, corsOrigins } from "./config/env.js";
import { chatRouter } from "./routes/chat.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";

const app = express();

app.use(cors({ origin: corsOrigins }));
// Cap body size so a giant payload can't exhaust memory; oversized bodies 413.
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

// Client-relevant configuration, so the frontend has a single source of truth
// for limits (e.g. the max message length it validates/truncates against).
app.get("/config", (_req, res) => {
  res.json({ maxMessageChars: env.MAX_MESSAGE_CHARS });
});

app.use("/chat", chatRouter);

app.use(notFound);
app.use(errorHandler);

app.listen(env.PORT, () => {
  console.log(`Backend listening on http://localhost:${env.PORT}`);
});
