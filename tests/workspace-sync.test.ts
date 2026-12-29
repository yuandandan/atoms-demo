import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'atoms-sync-test-'));
process.env.SANDBOX_WORKSPACES_DIR = path.join(tempRoot, 'sandboxes');
process.env.DEPLOYMENTS_DIR = path.join(tempRoot, 'deployments');

const {
  freezeDeploymentFiles,
  getDeploymentDir,
  getSandboxWorkspaceDir,
  readExtraDependenciesFromDisk,
  syncWorkspaceToDisk,
  upsertWorkspaceFileOnDisk,
} = await import('../apps/server/src/sandbox/workspace-sync.js');

describe('workspace-sync multi-framework scaffolding & deployment freeze', () => {
  beforeAll(async () => {
    await fs.mkdir(process.env.SANDBOX_WORKSPACES_DIR!, { recursive: true });
    await fs.mkdir(process.env.DEPLOYMENTS_DIR!, { recursive: true });
  });

  afterAll(async () => {
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('generates Vue 3 Vite/TS/HTML scaffolding and preserves extra npm dependencies', async () => {
    const projectId = 'proj_vue_game';
    const files = {
      'package.json': JSON.stringify({
        name: 'star-seed-vue',
        dependencies: {
          vue: '^3.5.13',
          pinia: '^3.0.1',
          echarts: '^5.6.0',
        },
      }),
      'src/App.vue':
        '<script setup lang="ts">\nconst score = 0;\n</script>\n<template><div>{{ score }}</div></template>',
      'src/main.ts': `import { createApp } from 'vue';\nimport App from './App.vue';\ncreateApp(App).mount('#app');\n`,
      'server/index.ts': `import { Hono } from 'hono';\nimport { startServer } from './runtime';\nconst app = new Hono();\nstartServer(app);\n`,
    };

    const dir = await syncWorkspaceToDisk(projectId, files);

    const viteConfig = await fs.readFile(path.join(dir, 'vite.config.ts'), 'utf8');
    const tsConfig = JSON.parse(await fs.readFile(path.join(dir, 'tsconfig.json'), 'utf8'));
    const diskPkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'));
    const indexHtml = await fs.readFile(path.join(dir, 'index.html'), 'utf8');
    const envDts = await fs.readFile(path.join(dir, '.atoms-env.d.ts'), 'utf8');
    const bridge = await fs.readFile(path.join(dir, 'src', 'lib', 'preview-bridge.ts'), 'utf8');

    expect(viteConfig).toContain("import vue from '@vitejs/plugin-vue'");
    expect(viteConfig).toContain('plugins: [vue()]');
    expect(tsConfig.compilerOptions.jsx).toBe('preserve');
    expect(tsConfig.compilerOptions.jsxImportSource).toBe('vue');
    expect(diskPkg.scripts.typecheck).toBe('vue-tsc --noEmit');
    // Pre-installed vue is excluded from disk package.json, while extra deps are preserved
    expect(diskPkg.dependencies).toEqual({ echarts: '^5.6.0', pinia: '^3.0.1' });
    expect(indexHtml).toContain('<div id="app"></div>');
    expect(indexHtml).toContain('<script type="module" src="/src/main.ts"></script>');
    expect(envDts).toContain("declare module '*.vue'");
    expect(bridge).not.toContain("import React from 'react'");

    const extra = await readExtraDependenciesFromDisk(projectId);
    expect(extra).toEqual({ echarts: '^5.6.0', pinia: '^3.0.1' });
  });

  it('hot-switches scaffolding from React starter to Vue 3 during incremental file upserts', async () => {
    const projectId = 'proj_live_switch';
    const initialReactFiles = {
      'package.json': JSON.stringify({ dependencies: { react: '^18.3.1' } }),
      'src/App.tsx': 'export default function App() { return <div>Starter</div>; }',
      'src/main.tsx': `import { createRoot } from 'react-dom/client';`,
    };
    const dir = await syncWorkspaceToDisk(projectId, initialReactFiles);
    expect(await fs.readFile(path.join(dir, 'vite.config.ts'), 'utf8')).toContain(
      '@vitejs/plugin-react',
    );

    const vueApp =
      '<script setup lang="ts">\nconst ok = true;\n</script>\n<template><p>{{ ok }}</p></template>';
    const vueMain = `import { createApp } from 'vue';\nimport App from './App.vue';\ncreateApp(App).mount('#app');`;
    const nextFiles = {
      ...initialReactFiles,
      'src/App.vue': vueApp,
      'src/main.ts': vueMain,
    };

    await upsertWorkspaceFileOnDisk(projectId, 'src/App.vue', vueApp, nextFiles);
    await upsertWorkspaceFileOnDisk(projectId, 'src/main.ts', vueMain, nextFiles);

    const updatedVite = await fs.readFile(path.join(dir, 'vite.config.ts'), 'utf8');
    const updatedHtml = await fs.readFile(path.join(dir, 'index.html'), 'utf8');
    expect(updatedVite).toContain('@vitejs/plugin-vue');
    expect(updatedHtml).toContain('/src/main.ts');
    expect(updatedHtml).toContain('id="app"');
  });

  it('supports Svelte and custom Vanilla HTML projects without overwriting custom DOM structure', async () => {
    const svelteDir = await syncWorkspaceToDisk('proj_svelte', {
      'package.json': JSON.stringify({ dependencies: { svelte: '^5.25.0' } }),
      'src/App.svelte': '<script>let count = $state(0);</script><button>{count}</button>',
      'src/main.ts': `import { mount } from 'svelte'; import App from './App.svelte'; mount(App, { target: document.getElementById('app')! });`,
    });
    expect(await fs.readFile(path.join(svelteDir, 'vite.config.ts'), 'utf8')).toContain(
      '@sveltejs/vite-plugin-svelte',
    );

    const vanillaDir = await syncWorkspaceToDisk('proj_vanilla', {
      'package.json': JSON.stringify({ dependencies: { three: '^0.172.0' } }),
      'index.html':
        '<!doctype html><html><head><title>Canvas Game</title></head><body><canvas id="stage"></canvas><script type="module" src="/src/main.ts"></script></body></html>',
      'src/main.ts': 'const c = document.getElementById("stage"); console.log(c);',
    });
    const vanillaVite = await fs.readFile(path.join(vanillaDir, 'vite.config.ts'), 'utf8');
    const vanillaHtml = await fs.readFile(path.join(vanillaDir, 'index.html'), 'utf8');
    expect(vanillaVite).toContain('plugins: []');
    expect(vanillaHtml).toContain('<canvas id="stage"></canvas>');
    expect(vanillaHtml).toContain('window.__ATOMS_PROJECT_ID__');
  });

  it('removes stale files on rollback sync while preserving data/ and project-local node_modules/', async () => {
    const projectId = 'proj_stale_cleanup';
    const dir = await syncWorkspaceToDisk(projectId, {
      'package.json': JSON.stringify({ dependencies: { react: '^18.3.1' } }),
      'src/App.tsx': 'export default function App() { return null; }',
      'src/OldFeature.tsx': 'export const old = 1;',
    });

    await fs.writeFile(path.join(dir, 'data', 'app.db'), 'sqlite-data');
    await fs.mkdir(path.join(dir, 'node_modules', 'demo-pkg'), { recursive: true });
    await fs.writeFile(path.join(dir, 'node_modules', 'demo-pkg', 'index.js'), 'export default 1;');

    await syncWorkspaceToDisk(projectId, {
      'package.json': JSON.stringify({ dependencies: { react: '^18.3.1' } }),
      'src/App.tsx': 'export default function App() { return <div>v1</div>; }',
    });

    await expect(fs.access(path.join(dir, 'src', 'OldFeature.tsx'))).rejects.toThrow();
    expect(await fs.readFile(path.join(dir, 'data', 'app.db'), 'utf8')).toBe('sqlite-data');
    expect(await fs.readFile(path.join(dir, 'node_modules', 'demo-pkg', 'index.js'), 'utf8')).toBe(
      'export default 1;',
    );
  });

  it('freezes dist/, server/, and project-local node_modules while preserving existing live production DB', async () => {
    const projectId = 'proj_freeze';
    const slug = 'freeze-app-1';
    const workspaceDir = getSandboxWorkspaceDir(projectId);
    await fs.mkdir(path.join(workspaceDir, 'dist'), { recursive: true });
    await fs.mkdir(path.join(workspaceDir, 'server'), { recursive: true });
    await fs.mkdir(path.join(workspaceDir, 'data'), { recursive: true });
    await fs.mkdir(path.join(workspaceDir, 'node_modules', 'dayjs'), { recursive: true });

    await fs.writeFile(path.join(workspaceDir, 'dist', 'index.html'), '<html>v1</html>');
    await fs.writeFile(path.join(workspaceDir, 'server', 'index.ts'), 'export const v = 1;');
    await fs.writeFile(
      path.join(workspaceDir, 'package.json'),
      '{"dependencies":{"dayjs":"^1.11.0"}}',
    );
    await fs.writeFile(
      path.join(workspaceDir, 'node_modules', 'dayjs', 'index.js'),
      'module.exports = {};',
    );
    await fs.writeFile(path.join(workspaceDir, 'data', 'app.db'), 'seed-db');

    await freezeDeploymentFiles(projectId, slug);
    const deployDir = getDeploymentDir(slug);
    expect(await fs.readFile(path.join(deployDir, 'data', 'app.db'), 'utf8')).toBe('seed-db');
    expect(
      await fs.readFile(path.join(deployDir, 'node_modules', 'dayjs', 'index.js'), 'utf8'),
    ).toBe('module.exports = {};');

    // Simulate live production writes, then re-publish v2 -> live prod DB MUST be preserved
    await fs.writeFile(path.join(deployDir, 'data', 'app.db'), 'live-user-production-data');
    await fs.writeFile(path.join(workspaceDir, 'dist', 'index.html'), '<html>v2</html>');

    await freezeDeploymentFiles(projectId, slug);
    expect(await fs.readFile(path.join(deployDir, 'dist', 'index.html'), 'utf8')).toBe(
      '<html>v2</html>',
    );
    expect(await fs.readFile(path.join(deployDir, 'data', 'app.db'), 'utf8')).toBe(
      'live-user-production-data',
    );
  });
});
