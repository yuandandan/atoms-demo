import http from 'node:http';
import type { SandboxStats } from '@atoms-demo/shared';

export interface DockerContainerInspect {
  Id: string;
  Name: string;
  Created: string;
  State: {
    Status: string;
    Running: boolean;
    Paused: boolean;
    Restarting: boolean;
    OOMKilled: boolean;
    Dead: boolean;
    Pid: number;
    ExitCode: number;
    Error: string;
    StartedAt: string;
    FinishedAt: string;
  };
  Config?: {
    Image?: string;
    Labels?: Record<string, string>;
  };
  HostConfig?: {
    Memory?: number;
    MemorySwap?: number;
    NanoCpus?: number;
    PidsLimit?: number;
    CapDrop?: string[];
  };
  NetworkSettings?: {
    Ports?: Record<string, Array<{ HostIp: string; HostPort: string }> | null>;
    Networks?: Record<string, { IPAddress?: string }>;
  };
}

export interface DockerContainerListItem {
  Id: string;
  Names: string[];
  Image: string;
  State: string;
  Status: string;
  Created: number;
  Labels: Record<string, string>;
}

export interface DockerExecResult {
  exitCode: number;
  output: string;
  truncated: boolean;
}

interface DockerRawResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

interface DockerRawStats {
  cpu_stats?: {
    cpu_usage?: {
      total_usage?: number;
      percpu_usage?: number[];
    };
    system_cpu_usage?: number;
    online_cpus?: number;
  };
  precpu_stats?: {
    cpu_usage?: {
      total_usage?: number;
    };
    system_cpu_usage?: number;
  };
  memory_stats?: {
    usage?: number;
    limit?: number;
    stats?: {
      inactive_file?: number;
      cache?: number;
    };
  };
  pids_stats?: {
    current?: number;
  };
}

export class DockerApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'DockerApiError';
  }
}

/**
 * Demultiplexes Docker's 8-byte framed stdout/stderr stream into plain UTF-8 text.
 * Falls back cleanly to raw UTF-8 if the payload is not multiplexed.
 */
function demuxDockerStream(buffer: Buffer): string {
  if (buffer.length < 8) {
    return buffer.toString('utf8');
  }

  // Check whether buffer starts with a valid Docker multiplexed header:
  // byte 0 is stream type (0=stdin, 1=stdout, 2=stderr), bytes 1..3 are 0x00
  const looksMultiplexed =
    (buffer[0] === 1 || buffer[0] === 2 || buffer[0] === 3) &&
    buffer[1] === 0 &&
    buffer[2] === 0 &&
    buffer[3] === 0;

  if (!looksMultiplexed) {
    return buffer.toString('utf8');
  }

  const chunks: Buffer[] = [];
  let offset = 0;

  while (offset + 8 <= buffer.length) {
    const streamType = buffer[offset];
    if (
      (streamType !== 0 && streamType !== 1 && streamType !== 2 && streamType !== 3) ||
      buffer[offset + 1] !== 0 ||
      buffer[offset + 2] !== 0 ||
      buffer[offset + 3] !== 0
    ) {
      chunks.push(buffer.subarray(offset));
      break;
    }

    const frameLength = buffer.readUInt32BE(offset + 4);
    const start = offset + 8;
    const end = Math.min(start + frameLength, buffer.length);
    chunks.push(buffer.subarray(start, end));
    offset = start + frameLength;
  }

  return Buffer.concat(chunks).toString('utf8');
}

function stripAnsiCodes(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip terminal ANSI escape sequences
  return text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

/**
 * Zero-dependency Docker Engine HTTP API client over Unix domain socket.
 */
export class DockerClient {
  constructor(private readonly socketPath: string) {}

  private request(
    method: string,
    reqPath: string,
    body?: unknown,
    timeoutMs = 15_000,
    maxResponseBytes?: number,
  ): Promise<DockerRawResponse & { truncated?: boolean }> {
    return new Promise((resolve, reject) => {
      const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
      const headers: Record<string, string | number> = {
        Host: 'localhost',
      };
      if (payload) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = payload.length;
      }

      const req = http.request(
        {
          socketPath: this.socketPath,
          path: reqPath,
          method,
          headers,
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          let truncated = false;

          res.on('data', (chunk: Buffer) => {
            if (maxResponseBytes && totalBytes >= maxResponseBytes) {
              truncated = true;
              return;
            }
            if (maxResponseBytes && totalBytes + chunk.length > maxResponseBytes) {
              chunks.push(chunk.subarray(0, maxResponseBytes - totalBytes));
              totalBytes = maxResponseBytes;
              truncated = true;
              return;
            }
            chunks.push(chunk);
            totalBytes += chunk.length;
          });

          res.on('end', () => {
            resolve({
              statusCode: res.statusCode ?? 500,
              headers: res.headers,
              body: Buffer.concat(chunks),
              truncated,
            });
          });

          res.on('error', reject);
        },
      );

      req.on('timeout', () => {
        req.destroy(new Error(`Docker API timeout (${timeoutMs}ms): ${method} ${reqPath}`));
      });

      req.on('error', reject);

      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }

  private parseErrorMessage(res: DockerRawResponse, fallback: string): string {
    const raw = res.body.toString('utf8').trim();
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as { message?: string };
      return parsed.message || raw;
    } catch {
      return raw;
    }
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.request('GET', '/_ping', undefined, 3000);
      return res.statusCode === 200;
    } catch {
      return false;
    }
  }

  async imageExists(image: string): Promise<boolean> {
    try {
      const res = await this.request(
        'GET',
        `/images/${encodeURIComponent(image)}/json`,
        undefined,
        5000,
      );
      return res.statusCode === 200;
    } catch {
      return false;
    }
  }

  async ensureNetwork(name: string): Promise<void> {
    const check = await this.request(
      'GET',
      `/networks/${encodeURIComponent(name)}`,
      undefined,
      5000,
    );
    if (check.statusCode === 200) return;
    const create = await this.request(
      'POST',
      '/networks/create',
      {
        Name: name,
        Driver: 'bridge',
        CheckDuplicate: true,
        Labels: {
          'atoms.app': 'atoms-demo',
        },
      },
      10_000,
    );
    if (create.statusCode >= 400 && create.statusCode !== 409) {
      throw new DockerApiError(
        create.statusCode,
        this.parseErrorMessage(create, `Failed to create Docker network ${name}`),
      );
    }
  }

  async createContainer(name: string, config: Record<string, unknown>): Promise<{ Id: string }> {
    const res = await this.request(
      'POST',
      `/containers/create?name=${encodeURIComponent(name)}`,
      config,
      15_000,
    );
    if (res.statusCode >= 400) {
      throw new DockerApiError(
        res.statusCode,
        this.parseErrorMessage(res, `Failed to create container ${name}`),
      );
    }
    return JSON.parse(res.body.toString('utf8')) as { Id: string };
  }

  async startContainer(idOrName: string): Promise<void> {
    const res = await this.request(
      'POST',
      `/containers/${encodeURIComponent(idOrName)}/start`,
      undefined,
      15_000,
    );
    if (res.statusCode >= 400 && res.statusCode !== 304) {
      throw new DockerApiError(
        res.statusCode,
        this.parseErrorMessage(res, `Failed to start container ${idOrName}`),
      );
    }
  }

  async stopContainer(idOrName: string, timeoutSec = 5): Promise<void> {
    const res = await this.request(
      'POST',
      `/containers/${encodeURIComponent(idOrName)}/stop?t=${timeoutSec}`,
      undefined,
      (timeoutSec + 10) * 1000,
    );
    if (res.statusCode >= 400 && res.statusCode !== 304 && res.statusCode !== 404) {
      throw new DockerApiError(
        res.statusCode,
        this.parseErrorMessage(res, `Failed to stop container ${idOrName}`),
      );
    }
  }

  async pauseContainer(idOrName: string): Promise<void> {
    const res = await this.request(
      'POST',
      `/containers/${encodeURIComponent(idOrName)}/pause`,
      undefined,
      10_000,
    );
    if (res.statusCode >= 400) {
      throw new DockerApiError(
        res.statusCode,
        this.parseErrorMessage(res, `Failed to pause container ${idOrName}`),
      );
    }
  }

  async unpauseContainer(idOrName: string): Promise<void> {
    const res = await this.request(
      'POST',
      `/containers/${encodeURIComponent(idOrName)}/unpause`,
      undefined,
      10_000,
    );
    if (res.statusCode >= 400) {
      throw new DockerApiError(
        res.statusCode,
        this.parseErrorMessage(res, `Failed to unpause container ${idOrName}`),
      );
    }
  }

  async removeContainer(idOrName: string, force = true): Promise<void> {
    const res = await this.request(
      'DELETE',
      `/containers/${encodeURIComponent(idOrName)}?force=${force ? 'true' : 'false'}&v=true`,
      undefined,
      15_000,
    );
    if (res.statusCode >= 400 && res.statusCode !== 404) {
      throw new DockerApiError(
        res.statusCode,
        this.parseErrorMessage(res, `Failed to remove container ${idOrName}`),
      );
    }
  }

  async inspectContainer(idOrName: string): Promise<DockerContainerInspect | null> {
    const res = await this.request(
      'GET',
      `/containers/${encodeURIComponent(idOrName)}/json`,
      undefined,
      8000,
    );
    if (res.statusCode === 404) return null;
    if (res.statusCode >= 400) {
      throw new DockerApiError(
        res.statusCode,
        this.parseErrorMessage(res, `Failed to inspect container ${idOrName}`),
      );
    }
    return JSON.parse(res.body.toString('utf8')) as DockerContainerInspect;
  }

  async listContainers(labels?: Record<string, string>): Promise<DockerContainerListItem[]> {
    let query = '?all=true';
    if (labels && Object.keys(labels).length > 0) {
      const labelFilters = Object.entries(labels).map(([k, v]) => `${k}=${v}`);
      const filters = JSON.stringify({ label: labelFilters });
      query += `&filters=${encodeURIComponent(filters)}`;
    }
    const res = await this.request('GET', `/containers/json${query}`, undefined, 8000);
    if (res.statusCode >= 400) {
      throw new DockerApiError(
        res.statusCode,
        this.parseErrorMessage(res, 'Failed to list containers'),
      );
    }
    return JSON.parse(res.body.toString('utf8')) as DockerContainerListItem[];
  }

  async getContainerStats(
    idOrName: string,
    fallbackLimitMb: number,
  ): Promise<SandboxStats | undefined> {
    try {
      const res = await this.request(
        'GET',
        `/containers/${encodeURIComponent(idOrName)}/stats?stream=false`,
        undefined,
        6000,
      );
      if (res.statusCode !== 200) return undefined;
      const stats = JSON.parse(res.body.toString('utf8')) as DockerRawStats;

      const totalUsage = stats.cpu_stats?.cpu_usage?.total_usage ?? 0;
      const preTotalUsage = stats.precpu_stats?.cpu_usage?.total_usage ?? 0;
      const systemUsage = stats.cpu_stats?.system_cpu_usage ?? 0;
      const preSystemUsage = stats.precpu_stats?.system_cpu_usage ?? 0;
      const cpuDelta = totalUsage - preTotalUsage;
      const systemDelta = systemUsage - preSystemUsage;
      const onlineCpus =
        stats.cpu_stats?.online_cpus || stats.cpu_stats?.cpu_usage?.percpu_usage?.length || 1;
      const rawCpu =
        systemDelta > 0 && cpuDelta > 0 ? (cpuDelta / systemDelta) * onlineCpus * 100 : 0;

      const rawMemUsage = stats.memory_stats?.usage ?? 0;
      const cacheBytes =
        stats.memory_stats?.stats?.inactive_file ?? stats.memory_stats?.stats?.cache ?? 0;
      const usedBytes = Math.max(0, rawMemUsage - cacheBytes);
      const limitBytes =
        stats.memory_stats?.limit && stats.memory_stats.limit > 0
          ? stats.memory_stats.limit
          : fallbackLimitMb * 1024 * 1024;

      const memoryMb = Number((usedBytes / (1024 * 1024)).toFixed(1));
      const memoryLimitMb = Number((limitBytes / (1024 * 1024)).toFixed(0));
      const memoryPercent =
        memoryLimitMb > 0 ? Number(Math.min(100, (memoryMb / memoryLimitMb) * 100).toFixed(1)) : 0;

      return {
        cpuPercent: Number(Math.max(0, rawCpu).toFixed(1)),
        memoryMb,
        memoryLimitMb: Math.max(1, memoryLimitMb),
        memoryPercent,
        pids: stats.pids_stats?.current ?? 0,
      };
    } catch {
      return undefined;
    }
  }

  async getContainerLogs(idOrName: string, tail = 150): Promise<string> {
    const safeTail = Math.max(1, Math.min(500, tail));
    const res = await this.request(
      'GET',
      `/containers/${encodeURIComponent(idOrName)}/logs?stdout=true&stderr=true&timestamps=false&tail=${safeTail}`,
      undefined,
      8000,
      128 * 1024,
    );
    if (res.statusCode === 404) return '';
    if (res.statusCode >= 400) {
      throw new DockerApiError(
        res.statusCode,
        this.parseErrorMessage(res, `Failed to read container logs for ${idOrName}`),
      );
    }
    return stripAnsiCodes(demuxDockerStream(res.body));
  }

  async execCommand(
    idOrName: string,
    cmd: string[],
    options?: { timeoutMs?: number; maxOutputBytes?: number; extraEnv?: string[] },
  ): Promise<DockerExecResult> {
    const timeoutMs = options?.timeoutMs ?? 30_000;
    const maxOutputBytes = options?.maxOutputBytes ?? 4096;

    const createRes = await this.request(
      'POST',
      `/containers/${encodeURIComponent(idOrName)}/exec`,
      {
        AttachStdout: true,
        AttachStderr: true,
        Tty: false,
        WorkingDir: '/opt/sandbox/workspace',
        Env: [
          'PATH=/opt/sandbox/workspace/node_modules/.bin:/opt/sandbox/node_modules/.bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
          'NODE_OPTIONS=--max-old-space-size=256',
          'CI=true',
          ...(options?.extraEnv ?? []),
        ],
        Cmd: cmd,
      },
      10_000,
    );

    if (createRes.statusCode >= 400) {
      throw new DockerApiError(
        createRes.statusCode,
        this.parseErrorMessage(createRes, `Failed to create exec in container ${idOrName}`),
      );
    }

    const { Id: execId } = JSON.parse(createRes.body.toString('utf8')) as { Id: string };

    // Read a bit extra before demux so 8-byte headers don't artificially shrink 4KB output
    const startRes = await this.request(
      'POST',
      `/exec/${encodeURIComponent(execId)}/start`,
      { Detach: false, Tty: false },
      timeoutMs,
      maxOutputBytes * 3,
    );

    if (startRes.statusCode >= 400) {
      throw new DockerApiError(
        startRes.statusCode,
        this.parseErrorMessage(startRes, `Failed to run exec ${execId}`),
      );
    }

    let exitCode = 0;
    const inspectRes = await this.request(
      'GET',
      `/exec/${encodeURIComponent(execId)}/json`,
      undefined,
      5000,
    );
    if (inspectRes.statusCode === 200) {
      const parsed = JSON.parse(inspectRes.body.toString('utf8')) as { ExitCode?: number };
      exitCode = typeof parsed.ExitCode === 'number' ? parsed.ExitCode : 0;
    }

    let decoded = stripAnsiCodes(demuxDockerStream(startRes.body)).trimEnd();
    let truncated = Boolean(startRes.truncated);
    if (Buffer.byteLength(decoded, 'utf8') > maxOutputBytes) {
      decoded = Buffer.from(decoded, 'utf8').subarray(0, maxOutputBytes).toString('utf8');
      truncated = true;
    }

    return {
      exitCode,
      output: decoded,
      truncated,
    };
  }
}
