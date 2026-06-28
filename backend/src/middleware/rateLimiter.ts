import type { Request, Response, NextFunction } from "express";
import { env } from "../config/env.js";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const store = new Map<string, RateLimitEntry>();

const DEFAULT_WINDOW_MS = env.REQ_RATE_LIMIT_WINDOW_MS ?? 30000; // 30 seconds
const DEFAULT_MAX = env.REQ_RATE_LIMIT_MAX ?? 70; // Max requests per window per key

function getKey(req: Request): string {
  const sessionId = (req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>).sessionId : undefined) as string | undefined;
  return sessionId || req.ip || "unknown";
}

export function rateLimiter(options?: { windowMs?: number; max?: number }) {
  const windowMs = options?.windowMs ?? DEFAULT_WINDOW_MS;
  const max = options?.max ?? DEFAULT_MAX;

  return (req: Request, res: Response, next: NextFunction) => {
    const key = getKey(req);
    const now = Date.now();

    // Opportunistically evict expired entries so the store can't grow unbounded
    // with one-off keys (sessions/IPs that never return).
    for (const [k, v] of store) {
      if (v.resetAt <= now) store.delete(k);
    }

    const entry = store.get(key);

    if (!entry || entry.resetAt <= now) {
      store.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (entry.count >= max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        error: "Too many requests. Please wait a moment and try again.",
      });
      return;
    }

    entry.count += 1;
    next();
  };
}
