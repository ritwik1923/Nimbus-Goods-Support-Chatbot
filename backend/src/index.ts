import express from "express";
import cors from "cors";
import { env, corsOrigins } from "./config/env.js";
import { chatRouter } from "./routes/chat.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";

const app = express();

app.use(cors({ origin: corsOrigins }));
// Cap body size so a giant payload can't exhaust memory; oversized bodies 413.
// Generous enough for base64-encoded file attachments (which inflate ~33%).
app.use(express.json({ limit: "45mb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use("/chat", chatRouter);

app.use(notFound);
app.use(errorHandler);

app.listen(env.PORT, () => {
  console.log(`Backend listening on http://localhost:${env.PORT}`);
});
