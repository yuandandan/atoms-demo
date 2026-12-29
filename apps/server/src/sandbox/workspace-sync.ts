import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  type FileMap,
  type FrontendFramework,
  detectEntryScript,
  detectFrontendFramework,
  normalizeVfsPath,
  parsePackageJsonDependencies,
} from '@atoms-demo/shared';
import { sandboxConfig } from './config.js';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

/**
 * Packages pre-installed in the parent `/opt/sandbox/node_modules` layer of the base image.
 * Excluded from disk `package.json` dependencies so incremental `npm install` never re-downloads them.
 */
export const PREINSTALLED_SANDBOX_PACKAGES = new Set<string>([
  '@hono/node-server',
  'hono',
  'lucide-react',
  'react',
  'react-dom',
  'svelte',
  'vue',
  'zod',
  '@sveltejs/vite-plugin-svelte',
  '@types/node',
  '@types/react',
  '@types/react-dom',
  '@vitejs/plugin-react',
  '@vitejs/plugin-vue',
  'tsx',
  'typescript',
  'vite',
  'vue-tsc',
]);

/** Files generated & owned by the container runtime (never overwritten/deleted directly by raw VFS) */
const CONTAINER_SCAFFOLD_FILES = new Set([
  'vite.config.ts',
  'tsconfig.json',
  'index.html',
  '.atoms-env.d.ts',
  'server/runtime.ts',
]);

export function assertValidProjectId(projectId: string): string {
  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new Error(`Invalid project ID for sandbox: "${projectId}"`);
  }
  return projectId;
}

export function assertValidSlug(slug: string): string {
  if (!SAFE_SLUG_RE.test(slug)) {
    throw new Error(`Invalid deployment slug: "${slug}"`);
  }
  return slug;
}

export function getSandboxContainerName(projectId: string): string {
  const safe = assertValidProjectId(projectId).toLowerCase();
  return `atoms-sb-${safe}`;
}

export function getProdContainerName(slug: string): string {
  const safe = assertValidSlug(slug).toLowerCase();
  return `atoms-pub-${safe}`;
}

export function getSandboxWorkspaceDir(projectId: string): string {
  const safe = assertValidProjectId(projectId);
  return path.join(sandboxConfig.workspacesDir, safe);
}

export function getSandboxHostWorkspaceDir(projectId: string): string {
  const safe = assertValidProjectId(projectId);
  return path.posix.join(sandboxConfig.hostWorkspacesDir.replace(/\\/g, '/'), safe);
}

export function getDeploymentDir(slug: string): string {
  const safe = assertValidSlug(slug);
  return path.join(sandboxConfig.deploymentsDir, safe);
}

export function getHostDeploymentDir(slug: string): string {
  const safe = assertValidSlug(slug);
  return path.posix.join(sandboxConfig.hostDeploymentsDir.replace(/\\/g, '/'), safe);
}

export function buildContainerViteConfig(framework: FrontendFramework): string {
  let pluginImport = '';
  let pluginsExpr = '[]';
  let optimizeDepsBlock = '';

  if (framework === 'react') {
    pluginImport = `import react from '@vitejs/plugin-react';\n`;
    pluginsExpr = '[react()]';
    optimizeDepsBlock = `  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
  },`;
  } else if (framework === 'vue') {
    pluginImport = `import vue from '@vitejs/plugin-vue';\n`;
    pluginsExpr = '[vue()]';
    optimizeDepsBlock = `  optimizeDeps: {
    include: ['vue'],
  },`;
  } else if (framework === 'svelte') {
    pluginImport = `import { svelte } from '@sveltejs/vite-plugin-svelte';\n`;
    pluginsExpr = '[svelte()]';
    optimizeDepsBlock = `  optimizeDeps: {
    include: ['svelte'],
  },`;
  }

  return `${pluginImport}import { defineConfig } from 'vite';

const projectId = process.env.ATOMS_PROJECT_ID || '';
const explicitBase = process.env.ATOMS_BASE_PATH || '';
const base = explicitBase || (projectId ? \`/sandbox/\${projectId}/\` : '/');
const sandboxApiPrefix = projectId ? \`/sandbox/\${projectId}/api\` : '/api';

export default defineConfig({
  base,
  cacheDir: '/tmp/.vite',
  plugins: ${pluginsExpr},
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    fs: {
      allow: ['/opt/sandbox/workspace', '/opt/sandbox/node_modules', '/workspace'],
    },
    proxy: {
      [sandboxApiPrefix]: {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        rewrite: (p) => (projectId ? p.replace(new RegExp(\`^/sandbox/\${projectId}\`), '') : p),
      },
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
${optimizeDepsBlock ? `${optimizeDepsBlock}\n` : ''}});
`;
}

export function buildContainerTsConfig(framework: FrontendFramework): string {
  const compilerOptions: Record<string, unknown> = {
    target: 'ES2022',
    lib: ['ES2022', 'DOM', 'DOM.Iterable'],
    module: 'ESNext',
    moduleResolution: 'Bundler',
    strict: true,
    noUnusedLocals: false,
    noUnusedParameters: false,
    skipLibCheck: true,
    noEmit: true,
    isolatedModules: true,
    esModuleInterop: true,
    resolveJsonModule: true,
    allowSyntheticDefaultImports: true,
  };

  if (framework === 'react') {
    compilerOptions.jsx = 'react-jsx';
  } else if (framework === 'vue') {
    compilerOptions.jsx = 'preserve';
    compilerOptions.jsxImportSource = 'vue';
  }

  return `${JSON.stringify(
    {
      compilerOptions,
      include: ['src', 'server', '.atoms-env.d.ts'],
    },
    null,
    2,
  )}\n`;
}

export function buildContainerEnvDts(): string {
  return `/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

declare module '*.svelte' {
  const component: unknown;
  export default component;
}
`;
}

export function extractExtraDependencies(
  rawPackageJson: string | undefined,
): Record<string, string> {
  const parsed = parsePackageJsonDependencies(rawPackageJson);
  const extra: Record<string, string> = {};
  for (const [name, version] of Object.entries(parsed)) {
    if (!PREINSTALLED_SANDBOX_PACKAGES.has(name)) {
      extra[name] = version;
    }
  }
  return extra;
}

export function buildContainerPackageJson(
  framework: FrontendFramework,
  vfsPackageJson?: string,
  extraOverrideDeps?: Record<string, string>,
): string {
  let name = 'atoms-generated-app';
  if (vfsPackageJson) {
    try {
      const parsed = JSON.parse(vfsPackageJson) as { name?: string };
      if (typeof parsed.name === 'string' && parsed.name.trim()) {
        name = parsed.name.trim();
      }
    } catch {
      // ignore invalid package.json
    }
  }

  const extraDeps: Record<string, string> = {
    ...extractExtraDependencies(vfsPackageJson),
    ...(extraOverrideDeps ?? {}),
  };
  const sortedExtraDeps = Object.fromEntries(
    Object.entries(extraDeps).sort(([a], [b]) => a.localeCompare(b)),
  );

  const typecheckCmd = framework === 'vue' ? 'vue-tsc --noEmit' : 'tsc --noEmit';

  return `${JSON.stringify(
    {
      name,
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        dev: 'vite --host 0.0.0.0 --port 5173 --strictPort',
        typecheck: typecheckCmd,
        build: 'vite build',
      },
      dependencies: sortedExtraDeps,
    },
    null,
    2,
  )}\n`;
}

export function buildContainerApiClientTs(): string {
  return `// Protected Atoms Full-Stack API Client — do not edit manually.
// Automatically adapts request prefix across dev (/sandbox/:id) and prod (/app/:slug).

export function getApiBasePrefix(): string {
  if (typeof window === 'undefined') return '';
  const pathname = window.location.pathname || '';
  const sandboxMatch = pathname.match(/^\\/sandbox\\/([^/]+)/);
  if (sandboxMatch) return \`/sandbox/\${sandboxMatch[1]}\`;
  const appMatch = pathname.match(/^\\/app\\/([^/]+)/);
  if (appMatch) return \`/app/\${appMatch[1]}\`;
  return '';
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : \`/\${path}\`;
  return \`\${getApiBasePrefix()}\${normalized}\`;
}

export async function apiFetch<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(apiUrl(path), { ...init, headers });
  const text = await resp.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (!resp.ok) {
    const message =
      payload &&
      typeof payload === 'object' &&
      'error' in payload &&
      typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : \`Request failed (HTTP \${resp.status})\`;
    throw new Error(message);
  }
  return payload as T;
}
`;
}

export function buildContainerServerRuntimeTs(): string {
  return `// Protected Atoms Full-Stack Server Runtime — do not edit manually.
// Dev mode listens on 127.0.0.1:3000; prod mode listens on 0.0.0.0:3000 and serves dist/ static files.
import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import type { Hono } from 'hono';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export function startServer(app: Hono): void {
  const port = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
  const staticDirRaw = (process.env.SERVE_STATIC_DIR || '').trim();
  const host = process.env.HOST || (staticDirRaw ? '0.0.0.0' : '127.0.0.1');

  if (staticDirRaw) {
    const staticDir = path.resolve(staticDirRaw);
    const indexHtmlPath = path.join(staticDir, 'index.html');

    app.get('*', (c, next) => {
      const reqPath = c.req.path;
      if (reqPath === '/api' || reqPath.startsWith('/api/')) {
        return next();
      }

      const safeRel = path.normalize(reqPath).replace(/^(\\.\\.(\\/|\\\\|$))+/, '');
      const candidate = path.join(staticDir, safeRel === '/' ? 'index.html' : safeRel);

      if (
        candidate.startsWith(staticDir) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
      ) {
        const ext = path.extname(candidate).toLowerCase();
        const mime = MIME_TYPES[ext] || 'application/octet-stream';
        const isAsset = candidate.includes(\`\${path.sep}assets\${path.sep}\`);
        const buf = fs.readFileSync(candidate);
        return c.body(new Uint8Array(buf), 200, {
          'Content-Type': mime,
          'Cache-Control': isAsset
            ? 'public, max-age=31536000, immutable'
            : 'no-cache, must-revalidate',
        });
      }

      if (reqPath.startsWith('/assets/')) {
        return c.text('Not Found', 404);
      }

      if (fs.existsSync(indexHtmlPath)) {
        const html = fs.readFileSync(indexHtmlPath, 'utf8');
        return c.html(html, 200, {
          'Cache-Control': 'no-cache, must-revalidate',
        });
      }

      return c.text('Frontend build not found', 404);
    });
  }

  serve({ fetch: app.fetch, port, hostname: host }, (info) => {
    console.log(
      \`[server] Hono listening on http://\${host}:\${info.port}\${staticDirRaw ? \` (static: \${staticDirRaw})\` : ''}\`,
    );
  });
}
`;
}

/**
 * Framework-agnostic preview bridge for non-React projects (Vue 3 / Svelte / Vanilla).
 * Captures runtime errors & unhandled rejections and powers Select Element mode with zero React imports.
 */
export function buildFrameworkAgnosticPreviewBridge(): string {
  return `// Protected Atoms Preview Bridge — framework-agnostic edition (Vue / Svelte / Vanilla).
const BRIDGE_PREFIX = 'ATOMS_BRIDGE:';

function postToHost(payload: Record<string, unknown>) {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ prefix: BRIDGE_PREFIX, ...payload }, '*');
    }
  } catch {
    // Ignore cross-origin restrictions if embedded outside workspace
  }
}

function getDomPath(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  let depth = 0;
  while (cur && cur.tagName.toLowerCase() !== 'html' && depth < 5) {
    const tag = cur.tagName.toLowerCase();
    const id = cur.id ? \`#\${cur.id}\` : '';
    const firstClass =
      typeof cur.className === 'string' && cur.className.trim()
        ? \`.\${cur.className.trim().split(/\\s+/)[0]}\`
        : '';
    parts.unshift(\`\${tag}\${id || firstClass}\`);
    cur = cur.parentElement;
    depth += 1;
  }
  return parts.join(' > ');
}

let bridgeInitialized = false;

export function initPreviewBridge() {
  if (bridgeInitialized || typeof window === 'undefined') return;
  bridgeInitialized = true;

  window.addEventListener('error', (event) => {
    postToHost({
      type: 'RUNTIME_ERROR',
      error: {
        source: 'runtime',
        message: event.message || 'Uncaught runtime error',
        stack: event.error?.stack || undefined,
        file: event.filename || undefined,
        line: event.lineno || undefined,
        column: event.colno || undefined,
      },
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
    postToHost({
      type: 'RUNTIME_ERROR',
      error: {
        source: 'unhandledrejection',
        message,
        stack: reason instanceof Error ? reason.stack : undefined,
      },
    });
  });

  let selectMode = false;
  let overlay: HTMLDivElement | null = null;
  let badge: HTMLDivElement | null = null;

  function ensureOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = '__atoms_select_overlay__';
    Object.assign(overlay.style, {
      position: 'fixed',
      pointerEvents: 'none',
      zIndex: '2147483646',
      border: '2px solid #2563EB',
      backgroundColor: 'rgba(37, 99, 235, 0.10)',
      borderRadius: '6px',
      transition: 'all 75ms ease-out',
      display: 'none',
    });

    badge = document.createElement('div');
    Object.assign(badge.style, {
      position: 'absolute',
      top: '-24px',
      left: '-2px',
      backgroundColor: '#2563EB',
      color: '#FFFFFF',
      fontSize: '11px',
      fontWeight: '600',
      fontFamily: 'JetBrains Mono, ui-monospace, monospace',
      padding: '2px 7px',
      borderRadius: '4px',
      whiteSpace: 'nowrap',
      boxShadow: '0 2px 6px rgba(15, 23, 42, 0.18)',
    });
    overlay.appendChild(badge);
    document.body.appendChild(overlay);
  }

  function hideOverlay() {
    if (overlay) overlay.style.display = 'none';
  }

  function handleMouseMove(e: MouseEvent) {
    if (!selectMode) return;
    const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    if (!target || target === overlay || overlay?.contains(target)) return;
    ensureOverlay();
    const rect = target.getBoundingClientRect();
    if (!overlay || !badge) return;
    overlay.style.display = 'block';
    overlay.style.top = \`\${rect.top}px\`;
    overlay.style.left = \`\${rect.left}px\`;
    overlay.style.width = \`\${rect.width}px\`;
    overlay.style.height = \`\${rect.height}px\`;
    const tag = target.tagName.toLowerCase();
    const textSnippet = (target.innerText || target.textContent || '').trim().slice(0, 24);
    badge.textContent = textSnippet ? \`<\${tag}> "\${textSnippet}"\` : \`<\${tag}>\`;
  }

  function handleClick(e: MouseEvent) {
    if (!selectMode) return;
    e.preventDefault();
    e.stopPropagation();
    const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    if (!target || target === overlay || overlay?.contains(target)) return;

    selectMode = false;
    document.body.style.cursor = '';
    hideOverlay();

    postToHost({
      type: 'ELEMENT_SELECTED',
      info: {
        tagName: target.tagName.toLowerCase(),
        text: (target.innerText || target.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 160),
        className: typeof target.className === 'string' ? target.className.slice(0, 300) : '',
        domPath: getDomPath(target),
        id: target.id || undefined,
        ariaLabel: target.getAttribute('aria-label') || undefined,
      },
    });
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (selectMode && e.key === 'Escape') {
      selectMode = false;
      document.body.style.cursor = '';
      hideOverlay();
      postToHost({ type: 'SELECT_MODE_CANCELLED' });
    }
  }

  window.addEventListener('mousemove', handleMouseMove, true);
  window.addEventListener('click', handleClick, true);
  window.addEventListener('keydown', handleKeyDown, true);

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.prefix !== BRIDGE_PREFIX) return;
    if (data.type === 'TOGGLE_SELECT_MODE') {
      selectMode = Boolean(data.enabled);
      document.body.style.cursor = selectMode ? 'crosshair' : '';
      if (!selectMode) hideOverlay();
    }
  });

  postToHost({ type: 'BRIDGE_READY' });
}
`;
}

function extractTitle(html: string | undefined): string {
  if (!html) return 'Atoms Container Preview';
  const match = html.match(/<title>([^<]{1,120})<\/title>/i);
  return match?.[1]?.trim() || 'Atoms Container Preview';
}

function detectExpectedMountId(
  files: FileMap,
  entryScript: string,
  framework: FrontendFramework,
): string {
  const entryRel = entryScript.replace(/^\/+/, '');
  const entryCode = files[entryRel] ?? '';
  const mountMatch =
    entryCode.match(/\.mount\(\s*['"]#([a-zA-Z0-9_-]+)['"]\s*\)/) ??
    entryCode.match(/getElementById\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/) ??
    entryCode.match(/querySelector\(\s*['"]#([a-zA-Z0-9_-]+)['"]\s*\)/);
  if (mountMatch?.[1]) {
    return mountMatch[1];
  }
  return framework === 'vue' || framework === 'svelte' ? 'app' : 'root';
}

export function buildContainerIndexHtml(
  projectId: string,
  files: FileMap,
  framework: FrontendFramework,
): string {
  const entryScript = detectEntryScript(files, framework);
  const entryRel = entryScript.replace(/^\/+/, '');
  const hasEntryFile = files[entryRel] !== undefined;
  const expectedMountId = detectExpectedMountId(files, entryScript, framework);

  const userIndexHtml = files['index.html'];
  const publicIndexHtml = files['public/index.html'];
  const sourceHtml = userIndexHtml ?? publicIndexHtml;

  // If user/AI authored a custom `index.html` (e.g. vanilla HTML/Canvas/Vue custom shell),
  // preserve its body & head content while injecting __ATOMS_PROJECT_ID__, Tailwind CDN (if absent),
  // mount container (if missing), and entry module script (if absent).
  if (userIndexHtml && /<html[\s>]/i.test(userIndexHtml) && /<body[\s>]/i.test(userIndexHtml)) {
    let html = userIndexHtml;
    const projectIdSnippet = `<script>window.__ATOMS_PROJECT_ID__ = ${JSON.stringify(projectId)};</script>`;
    const tailwindSnippet = `<script src="https://cdn.tailwindcss.com"></script>`;

    if (!html.includes('__ATOMS_PROJECT_ID__')) {
      html = /<\/head>/i.test(html)
        ? html.replace(/<\/head>/i, `    ${projectIdSnippet}\n  </head>`)
        : `${projectIdSnippet}\n${html}`;
    }

    if (!html.includes('cdn.tailwindcss.com') && !html.includes('@tailwindcss')) {
      html = /<\/head>/i.test(html)
        ? html.replace(/<\/head>/i, `    ${tailwindSnippet}\n  </head>`)
        : `${tailwindSnippet}\n${html}`;
    }

    if (
      hasEntryFile &&
      expectedMountId &&
      !new RegExp(`id=["']${expectedMountId}["']`, 'i').test(html) &&
      framework !== 'vanilla'
    ) {
      html = html.replace(/<body([^>]*)>/i, `<body$1>\n    <div id="${expectedMountId}"></div>`);
    }

    const hasModuleScript = /<script[^>]*type=["']module["'][^>]*src=/i.test(html);
    if (!hasModuleScript && hasEntryFile) {
      html = /<\/body>/i.test(html)
        ? html.replace(
            /<\/body>/i,
            `    <script type="module" src="${entryScript}"></script>\n  </body>`,
          )
        : `${html}\n<script type="module" src="${entryScript}"></script>\n`;
    }

    return html;
  }

  const title = extractTitle(sourceHtml);
  return `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</title>
    <script>
      window.__ATOMS_PROJECT_ID__ = ${JSON.stringify(projectId)};
    </script>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap"
      rel="stylesheet"
    />
    <script src="https://cdn.tailwindcss.com"></script>
    <script>
      tailwind.config = {
        theme: {
          extend: {
            fontFamily: {
              sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'PingFang SC', 'sans-serif'],
              mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
            },
          },
        },
      };
    </script>
  </head>
  <body class="bg-white text-zinc-900 antialiased selection:bg-blue-600/15 selection:text-blue-900">
    <div id="${expectedMountId}"></div>
${hasEntryFile ? `    <script type="module" src="${entryScript}"></script>\n` : ''}  </body>
</html>
`;
}

/**
 * Container-aware Atoms Cloud SDK:
 * - Inside Workspace iframe: uses host postMessage bridge so Database badge stays live.
 * - Opened standalone at /sandbox/:projectId/ or /app/:slug/: calls same-origin /api/app-data REST directly.
 */
function buildContainerDbSdk(projectId: string): string {
  return `// Protected Atoms Cloud SDK — container dual-transport edition.
export interface DbRecord<T = Record<string, unknown>> {
  id: string;
  collection: string;
  data: T;
  createdAt: string;
  updatedAt: string;
}

const BRIDGE_PREFIX = 'ATOMS_BRIDGE:';
const FALLBACK_PROJECT_ID = ${JSON.stringify(projectId)};
let seq = 0;

function getProjectId(): string {
  const w = window as unknown as { __ATOMS_PROJECT_ID__?: string };
  return w.__ATOMS_PROJECT_ID__ || FALLBACK_PROJECT_ID;
}

function isEmbeddedInHost(): boolean {
  try {
    return Boolean(window.parent && window.parent !== window);
  } catch {
    return false;
  }
}

async function directRestRequest<T>(req: {
  method: 'list' | 'create' | 'update' | 'remove';
  collection: string;
  id?: string;
  data?: unknown;
}): Promise<T> {
  const base = \`/api/app-data/\${encodeURIComponent(getProjectId())}/\${encodeURIComponent(req.collection)}\`;
  const url = req.id ? \`\${base}/\${encodeURIComponent(req.id)}\` : base;
  let init: RequestInit = {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  };
  if (req.method === 'create') {
    init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: req.data }),
    };
  } else if (req.method === 'update') {
    init = {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: req.data }),
    };
  } else if (req.method === 'remove') {
    init = { method: 'DELETE' };
  }
  const resp = await fetch(url, init);
  const json = await resp.json().catch(() => null);
  if (!resp.ok) {
    throw new Error((json && typeof json.error === 'string' && json.error) || \`HTTP \${resp.status}\`);
  }
  return json as T;
}

function bridgeRequest<T>(req: {
  method: 'list' | 'create' | 'update' | 'remove';
  collection: string;
  id?: string;
  data?: unknown;
}): Promise<T> {
  if (!isEmbeddedInHost()) {
    return directRestRequest<T>(req);
  }
  return new Promise<T>((resolve, reject) => {
    const reqId = \`db_\${Date.now()}_\${++seq}\`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      directRestRequest<T>(req).then(resolve, reject);
    }, 6000);

    function onMessage(event: MessageEvent) {
      const msg = event.data;
      if (!msg || msg.prefix !== BRIDGE_PREFIX || msg.type !== 'DB_RESPONSE' || msg.reqId !== reqId) {
        return;
      }
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      if (msg.ok) resolve(msg.payload as T);
      else reject(new Error(msg.error || 'Database request failed'));
    }

    window.addEventListener('message', onMessage);
    window.parent.postMessage({ prefix: BRIDGE_PREFIX, type: 'DB_REQUEST', reqId, ...req }, '*');
  });
}

export const db = {
  async list<T = Record<string, unknown>>(collection: string): Promise<Array<DbRecord<T>>> {
    const res = await bridgeRequest<{ records: Array<DbRecord<T>> }>({ method: 'list', collection });
    return res.records;
  },

  async create<T = Record<string, unknown>>(collection: string, data: T): Promise<DbRecord<T>> {
    const res = await bridgeRequest<{ record: DbRecord<T> }>({ method: 'create', collection, data });
    return res.record;
  },

  async update<T = Record<string, unknown>>(
    collection: string,
    id: string,
    data: Partial<T>,
  ): Promise<DbRecord<T>> {
    const res = await bridgeRequest<{ record: DbRecord<T> }>({
      method: 'update',
      collection,
      id,
      data,
    });
    return res.record;
  },

  async remove(collection: string, id: string): Promise<void> {
    await bridgeRequest<{ ok: boolean }>({ method: 'remove', collection, id });
  },
};
`;
}

async function writeTextFileIfChanged(absPath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(absPath), { recursive: true });
  try {
    const existing = await fs.readFile(absPath, 'utf8');
    if (existing === content) return;
  } catch {
    // file does not exist yet
  }
  await fs.writeFile(absPath, content, 'utf8');
}

async function collectRelativeFiles(dir: string, baseDir: string, out: Set<string>): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    // Never touch project-local node_modules, build dist, git, or persistent SQLite data/
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === 'dist' ||
      entry.name === 'data'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    const rel = path.relative(baseDir, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      await collectRelativeFiles(full, baseDir, out);
    } else if (entry.isFile()) {
      out.add(rel);
    }
  }
}

async function syncFrameworkScaffolding(
  workspaceDir: string,
  projectId: string,
  files: FileMap,
  preserveDiskExtraDeps: boolean,
): Promise<void> {
  const framework = detectFrontendFramework(files);
  let extraOverrideDeps: Record<string, string> | undefined;
  if (preserveDiskExtraDeps) {
    const diskPkg = await fs
      .readFile(path.join(workspaceDir, 'package.json'), 'utf8')
      .catch(() => undefined);
    extraOverrideDeps = extractExtraDependencies(diskPkg);
  }

  await writeTextFileIfChanged(
    path.join(workspaceDir, 'package.json'),
    buildContainerPackageJson(framework, files['package.json'], extraOverrideDeps),
  );
  await writeTextFileIfChanged(
    path.join(workspaceDir, 'vite.config.ts'),
    buildContainerViteConfig(framework),
  );
  await writeTextFileIfChanged(
    path.join(workspaceDir, 'tsconfig.json'),
    buildContainerTsConfig(framework),
  );
  await writeTextFileIfChanged(path.join(workspaceDir, '.atoms-env.d.ts'), buildContainerEnvDts());
  await writeTextFileIfChanged(
    path.join(workspaceDir, 'index.html'),
    buildContainerIndexHtml(projectId, files, framework),
  );
  if (framework !== 'react') {
    await writeTextFileIfChanged(
      path.join(workspaceDir, 'src', 'lib', 'preview-bridge.ts'),
      buildFrameworkAgnosticPreviewBridge(),
    );
  } else if (files['src/lib/preview-bridge.ts']) {
    await writeTextFileIfChanged(
      path.join(workspaceDir, 'src', 'lib', 'preview-bridge.ts'),
      files['src/lib/preview-bridge.ts'],
    );
  }
}

/**
 * Writes the full project VFS snapshot plus framework-aware container Vite/TS/Server scaffolding to disk.
 * Preserves project-local node_modules/, dist/, and persistent data/app.db across syncs.
 * Fails loudly if deleting stale files or writing target files fails (never silently ignores I/O errors).
 */
export async function syncWorkspaceToDisk(projectId: string, files: FileMap): Promise<string> {
  const workspaceDir = getSandboxWorkspaceDir(projectId);
  await fs.mkdir(path.join(workspaceDir, 'data'), { recursive: true });

  const framework = detectFrontendFramework(files);
  const desiredFiles = new Map<string, string>();
  let hasServerFiles = false;

  for (const [rawPath, content] of Object.entries(files)) {
    const normalized = normalizeVfsPath(rawPath);
    if (!normalized.ok) continue;
    const relPath = normalized.path;
    if (relPath.startsWith('server/')) {
      hasServerFiles = true;
    }
    if (CONTAINER_SCAFFOLD_FILES.has(relPath)) continue;
    if (relPath === 'package.json') continue;
    if (relPath === 'src/lib/db.ts') continue;
    if (relPath === 'src/lib/api.ts') continue;
    if (relPath === 'src/lib/preview-bridge.ts' && framework !== 'react') continue;
    desiredFiles.set(relPath, content);
  }

  // Inject framework-aware container scaffolding & dual-transport DB SDK
  desiredFiles.set('package.json', buildContainerPackageJson(framework, files['package.json']));
  desiredFiles.set('vite.config.ts', buildContainerViteConfig(framework));
  desiredFiles.set('tsconfig.json', buildContainerTsConfig(framework));
  desiredFiles.set('.atoms-env.d.ts', buildContainerEnvDts());
  desiredFiles.set('index.html', buildContainerIndexHtml(projectId, files, framework));
  desiredFiles.set('src/lib/db.ts', buildContainerDbSdk(projectId));

  if (framework !== 'react') {
    desiredFiles.set('src/lib/preview-bridge.ts', buildFrameworkAgnosticPreviewBridge());
  }
  if (hasServerFiles || files['src/lib/api.ts'] !== undefined) {
    desiredFiles.set('src/lib/api.ts', buildContainerApiClientTs());
  }
  if (hasServerFiles) {
    desiredFiles.set('server/runtime.ts', buildContainerServerRuntimeTs());
  }

  // Remove stale files from previous versions (preserving data/, dist/, node_modules)
  const existingOnDisk = new Set<string>();
  await collectRelativeFiles(workspaceDir, workspaceDir, existingOnDisk);
  for (const rel of existingOnDisk) {
    if (!desiredFiles.has(rel)) {
      try {
        await fs.rm(path.join(workspaceDir, rel), { force: true });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'ENOENT') {
          throw err;
        }
      }
    }
  }

  for (const [relPath, content] of desiredFiles) {
    const targetAbs = path.resolve(workspaceDir, relPath);
    if (!targetAbs.startsWith(`${workspaceDir}${path.sep}`)) continue;
    await writeTextFileIfChanged(targetAbs, content);
  }

  return workspaceDir;
}

/**
 * Incrementally writes a single updated VFS file into the container workspace (triggers Vite HMR / tsx watch).
 * When `fullFiles` is provided, also hot-updates framework scaffolding (`vite.config.ts`, `tsconfig.json`, `index.html`)
 * so switching from the default React starter to Vue 3 / Svelte / Vanilla takes effect live.
 */
export async function upsertWorkspaceFileOnDisk(
  projectId: string,
  rawPath: string,
  content: string,
  fullFiles?: FileMap,
): Promise<void> {
  const normalized = normalizeVfsPath(rawPath);
  if (!normalized.ok) return;
  const relPath = normalized.path;
  const workspaceDir = getSandboxWorkspaceDir(projectId);
  await fs.mkdir(path.join(workspaceDir, 'data'), { recursive: true });

  if (relPath === 'index.html' || relPath === 'public/index.html') {
    const filesSnapshot: FileMap = fullFiles
      ? { ...fullFiles, [relPath]: content }
      : { [relPath]: content };
    if (relPath === 'public/index.html') {
      await writeTextFileIfChanged(path.join(workspaceDir, 'public', 'index.html'), content);
    }
    await syncFrameworkScaffolding(workspaceDir, projectId, filesSnapshot, true);
    return;
  }

  if (
    CONTAINER_SCAFFOLD_FILES.has(relPath) ||
    relPath === 'src/lib/db.ts' ||
    relPath === 'src/lib/api.ts'
  ) {
    return;
  }

  if (relPath === 'package.json') {
    const filesSnapshot: FileMap = fullFiles
      ? { ...fullFiles, 'package.json': content }
      : { 'package.json': content };
    await syncFrameworkScaffolding(workspaceDir, projectId, filesSnapshot, true);
    return;
  }

  if (relPath.startsWith('server/')) {
    await writeTextFileIfChanged(
      path.join(workspaceDir, 'server', 'runtime.ts'),
      buildContainerServerRuntimeTs(),
    );
    await writeTextFileIfChanged(
      path.join(workspaceDir, 'src', 'lib', 'api.ts'),
      buildContainerApiClientTs(),
    );
  }

  const targetAbs = path.resolve(workspaceDir, relPath);
  if (!targetAbs.startsWith(`${workspaceDir}${path.sep}`)) return;
  await writeTextFileIfChanged(targetAbs, content);

  if (fullFiles) {
    await syncFrameworkScaffolding(
      workspaceDir,
      projectId,
      { ...fullFiles, [relPath]: content },
      true,
    );
  }
}

/**
 * Incrementally deletes a VFS file from the container workspace and refreshes framework scaffolding if needed.
 */
export async function deleteWorkspaceFileOnDisk(
  projectId: string,
  rawPath: string,
  fullFiles?: FileMap,
): Promise<void> {
  const normalized = normalizeVfsPath(rawPath);
  if (!normalized.ok) return;
  const relPath = normalized.path;
  if (
    CONTAINER_SCAFFOLD_FILES.has(relPath) ||
    relPath === 'package.json' ||
    relPath === 'src/lib/db.ts' ||
    relPath === 'src/lib/api.ts'
  ) {
    return;
  }
  const workspaceDir = getSandboxWorkspaceDir(projectId);
  const targetAbs = path.resolve(workspaceDir, relPath);
  if (!targetAbs.startsWith(`${workspaceDir}${path.sep}`)) return;
  await fs.rm(targetAbs, { force: true });

  if (fullFiles) {
    await syncFrameworkScaffolding(workspaceDir, projectId, fullFiles, true);
  }
}

/**
 * Reads project-specific extra dependencies installed into the container workspace's disk package.json.
 */
export async function readExtraDependenciesFromDisk(
  projectId: string,
): Promise<Record<string, string>> {
  const workspaceDir = getSandboxWorkspaceDir(projectId);
  const raw = await fs
    .readFile(path.join(workspaceDir, 'package.json'), 'utf8')
    .catch(() => undefined);
  return extractExtraDependencies(raw);
}

/**
 * Completely removes the project's host sandbox directory (called on project deletion).
 */
export async function removeSandboxWorkspaceDir(projectId: string): Promise<void> {
  const workspaceDir = getSandboxWorkspaceDir(projectId);
  await fs.rm(workspaceDir, { recursive: true, force: true }).catch(() => {});
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function isRealDirectory(p: string): Promise<boolean> {
  try {
    const st = await fs.lstat(p);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

function tryCheckpointSqlite(dbFilePath: string): void {
  try {
    const req = createRequire(import.meta.url);
    const sqlite = req('node:sqlite') as {
      DatabaseSync: new (filename: string) => { exec: (sql: string) => void; close: () => void };
    };
    const db = new sqlite.DatabaseSync(dbFilePath);
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } finally {
      db.close();
    }
  } catch {
    // Ignore if node:sqlite is unavailable or db is locked
  }
}

/**
 * Freezes built production assets (dist/, server/, package.json, incremental node_modules/) from a dev workspace
 * into an isolated deployment directory (/app/deployments/<slug>).
 * Preserves existing production data/app.db on re-publish so live user data is never overwritten.
 */
export async function freezeDeploymentFiles(projectId: string, slug: string): Promise<string> {
  const workspaceDir = getSandboxWorkspaceDir(projectId);
  const deployDir = getDeploymentDir(slug);

  const srcDist = path.join(workspaceDir, 'dist');
  if (!(await pathExists(path.join(srcDist, 'index.html')))) {
    throw new Error('构建产物 dist/index.html 不存在，请先确保 npm run build 成功。');
  }

  await fs.mkdir(deployDir, { recursive: true });
  await fs.mkdir(path.join(deployDir, 'data'), { recursive: true });

  // 1. Replace frozen dist/
  const dstDist = path.join(deployDir, 'dist');
  await fs.rm(dstDist, { recursive: true, force: true });
  await fs.cp(srcDist, dstDist, { recursive: true });

  // 2. Replace frozen server/ if present
  const srcServer = path.join(workspaceDir, 'server');
  const dstServer = path.join(deployDir, 'server');
  await fs.rm(dstServer, { recursive: true, force: true });
  if (await pathExists(srcServer)) {
    await fs.cp(srcServer, dstServer, { recursive: true });
    await writeTextFileIfChanged(
      path.join(dstServer, 'runtime.ts'),
      buildContainerServerRuntimeTs(),
    );
  }

  // 3. Copy package.json
  const srcPkg = path.join(workspaceDir, 'package.json');
  if (await pathExists(srcPkg)) {
    await fs.copyFile(srcPkg, path.join(deployDir, 'package.json'));
  }

  // 4. Carry over project-local incremental node_modules/ if extra packages were installed
  const srcNodeModules = path.join(workspaceDir, 'node_modules');
  const dstNodeModules = path.join(deployDir, 'node_modules');
  await fs.rm(dstNodeModules, { recursive: true, force: true });
  if (await isRealDirectory(srcNodeModules)) {
    await fs.cp(srcNodeModules, dstNodeModules, { recursive: true });
  }

  // 5. Initial SQLite seed ONLY on first publish; preserve live production data/app.db on updates
  const srcDb = path.join(workspaceDir, 'data', 'app.db');
  const dstDb = path.join(deployDir, 'data', 'app.db');
  if (!(await pathExists(dstDb)) && (await pathExists(srcDb))) {
    tryCheckpointSqlite(srcDb);
    await fs.copyFile(srcDb, dstDb);
  }

  return deployDir;
}

/**
 * Removes the frozen deployment directory on unpublish / project deletion.
 */
export async function removeDeploymentDir(slug: string): Promise<void> {
  const deployDir = getDeploymentDir(slug);
  await fs.rm(deployDir, { recursive: true, force: true }).catch(() => {});
}
