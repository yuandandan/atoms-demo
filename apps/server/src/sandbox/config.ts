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

const defaultDeploymentsDir = path.join(serverRoot, 'data', 'deployments');
const deploymentsDir = process.env.DEPLOYMENTS_DIR?.trim()
  ? path.resolve(process.env.DEPLOYMENTS_DIR.trim())
  : defaultDeploymentsDir;

const hostDeploymentsDir = process.env.HOST_DEPLOYMENTS_DIR?.trim()
  ? process.env.HOST_DEPLOYMENTS_DIR.trim()
  : deploymentsDir;

const memoryMb = parsePositiveInt(process.env.SANDBOX_MEMORY_MB, 512);
const memorySwapMb = Math.max(
  memoryMb,
  parsePositiveInt(process.env.SANDBOX_MEMORY_SWAP_MB, Math.round(memoryMb * 1.5)),
);

const prodMemoryMb = parsePositiveInt(process.env.PROD_SANDBOX_MEMORY_MB, 256);
const prodMemorySwapMb = Math.max(
  prodMemoryMb,
  parsePositiveInt(process.env.PROD_SANDBOX_MEMORY_SWAP_MB, Math.round(prodMemoryMb * 1.5)),
);

const maxRunningPerUser = parsePositiveInt(
  process.env.SANDBOX_MAX_RUNNING_PER_USER ?? process.env.SANDBOX_MAX_RUNNING,
  2,
);
const globalMaxRunning = Math.max(
  maxRunningPerUser,
  parsePositiveInt(process.env.SANDBOX_GLOBAL_MAX_RUNNING, 6),
);

export const sandboxConfig = {
  dockerSocketPath: (process.env.DOCKER_SOCKET_PATH ?? '/var/run/docker.sock').trim(),
  baseImage: (process.env.SANDBOX_BASE_IMAGE ?? 'atoms-sandbox-base:latest').trim(),
  dockerNetwork: (process.env.SANDBOX_DOCKER_NETWORK ?? 'atoms-sandbox-net').trim(),
  workspacesDir,
  hostWorkspacesDir,
  deploymentsDir,
  hostDeploymentsDir,
  maxRunning: maxRunningPerUser,
  maxRunningPerUser,
  globalMaxRunning,
  memoryMb,
  memorySwapMb,
  cpus: parsePositiveFloat(process.env.SANDBOX_CPUS, 1.0),
  pidsLimit: parsePositiveInt(process.env.SANDBOX_PIDS_LIMIT, 128),
  prodMemoryMb,
  prodMemorySwapMb,
  prodCpus: parsePositiveFloat(process.env.PROD_SANDBOX_CPUS, 0.5),
  prodPidsLimit: parsePositiveInt(process.env.PROD_SANDBOX_PIDS_LIMIT, 64),
  idlePauseAfterSec: parsePositiveInt(process.env.SANDBOX_IDLE_PAUSE_SEC, 180),
  idleStopAfterSec: parsePositiveInt(process.env.SANDBOX_IDLE_STOP_SEC, 300),
  idleDestroyAfterSec: parsePositiveInt(process.env.SANDBOX_IDLE_DESTROY_SEC, 1800),
  prodIdleStopAfterSec: parsePositiveInt(process.env.PROD_IDLE_STOP_SEC, 300),
  reaperIntervalMs: parsePositiveInt(process.env.SANDBOX_REAPER_INTERVAL_MS, 30_000),
  containerPort: 5173,
  prodContainerPort: 3000,
  bootReadyTimeoutMs: parsePositiveInt(process.env.SANDBOX_BOOT_TIMEOUT_MS, 20_000),
  prodBootReadyTimeoutMs: parsePositiveInt(process.env.PROD_SANDBOX_BOOT_TIMEOUT_MS, 15_000),
  runningInsideDocker: fs.existsSync('/.dockerenv'),
} as const;

export function getSandboxResourceLimits(): SandboxResourceLimits {
  return {
    memoryMb: sandboxConfig.memoryMb,
    cpus: sandboxConfig.cpus,
    pidsLimit: sandboxConfig.pidsLimit,
  };
}

export function getProdResourceLimits(): SandboxResourceLimits {
  return {
    memoryMb: sandboxConfig.prodMemoryMb,
    cpus: sandboxConfig.prodCpus,
    pidsLimit: sandboxConfig.prodPidsLimit,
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
