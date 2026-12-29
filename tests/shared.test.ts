import {
  PROTECTED_FILES,
  UNDELETABLE_FILES,
  detectEntryScript,
  detectFrontendFramework,
  isValidCollectionName,
  normalizeVfsPath,
  parsePackageJsonDependencies,
  pickDefaultOpenFile,
} from '@atoms-demo/shared';
import { describe, expect, it } from 'vitest';

describe('shared security & path validation', () => {
  it('accepts valid relative source paths across frameworks', () => {
    expect(normalizeVfsPath('src/App.vue')).toEqual({ ok: true, path: 'src/App.vue' });
    expect(normalizeVfsPath('/src/components/Board.svelte')).toEqual({
      ok: true,
      path: 'src/components/Board.svelte',
    });
    expect(normalizeVfsPath('server\\db.ts')).toEqual({ ok: true, path: 'server/db.ts' });
  });

  it('rejects path traversal, null bytes, empty paths, and invalid characters', () => {
    expect(normalizeVfsPath('../etc/passwd').ok).toBe(false);
    expect(normalizeVfsPath('src/../../secret.ts').ok).toBe(false);
    expect(normalizeVfsPath('src/app\0.ts').ok).toBe(false);
    expect(normalizeVfsPath('   ').ok).toBe(false);
    expect(normalizeVfsPath('src/bad file name.ts').ok).toBe(false);
  });

  it('validates collection names strictly', () => {
    expect(isValidCollectionName('tasks')).toBe(true);
    expect(isValidCollectionName('game_runs-2026')).toBe(true);
    expect(isValidCollectionName('123invalid')).toBe(false);
    expect(isValidCollectionName('../tasks')).toBe(false);
  });

  it('allows deleting starter React entry files while protecting runtime contracts', () => {
    expect(UNDELETABLE_FILES.has('src/App.tsx')).toBe(false);
    expect(UNDELETABLE_FILES.has('src/main.tsx')).toBe(false);
    expect(UNDELETABLE_FILES.has('package.json')).toBe(true);
    expect(PROTECTED_FILES.has('src/lib/db.ts')).toBe(true);
    expect(PROTECTED_FILES.has('src/lib/api.ts')).toBe(true);
    expect(PROTECTED_FILES.has('server/runtime.ts')).toBe(true);
  });
});

describe('multi-framework detection & entry resolution', () => {
  it('detects Vue 3 when .vue SFC exists even if legacy React starter files remain', () => {
    const files = {
      'package.json': JSON.stringify({ dependencies: { react: '^18.3.1', vue: '^3.5.13' } }),
      'src/App.tsx': 'export default function App() { return null; }',
      'src/App.vue': '<template><div>Hello Vue</div></template>',
      'src/main.ts': `import { createApp } from 'vue'; import App from './App.vue'; createApp(App).mount('#app');`,
    };
    expect(detectFrontendFramework(files)).toBe('vue');
    expect(detectEntryScript(files, 'vue')).toBe('/src/main.ts');
    expect(pickDefaultOpenFile(files)).toBe('src/App.vue');
  });

  it('detects Vue 3 from TypeScript vue imports without .vue files', () => {
    const files = {
      'src/main.ts': `import { createApp, h } from 'vue'; createApp({ render: () => h('div') }).mount('#app');`,
    };
    expect(detectFrontendFramework(files)).toBe('vue');
  });

  it('detects Svelte when .svelte files exist', () => {
    const files = {
      'src/App.svelte': '<script>let n = 0;</script><button>{n}</button>',
      'src/main.ts': `import { mount } from 'svelte'; import App from './App.svelte';`,
    };
    expect(detectFrontendFramework(files)).toBe('svelte');
    expect(pickDefaultOpenFile(files)).toBe('src/App.svelte');
  });

  it('detects React for standard TSX apps', () => {
    const files = {
      'package.json': JSON.stringify({ dependencies: { react: '^18.3.1' } }),
      'src/App.tsx': `import React from 'react'; export default function App() { return <div />; }`,
      'src/main.tsx': `import { createRoot } from 'react-dom/client';`,
    };
    expect(detectFrontendFramework(files)).toBe('react');
    expect(detectEntryScript(files, 'react')).toBe('/src/main.tsx');
  });

  it('detects vanilla HTML/TS when no React/Vue/Svelte source remains even if package.json has legacy react', () => {
    const files = {
      'package.json': JSON.stringify({ dependencies: { react: '^18.3.1', three: '^0.172.0' } }),
      'index.html':
        '<!doctype html><html><body><canvas id="c"></canvas><script type="module" src="/src/game.ts"></script></body></html>',
      'src/game.ts': 'console.log("vanilla canvas game");',
    };
    expect(detectFrontendFramework(files)).toBe('vanilla');
    expect(detectEntryScript(files, 'vanilla')).toBe('/src/game.ts');
  });

  it('parses package.json dependencies safely', () => {
    expect(
      parsePackageJsonDependencies(
        JSON.stringify({ dependencies: { echarts: '^5.6.0', vue: '^3.5.13' } }),
      ),
    ).toEqual({ echarts: '^5.6.0', vue: '^3.5.13' });
    expect(parsePackageJsonDependencies('{broken json')).toEqual({});
  });
});
