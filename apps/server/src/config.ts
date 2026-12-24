import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

export const env = {
  port: parsePositiveInt(process.env.SERVER_PORT ?? process.env.PORT, 3001),
  databaseUrl: process.env.DATABASE_URL ?? 'file:./dev.db',
  deepseekApiKey: process.env.DEEPSEEK_API_KEY ?? '',
  deepseekBaseUrl: (process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com/v1').replace(
    /\/+$/,
    '',
  ),
  deepseekModel: process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
  agentMaxSteps: parsePositiveInt(process.env.AGENT_MAX_STEPS, 50),
  agentTimeoutMs: parsePositiveInt(process.env.AGENT_TIMEOUT_MS, 300_000),
  rateLimitMaxPerHour: parsePositiveInt(process.env.RATE_LIMIT_MAX_PER_HOUR, 60),
} as const;
