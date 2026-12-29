import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type {
  ContainerStatus,
  DeploymentStatus,
  FileMap,
  SandboxKind,
  SandboxPoolSummary,
  SandboxStateInfo,
} from '@atoms-demo/shared';
import { parseFilesJson, prisma } from '../db.js';
import { logError, logInfo } from '../middleware/logger.js';
import { validateSandboxCommand } from './command-guard.js';
import { getProdResourceLimits, getSandboxResourceLimits, sandboxConfig } from './config.js';
import { DockerClient, type DockerContainerInspect } from './docker-client.js';
import type { SandboxEndpoint, SandboxExecResult, SandboxProvider } from './provider.js';
import {
  assertValidProjectId,
  assertValidSlug,
  deleteWorkspaceFileOnDisk,
  freezeDeploymentFiles,
  getDeploymentDir,
  getHostDeploymentDir,
  getProdContainerName,
  getSandboxContainerName,
  getSandboxHostWorkspaceDir,
  removeDeploymentDir,
  removeSandboxWorkspaceDir,
  syncWorkspaceToDisk,
  upsertWorkspaceFileOnDisk,
} from './workspace-sync.js';

interface ManagedContainerRecord {
  key: string;
  kind: SandboxKind;
  projectId: string;
  ownerToken?: string;
  slug?: string;
  containerId?: string;
  containerName: string;
  containerPort: number;
  memoryLimitMb: number;
  status: ContainerStatus;
  createdAt: number;
  lastActiveAt: number;
  pausedAt?: number;
  stoppedAt?: number;
  hostPort?: number;
  error?: string;
}

const OWNER_TOKEN_LABEL = 'atoms.owner_token';
const SANDBOX_LAYOUT_LABEL = 'atoms.layout';
const SANDBOX_LAYOUT_VERSION = 'v2';
const CONTAINER_WORKSPACE_PATH = '/opt/sandbox/workspace';

const MANAGED_LABELS = {
  'atoms.managed': 'true',
  'atoms.app': 'atoms-demo',
};

function devKey(projectId: string): string {
  return `dev:${projectId}`;
}

function prodKey(slug: string): string {
  return `pub:${slug}`;
}

function mapDockerState(inspect: DockerContainerInspect): ContainerStatus {
  if (inspect.State.Paused) return 'paused';
  if (inspect.State.Running) return 'running';
  if (inspect.State.Dead || inspect.State.OOMKilled) return 'error';
  return 'stopped';
}

function extractPublishedPort(
  inspect: DockerContainerInspect,
  containerPort: number,
): number | undefined {
  const bindings = inspect.NetworkSettings?.Ports?.[`${containerPort}/tcp`];
  const raw = bindings?.[0]?.HostPort;
  if (!raw) return undefined;
  const port = Number.parseInt(raw, 10);
  return Number.isFinite(port) && port > 0 ? port : undefined;
}

/**
 * Production Docker Engine sandbox provider with:
 * - Unified container pool for both interactive Dev containers (`atoms-sb-*`) and
 *   independent Scale-to-Zero Prod containers (`atoms-pub-*`),
 * - Strict cgroup/capability isolation,
 * - Global concurrency LRU eviction & idle reaper,
 * - HTTP health probing and automatic self-healing.
 */
export class DockerSandboxProvider implements SandboxProvider {
  readonly mode = 'container' as const;

  private readonly docker: DockerClient;
  private readonly records = new Map<string, ManagedContainerRecord>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private dockerAvailable = false;
  private lastAvailabilityCheck = 0;
  private reaperTimer: NodeJS.Timeout | null = null;

  constructor(dockerClient?: DockerClient) {
    this.docker = dockerClient ?? new DockerClient(sandboxConfig.dockerSocketPath);
  }

  private withLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(lockKey) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tracked = next.finally(() => {
      if (this.locks.get(lockKey) === tracked) {
        this.locks.delete(lockKey);
      }
    });
    this.locks.set(lockKey, tracked);
    return next;
  }

  async init(): Promise<void> {
    await this.refreshAvailability(true);
    if (!this.dockerAvailable) {
      logInfo('docker_sandbox_unavailable', {
        socketPath: sandboxConfig.dockerSocketPath,
        baseImage: sandboxConfig.baseImage,
      });
      return;
    }

    try {
      await this.docker.ensureNetwork(sandboxConfig.dockerNetwork);
      await this.reconcileManagedContainers();
      this.startReaper();
      logInfo('docker_sandbox_initialized', {
        network: sandboxConfig.dockerNetwork,
        baseImage: sandboxConfig.baseImage,
        maxRunningPerUser: sandboxConfig.maxRunningPerUser,
        globalMaxRunning: sandboxConfig.globalMaxRunning,
        memoryMb: sandboxConfig.memoryMb,
        cpus: sandboxConfig.cpus,
        pidsLimit: sandboxConfig.pidsLimit,
        prodMemoryMb: sandboxConfig.prodMemoryMb,
        reconciledCount: this.records.size,
      });
    } catch (err) {
      logError('docker_sandbox_init_failed', err);
    }
  }

  async refreshAvailability(force = false): Promise<boolean> {
    const now = Date.now();
    if (!force && now - this.lastAvailabilityCheck < 15_000) {
      return this.dockerAvailable;
    }
    this.lastAvailabilityCheck = now;
    const pingOk = await this.docker.ping();
    if (!pingOk) {
      this.dockerAvailable = false;
      return false;
    }
    const imageOk = await this.docker.imageExists(sandboxConfig.baseImage);
    this.dockerAvailable = imageOk;
    return this.dockerAvailable;
  }

  async isAvailable(): Promise<boolean> {
    return this.refreshAvailability(false);
  }

  private async reconcileManagedContainers(): Promise<void> {
    const containers = await this.docker.listContainers(MANAGED_LABELS);
    const now = Date.now();
    const seenKeys = new Set<string>();

    for (const item of containers) {
      const projectId = item.Labels?.['atoms.projectId'];
      if (!projectId) continue;

      const kind: SandboxKind = item.Labels?.['atoms.kind'] === 'prod' ? 'prod' : 'dev';
      const slug = item.Labels?.['atoms.slug'];
      if (kind === 'prod' && !slug) continue;

      const key = kind === 'prod' ? prodKey(slug!) : devKey(projectId);
      seenKeys.add(key);

      const inspect = await this.docker.inspectContainer(item.Id);
      if (!inspect) continue;

      const status = mapDockerState(inspect);
      const containerName = inspect.Name.replace(/^\/+/, '');
      const containerPort =
        kind === 'prod' ? sandboxConfig.prodContainerPort : sandboxConfig.containerPort;
      const memoryLimitMb = kind === 'prod' ? sandboxConfig.prodMemoryMb : sandboxConfig.memoryMb;
      const createdAt = Date.parse(inspect.Created) || item.Created * 1000 || now;
      const existing = this.records.get(key);
      const labelOwnerToken =
        item.Labels?.[OWNER_TOKEN_LABEL] ??
        inspect.Config?.Labels?.[OWNER_TOKEN_LABEL] ??
        existing?.ownerToken;

      this.records.set(key, {
        key,
        kind,
        projectId,
        ownerToken: labelOwnerToken,
        slug,
        containerId: inspect.Id,
        containerName,
        containerPort,
        memoryLimitMb,
        status,
        createdAt: existing?.createdAt ?? createdAt,
        lastActiveAt: existing?.lastActiveAt ?? now,
        pausedAt: status === 'paused' ? (existing?.pausedAt ?? now) : undefined,
        stoppedAt: status === 'stopped' ? (existing?.stoppedAt ?? now) : undefined,
        hostPort: extractPublishedPort(inspect, containerPort),
        error: inspect.State.OOMKilled
          ? '容器因内存超限被 OOM 终止'
          : inspect.State.Error || undefined,
      });
    }

    // Backfill ownerToken from Prisma for any pre-existing containers created before owner_token label rollout
    const missingOwnerProjectIds = Array.from(
      new Set(
        Array.from(this.records.values())
          .filter((r) => !r.ownerToken)
          .map((r) => r.projectId),
      ),
    );
    if (missingOwnerProjectIds.length > 0) {
      const owners = await prisma.project
        .findMany({
          where: { id: { in: missingOwnerProjectIds } },
          select: { id: true, ownerToken: true },
        })
        .catch(() => []);
      const ownerMap = new Map(owners.map((p) => [p.id, p.ownerToken]));
      for (const rec of this.records.values()) {
        if (!rec.ownerToken) {
          const resolved = ownerMap.get(rec.projectId);
          if (resolved) rec.ownerToken = resolved;
        }
      }
    }

    // Remove records that no longer exist in Docker (unless mid-creation)
    for (const [key, rec] of this.records.entries()) {
      if (!seenKeys.has(key) && rec.status !== 'creating') {
        this.records.delete(key);
      }
    }
  }

  private startReaper(): void {
    if (this.reaperTimer) return;
    this.reaperTimer = setInterval(() => {
      void this.runReaperSweep();
    }, sandboxConfig.reaperIntervalMs);
    this.reaperTimer.unref();
  }

  private async runReaperSweep(): Promise<void> {
    if (!this.dockerAvailable) return;
    const now = Date.now();
    const candidates = Array.from(this.records.values());

    for (const rec of candidates) {
      const idleSec = (now - rec.lastActiveAt) / 1000;
      try {
        if (rec.kind === 'prod' && rec.slug) {
          // Scale-to-Zero: stop idle published container after 5 minutes to release 100% RAM
          if (
            (rec.status === 'running' || rec.status === 'paused') &&
            idleSec >= sandboxConfig.prodIdleStopAfterSec
          ) {
            logInfo('prod_reaper_scale_to_zero', {
              slug: rec.slug,
              projectId: rec.projectId,
              idleSec: Math.round(idleSec),
            });
            await this.stopProdContainer(rec.slug);
          }
          continue;
        }

        if (rec.status === 'running' && idleSec >= sandboxConfig.idleStopAfterSec) {
          logInfo('sandbox_reaper_stop', {
            projectId: rec.projectId,
            idleSec: Math.round(idleSec),
          });
          await this.stop(rec.projectId);
        } else if (rec.status === 'running' && idleSec >= sandboxConfig.idlePauseAfterSec) {
          logInfo('sandbox_reaper_pause', {
            projectId: rec.projectId,
            idleSec: Math.round(idleSec),
          });
          await this.pause(rec.projectId);
        } else if (rec.status === 'paused' && idleSec >= sandboxConfig.idleStopAfterSec) {
          logInfo('sandbox_reaper_stop_from_paused', {
            projectId: rec.projectId,
            idleSec: Math.round(idleSec),
          });
          await this.stop(rec.projectId);
        } else if (rec.status === 'stopped' && idleSec >= sandboxConfig.idleDestroyAfterSec) {
          logInfo('sandbox_reaper_destroy', {
            projectId: rec.projectId,
            idleSec: Math.round(idleSec),
          });
          await this.destroy(rec.projectId, false);
        }
      } catch (err) {
        logError('sandbox_reaper_action_failed', err, {
          key: rec.key,
          projectId: rec.projectId,
          status: rec.status,
        });
      }
    }
  }

  touchActivity(projectId: string): void {
    const rec = this.records.get(devKey(projectId));
    if (rec) {
      rec.lastActiveAt = Date.now();
    }
  }

  touchProdActivity(slug: string): void {
    const rec = this.records.get(prodKey(slug));
    if (rec) {
      rec.lastActiveAt = Date.now();
    }
  }

  private toStateInfo(
    projectId: string,
    rec: ManagedContainerRecord | undefined,
    stats?: SandboxStateInfo['stats'],
    extra?: { slug?: string; kind?: SandboxKind; deploymentStatus?: DeploymentStatus },
  ): SandboxStateInfo {
    const kind: SandboxKind = rec?.kind ?? extra?.kind ?? 'dev';
    const slug = rec?.slug ?? extra?.slug;
    const status: ContainerStatus = rec?.status ?? 'destroyed';
    return {
      projectId,
      kind,
      slug,
      deploymentStatus: extra?.deploymentStatus,
      mode: 'container',
      status,
      containerId: rec?.containerId,
      containerName:
        rec?.containerName ??
        (kind === 'prod' && slug ? getProdContainerName(slug) : getSandboxContainerName(projectId)),
      previewUrl: kind === 'prod' && slug ? `/app/${slug}/` : `/sandbox/${projectId}/`,
      createdAt: rec ? new Date(rec.createdAt).toISOString() : undefined,
      lastActiveAt: rec ? new Date(rec.lastActiveAt).toISOString() : undefined,
      pausedAt: rec?.pausedAt ? new Date(rec.pausedAt).toISOString() : undefined,
      stoppedAt: rec?.stoppedAt ? new Date(rec.stoppedAt).toISOString() : undefined,
      idlePauseAfterSec: sandboxConfig.idlePauseAfterSec,
      idleStopAfterSec:
        kind === 'prod' ? sandboxConfig.prodIdleStopAfterSec : sandboxConfig.idleStopAfterSec,
      idleDestroyAfterSec: sandboxConfig.idleDestroyAfterSec,
      limits: kind === 'prod' ? getProdResourceLimits() : getSandboxResourceLimits(),
      stats,
      error: rec?.error,
    };
  }

  private async loadProjectFilesFromDb(projectId: string): Promise<FileMap> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { filesJson: true },
    });
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    return parseFilesJson(project.filesJson);
  }

  private async resolveProjectOwnerToken(
    projectId: string,
    providedOwnerToken?: string,
  ): Promise<string | undefined> {
    if (providedOwnerToken?.trim()) {
      return providedOwnerToken.trim();
    }
    const existingRec = this.records.get(devKey(projectId));
    if (existingRec?.ownerToken) {
      return existingRec.ownerToken;
    }
    const project = await prisma.project
      .findUnique({
        where: { id: projectId },
        select: { ownerToken: true },
      })
      .catch(() => null);
    return project?.ownerToken;
  }

  /**
   * Enforces independent per-user concurrency quota (`SANDBOX_MAX_RUNNING_PER_USER`, default 2):
   * - If this user already has >= maxRunningPerUser active containers, LRU-evicts ONLY this user's oldest idle container.
   * - Never evicts User B's container because of User A's quota.
   * - Also enforces a silent host-level OOM safeguard (`SANDBOX_GLOBAL_MAX_RUNNING`, default 6)
   *   so total concurrent containers across all users cannot OOM-crash the VPS.
   */
  private async evictLruIfNeeded(targetKey: string, ownerToken?: string): Promise<void> {
    // 1. Per-user independent quota eviction
    if (ownerToken) {
      const userActiveOthers = Array.from(this.records.values())
        .filter(
          (r) =>
            r.key !== targetKey &&
            r.ownerToken === ownerToken &&
            (r.status === 'running' || r.status === 'paused' || r.status === 'creating'),
        )
        .sort((a, b) => a.lastActiveAt - b.lastActiveAt);

      while (userActiveOthers.length >= sandboxConfig.maxRunningPerUser) {
        const victim = userActiveOthers.shift()!;
        logInfo('sandbox_user_quota_lru_evicting', {
          evictedKey: victim.key,
          evictedKind: victim.kind,
          evictedProjectId: victim.projectId,
          evictedSlug: victim.slug,
          evictedStatus: victim.status,
          evictedLastActiveAt: new Date(victim.lastActiveAt).toISOString(),
          requestedBy: targetKey,
          maxRunningPerUser: sandboxConfig.maxRunningPerUser,
        });
        await this.stopContainerInternal(victim);
      }
    }

    // 2. Silent host-level OOM safeguard across all users
    const globalActiveOthers = Array.from(this.records.values())
      .filter(
        (r) =>
          r.key !== targetKey &&
          (r.status === 'running' || r.status === 'paused' || r.status === 'creating'),
      )
      .sort((a, b) => a.lastActiveAt - b.lastActiveAt);

    while (globalActiveOthers.length >= sandboxConfig.globalMaxRunning) {
      const victim = globalActiveOthers.shift()!;
      logInfo('sandbox_global_oom_safeguard_evicting', {
        evictedKey: victim.key,
        evictedKind: victim.kind,
        evictedProjectId: victim.projectId,
        evictedSlug: victim.slug,
        evictedStatus: victim.status,
        evictedLastActiveAt: new Date(victim.lastActiveAt).toISOString(),
        requestedBy: targetKey,
        globalMaxRunning: sandboxConfig.globalMaxRunning,
      });
      await this.stopContainerInternal(victim);
    }
  }

  private async stopContainerInternal(rec: ManagedContainerRecord): Promise<void> {
    if (rec.containerId) {
      if (rec.status === 'paused') {
        await this.docker.unpauseContainer(rec.containerId).catch(() => {});
      }
      await this.docker.stopContainer(rec.containerId, 4).catch(() => {});
    }
    rec.status = 'stopped';
    rec.pausedAt = undefined;
    rec.stoppedAt = Date.now();
    rec.hostPort = undefined;
    rec.error = undefined;
  }

  private probeHttpReady(
    endpoint: SandboxEndpoint,
    probePath: string,
    timeoutMs = 1500,
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const req = http.request(
        {
          hostname: endpoint.host,
          port: endpoint.port,
          path: probePath,
          method: 'GET',
          timeout: timeoutMs,
        },
        (res) => {
          res.resume();
          resolve((res.statusCode ?? 500) < 500);
        },
      );
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.end();
    });
  }

  private async waitForEndpointReady(
    endpoint: SandboxEndpoint,
    probePath: string,
    timeoutMs: number,
    label: string,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const ok = await this.probeHttpReady(endpoint, probePath, 1500);
      if (ok) return;
      await new Promise((r) => setTimeout(r, 200));
    }

    throw new Error(`${label}启动超时（${timeoutMs}ms），服务未就绪`);
  }

  private resolveEndpointFromRecord(rec: ManagedContainerRecord): SandboxEndpoint | null {
    if (sandboxConfig.runningInsideDocker) {
      return {
        host: rec.containerName,
        port: rec.containerPort,
      };
    }
    if (rec.hostPort) {
      return {
        host: '127.0.0.1',
        port: rec.hostPort,
      };
    }
    return null;
  }

  private async createAndStartDevContainer(
    projectId: string,
    files: FileMap,
    ownerToken?: string,
  ): Promise<ManagedContainerRecord> {
    await this.docker.ensureNetwork(sandboxConfig.dockerNetwork);
    await syncWorkspaceToDisk(projectId, files);

    const resolvedOwnerToken = await this.resolveProjectOwnerToken(projectId, ownerToken);
    const key = devKey(projectId);
    const containerName = getSandboxContainerName(projectId);
    const hostWorkspaceDir = getSandboxHostWorkspaceDir(projectId);

    // Ensure no stale container with same name blocks creation
    const existing = await this.docker.inspectContainer(containerName);
    if (existing) {
      await this.docker.removeContainer(existing.Id, true).catch(() => {});
    }

    const memoryBytes = sandboxConfig.memoryMb * 1024 * 1024;
    const memorySwapBytes = sandboxConfig.memorySwapMb * 1024 * 1024;
    const nanoCpus = Math.round(sandboxConfig.cpus * 1e9);

    const hostConfig: Record<string, unknown> = {
      Binds: [`${hostWorkspaceDir}:${CONTAINER_WORKSPACE_PATH}:rw`],
      Memory: memoryBytes,
      MemorySwap: memorySwapBytes,
      NanoCpus: nanoCpus,
      PidsLimit: sandboxConfig.pidsLimit,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges:true'],
      Privileged: false,
      NetworkMode: sandboxConfig.dockerNetwork,
    };

    const labels: Record<string, string> = {
      ...MANAGED_LABELS,
      [SANDBOX_LAYOUT_LABEL]: SANDBOX_LAYOUT_VERSION,
      'atoms.kind': 'dev',
      'atoms.projectId': projectId,
    };
    if (resolvedOwnerToken) {
      labels[OWNER_TOKEN_LABEL] = resolvedOwnerToken;
    }

    const containerConfig: Record<string, unknown> = {
      Image: sandboxConfig.baseImage,
      Hostname: containerName,
      Env: [
        `ATOMS_PROJECT_ID=${projectId}`,
        'ATOMS_RUNTIME_MODE=dev',
        'NODE_OPTIONS=--max-old-space-size=256',
      ],
      Labels: labels,
      ExposedPorts: {
        [`${sandboxConfig.containerPort}/tcp`]: {},
      },
      HostConfig: hostConfig,
      NetworkingConfig: {
        EndpointsConfig: {
          [sandboxConfig.dockerNetwork]: {
            Aliases: [containerName],
          },
        },
      },
    };

    if (!sandboxConfig.runningInsideDocker) {
      hostConfig.PortBindings = {
        [`${sandboxConfig.containerPort}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: '' }],
      };
    }

    const now = Date.now();
    const rec: ManagedContainerRecord = {
      key,
      kind: 'dev',
      projectId,
      ownerToken: resolvedOwnerToken,
      containerName,
      containerPort: sandboxConfig.containerPort,
      memoryLimitMb: sandboxConfig.memoryMb,
      status: 'creating',
      createdAt: now,
      lastActiveAt: now,
    };
    this.records.set(key, rec);

    const created = await this.docker.createContainer(containerName, containerConfig);
    rec.containerId = created.Id;

    await this.docker.startContainer(created.Id);
    const inspected = await this.docker.inspectContainer(created.Id);
    if (inspected) {
      rec.hostPort = extractPublishedPort(inspected, sandboxConfig.containerPort);
    }

    const endpoint = this.resolveEndpointFromRecord(rec);
    if (endpoint) {
      await this.waitForEndpointReady(
        endpoint,
        `/sandbox/${projectId}/`,
        sandboxConfig.bootReadyTimeoutMs,
        '开发沙箱容器',
      );
    }

    rec.status = 'running';
    rec.lastActiveAt = Date.now();
    rec.pausedAt = undefined;
    rec.stoppedAt = undefined;
    rec.error = undefined;

    logInfo('sandbox_container_started', {
      projectId,
      containerName,
      containerId: created.Id.slice(0, 12),
      memoryMb: sandboxConfig.memoryMb,
      cpus: sandboxConfig.cpus,
      pidsLimit: sandboxConfig.pidsLimit,
    });

    return rec;
  }

  private async createAndStartProdContainer(
    slug: string,
    projectId: string,
    ownerToken?: string,
  ): Promise<ManagedContainerRecord> {
    await this.docker.ensureNetwork(sandboxConfig.dockerNetwork);

    const deployDir = getDeploymentDir(slug);
    try {
      await fs.access(path.join(deployDir, 'dist', 'index.html'));
    } catch {
      throw new Error(`发布目录不存在或已损坏（slug: ${slug}），请在「发布管理」弹窗重新发布。`);
    }

    const resolvedOwnerToken = await this.resolveProjectOwnerToken(projectId, ownerToken);
    const key = prodKey(slug);
    const containerName = getProdContainerName(slug);
    const hostDeployDir = getHostDeploymentDir(slug);

    const existing = await this.docker.inspectContainer(containerName);
    if (existing) {
      await this.docker.removeContainer(existing.Id, true).catch(() => {});
    }

    const memoryBytes = sandboxConfig.prodMemoryMb * 1024 * 1024;
    const memorySwapBytes = sandboxConfig.prodMemorySwapMb * 1024 * 1024;
    const nanoCpus = Math.round(sandboxConfig.prodCpus * 1e9);

    const hostConfig: Record<string, unknown> = {
      Binds: [`${hostDeployDir}:${CONTAINER_WORKSPACE_PATH}:rw`],
      Memory: memoryBytes,
      MemorySwap: memorySwapBytes,
      NanoCpus: nanoCpus,
      PidsLimit: sandboxConfig.prodPidsLimit,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges:true'],
      Privileged: false,
      NetworkMode: sandboxConfig.dockerNetwork,
    };

    const prodLabels: Record<string, string> = {
      ...MANAGED_LABELS,
      [SANDBOX_LAYOUT_LABEL]: SANDBOX_LAYOUT_VERSION,
      'atoms.kind': 'prod',
      'atoms.projectId': projectId,
      'atoms.slug': slug,
    };
    if (resolvedOwnerToken) {
      prodLabels[OWNER_TOKEN_LABEL] = resolvedOwnerToken;
    }

    const containerConfig: Record<string, unknown> = {
      Image: sandboxConfig.baseImage,
      Hostname: containerName,
      Env: [
        'ATOMS_RUNTIME_MODE=prod',
        `ATOMS_PROJECT_ID=${projectId}`,
        `ATOMS_BASE_PATH=/app/${slug}`,
        `PORT=${sandboxConfig.prodContainerPort}`,
        'HOST=0.0.0.0',
        `SERVE_STATIC_DIR=${CONTAINER_WORKSPACE_PATH}/dist`,
        'NODE_OPTIONS=--max-old-space-size=160',
      ],
      Labels: prodLabels,
      ExposedPorts: {
        [`${sandboxConfig.prodContainerPort}/tcp`]: {},
      },
      HostConfig: hostConfig,
      NetworkingConfig: {
        EndpointsConfig: {
          [sandboxConfig.dockerNetwork]: {
            Aliases: [containerName],
          },
        },
      },
    };

    if (!sandboxConfig.runningInsideDocker) {
      hostConfig.PortBindings = {
        [`${sandboxConfig.prodContainerPort}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: '' }],
      };
    }

    const now = Date.now();
    const rec: ManagedContainerRecord = {
      key,
      kind: 'prod',
      projectId,
      ownerToken: resolvedOwnerToken,
      slug,
      containerName,
      containerPort: sandboxConfig.prodContainerPort,
      memoryLimitMb: sandboxConfig.prodMemoryMb,
      status: 'creating',
      createdAt: now,
      lastActiveAt: now,
    };
    this.records.set(key, rec);

    const created = await this.docker.createContainer(containerName, containerConfig);
    rec.containerId = created.Id;

    await this.docker.startContainer(created.Id);
    const inspected = await this.docker.inspectContainer(created.Id);
    if (inspected) {
      rec.hostPort = extractPublishedPort(inspected, sandboxConfig.prodContainerPort);
    }

    const endpoint = this.resolveEndpointFromRecord(rec);
    if (endpoint) {
      await this.waitForEndpointReady(
        endpoint,
        '/',
        sandboxConfig.prodBootReadyTimeoutMs,
        '独立发布容器',
      );
    }

    rec.status = 'running';
    rec.lastActiveAt = Date.now();
    rec.pausedAt = undefined;
    rec.stoppedAt = undefined;
    rec.error = undefined;

    logInfo('prod_container_started', {
      slug,
      projectId,
      containerName,
      containerId: created.Id.slice(0, 12),
      memoryMb: sandboxConfig.prodMemoryMb,
    });

    return rec;
  }

  async getUpstreamEndpoint(projectId: string): Promise<SandboxEndpoint | null> {
    const rec = this.records.get(devKey(projectId));
    if (!rec || rec.status !== 'running') return null;
    return this.resolveEndpointFromRecord(rec);
  }

  async getProdUpstreamEndpoint(slug: string): Promise<SandboxEndpoint | null> {
    const rec = this.records.get(prodKey(slug));
    if (!rec || rec.status !== 'running') return null;
    return this.resolveEndpointFromRecord(rec);
  }

  /**
   * Called by proxy when an active dev container fails TCP connect (process crash inside running container).
   */
  async healDevContainer(projectId: string): Promise<SandboxEndpoint | null> {
    assertValidProjectId(projectId);
    const rec = this.records.get(devKey(projectId));
    if (!rec || rec.status !== 'running') return null;

    const currentEndpoint = this.resolveEndpointFromRecord(rec);
    if (
      currentEndpoint &&
      (await this.probeHttpReady(currentEndpoint, `/sandbox/${projectId}/`, 1200))
    ) {
      return currentEndpoint;
    }

    logInfo('sandbox_health_self_heal_triggered', { projectId, containerName: rec.containerName });
    try {
      await this.restart(projectId);
      return this.getUpstreamEndpoint(projectId);
    } catch (err) {
      logError('sandbox_health_self_heal_failed', err, { projectId });
      return null;
    }
  }

  async getStatus(projectId: string, includeStats = false): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    if (!(await this.isAvailable())) {
      return this.toStateInfo(projectId, undefined);
    }

    const key = devKey(projectId);
    const containerName = getSandboxContainerName(projectId);
    let rec = this.records.get(key);

    if (!rec || rec.status !== 'creating') {
      const inspect = await this.docker.inspectContainer(rec?.containerId ?? containerName);
      if (inspect) {
        const liveStatus = mapDockerState(inspect);
        const now = Date.now();
        rec = {
          key,
          kind: 'dev',
          projectId,
          ownerToken: inspect.Config?.Labels?.[OWNER_TOKEN_LABEL] ?? rec?.ownerToken,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          containerPort: sandboxConfig.containerPort,
          memoryLimitMb: sandboxConfig.memoryMb,
          status: liveStatus,
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: rec?.lastActiveAt ?? now,
          pausedAt: liveStatus === 'paused' ? (rec?.pausedAt ?? now) : undefined,
          stoppedAt: liveStatus === 'stopped' ? (rec?.stoppedAt ?? now) : undefined,
          hostPort: extractPublishedPort(inspect, sandboxConfig.containerPort),
          error: inspect.State.OOMKilled
            ? '容器因内存超限被 OOM 终止'
            : inspect.State.Error || rec?.error,
        };
        this.records.set(key, rec);
      } else if (rec && rec.status !== 'destroyed') {
        rec.status = 'destroyed';
        rec.containerId = undefined;
        rec.hostPort = undefined;
      }
    }

    let stats: SandboxStateInfo['stats'];
    if (includeStats && rec?.containerId && (rec.status === 'running' || rec.status === 'paused')) {
      stats = await this.docker.getContainerStats(rec.containerId, sandboxConfig.memoryMb);
    }

    return this.toStateInfo(projectId, rec, stats);
  }

  async getProdStatus(
    slug: string,
    projectId: string,
    includeStats = false,
    deploymentStatus?: DeploymentStatus,
  ): Promise<SandboxStateInfo> {
    assertValidSlug(slug);
    if (!(await this.isAvailable())) {
      return this.toStateInfo(projectId, undefined, undefined, {
        kind: 'prod',
        slug,
        deploymentStatus,
      });
    }

    const key = prodKey(slug);
    const containerName = getProdContainerName(slug);
    let rec = this.records.get(key);

    if (!rec || rec.status !== 'creating') {
      const inspect = await this.docker.inspectContainer(rec?.containerId ?? containerName);
      if (inspect) {
        const liveStatus = mapDockerState(inspect);
        const now = Date.now();
        rec = {
          key,
          kind: 'prod',
          projectId,
          ownerToken: inspect.Config?.Labels?.[OWNER_TOKEN_LABEL] ?? rec?.ownerToken,
          slug,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          containerPort: sandboxConfig.prodContainerPort,
          memoryLimitMb: sandboxConfig.prodMemoryMb,
          status: liveStatus,
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: rec?.lastActiveAt ?? now,
          pausedAt: liveStatus === 'paused' ? (rec?.pausedAt ?? now) : undefined,
          stoppedAt: liveStatus === 'stopped' ? (rec?.stoppedAt ?? now) : undefined,
          hostPort: extractPublishedPort(inspect, sandboxConfig.prodContainerPort),
          error: inspect.State.OOMKilled
            ? '发布容器因内存超限被 OOM 终止'
            : inspect.State.Error || rec?.error,
        };
        this.records.set(key, rec);
      } else if (rec && rec.status !== 'destroyed') {
        rec.status = 'destroyed';
        rec.containerId = undefined;
        rec.hostPort = undefined;
      }
    }

    let stats: SandboxStateInfo['stats'];
    if (includeStats && rec?.containerId && (rec.status === 'running' || rec.status === 'paused')) {
      stats = await this.docker.getContainerStats(rec.containerId, sandboxConfig.prodMemoryMb);
    }

    return this.toStateInfo(projectId, rec, stats, { kind: 'prod', slug, deploymentStatus });
  }

  async ensureRunning(
    projectId: string,
    files?: FileMap,
    ownerToken?: string,
  ): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    if (!(await this.refreshAvailability(false))) {
      throw new Error('云端运行空间引擎当前不可用（未检测到 Docker Daemon 或基础镜像）。');
    }

    const resolvedOwnerToken = await this.resolveProjectOwnerToken(projectId, ownerToken);
    const key = devKey(projectId);
    return this.withLock(key, async () => {
      const containerName = getSandboxContainerName(projectId);
      const inspect = await this.docker.inspectContainer(containerName);
      let rec = this.records.get(key);

      // Case 1: Already running -> sync files + health probe (self-heal if Vite died inside container)
      if (inspect?.State.Running && !inspect.State.Paused) {
        if (files) {
          await syncWorkspaceToDisk(projectId, files);
        }
        const now = Date.now();
        rec = {
          key,
          kind: 'dev',
          projectId,
          ownerToken:
            resolvedOwnerToken ?? inspect.Config?.Labels?.[OWNER_TOKEN_LABEL] ?? rec?.ownerToken,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          containerPort: sandboxConfig.containerPort,
          memoryLimitMb: sandboxConfig.memoryMb,
          status: 'running',
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: now,
          hostPort: extractPublishedPort(inspect, sandboxConfig.containerPort),
        };
        this.records.set(key, rec);

        const endpoint = this.resolveEndpointFromRecord(rec);
        if (endpoint) {
          const healthy = await this.probeHttpReady(endpoint, `/sandbox/${projectId}/`, 1500);
          if (!healthy) {
            logInfo('sandbox_running_unhealthy_restarting', { projectId, containerName });
            await this.docker.stopContainer(inspect.Id, 3).catch(() => {});
            await this.docker.startContainer(inspect.Id);
            const restartedInspect = await this.docker.inspectContainer(inspect.Id);
            if (restartedInspect) {
              rec.hostPort = extractPublishedPort(restartedInspect, sandboxConfig.containerPort);
            }
            const nextEndpoint = this.resolveEndpointFromRecord(rec);
            if (nextEndpoint) {
              await this.waitForEndpointReady(
                nextEndpoint,
                `/sandbox/${projectId}/`,
                sandboxConfig.bootReadyTimeoutMs,
                '开发沙箱容器(自愈)',
              );
            }
          }
        }

        const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.memoryMb);
        return this.toStateInfo(projectId, rec, stats);
      }

      // Case 2: Paused -> millisecond unpause
      if (inspect?.State.Paused) {
        await this.evictLruIfNeeded(key, resolvedOwnerToken);
        await this.docker.unpauseContainer(inspect.Id);
        if (files) {
          await syncWorkspaceToDisk(projectId, files);
        }
        const now = Date.now();
        rec = {
          key,
          kind: 'dev',
          projectId,
          ownerToken:
            resolvedOwnerToken ?? inspect.Config?.Labels?.[OWNER_TOKEN_LABEL] ?? rec?.ownerToken,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          containerPort: sandboxConfig.containerPort,
          memoryLimitMb: sandboxConfig.memoryMb,
          status: 'running',
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: now,
          hostPort: extractPublishedPort(inspect, sandboxConfig.containerPort),
        };
        this.records.set(key, rec);
        logInfo('sandbox_container_unpaused', { projectId, containerName });
        const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.memoryMb);
        return this.toStateInfo(projectId, rec, stats);
      }

      // Enforce per-user quota + global OOM safeguard BEFORE starting/creating container
      await this.evictLruIfNeeded(key, resolvedOwnerToken);
      const resolvedFiles = files ?? (await this.loadProjectFilesFromDb(projectId));

      // Case 3: Stopped container exists -> recreate if built with older memory/image limits, else docker start
      const desiredMemoryBytes = sandboxConfig.memoryMb * 1024 * 1024;
      const limitMatches =
        inspect?.HostConfig?.Memory === desiredMemoryBytes &&
        inspect?.Config?.Image === sandboxConfig.baseImage &&
        inspect?.Config?.Labels?.[SANDBOX_LAYOUT_LABEL] === SANDBOX_LAYOUT_VERSION;

      if (inspect && !inspect.State.Dead && !inspect.State.OOMKilled && limitMatches) {
        await syncWorkspaceToDisk(projectId, resolvedFiles);
        const now = Date.now();
        rec = {
          key,
          kind: 'dev',
          projectId,
          ownerToken:
            resolvedOwnerToken ?? inspect.Config?.Labels?.[OWNER_TOKEN_LABEL] ?? rec?.ownerToken,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          containerPort: sandboxConfig.containerPort,
          memoryLimitMb: sandboxConfig.memoryMb,
          status: 'creating',
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: now,
        };
        this.records.set(key, rec);

        try {
          await this.docker.startContainer(inspect.Id);
          const freshInspect = await this.docker.inspectContainer(inspect.Id);
          if (freshInspect) {
            rec.hostPort = extractPublishedPort(freshInspect, sandboxConfig.containerPort);
          }
          const endpoint = this.resolveEndpointFromRecord(rec);
          if (endpoint) {
            await this.waitForEndpointReady(
              endpoint,
              `/sandbox/${projectId}/`,
              sandboxConfig.bootReadyTimeoutMs,
              '开发沙箱容器',
            );
          }
          rec.status = 'running';
          rec.lastActiveAt = Date.now();
          rec.stoppedAt = undefined;
          rec.pausedAt = undefined;
          rec.error = undefined;
          logInfo('sandbox_container_woken', { projectId, containerName });
          const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.memoryMb);
          return this.toStateInfo(projectId, rec, stats);
        } catch (err) {
          rec.status = 'error';
          rec.error = err instanceof Error ? err.message : '容器唤醒失败';
          throw err;
        }
      }

      // Case 4: Destroyed / non-existent / outdated limits -> create fresh container with latest image & limits
      try {
        const createdRec = await this.createAndStartDevContainer(
          projectId,
          resolvedFiles,
          resolvedOwnerToken,
        );
        const stats = createdRec.containerId
          ? await this.docker.getContainerStats(createdRec.containerId, sandboxConfig.memoryMb)
          : undefined;
        return this.toStateInfo(projectId, createdRec, stats);
      } catch (err) {
        const failed = this.records.get(key);
        if (failed) {
          failed.status = 'error';
          failed.error = err instanceof Error ? err.message : '容器创建失败';
        }
        throw err;
      }
    });
  }

  /**
   * On-demand wake for published production containers (`atoms-pub-<slug>`).
   */
  async ensureProdRunning(
    slug: string,
    projectId: string,
    ownerToken?: string,
  ): Promise<SandboxStateInfo> {
    assertValidSlug(slug);
    assertValidProjectId(projectId);
    if (!(await this.refreshAvailability(false))) {
      throw new Error('云端运行空间引擎当前不可用，无法唤醒线上发布应用。');
    }

    const resolvedOwnerToken = await this.resolveProjectOwnerToken(projectId, ownerToken);
    const key = prodKey(slug);
    return this.withLock(key, async () => {
      const containerName = getProdContainerName(slug);
      const inspect = await this.docker.inspectContainer(containerName);
      let rec = this.records.get(key);

      if (inspect?.State.Running && !inspect.State.Paused) {
        const now = Date.now();
        rec = {
          key,
          kind: 'prod',
          projectId,
          ownerToken:
            resolvedOwnerToken ?? inspect.Config?.Labels?.[OWNER_TOKEN_LABEL] ?? rec?.ownerToken,
          slug,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          containerPort: sandboxConfig.prodContainerPort,
          memoryLimitMb: sandboxConfig.prodMemoryMb,
          status: 'running',
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: now,
          hostPort: extractPublishedPort(inspect, sandboxConfig.prodContainerPort),
        };
        this.records.set(key, rec);

        const endpoint = this.resolveEndpointFromRecord(rec);
        if (endpoint && !(await this.probeHttpReady(endpoint, '/', 1500))) {
          logInfo('prod_running_unhealthy_restarting', { slug, containerName });
          await this.docker.stopContainer(inspect.Id, 3).catch(() => {});
          await this.docker.startContainer(inspect.Id);
          const refreshed = await this.docker.inspectContainer(inspect.Id);
          if (refreshed) {
            rec.hostPort = extractPublishedPort(refreshed, sandboxConfig.prodContainerPort);
          }
          const nextEndpoint = this.resolveEndpointFromRecord(rec);
          if (nextEndpoint) {
            await this.waitForEndpointReady(
              nextEndpoint,
              '/',
              sandboxConfig.prodBootReadyTimeoutMs,
              '独立发布容器(自愈)',
            );
          }
        }

        const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.prodMemoryMb);
        return this.toStateInfo(projectId, rec, stats, {
          kind: 'prod',
          slug,
          deploymentStatus: 'live',
        });
      }

      if (inspect?.State.Paused) {
        await this.evictLruIfNeeded(key, resolvedOwnerToken);
        await this.docker.unpauseContainer(inspect.Id);
        const now = Date.now();
        rec = {
          key,
          kind: 'prod',
          projectId,
          ownerToken:
            resolvedOwnerToken ?? inspect.Config?.Labels?.[OWNER_TOKEN_LABEL] ?? rec?.ownerToken,
          slug,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          containerPort: sandboxConfig.prodContainerPort,
          memoryLimitMb: sandboxConfig.prodMemoryMb,
          status: 'running',
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: now,
          hostPort: extractPublishedPort(inspect, sandboxConfig.prodContainerPort),
        };
        this.records.set(key, rec);
        const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.prodMemoryMb);
        return this.toStateInfo(projectId, rec, stats, {
          kind: 'prod',
          slug,
          deploymentStatus: 'live',
        });
      }

      // Enforce per-user quota + global OOM safeguard BEFORE waking/creating prod container
      await this.evictLruIfNeeded(key, resolvedOwnerToken);

      if (
        inspect &&
        !inspect.State.Dead &&
        !inspect.State.OOMKilled &&
        inspect.Config?.Labels?.[SANDBOX_LAYOUT_LABEL] === SANDBOX_LAYOUT_VERSION
      ) {
        const now = Date.now();
        rec = {
          key,
          kind: 'prod',
          projectId,
          ownerToken:
            resolvedOwnerToken ?? inspect.Config?.Labels?.[OWNER_TOKEN_LABEL] ?? rec?.ownerToken,
          slug,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          containerPort: sandboxConfig.prodContainerPort,
          memoryLimitMb: sandboxConfig.prodMemoryMb,
          status: 'creating',
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: now,
        };
        this.records.set(key, rec);

        try {
          const t0 = Date.now();
          await this.docker.startContainer(inspect.Id);
          const freshInspect = await this.docker.inspectContainer(inspect.Id);
          if (freshInspect) {
            rec.hostPort = extractPublishedPort(freshInspect, sandboxConfig.prodContainerPort);
          }
          const endpoint = this.resolveEndpointFromRecord(rec);
          if (endpoint) {
            await this.waitForEndpointReady(
              endpoint,
              '/',
              sandboxConfig.prodBootReadyTimeoutMs,
              '独立发布容器',
            );
          }
          rec.status = 'running';
          rec.lastActiveAt = Date.now();
          rec.stoppedAt = undefined;
          rec.pausedAt = undefined;
          rec.error = undefined;
          logInfo('prod_container_woken_scale_from_zero', {
            slug,
            projectId,
            containerName,
            wakeMs: Date.now() - t0,
          });
          const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.prodMemoryMb);
          return this.toStateInfo(projectId, rec, stats, {
            kind: 'prod',
            slug,
            deploymentStatus: 'live',
          });
        } catch (err) {
          rec.status = 'error';
          rec.error = err instanceof Error ? err.message : '发布容器唤醒失败';
          throw err;
        }
      }

      try {
        const createdRec = await this.createAndStartProdContainer(
          slug,
          projectId,
          resolvedOwnerToken,
        );
        const stats = createdRec.containerId
          ? await this.docker.getContainerStats(createdRec.containerId, sandboxConfig.prodMemoryMb)
          : undefined;
        return this.toStateInfo(projectId, createdRec, stats, {
          kind: 'prod',
          slug,
          deploymentStatus: 'live',
        });
      } catch (err) {
        const failed = this.records.get(key);
        if (failed) {
          failed.status = 'error';
          failed.error = err instanceof Error ? err.message : '发布容器创建失败';
        }
        throw err;
      }
    });
  }

  /**
   * Builds production frontend (`vite build --base=/app/<slug>/`) inside dev container,
   * freezes dist/ + server/ + package.json into /app/deployments/<slug> (preserving live app.db),
   * and starts/recreates the dedicated lightweight production container `atoms-pub-<slug>`.
   */
  async publishContainerDeployment(
    projectId: string,
    slug: string,
    files: FileMap,
    ownerToken?: string,
  ): Promise<{ state: SandboxStateInfo; buildMs: number }> {
    assertValidProjectId(projectId);
    assertValidSlug(slug);
    if (!(await this.refreshAvailability(false))) {
      throw new Error('云端运行空间引擎当前不可用，无法发布独立全栈应用。');
    }

    const resolvedOwnerToken = await this.resolveProjectOwnerToken(projectId, ownerToken);

    // 1. Ensure dev container is up with latest files
    const devState = await this.ensureRunning(projectId, files, resolvedOwnerToken);
    if (!devState.containerId) {
      throw new Error('开发运行空间未就绪，无法执行生产构建。');
    }

    // 2. Run production Vite build with explicit public base `/app/<slug>/`
    const buildStart = Date.now();
    const buildRes = await this.docker.execCommand(
      devState.containerId,
      ['vite', 'build', '--base', `/app/${slug}/`],
      {
        timeoutMs: 60_000,
        maxOutputBytes: 8192,
        extraEnv: [`ATOMS_BASE_PATH=/app/${slug}/`],
      },
    );
    const buildMs = Date.now() - buildStart;

    if (buildRes.exitCode !== 0) {
      const detail = buildRes.output.trim().slice(0, 800) || `exitCode=${buildRes.exitCode}`;
      throw new Error(`生产构建（vite build）失败，已中止发布以保护线上版本：\n${detail}`);
    }

    logInfo('prod_build_succeeded', { projectId, slug, buildMs });

    // 3. Freeze dist/ + server/ + package.json (preserve existing live data/app.db)
    await freezeDeploymentFiles(projectId, slug);

    // 4. Recreate and boot dedicated production container (respecting per-user quota + global OOM safeguard)
    const key = prodKey(slug);
    const state = await this.withLock(key, async () => {
      await this.evictLruIfNeeded(key, resolvedOwnerToken);
      const createdRec = await this.createAndStartProdContainer(
        slug,
        projectId,
        resolvedOwnerToken,
      );
      const stats = createdRec.containerId
        ? await this.docker.getContainerStats(createdRec.containerId, sandboxConfig.prodMemoryMb)
        : undefined;
      return this.toStateInfo(projectId, createdRec, stats, {
        kind: 'prod',
        slug,
        deploymentStatus: 'live',
      });
    });

    return { state, buildMs };
  }

  async stopProdContainer(slug: string): Promise<void> {
    assertValidSlug(slug);
    const key = prodKey(slug);
    await this.withLock(key, async () => {
      const containerName = getProdContainerName(slug);
      const inspect = await this.docker.inspectContainer(containerName);
      const prev = this.records.get(key);
      if (!inspect) {
        if (prev) {
          prev.status = 'destroyed';
          prev.containerId = undefined;
        }
        return;
      }

      const now = Date.now();
      const rec: ManagedContainerRecord = {
        key,
        kind: 'prod',
        projectId: prev?.projectId ?? inspect.Config?.Labels?.['atoms.projectId'] ?? '',
        ownerToken: prev?.ownerToken ?? inspect.Config?.Labels?.[OWNER_TOKEN_LABEL],
        slug,
        containerId: inspect.Id,
        containerName: inspect.Name.replace(/^\/+/, ''),
        containerPort: sandboxConfig.prodContainerPort,
        memoryLimitMb: sandboxConfig.prodMemoryMb,
        status: inspect.State.Paused ? 'paused' : 'running',
        createdAt: prev?.createdAt ?? (Date.parse(inspect.Created) || now),
        lastActiveAt: prev?.lastActiveAt ?? now,
      };
      this.records.set(key, rec);
      await this.stopContainerInternal(rec);
      logInfo('prod_container_stopped', { slug, containerName });
    });
  }

  async destroyProdContainer(slug: string, removeFiles = false): Promise<void> {
    assertValidSlug(slug);
    const key = prodKey(slug);
    await this.withLock(key, async () => {
      const containerName = getProdContainerName(slug);
      await this.docker.removeContainer(containerName, true).catch(() => {});
      this.records.delete(key);
      if (removeFiles) {
        await removeDeploymentDir(slug);
      }
      logInfo('prod_container_destroyed', { slug, containerName, removeFiles });
    });
  }

  async pause(projectId: string): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    const key = devKey(projectId);
    return this.withLock(key, async () => {
      const containerName = getSandboxContainerName(projectId);
      const inspect = await this.docker.inspectContainer(containerName);
      if (!inspect) {
        return this.toStateInfo(projectId, undefined);
      }
      if (inspect.State.Running && !inspect.State.Paused) {
        await this.docker.pauseContainer(inspect.Id);
      }
      const now = Date.now();
      const prev = this.records.get(key);
      const rec: ManagedContainerRecord = {
        key,
        kind: 'dev',
        projectId,
        ownerToken: prev?.ownerToken ?? inspect.Config?.Labels?.[OWNER_TOKEN_LABEL],
        containerId: inspect.Id,
        containerName: inspect.Name.replace(/^\/+/, ''),
        containerPort: sandboxConfig.containerPort,
        memoryLimitMb: sandboxConfig.memoryMb,
        status: 'paused',
        createdAt: prev?.createdAt ?? (Date.parse(inspect.Created) || now),
        lastActiveAt: prev?.lastActiveAt ?? now,
        pausedAt: now,
        hostPort: extractPublishedPort(inspect, sandboxConfig.containerPort),
      };
      this.records.set(key, rec);
      logInfo('sandbox_container_paused', { projectId, containerName });
      const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.memoryMb);
      return this.toStateInfo(projectId, rec, stats);
    });
  }

  async stop(projectId: string): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    const key = devKey(projectId);
    return this.withLock(key, async () => {
      const containerName = getSandboxContainerName(projectId);
      const inspect = await this.docker.inspectContainer(containerName);
      if (!inspect) {
        const prev = this.records.get(key);
        if (prev) {
          prev.status = 'destroyed';
          prev.containerId = undefined;
        }
        return this.toStateInfo(projectId, prev);
      }

      const now = Date.now();
      const prev = this.records.get(key);
      const rec: ManagedContainerRecord = {
        key,
        kind: 'dev',
        projectId,
        ownerToken: prev?.ownerToken ?? inspect.Config?.Labels?.[OWNER_TOKEN_LABEL],
        containerId: inspect.Id,
        containerName: inspect.Name.replace(/^\/+/, ''),
        containerPort: sandboxConfig.containerPort,
        memoryLimitMb: sandboxConfig.memoryMb,
        status: inspect.State.Paused ? 'paused' : 'running',
        createdAt: prev?.createdAt ?? (Date.parse(inspect.Created) || now),
        lastActiveAt: prev?.lastActiveAt ?? now,
      };
      this.records.set(key, rec);
      await this.stopContainerInternal(rec);
      logInfo('sandbox_container_stopped', { projectId, containerName });
      return this.toStateInfo(projectId, rec);
    });
  }

  async restart(
    projectId: string,
    files?: FileMap,
    ownerToken?: string,
  ): Promise<SandboxStateInfo> {
    await this.stop(projectId);
    return this.ensureRunning(projectId, files, ownerToken);
  }

  async destroy(projectId: string, removeFiles = false): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    const key = devKey(projectId);
    return this.withLock(key, async () => {
      const containerName = getSandboxContainerName(projectId);
      await this.docker.removeContainer(containerName, true).catch(() => {});
      this.records.delete(key);
      if (removeFiles) {
        await removeSandboxWorkspaceDir(projectId);
      }
      logInfo('sandbox_container_destroyed', { projectId, containerName, removeFiles });
      return this.toStateInfo(projectId, undefined);
    });
  }

  async syncFiles(projectId: string, files: FileMap): Promise<void> {
    assertValidProjectId(projectId);
    await syncWorkspaceToDisk(projectId, files);
    this.touchActivity(projectId);
  }

  async upsertFile(
    projectId: string,
    filePath: string,
    content: string,
    fullFiles?: FileMap,
  ): Promise<void> {
    assertValidProjectId(projectId);
    await upsertWorkspaceFileOnDisk(projectId, filePath, content, fullFiles);
    this.touchActivity(projectId);
  }

  async deleteFile(projectId: string, filePath: string, fullFiles?: FileMap): Promise<void> {
    assertValidProjectId(projectId);
    await deleteWorkspaceFileOnDisk(projectId, filePath, fullFiles);
    this.touchActivity(projectId);
  }

  async exec(projectId: string, command: string, timeoutMs = 45_000): Promise<SandboxExecResult> {
    assertValidProjectId(projectId);
    const parsed = validateSandboxCommand(command);
    if (!parsed.ok) {
      return {
        ok: false,
        command,
        exitCode: 126,
        output: '',
        truncated: false,
        error: parsed.error,
      };
    }

    const state = await this.ensureRunning(projectId);
    if (!state.containerId) {
      return {
        ok: false,
        command: parsed.normalized,
        exitCode: 1,
        output: '',
        truncated: false,
        error: '容器尚未就绪，无法执行命令。',
      };
    }

    const effectiveTimeoutMs = parsed.mutatesPackages ? Math.max(timeoutMs, 65_000) : timeoutMs;
    this.touchActivity(projectId);
    try {
      const res = await this.docker.execCommand(state.containerId, parsed.argv, {
        timeoutMs: effectiveTimeoutMs,
        maxOutputBytes: 4096,
      });
      this.touchActivity(projectId);
      return {
        ok: res.exitCode === 0,
        command: parsed.normalized,
        exitCode: res.exitCode,
        output: res.output,
        truncated: res.truncated,
        mutatesPackages: parsed.mutatesPackages,
        error: res.exitCode !== 0 ? `Command exited with code ${res.exitCode}` : undefined,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : '容器命令执行失败';
      return {
        ok: false,
        command: parsed.normalized,
        exitCode: 1,
        output: '',
        truncated: false,
        mutatesPackages: parsed.mutatesPackages,
        error: message,
      };
    }
  }

  async getLogs(projectId: string, tail = 150): Promise<string> {
    assertValidProjectId(projectId);
    if (!(await this.isAvailable())) return '';
    const containerName = getSandboxContainerName(projectId);
    return this.docker.getContainerLogs(containerName, tail);
  }

  async getPoolSummary(ownerToken: string): Promise<SandboxPoolSummary> {
    const available = await this.isAvailable();
    if (!available) {
      return {
        dockerAvailable: false,
        maxRunning: sandboxConfig.maxRunningPerUser,
        runningCount: 0,
        pausedCount: 0,
        stoppedCount: 0,
        items: [],
      };
    }

    // Strict tenant scoping: query ONLY projects & deployments owned by this ownerToken
    const ownedProjects = await prisma.project.findMany({
      where: { ownerToken, isExample: false },
      select: {
        id: true,
        name: true,
        deployment: {
          select: { slug: true, status: true },
        },
      },
    });
    const ownedProjectMap = new Map(ownedProjects.map((p) => [p.id, p]));
    const ownedSlugSet = new Set(
      ownedProjects.map((p) => p.deployment?.slug).filter((s): s is string => Boolean(s)),
    );

    if (ownedProjectMap.size === 0) {
      return {
        dockerAvailable: true,
        maxRunning: sandboxConfig.maxRunningPerUser,
        runningCount: 0,
        pausedCount: 0,
        stoppedCount: 0,
        items: [],
      };
    }

    await this.reconcileManagedContainers().catch(() => {});

    const userRecords = Array.from(this.records.values())
      .filter((rec) => {
        if (!ownedProjectMap.has(rec.projectId)) return false;
        if (rec.ownerToken && rec.ownerToken !== ownerToken) return false;
        if (rec.kind === 'prod' && (!rec.slug || !ownedSlugSet.has(rec.slug))) return false;
        return true;
      })
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt);

    const items: SandboxStateInfo[] = await Promise.all(
      userRecords.map(async (rec) => {
        const stats =
          rec.containerId && (rec.status === 'running' || rec.status === 'paused')
            ? await this.docker.getContainerStats(rec.containerId, rec.memoryLimitMb)
            : undefined;
        const proj = ownedProjectMap.get(rec.projectId);
        const depStatus: DeploymentStatus | undefined =
          rec.kind === 'prod' && proj?.deployment?.status
            ? proj.deployment.status === 'paused'
              ? 'paused'
              : 'live'
            : undefined;
        const info = this.toStateInfo(rec.projectId, rec, stats, {
          kind: rec.kind,
          slug: rec.slug,
          deploymentStatus: depStatus,
        });
        info.projectName = proj?.name;
        return info;
      }),
    );

    let runningCount = 0;
    let pausedCount = 0;
    let stoppedCount = 0;
    for (const item of items) {
      if (item.status === 'running' || item.status === 'creating') runningCount += 1;
      else if (item.status === 'paused') pausedCount += 1;
      else if (item.status === 'stopped') stoppedCount += 1;
    }

    return {
      dockerAvailable: true,
      maxRunning: sandboxConfig.maxRunningPerUser,
      runningCount,
      pausedCount,
      stoppedCount,
      items,
    };
  }
}
