import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'atoms-router-test-'));
const dbFile = path.join(tempRoot, 'test.db');
process.env.DATABASE_URL = `file:${dbFile}`;
process.env.SANDBOX_WORKSPACES_DIR = path.join(tempRoot, 'sandboxes');
process.env.DEPLOYMENTS_DIR = path.join(tempRoot, 'deployments');

const serverDir = path.resolve(import.meta.dirname, '../apps/server');
execFileSync(
  path.join(serverDir, 'node_modules', '.bin', 'prisma'),
  ['db', 'push', '--skip-generate', '--schema', path.join(serverDir, 'prisma', 'schema.prisma')],
  {
    cwd: serverDir,
    env: { ...process.env, DATABASE_URL: `file:${dbFile}` },
    stdio: 'pipe',
  },
);

const { prisma } = await import('../apps/server/src/db.js');
const { sandboxManager } = await import('../apps/server/src/sandbox/index.js');
const { appRouter } = await import('../apps/server/src/routers/index.js');

const caller = appRouter.createCaller({});

describe('tRPC router: rollback sync consistency & multi-tenant isolation', () => {
  beforeAll(async () => {
    await fs.mkdir(process.env.SANDBOX_WORKSPACES_DIR!, { recursive: true });
    await fs.mkdir(process.env.DEPLOYMENTS_DIR!, { recursive: true });
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('enforces strict multi-tenant ownerToken isolation on get, saveFiles, rollback, and delete', async () => {
    const ownerA = 'usr_tenant_alpha_001';
    const ownerB = 'usr_tenant_beta_002';

    const created = await caller.project.create({
      ownerToken: ownerA,
      name: '私有任务应用',
      sandboxMode: 'browser',
    });

    await expect(
      caller.project.get({ projectId: created.id, ownerToken: ownerB }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      caller.version.rollback({
        projectId: created.id,
        ownerToken: ownerB,
        targetVersion: 1,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      caller.project.saveFiles({
        projectId: created.id,
        ownerToken: ownerB,
        files: { 'src/App.tsx': 'hacked' },
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      caller.project.delete({ projectId: created.id, ownerToken: ownerB }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('aborts rollback cleanly without mutating DB when container syncFiles fails', async () => {
    const ownerToken = 'usr_rollback_fail_001';
    vi.spyOn(sandboxManager, 'isContainerSandboxAvailable').mockResolvedValue(true);

    const created = await caller.project.create({
      ownerToken,
      name: 'Vue 容器清单',
      sandboxMode: 'container',
    });

    const syncSpy = vi.spyOn(sandboxManager.dockerProvider, 'syncFiles').mockResolvedValue();

    // Create v2
    const v2Files = {
      'package.json': JSON.stringify({ dependencies: { vue: '^3.5.13' } }),
      'src/App.vue': '<template><div>v2 list</div></template>',
      'src/main.ts': `import { createApp } from 'vue';`,
    };
    const saved = await caller.project.saveFiles({
      projectId: created.id,
      ownerToken,
      files: v2Files,
      title: 'v2 Vue 3 清单',
    });
    expect(saved.versionNumber).toBe(2);

    // Inject container disk sync failure on rollback -> MUST reject and keep DB on v2
    syncSpy.mockReset();
    syncSpy
      .mockRejectedValueOnce(new Error('ENOSPC: no space left on device'))
      .mockResolvedValueOnce(); // best-effort restore call

    await expect(
      caller.version.rollback({
        projectId: created.id,
        ownerToken,
        targetVersion: 1,
      }),
    ).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: expect.stringContaining('容器工作区同步失败'),
    });

    // Verify DB state was NOT mutated and no fake rollback message was persisted
    const afterFailure = await caller.project.get({ projectId: created.id, ownerToken });
    expect(afterFailure.currentVersion).toBe(2);
    expect(afterFailure.versions.map((v) => v.versionNumber)).toEqual([2, 1]);
    expect(afterFailure.files['src/App.vue']).toBe('<template><div>v2 list</div></template>');
    expect(afterFailure.messages).toHaveLength(0);

    // Verify compensation tried restoring previous v2 files to disk
    expect(syncSpy).toHaveBeenCalledTimes(2);
    expect(syncSpy.mock.calls[1]?.[1]).toMatchObject({
      'src/App.vue': '<template><div>v2 list</div></template>',
    });
  });

  it('aborts project.saveFiles cleanly when container syncFiles fails', async () => {
    const ownerToken = 'usr_save_fail_001';
    vi.spyOn(sandboxManager, 'isContainerSandboxAvailable').mockResolvedValue(true);

    const created = await caller.project.create({
      ownerToken,
      name: '容器保存容错测试',
      sandboxMode: 'container',
    });

    const syncSpy = vi
      .spyOn(sandboxManager.dockerProvider, 'syncFiles')
      .mockRejectedValueOnce(new Error('EACCES: permission denied'))
      .mockResolvedValueOnce();

    await expect(
      caller.project.saveFiles({
        projectId: created.id,
        ownerToken,
        files: {
          'package.json': '{}',
          'src/App.vue': '<template>bad write</template>',
        },
      }),
    ).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: expect.stringContaining('容器工作区同步失败'),
    });

    const project = await caller.project.get({ projectId: created.id, ownerToken });
    expect(project.currentVersion).toBe(1);
    expect(project.versions).toHaveLength(1);
    expect(syncSpy).toHaveBeenCalledTimes(2);
  });

  it('persists new version, rollback message, and synced files when container rollback succeeds and allows continued edits', async () => {
    const ownerToken = 'usr_rollback_ok_001';
    vi.spyOn(sandboxManager, 'isContainerSandboxAvailable').mockResolvedValue(true);
    const syncSpy = vi.spyOn(sandboxManager.dockerProvider, 'syncFiles').mockResolvedValue();

    const created = await caller.project.create({
      ownerToken,
      name: 'Vue 回滚续改验证',
      sandboxMode: 'container',
    });

    await caller.project.saveFiles({
      projectId: created.id,
      ownerToken,
      files: {
        'package.json': JSON.stringify({ dependencies: { vue: '^3.5.13' } }),
        'src/App.vue': '<template><h1>基础清单</h1></template>',
      },
      title: 'Vue 基础清单',
    });

    await caller.project.saveFiles({
      projectId: created.id,
      ownerToken,
      files: {
        'package.json': JSON.stringify({ dependencies: { vue: '^3.5.13' } }),
        'src/App.vue': '<template><h1>带筛选清单</h1></template>',
      },
      title: '增加三态筛选',
    });

    // Rollback to v2 -> creates v4
    const rolled = await caller.version.rollback({
      projectId: created.id,
      ownerToken,
      targetVersion: 2,
    });
    expect(rolled.versionNumber).toBe(4);
    expect(rolled.files['src/App.vue']).toBe('<template><h1>基础清单</h1></template>');
    expect(syncSpy).toHaveBeenLastCalledWith(
      created.id,
      expect.objectContaining({ 'src/App.vue': '<template><h1>基础清单</h1></template>' }),
    );

    // Continue editing on restored v4 -> creates v5
    const continued = await caller.project.saveFiles({
      projectId: created.id,
      ownerToken,
      files: {
        ...rolled.files,
        'src/App.vue': '<template><h1>基础清单 + 计数</h1></template>',
      },
      title: '增加未完成计数',
    });
    expect(continued.versionNumber).toBe(5);

    const finalProject = await caller.project.get({ projectId: created.id, ownerToken });
    expect(finalProject.currentVersion).toBe(5);
    expect(finalProject.files['src/App.vue']).toBe('<template><h1>基础清单 + 计数</h1></template>');
    expect(finalProject.messages.some((m) => m.content.includes('回滚至历史版本 **v2**'))).toBe(
      true,
    );
  });
});
