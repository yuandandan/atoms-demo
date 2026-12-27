import http from 'node:http';
import type {
  ContainerStatus,
  FileMap,
  SandboxPoolSummary,
  SandboxStateInfo,
} from '@atoms-demo/shared';
import { parseFilesJson, prisma } from '../db.js';
import { logError, logInfo } from '../middleware/logger.js';
import { validateSandboxCommand } from './command-guard.js';
import { getSandboxResourceLimits, sandboxConfig } from './config.js';
import { DockerClient, type DockerContainerInspect } from './docker-client.js';
import type { SandboxEndpoint, SandboxExecResult, SandboxProvider } from './provider.js';
import {
  assertValidProjectId,
  deleteWorkspaceFileOnDisk,
  getSandboxContainerName,
  getSandboxHostWorkspaceDir,
  removeSandboxWorkspaceDir,
  syncWorkspaceToDisk,
  upsertWorkspaceFileOnDisk,
} from './workspace-sync.js';

interface ManagedContainerRecord {
  projectId: string;
  containerId?: string;
  containerName: string;
  status: ContainerStatus;
  createdAt: number;
  lastActiveAt: number;
  pausedAt?: number;
  stoppedAt?: number;
  hostPort?: number;
  error?: string;
}

const MANAGED_LABELS = {
  'atoms.managed': 'true',
  'atoms.app': 'atoms-demo',
};

function mapDockerState(inspect: DockerContainerInspect): ContainerStatus {
  if (inspect.State.Paused) return 'paused';
  if (inspect.State.Running) return 'running';
  if (inspect.State.Dead || inspect.State.OOMKilled) return 'error';
  return 'stopped';
}

function extractPublishedPort(inspect: DockerContainerInspect): number | undefined {
  const bindings = inspect.NetworkSettings?.Ports?.[`${sandboxConfig.containerPort}/tcp`];
  const raw = bindings?.[0]?.HostPort;
  if (!raw) return undefined;
  const port = Number.parseInt(raw, 10);
  return Number.isFinite(port) && port > 0 ? port : undefined;
}

/**
 * Production Docker Engine sandbox provider with 4-state lifecycle management,
 * strict cgroup/capability isolation, global concurrency LRU eviction, and idle reaper.
 */
export class DockerSandboxProvider implements SandboxProvider {
  readonly mode = 'container' as const;

  private readonly docker: DockerClient;
  private readonly records = new Map<string, ManagedContainerRecord>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private dockerAvailable = false;
  private lastAvailabilityCheck = 0;
  private reaperTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.docker = new DockerClient(sandboxConfig.dockerSocketPath);
  }

  private withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(projectId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tracked = next.finally(() => {
      if (this.locks.get(projectId) === tracked) {
        this.locks.delete(projectId);
      }
    });
    this.locks.set(projectId, tracked);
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
        maxRunning: sandboxConfig.maxRunning,
        memoryMb: sandboxConfig.memoryMb,
        cpus: sandboxConfig.cpus,
        pidsLimit: sandboxConfig.pidsLimit,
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

    for (const item of containers) {
      const projectId = item.Labels?.['atoms.projectId'];
      if (!projectId) continue;

      const inspect = await this.docker.inspectContainer(item.Id);
      if (!inspect) continue;

      const status = mapDockerState(inspect);
      const containerName = inspect.Name.replace(/^\/+/, '');
      const createdAt = Date.parse(inspect.Created) || item.Created * 1000 || now;
      const existing = this.records.get(projectId);

      this.records.set(projectId, {
        projectId,
        containerId: inspect.Id,
        containerName,
        status,
        createdAt: existing?.createdAt ?? createdAt,
        lastActiveAt: existing?.lastActiveAt ?? now,
        pausedAt: status === 'paused' ? (existing?.pausedAt ?? now) : undefined,
        stoppedAt: status === 'stopped' ? (existing?.stoppedAt ?? now) : undefined,
        hostPort: extractPublishedPort(inspect),
        error: inspect.State.OOMKilled
          ? '容器因内存超限被 OOM 终止'
          : inspect.State.Error || undefined,
      });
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
          projectId: rec.projectId,
          status: rec.status,
        });
      }
    }
  }

  touchActivity(projectId: string): void {
    const rec = this.records.get(projectId);
    if (rec) {
      rec.lastActiveAt = Date.now();
    }
  }

  private toStateInfo(
    projectId: string,
    rec: ManagedContainerRecord | undefined,
    stats?: SandboxStateInfo['stats'],
  ): SandboxStateInfo {
    const status: ContainerStatus = rec?.status ?? 'destroyed';
    return {
      projectId,
      mode: 'container',
      status,
      containerId: rec?.containerId,
      containerName: rec?.containerName ?? getSandboxContainerName(projectId),
      previewUrl: `/sandbox/${projectId}/`,
      createdAt: rec ? new Date(rec.createdAt).toISOString() : undefined,
      lastActiveAt: rec ? new Date(rec.lastActiveAt).toISOString() : undefined,
      pausedAt: rec?.pausedAt ? new Date(rec.pausedAt).toISOString() : undefined,
      stoppedAt: rec?.stoppedAt ? new Date(rec.stoppedAt).toISOString() : undefined,
      idlePauseAfterSec: sandboxConfig.idlePauseAfterSec,
      idleStopAfterSec: sandboxConfig.idleStopAfterSec,
      idleDestroyAfterSec: sandboxConfig.idleDestroyAfterSec,
      limits: getSandboxResourceLimits(),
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

  /**
   * Enforces global SANDBOX_MAX_RUNNING cap (running + paused, since paused containers still hold RAM).
   * Evicts the least-recently-active other container via `docker stop` to release 100% of its memory.
   */
  private async evictLruIfNeeded(targetProjectId: string): Promise<void> {
    const activeOthers = Array.from(this.records.values())
      .filter(
        (r) =>
          r.projectId !== targetProjectId &&
          (r.status === 'running' || r.status === 'paused' || r.status === 'creating'),
      )
      .sort((a, b) => a.lastActiveAt - b.lastActiveAt);

    while (activeOthers.length >= sandboxConfig.maxRunning) {
      const victim = activeOthers.shift()!;
      logInfo('sandbox_lru_evicting', {
        evictedProjectId: victim.projectId,
        evictedStatus: victim.status,
        evictedLastActiveAt: new Date(victim.lastActiveAt).toISOString(),
        requestedBy: targetProjectId,
        maxRunning: sandboxConfig.maxRunning,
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

  private async waitForViteReady(projectId: string, endpoint: SandboxEndpoint): Promise<void> {
    const deadline = Date.now() + sandboxConfig.bootReadyTimeoutMs;
    const probePath = `/sandbox/${projectId}/`;

    while (Date.now() < deadline) {
      const ok = await new Promise<boolean>((resolve) => {
        const req = http.request(
          {
            hostname: endpoint.host,
            port: endpoint.port,
            path: probePath,
            method: 'GET',
            timeout: 1500,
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

      if (ok) return;
      await new Promise((r) => setTimeout(r, 250));
    }

    throw new Error(`沙箱容器启动超时（${sandboxConfig.bootReadyTimeoutMs}ms），Vite 服务未就绪`);
  }

  private async createAndStartContainer(
    projectId: string,
    files: FileMap,
  ): Promise<ManagedContainerRecord> {
    await this.docker.ensureNetwork(sandboxConfig.dockerNetwork);
    await syncWorkspaceToDisk(projectId, files);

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
      Binds: [`${hostWorkspaceDir}:/workspace:rw`],
      Memory: memoryBytes,
      MemorySwap: memorySwapBytes,
      NanoCpus: nanoCpus,
      PidsLimit: sandboxConfig.pidsLimit,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges:true'],
      Privileged: false,
      NetworkMode: sandboxConfig.dockerNetwork,
    };

    const containerConfig: Record<string, unknown> = {
      Image: sandboxConfig.baseImage,
      Hostname: containerName,
      Env: [`ATOMS_PROJECT_ID=${projectId}`, 'NODE_OPTIONS=--max-old-space-size=160'],
      Labels: {
        ...MANAGED_LABELS,
        'atoms.projectId': projectId,
      },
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

    // When running outside Docker (e.g. local macOS Docker Desktop), also bind ephemeral localhost port
    if (!sandboxConfig.runningInsideDocker) {
      hostConfig.PortBindings = {
        [`${sandboxConfig.containerPort}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: '' }],
      };
    }

    const now = Date.now();
    const rec: ManagedContainerRecord = {
      projectId,
      containerName,
      status: 'creating',
      createdAt: now,
      lastActiveAt: now,
    };
    this.records.set(projectId, rec);

    const created = await this.docker.createContainer(containerName, containerConfig);
    rec.containerId = created.Id;

    await this.docker.startContainer(created.Id);
    const inspected = await this.docker.inspectContainer(created.Id);
    if (inspected) {
      rec.hostPort = extractPublishedPort(inspected);
    }

    const endpoint = this.resolveEndpointFromRecord(rec);
    if (endpoint) {
      await this.waitForViteReady(projectId, endpoint);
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

  private resolveEndpointFromRecord(rec: ManagedContainerRecord): SandboxEndpoint | null {
    if (sandboxConfig.runningInsideDocker) {
      return {
        host: rec.containerName,
        port: sandboxConfig.containerPort,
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

  async getUpstreamEndpoint(projectId: string): Promise<SandboxEndpoint | null> {
    const rec = this.records.get(projectId);
    if (!rec || rec.status !== 'running') return null;
    return this.resolveEndpointFromRecord(rec);
  }

  async getStatus(projectId: string, includeStats = false): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    if (!(await this.isAvailable())) {
      return this.toStateInfo(projectId, undefined);
    }

    const containerName = getSandboxContainerName(projectId);
    let rec = this.records.get(projectId);

    // Sync live state from Docker daemon if not currently mid-creation
    if (!rec || rec.status !== 'creating') {
      const inspect = await this.docker.inspectContainer(rec?.containerId ?? containerName);
      if (inspect) {
        const liveStatus = mapDockerState(inspect);
        const now = Date.now();
        rec = {
          projectId,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          status: liveStatus,
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: rec?.lastActiveAt ?? now,
          pausedAt: liveStatus === 'paused' ? (rec?.pausedAt ?? now) : undefined,
          stoppedAt: liveStatus === 'stopped' ? (rec?.stoppedAt ?? now) : undefined,
          hostPort: extractPublishedPort(inspect),
          error: inspect.State.OOMKilled
            ? '容器因内存超限被 OOM 终止'
            : inspect.State.Error || rec?.error,
        };
        this.records.set(projectId, rec);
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

  async ensureRunning(projectId: string, files?: FileMap): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    if (!(await this.refreshAvailability(false))) {
      throw new Error('Docker 容器沙箱引擎当前不可用（未检测到 Docker Daemon 或基础镜像）。');
    }

    return this.withProjectLock(projectId, async () => {
      const containerName = getSandboxContainerName(projectId);
      const inspect = await this.docker.inspectContainer(containerName);
      let rec = this.records.get(projectId);

      // Case 1: Already running -> touch activity & sync files if provided
      if (inspect?.State.Running && !inspect.State.Paused) {
        if (files) {
          await syncWorkspaceToDisk(projectId, files);
        }
        const now = Date.now();
        rec = {
          projectId,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          status: 'running',
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: now,
          hostPort: extractPublishedPort(inspect),
        };
        this.records.set(projectId, rec);
        const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.memoryMb);
        return this.toStateInfo(projectId, rec, stats);
      }

      // Case 2: Paused -> millisecond unpause (already occupies slot, still verify LRU cap)
      if (inspect?.State.Paused) {
        await this.evictLruIfNeeded(projectId);
        await this.docker.unpauseContainer(inspect.Id);
        if (files) {
          await syncWorkspaceToDisk(projectId, files);
        }
        const now = Date.now();
        rec = {
          projectId,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          status: 'running',
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: now,
          hostPort: extractPublishedPort(inspect),
        };
        this.records.set(projectId, rec);
        logInfo('sandbox_container_unpaused', { projectId, containerName });
        const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.memoryMb);
        return this.toStateInfo(projectId, rec, stats);
      }

      // Enforce global maxRunning LRU eviction BEFORE starting/creating container
      await this.evictLruIfNeeded(projectId);
      const resolvedFiles = files ?? (await this.loadProjectFilesFromDb(projectId));

      // Case 3: Stopped container exists -> sync latest DB files + docker start
      if (inspect && !inspect.State.Dead && !inspect.State.OOMKilled) {
        await syncWorkspaceToDisk(projectId, resolvedFiles);
        const now = Date.now();
        rec = {
          projectId,
          containerId: inspect.Id,
          containerName: inspect.Name.replace(/^\/+/, ''),
          status: 'creating',
          createdAt: rec?.createdAt ?? (Date.parse(inspect.Created) || now),
          lastActiveAt: now,
        };
        this.records.set(projectId, rec);

        try {
          await this.docker.startContainer(inspect.Id);
          const freshInspect = await this.docker.inspectContainer(inspect.Id);
          if (freshInspect) {
            rec.hostPort = extractPublishedPort(freshInspect);
          }
          const endpoint = this.resolveEndpointFromRecord(rec);
          if (endpoint) {
            await this.waitForViteReady(projectId, endpoint);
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

      // Case 4: Destroyed / non-existent -> create fresh container
      try {
        const createdRec = await this.createAndStartContainer(projectId, resolvedFiles);
        const stats = createdRec.containerId
          ? await this.docker.getContainerStats(createdRec.containerId, sandboxConfig.memoryMb)
          : undefined;
        return this.toStateInfo(projectId, createdRec, stats);
      } catch (err) {
        const failed = this.records.get(projectId);
        if (failed) {
          failed.status = 'error';
          failed.error = err instanceof Error ? err.message : '容器创建失败';
        }
        throw err;
      }
    });
  }

  async pause(projectId: string): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    return this.withProjectLock(projectId, async () => {
      const containerName = getSandboxContainerName(projectId);
      const inspect = await this.docker.inspectContainer(containerName);
      if (!inspect) {
        return this.toStateInfo(projectId, undefined);
      }
      if (inspect.State.Running && !inspect.State.Paused) {
        await this.docker.pauseContainer(inspect.Id);
      }
      const now = Date.now();
      const prev = this.records.get(projectId);
      const rec: ManagedContainerRecord = {
        projectId,
        containerId: inspect.Id,
        containerName: inspect.Name.replace(/^\/+/, ''),
        status: 'paused',
        createdAt: prev?.createdAt ?? (Date.parse(inspect.Created) || now),
        lastActiveAt: prev?.lastActiveAt ?? now,
        pausedAt: now,
        hostPort: extractPublishedPort(inspect),
      };
      this.records.set(projectId, rec);
      logInfo('sandbox_container_paused', { projectId, containerName });
      const stats = await this.docker.getContainerStats(inspect.Id, sandboxConfig.memoryMb);
      return this.toStateInfo(projectId, rec, stats);
    });
  }

  async stop(projectId: string): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    return this.withProjectLock(projectId, async () => {
      const containerName = getSandboxContainerName(projectId);
      const inspect = await this.docker.inspectContainer(containerName);
      if (!inspect) {
        const prev = this.records.get(projectId);
        if (prev) {
          prev.status = 'destroyed';
          prev.containerId = undefined;
        }
        return this.toStateInfo(projectId, prev);
      }

      const now = Date.now();
      const prev = this.records.get(projectId);
      const rec: ManagedContainerRecord = {
        projectId,
        containerId: inspect.Id,
        containerName: inspect.Name.replace(/^\/+/, ''),
        status: inspect.State.Paused ? 'paused' : 'running',
        createdAt: prev?.createdAt ?? (Date.parse(inspect.Created) || now),
        lastActiveAt: prev?.lastActiveAt ?? now,
      };
      this.records.set(projectId, rec);
      await this.stopContainerInternal(rec);
      logInfo('sandbox_container_stopped', { projectId, containerName });
      return this.toStateInfo(projectId, rec);
    });
  }

  async restart(projectId: string, files?: FileMap): Promise<SandboxStateInfo> {
    await this.stop(projectId);
    return this.ensureRunning(projectId, files);
  }

  async destroy(projectId: string, removeFiles = false): Promise<SandboxStateInfo> {
    assertValidProjectId(projectId);
    return this.withProjectLock(projectId, async () => {
      const containerName = getSandboxContainerName(projectId);
      await this.docker.removeContainer(containerName, true).catch(() => {});
      this.records.delete(projectId);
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

  async upsertFile(projectId: string, filePath: string, content: string): Promise<void> {
    assertValidProjectId(projectId);
    await upsertWorkspaceFileOnDisk(projectId, filePath, content);
    this.touchActivity(projectId);
  }

  async deleteFile(projectId: string, filePath: string): Promise<void> {
    assertValidProjectId(projectId);
    await deleteWorkspaceFileOnDisk(projectId, filePath);
    this.touchActivity(projectId);
  }

  async exec(projectId: string, command: string, timeoutMs = 30_000): Promise<SandboxExecResult> {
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

    this.touchActivity(projectId);
    try {
      const res = await this.docker.execCommand(state.containerId, parsed.argv, {
        timeoutMs,
        maxOutputBytes: 4096,
      });
      this.touchActivity(projectId);
      return {
        ok: res.exitCode === 0,
        command: parsed.normalized,
        exitCode: res.exitCode,
        output: res.output,
        truncated: res.truncated,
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

  async getPoolSummary(): Promise<SandboxPoolSummary> {
    const available = await this.isAvailable();
    if (!available) {
      return {
        dockerAvailable: false,
        maxRunning: sandboxConfig.maxRunning,
        runningCount: 0,
        pausedCount: 0,
        stoppedCount: 0,
        items: [],
      };
    }

    await this.reconcileManagedContainers().catch(() => {});

    const allRecords = Array.from(this.records.values()).sort(
      (a, b) => b.lastActiveAt - a.lastActiveAt,
    );

    // Fetch project names in a single batch query
    const projectIds = allRecords.map((r) => r.projectId);
    const dbProjects =
      projectIds.length > 0
        ? await prisma.project.findMany({
            where: { id: { in: projectIds } },
            select: { id: true, name: true },
          })
        : [];
    const nameMap = new Map(dbProjects.map((p) => [p.id, p.name]));

    const items: SandboxStateInfo[] = await Promise.all(
      allRecords.map(async (rec) => {
        const stats =
          rec.containerId && (rec.status === 'running' || rec.status === 'paused')
            ? await this.docker.getContainerStats(rec.containerId, sandboxConfig.memoryMb)
            : undefined;
        const info = this.toStateInfo(rec.projectId, rec, stats);
        info.projectName = nameMap.get(rec.projectId);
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
      maxRunning: sandboxConfig.maxRunning,
      runningCount,
      pausedCount,
      stoppedCount,
      items,
    };
  }
}
