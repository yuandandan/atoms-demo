import type { MiddlewareHandler } from 'hono';
import { env } from '../config.js';

interface Bucket {
  count: number;
  resetAt: number;
}

const HOUR_MS = 60 * 60 * 1000;
const buckets = new Map<string, Bucket>();

function getClientIp(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return headers.get('x-real-ip') || '127.0.0.1';
}

export const chatRateLimiter: MiddlewareHandler = async (c, next) => {
  const ip = getClientIp(c.req.raw.headers);
  const now = Date.now();
  const existing = buckets.get(ip);

  if (!existing || now > existing.resetAt) {
    buckets.set(ip, { count: 1, resetAt: now + HOUR_MS });
    await next();
    return;
  }

  if (existing.count >= env.rateLimitMaxPerHour) {
    const retryAfterSec = Math.ceil((existing.resetAt - now) / 1000);
    c.header('Retry-After', String(retryAfterSec));
    return c.json(
      {
        error: `Rate limit exceeded (${env.rateLimitMaxPerHour} requests/hour). Please retry in ${retryAfterSec}s.`,
      },
      429,
    );
  }

  existing.count += 1;
  await next();
};
