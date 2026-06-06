import "dotenv/config";
import { z } from "zod";

// Validate environment once, at startup, and fail fast with a clear message.
// Everything downstream imports the typed `env` object instead of process.env.
const schema = z.object({
  MISTRAL_API_KEY: z
    .string()
    .min(1, "MISTRAL_API_KEY is required. Copy .env.example to .env and set it."),
  MISTRAL_MODEL: z.string().default("mistral-small-latest"),
  // Used only for turns with image/PDF attachments — needs strong vision.
  MISTRAL_VISION_MODEL: z.string().default("mistral-medium-latest"),
  DATABASE_URL: z.string().default("file:./dev.db"),
  PORT: z.coerce.number().int().positive().default(3001),
  LLM_MAX_TOKENS: z.coerce.number().int().positive().default(600),
  HISTORY_LIMIT: z.coerce.number().int().positive().default(10),
  MAX_MESSAGE_CHARS: z.coerce.number().int().positive().default(4000),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  // File upload limits.
  MAX_FILES: z.coerce.number().int().positive().default(4),
  MAX_FILE_BYTES: z.coerce.number().int().positive().default(8_000_000), // 8 MB/file
  MAX_TEXT_FILE_CHARS: z.coerce.number().int().positive().default(12_000), // injected text cap
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("\n");
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

export const env = parsed.data;

/** Allowed CORS origins as an array (comma-separated in the env var). */
export const corsOrigins = env.CORS_ORIGIN.split(",")
  .map((o) => o.trim())
  .filter(Boolean);
