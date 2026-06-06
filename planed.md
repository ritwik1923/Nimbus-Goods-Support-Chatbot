# Spur Take-Home — AI Live Chat Agent — Plan

Empty repo, Node 20 available. This is the plan only — no code written yet.

## Recommended Stack

| Layer | Choice | Why |
|---|---|---|
| Backend | Node + TypeScript + **Express** (or Fastify) | Matches their preference; simple, well-understood |
| LLM | **Anthropic Claude** (`@anthropic-ai/sdk`) | Their own platform uses LLMs; clean SDK |
| DB | **SQLite + Prisma** | Zero-setup migrations/seed; trivial to deploy; Prisma gives clean schema + typed queries. Swappable to Postgres by changing the datasource URL |
| Frontend | **SvelteKit** | Their stated preference; fast to build a widget |
| Deploy | Backend on **Render**, frontend on **Vercel** (or one SvelteKit app on Render) | Both free-tier friendly |

## Architecture (separation of concerns — they grade this)

```
backend/
  src/
    index.ts            # server bootstrap, middleware
    routes/chat.ts      # POST /chat/message, GET /chat/:sessionId
    services/
      chatService.ts    # orchestration: persist -> build context -> call LLM -> persist
      llmService.ts     # generateReply(history, userMessage) — provider-agnostic wrapper
      knowledge.ts      # FAQ / store domain knowledge -> system prompt
    db/
      client.ts         # Prisma client
      prisma/schema.prisma
    middleware/
      validate.ts       # input validation (zod)
      errorHandler.ts   # central error -> clean JSON
    config/env.ts       # env loading + validation (fail fast if no API key)
```

The key extensibility point they're testing: **`llmService.generateReply()` is the only thing that knows about Claude**, and **channels (web/WhatsApp/IG) are just different callers of `chatService`**. Note this in the README so they see the WhatsApp/IG plug-in path.

## Data Model

```
Conversation: id (uuid), createdAt, metadata (json, nullable)
Message:      id, conversationId (fk), sender ("user"|"ai"), text, createdAt
```

`sessionId` == `conversationId`. On `POST` with no sessionId -> create conversation. With one -> append.

## Build Order (~8–12h)

1. **Scaffold** backend (`tsx`/`ts-node`, Express, Prisma, zod, dotenv) and SvelteKit frontend.
2. **Schema + migration + seed** — Prisma migrate; seed creates the store's FAQ knowledge (or keep FAQ in `knowledge.ts` constant — simpler, lean DB-stored to show the option).
3. **LLM service** — `generateReply(history, userMessage)`: system prompt = support-agent persona + injected FAQ; map history to Claude messages; cap history (last N) and `max_tokens` for cost; wrap in try/catch with typed error mapping (timeout / 401 / 429 / generic).
4. **Chat service + route** — validate -> persist user msg -> load history -> call LLM -> persist AI msg -> return `{ reply, sessionId }`. Plus `GET /chat/:sessionId` for reload.
5. **Central error handler + validation** — empty message rejected (400), long messages truncated with a documented cap, never crash on bad JSON.
6. **Frontend widget** — scrollable list, user/AI bubbles, input + send (Enter sends), auto-scroll, disabled-while-loading, "Agent is typing…" indicator, persist sessionId in `localStorage`, fetch history on load.
7. **Robustness pass** — manual "try to break it": empty, 50k-char message, network kill (surface friendly error), invalid API key path.
8. **README + deploy** — run steps, env setup (`ANTHROPIC_API_KEY`), migrate/seed commands, architecture overview, LLM/prompt notes, "if I had more time" section.

## Guardrails & decisions to document

- **Secrets**: `.env` only, `.env.example` committed, `config/env.ts` fails fast if key missing.
- **Cost control**: history capped to last ~10 messages, `max_tokens` limited — documented.
- **Errors**: every LLM failure -> friendly user-facing message, real error logged server-side --> multiple failure than ask human to ans with previous context summary
- **Validation**: zod on the route; length cap on input.
- **Trade-off note**: SQLite for zero-friction grading; one-line switch to Postgres.

## Two decisions worth deciding before starting

- **Frontend framework** — SvelteKit (their preference, slightly slower if unfamiliar) vs. React (faster if known). Their rules allow either.
- **LLM provider** — Claude 
