import type { Request, Response, NextFunction } from 'express';
import { sql, lt } from 'drizzle-orm';
import { db } from './index.ts';
import { rateLimits } from './schema.ts';
import type { AuthRequest } from '../middleware/auth.ts';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: Date;
  currentCount: number;
}

/**
 * Atomic PostgreSQL-backed distributed fixed-window rate limiter.
 * Safe across horizontally scaled Express / Cloud Run instances because
 * increments execute inside a single INSERT ... ON CONFLICT DO UPDATE statement.
 */
export async function checkDbRateLimit(
  bucketKey: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const windowStart = new Date(windowStartMs);
  const expiresAt = new Date(windowStartMs + windowMs);

  const [row] = await db
    .insert(rateLimits)
    .values({
      bucketKey,
      windowStart,
      requestCount: 1,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: [rateLimits.bucketKey, rateLimits.windowStart],
      set: {
        requestCount: sql`${rateLimits.requestCount} + 1`,
      },
    })
    .returning({
      requestCount: rateLimits.requestCount,
      expiresAt: rateLimits.expiresAt,
    });

  const currentCount = row?.requestCount ?? 1;
  const allowed = currentCount <= limit;
  const remaining = Math.max(0, limit - currentCount);

  // Opportunistic expired window pruning (best-effort, non-blocking)
  if (Math.random() < 0.02) {
    void db
      .delete(rateLimits)
      .where(lt(rateLimits.expiresAt, new Date(nowMs - 60_000)))
      .catch(() => {});
  }

  return {
    allowed,
    limit,
    remaining,
    resetAt: row?.expiresAt ?? expiresAt,
    currentCount,
  };
}

/**
 * Express middleware enforcing distributed PostgreSQL-backed rate limits.
 * Key scopes automatically to authenticated tenant/user when available, otherwise client IP.
 */
export function createDistributedRateLimit(options: {
  namespace: string;
  limit: number;
  windowSeconds: number;
  message?: string;
  scope?: 'tenant' | 'user';
  failClosed?: boolean;
}) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authReq = req as AuthRequest;
    const subject = options.scope === 'tenant'
      ? authReq.auth?.tenantId ?? authReq.auth?.userId ?? req.ip ?? 'anon'
      : options.scope === 'user'
        ? authReq.auth?.userId ?? authReq.auth?.tenantId ?? req.ip ?? 'anon'
        : authReq.auth?.userId ?? authReq.auth?.tenantId ?? req.ip ?? 'anon';
    const bucketKey = `${options.namespace}:${subject}`;
    try {
      const result = await checkDbRateLimit(bucketKey, options.limit, options.windowSeconds);
      res.setHeader('X-RateLimit-Limit', String(result.limit));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.floor(result.resetAt.getTime() / 1000)));
      if (!result.allowed) {
        const retryAfterSec = Math.max(1, Math.ceil((result.resetAt.getTime() - Date.now()) / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error:
            options.message ??
            `Rate limit exceeded for ${options.namespace}. Retry in ${retryAfterSec}s.`,
          retryAfterSec,
        });
        return;
      }
      next();
    } catch (err) {
      console.warn('Distributed rate limiter fallback:', err instanceof Error ? err.message : 'Unknown error');
      if (options.failClosed) {
        res.status(503).json({ error: 'Rate limiting is temporarily unavailable; retry this research request shortly.' });
        return;
      }
      // Existing routes remain fail-open by default; expensive research can opt into fail-closed.
    }
  };
}
