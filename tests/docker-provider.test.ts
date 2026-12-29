import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type {
  DockerClient,
  DockerContainerInspect,
} from '../apps/server/src/sandbox/docker-client.js';

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'atoms-provider-test-'));
process.env.SANDBOX_WORKSPACES_DIR = path.join(tempRoot, 'sandboxes');
process.env.DEPLOYMENTS_DIR = path.join(tempRoot, 'deployments');

const { DockerSandboxProvider } = await import('../apps/server/src/sandbox/docker-provider.js');

function makeInspect(
  overrides: Partial<DockerContainerInspect> & { id: string; name: string; ownerToken: string },
): DockerContainerInspect {
  return {
    Id: overrides.id,
    Name: `/${overrides.name}`,
    Created: new Date().toISOString(),
    State: {
      Status: 'running',
      Running: true,
      Paused: false,
      Restarting: false,
      OOMKilled: false,
      Dead: false,
      Pid: 100,
      ExitCode: 0,
      Error: '',
      StartedAt: new Date().toISOString(),
      FinishedAt: '',
      ...(overrides.State ?? {}),
    },
    Config: {
      Image: 'atoms-sandbox-base:latest',
      Labels: {
        'atoms.managed': 'true',
        'atoms.app': 'atoms-demo',
        'atoms.layout': 'v2',
        'atoms.owner_token': overrides.ownerToken,
      },
      ...(overrides.Config ?? {}),
    },
    HostConfig: {
      Memory: 512 * 1024 * 1024,
      ...(overrides.HostConfig ?? {}),
    },
    NetworkSettings: {
      Ports: {
        '5173/tcp': [{ HostIp: '127.0.0.1', HostPort: '45173' }],
      },
      ...(overrides.NetworkSettings ?? {}),
    },
  };
}

describe('DockerSandboxProvider scheduling, LRU isolation, and exec routing', () => {
  beforeAll(async () => {
    await fs.mkdir(process.env.SANDBOX_WORKSPACES_DIR!, { recursive: true });
    await fs.mkdir(process.env.DEPLOYMENTS_DIR!, { recursive: true });
  });

  afterAll(async () => {
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('evicts only the requesting user oldest container when per-user quota is reached without touching other tenants', async () => {
    const stoppedIds: string[] = [];
    const containers = new Map<string, DockerContainerInspect>();

    const mockDocker = {
      ping: vi.fn(async () => true),
      imageExists: vi.fn(async () => true),
      ensureNetwork: vi.fn(async () => {}),
      listContainers: vi.fn(async () => [
        {
          Id: 'cid-a1',
          Names: ['/atoms-sb-proj_a1'],
          Image: 'atoms-sandbox-base:latest',
          State: 'running',
          Status: 'Up',
          Created: 1000,
          Labels: {
            'atoms.managed': 'true',
            'atoms.kind': 'dev',
            'atoms.projectId': 'proj_a1',
            'atoms.owner_token': 'usr_alpha',
          },
        },
        {
          Id: 'cid-a2',
          Names: ['/atoms-sb-proj_a2'],
          Image: 'atoms-sandbox-base:latest',
          State: 'running',
          Status: 'Up',
          Created: 2000,
          Labels: {
            'atoms.managed': 'true',
            'atoms.kind': 'dev',
            'atoms.projectId': 'proj_a2',
            'atoms.owner_token': 'usr_alpha',
          },
        },
        {
          Id: 'cid-b1',
          Names: ['/atoms-sb-proj_b1'],
          Image: 'atoms-sandbox-base:latest',
          State: 'running',
          Status: 'Up',
          Created: 500, // Even older than user A's containers, MUST NOT be evicted!
          Labels: {
            'atoms.managed': 'true',
            'atoms.kind': 'dev',
            'atoms.projectId': 'proj_b1',
            'atoms.owner_token': 'usr_beta',
          },
        },
      ]),
      inspectContainer: vi.fn(async (idOrName: string) => containers.get(idOrName) ?? null),
      createContainer: vi.fn(async (name: string) => {
        const id = `cid-${name}`;
        containers.set(name, makeInspect({ id, name, ownerToken: 'usr_alpha' }));
        containers.set(id, containers.get(name)!);
        return { Id: id };
      }),
      startContainer: vi.fn(async () => {}),
      stopContainer: vi.fn(async (id: string) => {
        stoppedIds.push(id);
      }),
      unpauseContainer: vi.fn(async () => {}),
      removeContainer: vi.fn(async () => {}),
      getContainerStats: vi.fn(async () => undefined),
      execCommand: vi.fn(async () => ({ exitCode: 0, output: 'ok', truncated: false })),
      getContainerLogs: vi.fn(async () => ''),
    } as unknown as DockerClient;

    containers.set(
      'cid-a1',
      makeInspect({ id: 'cid-a1', name: 'atoms-sb-proj_a1', ownerToken: 'usr_alpha' }),
    );
    containers.set(
      'cid-a2',
      makeInspect({ id: 'cid-a2', name: 'atoms-sb-proj_a2', ownerToken: 'usr_alpha' }),
    );
    containers.set(
      'cid-b1',
      makeInspect({ id: 'cid-b1', name: 'atoms-sb-proj_b1', ownerToken: 'usr_beta' }),
    );

    const provider = new DockerSandboxProvider(mockDocker);
    // Stub HTTP readiness probe so no real TCP port is needed
    vi.spyOn(provider as any, 'waitForEndpointReady').mockResolvedValue(undefined);
    vi.spyOn(provider as any, 'probeHttpReady').mockResolvedValue(true);

    await provider.init();

    // Make proj_a2 more recently active than proj_a1, while proj_b1 stays oldest globally
    const recordsMap = (provider as any).records as Map<string, { lastActiveAt: number }>;
    recordsMap.get('dev:proj_b1')!.lastActiveAt = 100;
    recordsMap.get('dev:proj_a1')!.lastActiveAt = 200;
    recordsMap.get('dev:proj_a2')!.lastActiveAt = 300;

    // User A starts a 3rd container -> should evict cid-a1 only, leaving cid-b1 untouched
    await provider.ensureRunning(
      'proj_a3',
      { 'package.json': '{}', 'src/App.vue': '<template>ok</template>' },
      'usr_alpha',
    );

    expect(stoppedIds).toEqual(['cid-a1']);
    expect(stoppedIds).not.toContain('cid-b1');
  });

  it('routes npm install exec calls through atoms-pkg with extended timeout and mutatesPackages flag', async () => {
    const execSpy = vi.fn(async () => ({
      exitCode: 0,
      output: '[atoms-pkg] Installed echarts',
      truncated: false,
    }));

    const runningInspect = makeInspect({
      id: 'cid-run-1',
      name: 'atoms-sb-proj_exec',
      ownerToken: 'usr_exec',
    });

    const mockDocker = {
      ping: vi.fn(async () => true),
      imageExists: vi.fn(async () => true),
      inspectContainer: vi.fn(async () => runningInspect),
      getContainerStats: vi.fn(async () => undefined),
      execCommand: execSpy,
    } as unknown as DockerClient;

    const provider = new DockerSandboxProvider(mockDocker);
    vi.spyOn(provider as any, 'probeHttpReady').mockResolvedValue(true);

    const res = await provider.exec('proj_exec', 'npm install echarts');
    expect(res.ok).toBe(true);
    expect(res.mutatesPackages).toBe(true);
    expect(execSpy).toHaveBeenCalledWith(
      'cid-run-1',
      ['node', '/usr/local/bin/atoms-pkg', 'install', 'echarts'],
      expect.objectContaining({ timeoutMs: 65_000 }),
    );
  });
});
