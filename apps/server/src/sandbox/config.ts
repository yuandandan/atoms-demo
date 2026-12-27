import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SandboxPolicyLimits, SandboxResourceLimits } from '@atoms-demo/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, '../..');

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parsePositiveFloat(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const defaultWorkspacesDir = path.join(serverRoot, 'data', 'sandboxes');
const workspacesDir = process.env.SANDBOX_WORKSPACES_DIR?.trim()
  ? path.resolve(process.env.SANDBOX_WORKSPACES_DIR.trim())
  : defaultWorkspacesDir;

const hostWorkspacesDir = process.env.SANDBOX_HOST_WORKSPACES_DIR?.trim()
  ? process.env.SANDBOX_HOST_WORKSPACES_DIR.trim()
  : workspacesDir;

const memoryMb = parsePositiveInt(process.env.SANDBOX_MEMORY_MB, 256);
const memorySwapMb = Math.max(
  memoryMb,
  parsePositiveInt(process.env.SANDBOX_MEMORY_SWAP_MB, Math.round(memoryMb * 1.5)),
);

export const sandboxConfig = {
  dockerSocketPath: (process.env.DOCKER_SOCKET_PATH ?? '/var/run/docker.sock').trim(),
  baseImage: (process.env.SANDBOX_BASE_IMAGE ?? 'atoms-sandbox-base:latest').trim(),
  dockerNetwork: (process.env.SANDBOX_DOCKER_NETWORK ?? 'atoms-sandbox-net').trim(),
  workspacesDir,
  hostWorkspacesDir,
  maxRunning: parsePositiveInt(process.env.SANDBOX_MAX_RUNNING, 2),
  memoryMb,
  memorySwapMb,
  cpus: parsePositiveFloat(process.env.SANDBOX_CPUS, 0.5),
  pidsLimit: parsePositiveInt(process.env.SANDBOX_PIDS_LIMIT, 64),
  idlePauseAfterSec: parsePositiveInt(process.env.SANDBOX_IDLE_PAUSE_SEC, 180),
  idleStopAfterSec: parsePositiveInt(process.env.SANDBOX_IDLE_STOP_SEC, 300),
  idleDestroyAfterSec: parsePositiveInt(process.env.SANDBOX_IDLE_DESTROY_SEC, 1800),
  reaperIntervalMs: parsePositiveInt(process.env.SANDBOX_REAPER_INTERVAL_MS, 30_000),
  containerPort: 5173,
  bootReadyTimeoutMs: parsePositiveInt(process.env.SANDBOX_BOOT_TIMEOUT_MS, 18_000),
  runningInsideDocker: fs.existsSync('/.dockerenv'),
} as const;

export function getSandboxResourceLimits(): SandboxResourceLimits {
  return {
    memoryMb: sandboxConfig.memoryMb,
    cpus: sandboxConfig.cpus,
    pidsLimit: sandboxConfig.pidsLimit,
  };
}

export function getSandboxPolicyLimits(): SandboxPolicyLimits {
  return {
    maxRunning: sandboxConfig.maxRunning,
    memoryMb: sandboxConfig.memoryMb,
    cpus: sandboxConfig.cpus,
    pidsLimit: sandboxConfig.pidsLimit,
    idlePauseAfterSec: sandboxConfig.idlePauseAfterSec,
    idleStopAfterSec: sandboxConfig.idleStopAfterSec,
    idleDestroyAfterSec: sandboxConfig.idleDestroyAfterSec,
  };
}
