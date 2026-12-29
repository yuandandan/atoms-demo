import { describe, expect, it } from 'vitest';
import { buildSandpackFiles, resolveSandpackConfig } from '../apps/web/src/lib/sandpack-files.js';

describe('Sandpack multi-framework runtime resolution', () => {
  it('configures vue-ts template, framework-agnostic bridge, #app mount guard, and client deps for Vue 3 projects', () => {
    const files = {
      'package.json': JSON.stringify({
        dependencies: {
          vue: '^3.5.13',
          pinia: '^3.0.1',
          hono: '^4.7.4',
          '@hono/node-server': '^1.14.0',
          '@types/node': '^22.0.0',
        },
      }),
      'src/App.vue': '<template><div>Vue 3 App</div></template>',
      'src/main.ts': `import { createApp } from 'vue'; import App from './App.vue'; createApp(App).mount('#app');`,
      'server/index.ts': 'export default {};',
    };

    const config = resolveSandpackConfig(files);
    expect(config.framework).toBe('vue');
    expect(config.template).toBe('vue-ts');
    expect(config.customSetup.entry).toBe('/src/atoms-entry.ts');
    expect(config.customSetup.dependencies).toEqual({
      pinia: '^3.0.1',
      vue: '^3.5.13',
    });

    const spFiles = buildSandpackFiles(files, 'proj_vue_sp');
    expect(spFiles['/server/index.ts']).toBeUndefined();
    expect(spFiles['/src/atoms-entry.ts']?.code).toContain("import './main';");
    expect(spFiles['/src/lib/preview-bridge.ts']?.code).not.toContain("import React from 'react'");
    expect(spFiles['/src/lib/atoms-env.ts']?.code).toContain('"app"');
  });

  it('configures react-ts template with lucide-react and extra frontend deps for React projects', () => {
    const files = {
      'package.json': JSON.stringify({
        dependencies: {
          react: '^18.3.1',
          'react-dom': '^18.3.1',
          echarts: '^5.6.0',
        },
      }),
      'src/App.tsx': 'export default function App() { return <div>React</div>; }',
      'src/main.tsx': `import { createRoot } from 'react-dom/client';`,
    };

    const config = resolveSandpackConfig(files);
    expect(config.framework).toBe('react');
    expect(config.template).toBe('react-ts');
    expect(config.customSetup.entry).toBe('/index.tsx');
    expect(config.customSetup.dependencies).toMatchObject({
      'lucide-react': '^0.468.0',
      echarts: '^5.6.0',
    });

    const spFiles = buildSandpackFiles(files, 'proj_react_sp');
    expect(spFiles['/index.tsx']?.code).toContain("import './src/main';");
  });

  it('configures vanilla-ts template for framework-free TypeScript/Canvas apps', () => {
    const files = {
      'package.json': JSON.stringify({ dependencies: { three: '^0.172.0' } }),
      'index.html': '<!doctype html><html><body><canvas id="c"></canvas></body></html>',
      'src/main.ts': 'console.log("three canvas");',
    };

    const config = resolveSandpackConfig(files);
    expect(config.framework).toBe('vanilla');
    expect(config.template).toBe('vanilla-ts');
    expect(config.customSetup.dependencies).toEqual({ three: '^0.172.0' });
  });
});
