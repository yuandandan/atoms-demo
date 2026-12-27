import type http from 'node:http';
import { TRPCError } from '@trpc/server';
import type { Context } from 'hono';
import { z } from 'zod';

export const OWNER_TOKEN_COOKIE_NAME = 'atoms_owner_token';
export const OWNER_TOKEN_HEADER_NAME = 'x-atoms-owner-token';
export const LEGACY_OWNER_TOKEN_HEADER_NAME = 'x-owner-token';
export const SYSTEM_OWNER_TOKEN = '__atoms_system_examples__';

const OWNER_TOKEN_RE = /^[a-zA-Z0-9_-]{4,128}$/;

export function isValidExternalOwnerToken(token: unknown): token is string {
  return typeof token === 'string' && OWNER_TOKEN_RE.test(token) && token !== SYSTEM_OWNER_TOKEN;
}

export const ownerTokenSchema = z
  .string()
  .trim()
  .min(4)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid ownerToken format')
  .refine((val) => val !== SYSTEM_OWNER_TOKEN, 'Reserved ownerToken');

export class ForbiddenError extends Error {
  readonly statusCode = 403;
  constructor(message = '无权限执行此操作') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends Error {
  readonly statusCode = 404;
  constructor(message = '资源不存在') {
    super(message);
    this.name = 'NotFoundError';
  }
}

export function parseCookieValue(
  cookieHeader: string | undefined | null,
  cookieName: string,
): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key !== cookieName) continue;
    const rawVal = part.slice(idx + 1).trim();
    if (!rawVal) return null;
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}

export function extractOwnerTokenFromNodeHeaders(headers: http.IncomingHttpHeaders): string | null {
  const rawHeader = headers[OWNER_TOKEN_HEADER_NAME] ?? headers[LEGACY_OWNER_TOKEN_HEADER_NAME];
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const trimmedHeader = headerVal?.trim();
  if (isValidExternalOwnerToken(trimmedHeader)) {
    return trimmedHeader;
  }

  const rawCookie = headers.cookie;
  const cookieHeader = Array.isArray(rawCookie) ? rawCookie.join('; ') : rawCookie;
  const cookieVal = parseCookieValue(cookieHeader, OWNER_TOKEN_COOKIE_NAME)?.trim();
  if (isValidExternalOwnerToken(cookieVal)) {
    return cookieVal;
  }

  return null;
}

export function extractOwnerTokenFromHono(
  c: Context,
  explicitToken?: string | null,
): string | null {
  const trimmedExplicit = explicitToken?.trim();
  if (isValidExternalOwnerToken(trimmedExplicit)) {
    return trimmedExplicit;
  }

  const headerVal = (
    c.req.header(OWNER_TOKEN_HEADER_NAME) ?? c.req.header(LEGACY_OWNER_TOKEN_HEADER_NAME)
  )?.trim();
  if (isValidExternalOwnerToken(headerVal)) {
    return headerVal;
  }

  const cookieVal = parseCookieValue(c.req.header('cookie'), OWNER_TOKEN_COOKIE_NAME)?.trim();
  if (isValidExternalOwnerToken(cookieVal)) {
    return cookieVal;
  }

  return null;
}

export interface ProjectOwnershipLike {
  isExample: boolean;
  ownerToken: string;
}

/**
 * Allows reading built-in examples or projects owned by the caller.
 */
export function assertProjectReadAccess(
  project: ProjectOwnershipLike,
  ownerToken: string | null | undefined,
  message = '无权限访问该项目',
): void {
  if (project.isExample) return;
  if (isValidExternalOwnerToken(ownerToken) && project.ownerToken === ownerToken) {
    return;
  }
  throw new ForbiddenError(message);
}

/**
 * Allows mutating ONLY non-example projects owned strictly by the caller.
 */
export function assertProjectOwnerAccess(
  project: ProjectOwnershipLike,
  ownerToken: string | null | undefined,
  message = '无权限操作该项目',
): void {
  if (
    !project.isExample &&
    isValidExternalOwnerToken(ownerToken) &&
    project.ownerToken === ownerToken
  ) {
    return;
  }
  throw new ForbiddenError(message);
}

/**
 * Converts typed auth/domain errors into TRPCError while preserving existing TRPCErrors.
 */
export function toTrpcError(err: unknown, fallbackMessage = '操作失败'): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof ForbiddenError) {
    return new TRPCError({ code: 'FORBIDDEN', message: err.message });
  }
  if (err instanceof NotFoundError) {
    return new TRPCError({ code: 'NOT_FOUND', message: err.message });
  }
  return new TRPCError({
    code: 'INTERNAL_SERVER_ERROR',
    message: err instanceof Error ? err.message : fallbackMessage,
  });
}
