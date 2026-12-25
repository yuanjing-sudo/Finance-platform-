import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

interface RateBucket { count: number; resetAt: number; }
export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  maxTrackedKeys?: number;
}

const buckets = new Map<string, RateBucket>();

export function requestContext(_req: Request, res: Response, next: NextFunction) {
  const requestId = randomUUID();
  const startedAt = process.hrtime.bigint();
  res.setHeader('x-request-id', requestId);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  res.on('finish', () => {
    const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const status = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'client_error' : 'ok';
    // Structured, low-cardinality operational log. Do not log request bodies or secrets.
    process.stdout.write(JSON.stringify({
      level: status === 'error' ? 'error' : 'info',
      event: 'http_request',
      requestId,
      method: _req.method,
      path: _req.path,
      statusCode: res.statusCode,
      durationMs: Number(elapsedMs.toFixed(2)),
      at: new Date().toISOString(),
    }) + '\n');
  });
  next();
}

/**
 * Single-process fallback limiter. Use a shared Redis/API-gateway limiter
 * before horizontally scaling; this is deliberately not advertised as
 * distributed protection.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const { windowMs, maxRequests, keyPrefix } = options;
  const maxTrackedKeys = options.maxTrackedKeys ?? 10_000;
  if (windowMs < 1 || maxRequests < 1 || maxTrackedKeys < 100) throw new Error('Invalid rate limiter configuration');

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = `${keyPrefix}:${req.ip || 'unknown'}`;
    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      if (buckets.size >= maxTrackedKeys) {
        for (const [candidate, value] of buckets) {
          if (now >= value.resetAt) buckets.delete(candidate);
        }
        if (buckets.size >= maxTrackedKeys) {
          return res.status(503).json({ error: 'Rate limiter capacity reached; retry shortly.' });
        }
      }
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    res.setHeader('x-ratelimit-limit', String(maxRequests));
    res.setHeader('x-ratelimit-remaining', String(Math.max(0, maxRequests - bucket.count)));
    res.setHeader('x-ratelimit-reset', String(Math.ceil(bucket.resetAt / 1000)));
    if (bucket.count > maxRequests) {
      res.setHeader('retry-after', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return res.status(429).json({ error: 'Rate limit exceeded. Retry after the indicated interval.' });
    }
    next();
  };
}

export function apiErrorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) return;
  const requestId = String(res.getHeader('x-request-id') || 'unknown');
  const status = typeof err === 'object' && err !== null && 'status' in err &&
    typeof (err as { status?: unknown }).status === 'number' &&
    (err as { status: number }).status >= 400 && (err as { status: number }).status < 500
      ? (err as { status: number }).status : 500;
  const message = status < 500 ? 'Invalid request payload.' : 'Internal server error.';
  if (status >= 500) {
    process.stderr.write(JSON.stringify({ level: 'error', event: 'unhandled_api_error', requestId, errorType: err instanceof Error ? err.name : 'UnknownError', at: new Date().toISOString() }) + '\n');
  }
  res.status(status).json({ error: message, requestId });
}

export function resetRateLimiterForTests() { buckets.clear(); }
