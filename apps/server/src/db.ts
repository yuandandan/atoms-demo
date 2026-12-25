import type { ChatAttachment, FileMap, MessageStep } from '@atoms-demo/shared';
import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { __atomsPrisma?: PrismaClient };

export const prisma =
  globalForPrisma.__atomsPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__atomsPrisma = prisma;
}

export function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function parseFilesJson(raw: string | null | undefined): FileMap {
  return parseJsonSafe<FileMap>(raw, {});
}

export function parseStepsJson(raw: string | null | undefined): MessageStep[] {
  return parseJsonSafe<MessageStep[]>(raw, []);
}

export function parseAttachmentsJson(raw: string | null | undefined): ChatAttachment[] {
  return parseJsonSafe<ChatAttachment[]>(raw, []);
}

export function parseStringArrayJson(raw: string | null | undefined): string[] {
  return parseJsonSafe<string[]>(raw, []);
}
