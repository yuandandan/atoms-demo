import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const scriptPath = path.resolve(import.meta.dirname, '../docker/sandbox/atoms-pkg.mjs');

describe('docker/sandbox/atoms-pkg.mjs guard & preinstalled skip behavior', () => {
  let tempRoot = '';
  let sandboxRoot = '';
  let workspaceDir = '';

  beforeAll(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'atoms-pkg-test-'));
    sandboxRoot = path.join(tempRoot, 'sandbox');
    workspaceDir = path.join(sandboxRoot, 'workspace');
    await fs.mkdir(workspaceDir, { recursive: true });
    await fs.writeFile(
      path.join(sandboxRoot, 'package.json'),
      JSON.stringify({
        dependencies: { vue: '^3.5.13', react: '^18.3.1', 'lucide-react': '^0.468.0' },
        devDependencies: { vite: '^6.2.5' },
      }),
    );
    await fs.writeFile(
      path.join(workspaceDir, 'package.json'),
      JSON.stringify({ name: 'test-app', type: 'module', dependencies: {} }),
    );
  });

  afterAll(async () => {
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('skips pre-installed base packages immediately without hitting npm network', () => {
    const stdout = execFileSync('node', [scriptPath, 'install', 'vue', 'react', 'lucide-react'], {
      env: {
        ...process.env,
        SANDBOX_DEPS_ROOT: sandboxRoot,
        SANDBOX_WORKSPACE_DIR: workspaceDir,
      },
      encoding: 'utf8',
    });
    expect(stdout).toContain('Pre-installed in base sandbox (skipped): vue, react, lucide-react');
  });

  it('rejects blocked heavy binaries and malformed package specifiers', () => {
    for (const bad of ['playwright', 'better-sqlite3', 'git+https://evil/repo.git', '../local']) {
      let failed = false;
      try {
        execFileSync('node', [scriptPath, 'install', bad], {
          env: {
            ...process.env,
            SANDBOX_DEPS_ROOT: sandboxRoot,
            SANDBOX_WORKSPACE_DIR: workspaceDir,
          },
          stdio: 'pipe',
        });
      } catch {
        failed = true;
      }
      expect(failed, `expected atoms-pkg to reject "${bad}"`).toBe(true);
    }
  });
});
