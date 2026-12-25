import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ImageSearchProvider, ReasoningEffort } from '@atoms-demo/shared';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(serverRoot, '../..');

// Load apps/server/.env first, fallback to repo root .env
dotenv.config({ path: path.join(serverRoot, '.env') });
dotenv.config({ path: path.join(repoRoot, '.env') });

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export type ImageSearchProviderPreference = 'auto' | ImageSearchProvider;

function parseImageSearchProvider(raw: string | undefined): ImageSearchProviderPreference {
  const normalized = (raw ?? 'auto').trim().toLowerCase();
  if (normalized === 'unsplash' || normalized === 'pexels' || normalized === 'wikimedia') {
    return normalized;
  }
  return 'auto';
}

function parseReasoningEffort(raw: string | undefined, fallback: ReasoningEffort): ReasoningEffort {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (
    normalized === 'none' ||
    normalized === 'low' ||
    normalized === 'medium' ||
    normalized === 'high'
  ) {
    return normalized;
  }
  return fallback;
}

export const env = {
  port: parsePositiveInt(process.env.SERVER_PORT ?? process.env.PORT, 3001),
  databaseUrl: process.env.DATABASE_URL ?? 'file:./dev.db',
  deepseekApiKey: process.env.DEEPSEEK_API_KEY ?? '',
  deepseekBaseUrl: (process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com/v1').replace(
    /\/+$/,
    '',
  ),
  deepseekModel: process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
  contextWindowTokens: parsePositiveInt(process.env.CONTEXT_WINDOW_TOKENS, 128_000),
  defaultReasoningEffort: parseReasoningEffort(process.env.DEFAULT_REASONING_EFFORT, 'high'),
  agentMaxSteps: parsePositiveInt(process.env.AGENT_MAX_STEPS, 50),
  agentTimeoutMs: parsePositiveInt(process.env.AGENT_TIMEOUT_MS, 300_000),
  rateLimitMaxPerHour: parsePositiveInt(process.env.RATE_LIMIT_MAX_PER_HOUR, 60),
  unsplashAccessKey: (process.env.UNSPLASH_ACCESS_KEY ?? '').trim(),
  pexelsApiKey: (process.env.PEXELS_API_KEY ?? '').trim(),
  imageSearchProvider: parseImageSearchProvider(process.env.IMAGE_SEARCH_PROVIDER),
  uploadsDir: process.env.UPLOADS_DIR?.trim()
    ? path.resolve(process.env.UPLOADS_DIR.trim())
    : path.join(serverRoot, 'data', 'uploads'),
  staticDir: process.env.STATIC_DIR?.trim()
    ? path.resolve(process.env.STATIC_DIR.trim())
    : path.resolve(repoRoot, 'apps/web/dist'),
} as const;

/**
 * Returns the primary stock image search provider currently active given env configuration.
 */
export function getEffectiveImageSearchProvider(): ImageSearchProvider {
  if (env.imageSearchProvider === 'unsplash' && env.unsplashAccessKey) {
    return 'unsplash';
  }
  if (env.imageSearchProvider === 'pexels' && env.pexelsApiKey) {
    return 'pexels';
  }
  if (env.imageSearchProvider === 'wikimedia') {
    return 'wikimedia';
  }
  if (env.unsplashAccessKey) return 'unsplash';
  if (env.pexelsApiKey) return 'pexels';
  return 'wikimedia';
}
