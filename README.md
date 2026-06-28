# Spur — AI Live Chat Support Agent

A small full-stack app that simulates an e-commerce support chat. A customer
types a question into a chat widget; the backend persists the conversation,
calls a real LLM (Mistral) with store knowledge + conversation
history, and returns a contextual reply.

Built for the Spur founding-engineer take-home.

- **Backend:** Node.js + TypeScript + Express, Prisma ORM, SQLite
- **Frontend:** Svelte 5 + Vite + TypeScript
- **LLM:** Mistral (OpenAI-compatible Chat Completions REST API, called via `fetch`)

---

## Repository layout

```
backend/    Express API, Prisma schema/seed, LLM + chat services
frontend/   Svelte chat widget
planed.md   The original design/plan for this exercise
```

---

## Prerequisites

- Node.js 20+
- A Mistral API key — https://console.mistral.ai/

---

## 1. Run the backend

```bash
cd backend
cp .env.example .env          # then edit .env and set MISTRAL_API_KEY
npm install
npm run migrate               # creates the SQLite DB + tables (prisma migrate dev)
npm run seed                  # seeds the store's FAQ / domain knowledge
npm run dev                   # starts http://localhost:3001
```

`npm run migrate` runs `prisma migrate dev`, which also generates the Prisma
client. If you ever want a clean slate: `npm run db:reset` (drops, re-migrates,
re-seeds).

### Backend environment variables

| Variable             | Required | Default               | Purpose                                            |
| -------------------- | -------- | --------------------- | -------------------------------------------------- |
| `MISTRAL_API_KEY`    | **yes**  | —                     | Mistral API key. App refuses to start without it.  |
| `MISTRAL_MODEL`      | no       | `mistral-small-latest`| Model id. Use `mistral-large-latest` for best quality.|
| `DATABASE_URL`       | no       | `file:./dev.db`       | SQLite path. Swap for a Postgres URL to use PG.    |
| `PORT`               | no       | `3001`                | Backend port.                                      |
| `LLM_MAX_TOKENS`     | no       | `600`                 | Max tokens per reply (cost control).               |
| `HISTORY_LIMIT`      | no       | `10`                  | Recent messages sent as LLM context (cost control).|
| `MAX_MESSAGE_CHARS`  | no       | `4000`                | Long messages are truncated to this length.        |
| `LLM_TIMEOUT_MS`     | no       | `30000`               | Per-request LLM timeout.                           |
| `CORS_ORIGIN`        | no       | `http://localhost:5173` | Comma-separated allowed frontend origins.        |
| `REQ_RATE_LIMIT_WINDOW_MS` | no | `30000`               | Rate-limit window per session/IP (ms).             |
| `REQ_RATE_LIMIT_MAX` | no       | `70`                  | Max requests allowed per window per session/IP.    |

The startup config is validated with zod — a missing/invalid value fails fast
with a clear message instead of crashing later.

---

## 2. Run the frontend

In a second terminal:

```bash
cd frontend
cp .env.example .env          # optional; defaults to http://localhost:3001
npm install
npm run dev                   # starts http://localhost:5173
```

Open http://localhost:5173 and chat. Try:

- "What's your return policy?"
- "Do you ship to the USA? How long does it take?"
- "What payment methods do you accept?"

---

## API

### `POST /chat/message`

Request: `{ "message": string, "sessionId"?: string }`
Response: `{ "reply": string, "sessionId": string, "needsHuman": boolean }`

Omit `sessionId` to start a new conversation; the response returns one to reuse.

### `GET /chat/:sessionId`

Returns the full persisted history so the UI can rehydrate on reload:
`{ "sessionId": string, "needsHuman": boolean, "messages": ChatMessage[] }`

### `GET /health`

`{ "status": "ok" }`

### `GET /config`

Client-relevant limits so the frontend has a single source of truth:
`{ "maxMessageChars": number }`

---

## Architecture overview

The backend is layered so concerns stay separated and new channels/providers
are easy to plug in:

```
routes/chat.ts        HTTP layer: parse, validate (zod), shape responses
  └─ services/chatService.ts   Orchestration: persist → context → LLM → persist
       ├─ services/llmService.ts   The ONLY module that knows about the LLM provider
       ├─ services/knowledge.ts    Loads FAQ from DB, builds the prompt block
       └─ db/client.ts             Prisma client
middleware/           validate.ts (input), errorHandler.ts (central errors)
config/env.ts         validated, typed environment
domain/types.ts       shared domain types (single source of truth)
```

**Key design decisions**

- **LLM is fully encapsulated.** `llmService.generateReply(history, userMessage)`
  is the single boundary to the provider. Switching to OpenAI/Anthropic, or adding a new
  channel (WhatsApp, Instagram), means changing/calling this one function — the
  rest of the app is provider- and channel-agnostic. A new channel would be a
  new caller of `chatService.handleUserMessage()`.
- **FAQ knowledge lives in the DB**, seeded from `prisma/seed.ts`, and is
  injected into the system prompt at request time (cached in memory for 60s).
  Editing store policy is a data change, not a code change.
- **Every message is persisted** (user, ai, and system/error rows) against a
  conversation. `sessionId == conversationId`.
- **SQLite + Prisma** for zero-setup grading. Moving to Postgres is a one-line
  change: set `DATABASE_URL` to a Postgres URL and change the `provider` in
  `prisma/schema.prisma` to `postgresql`.

---

## LLM notes

- **Provider/model:** Mistral, via its OpenAI-compatible Chat Completions REST
  endpoint called with native `fetch` (no SDK dependency). Default
  `mistral-small-latest` (fast and cheap, well suited to support Q&A); set
  `MISTRAL_MODEL=mistral-large-latest` for higher-quality answers.
- **Prompting:** a system prompt establishes a concise, friendly support-agent
  persona for the fictional store "Nimbus Goods" and injects the seeded FAQ as
  authoritative context. The model is instructed to answer only from that
  knowledge and to offer a human handoff for anything it can't verify (order
  status, account issues) rather than inventing details. The last
  `HISTORY_LIMIT` messages are sent so replies are contextual.
- **Cost control:** `max_tokens` capped (`LLM_MAX_TOKENS`), context window
  capped (`HISTORY_LIMIT`), input truncated (`MAX_MESSAGE_CHARS`).

### Guardrails & robustness

- **Graceful LLM failures.** Timeouts, invalid key, rate limits, overload, and
  bad requests are caught, classified, and surfaced as friendly user-facing
  messages — the real error is logged server-side. The user message is always
  persisted first, so nothing is lost when a call fails.
- **Human escalation.** After repeated LLM failures in a conversation
  (`FAILURE_THRESHOLD`, default 2 within 10 minutes), the agent stops retrying,
  marks the conversation `needsHuman`, stores a short summary of the customer's
  recent messages for a human agent, and tells the user it's connecting them to
  a person. A later successful reply clears the escalation.
- **Rate limiting.** A lightweight in-memory limiter (`middleware/rateLimiter.ts`)
  caps requests per session (falling back to IP) — `REQ_RATE_LIMIT_MAX` requests
  per `REQ_RATE_LIMIT_WINDOW_MS` window — returning `429` with a `Retry-After`
  header when exceeded. Protects the LLM budget from a runaway client.
- **Input validation.** Empty/whitespace messages are rejected (400); malformed
  JSON returns a clean 400; oversized bodies return 413; long-but-valid messages
  are truncated rather than refused.
- **Never crashes on bad input.** A central error handler guarantees clean JSON
  responses and no leaked stack traces.
- **No secrets in the repo.** Keys come from `.env` (gitignored); `.env.example`
  documents what's needed.

---

## Deploying

- **Backend** → Render (or any Node host): build `npm run build`, start
  `npm run start`, run `npm run migrate:deploy && npm run seed` as a release
  step. Set `MISTRAL_API_KEY` and `CORS_ORIGIN` (your frontend URL). For a
  persistent DB, point `DATABASE_URL` at Postgres and switch the Prisma
  provider.
- **Frontend** → Vercel/Netlify: build `npm run build` (outputs `dist/`), set
  `VITE_API_BASE_URL` to the deployed backend URL.

---

## Trade-offs & "if I had more time"

- **Streaming replies** — currently a single response; token streaming (SSE)
  would make the typing indicator real and improve perceived latency.
- **Retrieval over a larger KB** — the FAQ is small enough to inline into the
  prompt. A bigger knowledge base would warrant embeddings + retrieval rather
  than dumping everything into context.
- **Tests** — I'd add unit tests for `chatService` (escalation logic, history
  windowing) with the LLM mocked, plus a couple of API integration tests.
- **Real human-handoff** — escalation currently flags the conversation and
  stores a summary; a production version would route to an agent inbox / ticket.
- **Distributed rate limiting** — the current limiter is in-memory (per
  process); a public, multi-instance deployment would move it to Redis and add a
  proper request log.
- **Auth & multi-tenancy** — out of scope here; sessions are anonymous.
