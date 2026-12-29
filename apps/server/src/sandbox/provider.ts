import type {
  FileMap,
  SandboxMode,
  SandboxPoolSummary,
  SandboxStateInfo,
} from '@atoms-demo/shared';
import { getSandboxResourceLimits, sandboxConfig } from './config.js';

export interface SandboxExecResult {
  ok: boolean;
  command: string;
  exitCode: number;
  output: string;
  truncated: boolean;
  error?: string;
  mutatesPackages?: boolean;
}

export interface SandboxEndpoint {
  host: string;
  port: number;
}

/**
 * Unified abstraction for preview/execution sandboxes.
 * Allows seamless coexistence of Browser (Sandpack) and Backend (Docker Container) engines,
 * and future extension to E2B / Daytona / Firecracker microVMs.
 */
export interface SandboxProvider {
  readonly mode: SandboxMode;
  init(): Promise<void>;
  isAvailable(): Promise<boolean>;
  getStatus(projectId: string, includeStats?: boolean): Promise<SandboxStateInfo>;
  ensureRunning(projectId: string, files?: FileMap, ownerToken?: string): Promise<SandboxStateInfo>;
  pause(projectId: string): Promise<SandboxStateInfo>;
  stop(projectId: string): Promise<SandboxStateInfo>;
  restart(projectId: string, files?: FileMap, ownerToken?: string): Promise<SandboxStateInfo>;
  destroy(projectId: string, removeFiles?: boolean): Promise<SandboxStateInfo>;
  syncFiles(projectId: string, files: FileMap): Promise<void>;
  upsertFile(
    projectId: string,
    filePath: string,
    content: string,
    fullFiles?: FileMap,
  ): Promise<void>;
  deleteFile(projectId: string, filePath: string, fullFiles?: FileMap): Promise<void>;
  exec(projectId: string, command: string, timeoutMs?: number): Promise<SandboxExecResult>;
  getLogs(projectId: string, tail?: number): Promise<string>;
  getPoolSummary(ownerToken: string): Promise<SandboxPoolSummary>;
  touchActivity(projectId: string): void;
  getUpstreamEndpoint(projectId: string): Promise<SandboxEndpoint | null>;
}

/**
 * Client-side Sandpack browser sandbox provider (zero server compute).
 */
export class BrowserSandboxProvider implements SandboxProvider {
  readonly mode: SandboxMode = 'browser';

  async init(): Promise<void> {}

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async getStatus(projectId: string): Promise<SandboxStateInfo> {
    return {
      projectId,
      mode: 'browser',
      status: 'running',
      idlePauseAfterSec: sandboxConfig.idlePauseAfterSec,
      idleStopAfterSec: sandboxConfig.idleStopAfterSec,
      idleDestroyAfterSec: sandboxConfig.idleDestroyAfterSec,
      limits: getSandboxResourceLimits(),
    };
  }

  async ensureRunning(projectId: string): Promise<SandboxStateInfo> {
    return this.getStatus(projectId);
  }

  async pause(projectId: string): Promise<SandboxStateInfo> {
    return this.getStatus(projectId);
  }

  async stop(projectId: string): Promise<SandboxStateInfo> {
    return this.getStatus(projectId);
  }

  async restart(projectId: string): Promise<SandboxStateInfo> {
    return this.getStatus(projectId);
  }

  async destroy(projectId: string): Promise<SandboxStateInfo> {
    return this.getStatus(projectId);
  }

  async syncFiles(): Promise<void> {}
  async upsertFile(): Promise<void> {}
  async deleteFile(): Promise<void> {}

  async exec(_projectId: string, command: string): Promise<SandboxExecResult> {
    return {
      ok: false,
      command,
      exitCode: 1,
      output: '',
      truncated: false,
      error: 'Browser sandbox mode does not support server-side command execution.',
    };
  }

  async getLogs(): Promise<string> {
    return '';
  }

  async getPoolSummary(_ownerToken: string): Promise<SandboxPoolSummary> {
    return {
      dockerAvailable: false,
      maxRunning: sandboxConfig.maxRunningPerUser,
      runningCount: 0,
      pausedCount: 0,
      stoppedCount: 0,
      items: [],
    };
  }

  touchActivity(): void {}

  async getUpstreamEndpoint(): Promise<SandboxEndpoint | null> {
    return null;
  }
}
