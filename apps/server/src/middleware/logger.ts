import type { MiddlewareHandler } from 'hono';

export function logInfo(event: string, data: Record<string, unknown> = {}) {
  const payload = {
    level: 'info',
    ts: new Date().toISOString(),
    event,
    ...data,
  };
  console.log(JSON.stringify(payload));
}

export function logError(event: string, err: unknown, data: Record<string, unknown> = {}) {
  const payload = {
    level: 'error',
    ts: new Date().toISOString(),
    event,
    error: err instanceof Error ? err.message : String(err),
    ...data,
  };
  console.error(JSON.stringify(payload));
}

export const requestLogger: MiddlewareHandler = async (c, next) => {
  const start = Date.now();
  await next();
  const durationMs = Date.now() - start;
  logInfo('http_request', {
    method: c.req.method,
    path: c.req.path,
    status: c.res.status,
    durationMs,
  });
};
