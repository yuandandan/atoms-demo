import type { FileMap, MessageStep, ReasoningEffort } from '@atoms-demo/shared';

export const STARTER_PACKAGE_JSON = JSON.stringify(
  {
    name: 'atoms-generated-app',
    version: '1.0.0',
    private: true,
    main: '/src/main.tsx',
    dependencies: {
      react: '^18.3.1',
      'react-dom': '^18.3.1',
      'lucide-react': '^0.468.0',
    },
  },
  null,
  2,
);

export const STARTER_INDEX_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Atoms App Preview</title>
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
    <div id="root"></div>
  </body>
</html>
`;

export const STARTER_INDEX_CSS = `:root {
  --app-bg: #fafafa;
  --app-surface: #ffffff;
  --app-border: #e4e4e7;
  --app-text: #18181b;
  --app-muted: #71717a;
  --app-accent: #18181b;
}

* {
  box-sizing: border-box;
}

html,
body,
#root {
  margin: 0;
  padding: 0;
  min-height: 100%;
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}
`;

export const STARTER_DB_SDK = `// Protected Atoms Cloud SDK — do not edit manually.
// Uses same-origin host postMessage bridge inside preview iframes, with direct REST fallback.

export interface DbRecord<T = Record<string, unknown>> {
  id: string;
  collection: string;
  data: T;
  createdAt: string;
  updatedAt: string;
}

const BRIDGE_PREFIX = 'ATOMS_BRIDGE:';
let seq = 0;

function bridgeRequest<T>(req: {
  method: 'list' | 'create' | 'update' | 'remove';
  collection: string;
  id?: string;
  data?: unknown;
}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const reqId = \`db_\${Date.now()}_\${++seq}\`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('Database bridge timeout'));
    }, 15000);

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

export const STARTER_PREVIEW_BRIDGE = `// Protected Atoms Preview Bridge — handles runtime error capture & Select Element mode.
import React from 'react';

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

interface ErrorBoundaryState {
  error: Error | null;
}

export class AtomsErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    postToHost({
      type: 'RUNTIME_ERROR',
      error: {
        source: 'react',
        message: error.message || 'React render error',
        stack: [error.stack, info.componentStack].filter(Boolean).join('\\n').slice(0, 3500),
      },
    });
  }

  render() {
    if (this.state.error) {
      return React.createElement(
        'div',
        {
          style: {
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            backgroundColor: '#fafafa',
            color: '#18181b',
            fontFamily: 'Inter, system-ui, sans-serif',
          },
        },
        React.createElement(
          'div',
          {
            style: {
              maxWidth: '520px',
              width: '100%',
              backgroundColor: '#ffffff',
              border: '1px solid #fecdd3',
              borderRadius: '12px',
              padding: '20px 24px',
              boxShadow: '0 4px 16px rgba(15, 23, 42, 0.06)',
            },
          },
          React.createElement(
            'div',
            { style: { fontSize: '14px', fontWeight: 600, color: '#be123c', marginBottom: '8px' } },
            'Runtime Render Error',
          ),
          React.createElement(
            'pre',
            {
              style: {
                margin: 0,
                fontSize: '12px',
                lineHeight: 1.5,
                color: '#3f3f46',
                whiteSpace: 'pre-wrap',
                fontFamily: 'JetBrains Mono, ui-monospace, monospace',
              },
            },
            this.state.error.message,
          ),
        ),
      );
    }
    return this.props.children;
  }
}
`;

export const STARTER_MAIN_TSX = `import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { AtomsErrorBoundary, initPreviewBridge } from './lib/preview-bridge';

initPreviewBridge();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <AtomsErrorBoundary>
        <App />
      </AtomsErrorBoundary>
    </React.StrictMode>,
  );
}
`;

export const STARTER_BLANK_APP_TSX = `import React from 'react';
import { Layers, Sparkles, Database, ArrowRight } from 'lucide-react';

export default function App() {
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 flex items-center justify-center p-6">
      <div className="max-w-lg w-full bg-white border border-zinc-200 rounded-2xl p-8 shadow-sm">
        <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white flex items-center justify-center mb-5">
          <Layers className="w-5 h-5" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900">
          工作区已就绪
        </h1>
        <p className="mt-2 text-sm text-zinc-500 leading-relaxed">
          在左侧对话框输入你想构建的应用，Planner 与 Engineer 将自动为你拆解架构、编写多文件代码并接入云端数据持久化。
        </p>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5">
            <Sparkles className="w-4 h-4 text-zinc-700 mb-2" />
            <div className="text-xs font-medium text-zinc-900">多文件实时预览</div>
            <div className="text-xs text-zinc-500 mt-0.5">React + Tailwind 毫秒热更新</div>
          </div>
          <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5">
            <Database className="w-4 h-4 text-zinc-700 mb-2" />
            <div className="text-xs font-medium text-zinc-900">Atoms Cloud DB</div>
            <div className="text-xs text-zinc-500 mt-0.5">开箱即用的云端集合持久化</div>
          </div>
        </div>
        <div className="mt-6 pt-4 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-400">
          <span>Template · react-tailwind-db</span>
          <span className="inline-flex items-center gap-1 text-zinc-600 font-medium">
            等待首个指令 <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </div>
      </div>
    </div>
  );
}
`;

export function createStarterFiles(): FileMap {
  return {
    'package.json': STARTER_PACKAGE_JSON,
    'public/index.html': STARTER_INDEX_HTML,
    'src/index.css': STARTER_INDEX_CSS,
    'src/main.tsx': STARTER_MAIN_TSX,
    'src/lib/db.ts': STARTER_DB_SDK,
    'src/lib/preview-bridge.ts': STARTER_PREVIEW_BRIDGE,
    'src/App.tsx': STARTER_BLANK_APP_TSX,
  };
}

// ============================================================
// Full-Stack Container Mode Starter Template (Hono + SQLite)
// ============================================================

export const CONTAINER_STARTER_PACKAGE_JSON = JSON.stringify(
  {
    name: 'atoms-fullstack-app',
    version: '1.0.0',
    private: true,
    type: 'module',
    scripts: {
      dev: 'vite --host 0.0.0.0 --port 5173 --strictPort',
      typecheck: 'tsc --noEmit',
      build: 'vite build',
    },
    dependencies: {
      '@hono/node-server': '^1.14.0',
      hono: '^4.7.4',
      'lucide-react': '^0.468.0',
      react: '^18.3.1',
      'react-dom': '^18.3.1',
      zod: '^3.24.2',
    },
  },
  null,
  2,
);

export const CONTAINER_STARTER_API_CLIENT = `// Protected Atoms Full-Stack API Client — do not edit manually.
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

export const CONTAINER_STARTER_SERVER_DB = `import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = path.resolve(process.cwd(), 'data');
fs.mkdirSync(dataDir, { recursive: true });

export const dbPath = path.join(dataDir, 'app.db');
export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export default db;
`;

export const CONTAINER_STARTER_SERVER_RUNTIME = `// Protected Atoms Full-Stack Server Runtime — do not edit manually.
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

export const CONTAINER_STARTER_SERVER_INDEX = `import { Hono } from 'hono';
import { db } from './db';
import { startServer } from './runtime';

export const app = new Hono();

app.get('/api/health', (c) => {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  return c.json({
    ok: true,
    engine: 'hono+node-sqlite',
    tables: tables.map((t) => t.name),
    timestamp: new Date().toISOString(),
  });
});

// Add custom /api/* routes above startServer(app)
startServer(app);
`;

export const CONTAINER_STARTER_APP_TSX = `import React, { useEffect, useState } from 'react';
import { Layers, Server, Database, ArrowRight, CheckCircle2 } from 'lucide-react';
import { apiFetch } from './lib/api';

export default function App() {
  const [health, setHealth] = useState<{ ok: boolean; engine?: string } | null>(null);

  useEffect(() => {
    apiFetch<{ ok: boolean; engine?: string }>('/api/health')
      .then(setHealth)
      .catch(() => setHealth({ ok: false }));
  }, []);

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 flex items-center justify-center p-6">
      <div className="max-w-lg w-full bg-white border border-zinc-200 rounded-2xl p-8 shadow-sm">
        <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white flex items-center justify-center mb-5">
          <Layers className="w-5 h-5" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900">
          全栈容器工作区已就绪
        </h1>
        <p className="mt-2 text-sm text-zinc-500 leading-relaxed">
          在左侧对话框输入你想构建的应用，Planner 与 Engineer 将为你编写 React 前端、Hono 独立后端 API 与项目独立 SQLite 数据库。
        </p>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5">
            <Server className="w-4 h-4 text-zinc-700 mb-2" />
            <div className="text-xs font-medium text-zinc-900">Hono 独立后端</div>
            <div className="text-xs text-zinc-500 mt-0.5">server/index.ts 热重载 API</div>
          </div>
          <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5">
            <Database className="w-4 h-4 text-zinc-700 mb-2" />
            <div className="text-xs font-medium text-zinc-900">独立 SQLite 数据库</div>
            <div className="text-xs text-zinc-500 mt-0.5">Node 22 原生 data/app.db</div>
          </div>
        </div>
        <div className="mt-6 pt-4 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            {health?.ok ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700 font-medium">API Online · {health.engine}</span>
              </>
            ) : (
              <span>Template · fullstack-container</span>
            )}
          </span>
          <span className="inline-flex items-center gap-1 text-zinc-600 font-medium">
            等待首个指令 <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </div>
      </div>
    </div>
  );
}
`;

export function createContainerStarterFiles(): FileMap {
  return {
    'package.json': CONTAINER_STARTER_PACKAGE_JSON,
    'public/index.html': STARTER_INDEX_HTML,
    'src/index.css': STARTER_INDEX_CSS,
    'src/main.tsx': STARTER_MAIN_TSX,
    'src/lib/db.ts': STARTER_DB_SDK,
    'src/lib/api.ts': CONTAINER_STARTER_API_CLIENT,
    'src/lib/preview-bridge.ts': STARTER_PREVIEW_BRIDGE,
    'server/db.ts': CONTAINER_STARTER_SERVER_DB,
    'server/runtime.ts': CONTAINER_STARTER_SERVER_RUNTIME,
    'server/index.ts': CONTAINER_STARTER_SERVER_INDEX,
    'src/App.tsx': CONTAINER_STARTER_APP_TSX,
  };
}

// ============================================================
// Example Project 1: Kōhī 精品咖啡馆预约与手冲菜单
// ============================================================

const COFFEE_TYPES_TS = `export type BookingStatus = 'confirmed' | 'pending' | 'completed' | 'cancelled';

export interface BookingData {
  guestName: string;
  phone: string;
  date: string;
  timeSlot: string;
  guests: number;
  seatType: '手冲吧台' | '窗边长桌' | '静谧雅座';
  note: string;
  status: BookingStatus;
}

export interface MenuItemData {
  name: string;
  origin: string;
  process: string;
  notes: string;
  price: number;
  tag: string;
}
`;

const COFFEE_MENU_COMPONENT = `import React from 'react';
import { Coffee, Sparkles } from 'lucide-react';
import type { DbRecord } from '../lib/db';
import type { MenuItemData } from '../types';

interface MenuShowcaseProps {
  items: Array<DbRecord<MenuItemData>>;
  loading: boolean;
}

export function MenuShowcase({ items, loading }: MenuShowcaseProps) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-36 rounded-xl border border-stone-200 bg-white p-5 animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {items.map((item) => (
        <article
          key={item.id}
          className="group rounded-xl border border-stone-200/90 bg-white p-5 transition-all hover:border-stone-300 hover:shadow-sm flex flex-col justify-between"
        >
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 border border-amber-200/60">
                  <Sparkles className="w-3 h-3" />
                  {item.data.tag}
                </span>
                <h3 className="mt-2.5 text-[15px] font-semibold tracking-tight text-stone-900">
                  {item.data.name}
                </h3>
              </div>
              <span className="text-[15px] font-semibold text-stone-900 tabular-nums">
                ¥{item.data.price}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-stone-500">
              {item.data.origin} · {item.data.process}
            </p>
          </div>

          <div className="mt-4 pt-3 border-t border-stone-100 flex items-center justify-between">
            <span className="text-xs text-stone-600">{item.data.notes}</span>
            <Coffee className="w-3.5 h-3.5 text-stone-400 group-hover:text-amber-700 transition-colors shrink-0" />
          </div>
        </article>
      ))}
    </div>
  );
}
`;

const COFFEE_APP_TSX = `import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Coffee,
  MapPin,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { db, type DbRecord } from './lib/db';
import { MenuShowcase } from './components/MenuShowcase';
import type { BookingData, BookingStatus, MenuItemData } from './types';

const STATUS_META: Record<BookingStatus, { label: string; style: string }> = {
  confirmed: { label: '已确认', style: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' },
  pending: { label: '待确认', style: 'bg-amber-50 text-amber-700 border-amber-200/80' },
  completed: { label: '已到店', style: 'bg-stone-100 text-stone-600 border-stone-200' },
  cancelled: { label: '已取消', style: 'bg-rose-50 text-rose-700 border-rose-200/80' },
};

const TIME_SLOTS = ['10:00', '11:30', '14:00', '15:30', '17:00', '19:30'];
const SEAT_TYPES: Array<BookingData['seatType']> = ['手冲吧台', '窗边长桌', '静谧雅座'];

export default function App() {
  const [bookings, setBookings] = useState<Array<DbRecord<BookingData>>>([]);
  const [menuItems, setMenuItems] = useState<Array<DbRecord<MenuItemData>>>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'all' | BookingStatus>('all');
  const [activeTab, setActiveTab] = useState<'bookings' | 'menu'>('bookings');

  const [guestName, setGuestName] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState('2026-12-26');
  const [timeSlot, setTimeSlot] = useState('14:00');
  const [guests, setGuests] = useState(2);
  const [seatType, setSeatType] = useState<BookingData['seatType']>('手冲吧台');
  const [note, setNote] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  async function fetchAll() {
    setLoading(true);
    try {
      const [bRows, mRows] = await Promise.all([
        db.list<BookingData>('bookings'),
        db.list<MenuItemData>('menu_items'),
      ]);
      setBookings(bRows);
      setMenuItems(mRows);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchAll();
  }, []);

  const filteredBookings = useMemo(() => {
    if (filterStatus === 'all') return bookings;
    return bookings.filter((b) => b.data.status === filterStatus);
  }, [bookings, filterStatus]);

  const stats = useMemo(() => {
    const confirmed = bookings.filter((b) => b.data.status === 'confirmed').length;
    const totalGuests = bookings
      .filter((b) => b.data.status !== 'cancelled')
      .reduce((acc, b) => acc + (Number(b.data.guests) || 0), 0);
    return { total: bookings.length, confirmed, totalGuests };
  }, [bookings]);

  async function handleCreateBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!guestName.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const created = await db.create<BookingData>('bookings', {
        guestName: guestName.trim(),
        phone: phone.trim() || '138-0000-0000',
        date,
        timeSlot,
        guests,
        seatType,
        note: note.trim() || '无特殊偏好',
        status: 'confirmed',
      });
      setBookings((prev) => [created, ...prev]);
      setGuestName('');
      setPhone('');
      setNote('');
      setFeedback('预约已同步保存至云端数据库');
      setTimeout(() => setFeedback(null), 3200);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateStatus(record: DbRecord<BookingData>, status: BookingStatus) {
    const updated = await db.update<BookingData>('bookings', record.id, {
      ...record.data,
      status,
    });
    setBookings((prev) => prev.map((item) => (item.id === record.id ? updated : item)));
  }

  async function handleDelete(id: string) {
    await db.remove('bookings', id);
    setBookings((prev) => prev.filter((item) => item.id !== id));
  }

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-stone-900">
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-[#FAF9F6]/90 backdrop-blur">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-stone-900 text-amber-50 flex items-center justify-center">
              <Coffee className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-stone-900">
                Kōhī Roastery Studio
              </div>
              <div className="text-[11px] text-stone-500 flex items-center gap-1">
                <MapPin className="w-3 h-3" /> 上海市静安区巨鹿路 418 号
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 text-xs">
              <button
                onClick={() => setActiveTab('bookings')}
                className={\`px-3 py-1.5 rounded-md font-medium transition-colors \${
                  activeTab === 'bookings'
                    ? 'bg-stone-900 text-white'
                    : 'text-stone-600 hover:text-stone-900'
                }\`}
              >
                席位预约 ({bookings.length})
              </button>
              <button
                onClick={() => setActiveTab('menu')}
                className={\`px-3 py-1.5 rounded-md font-medium transition-colors \${
                  activeTab === 'menu'
                    ? 'bg-stone-900 text-white'
                    : 'text-stone-600 hover:text-stone-900'
                }\`}
              >
                当季豆单 ({menuItems.length})
              </button>
            </div>
            <button
              onClick={fetchAll}
              className="p-2 rounded-lg border border-stone-200 bg-white text-stone-600 hover:text-stone-900 hover:bg-stone-50 transition-colors"
              title="刷新云端数据"
            >
              <RefreshCw className={\`w-3.5 h-3.5 \${loading ? 'animate-spin' : ''}\`} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 border-b border-stone-200/80">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-amber-800">
              Single Origin · Pour Over Tasting
            </p>
            <h1 className="mt-2 text-2xl md:text-3xl font-semibold tracking-tight text-stone-900">
              手冲品鉴席位在线预约
            </h1>
            <p className="mt-2 text-sm text-stone-500 max-w-xl">
              每日限量开放手冲吧台与窗边品鉴席位，实时同步云端席位状态，到店即享烘焙师现磨风味讲解。
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 shrink-0">
            <div className="rounded-xl border border-stone-200 bg-white px-4 py-3">
              <div className="text-[11px] text-stone-500">总预约单</div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-stone-900">
                {stats.total}
              </div>
            </div>
            <div className="rounded-xl border border-stone-200 bg-white px-4 py-3">
              <div className="text-[11px] text-stone-500">已确认</div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-emerald-700">
                {stats.confirmed}
              </div>
            </div>
            <div className="rounded-xl border border-stone-200 bg-white px-4 py-3">
              <div className="text-[11px] text-stone-500">预计到店人数</div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-stone-900">
                {stats.totalGuests}
              </div>
            </div>
          </div>
        </section>

        {activeTab === 'menu' ? (
          <section className="mt-8">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-stone-900">当季精选风味豆单</h2>
                <p className="text-xs text-stone-500 mt-0.5">数据实时读取自 menu_items 集合</p>
              </div>
            </div>
            <MenuShowcase items={menuItems} loading={loading} />
          </section>
        ) : (
          <section className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5">
              <form
                onSubmit={handleCreateBooking}
                className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-stone-900">新建品鉴预约</h2>
                  <span className="text-[11px] font-mono text-stone-400">collection: bookings</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1.5">
                      客人姓名 *
                    </label>
                    <input
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      required
                      placeholder="例如：林清晏"
                      className="w-full rounded-lg border border-stone-200 bg-stone-50/50 px-3 py-2 text-sm text-stone-900 focus:border-stone-900 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1.5">
                      联系电话
                    </label>
                    <input
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="138-xxxx-xxxx"
                      className="w-full rounded-lg border border-stone-200 bg-stone-50/50 px-3 py-2 text-sm text-stone-900 focus:border-stone-900 focus:bg-white focus:outline-none tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1.5">
                      预约日期
                    </label>
                    <input
                      type="date"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      className="w-full rounded-lg border border-stone-200 bg-stone-50/50 px-3 py-2 text-sm text-stone-900 focus:border-stone-900 focus:bg-white focus:outline-none tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1.5">
                      人数
                    </label>
                    <select
                      value={guests}
                      onChange={(e) => setGuests(Number(e.target.value))}
                      className="w-full rounded-lg border border-stone-200 bg-stone-50/50 px-3 py-2 text-sm text-stone-900 focus:border-stone-900 focus:bg-white focus:outline-none"
                    >
                      {[1, 2, 3, 4, 6].map((n) => (
                        <option key={n} value={n}>
                          {n} 位客人
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1.5">
                    时段选择
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {TIME_SLOTS.map((slot) => (
                      <button
                        type="button"
                        key={slot}
                        onClick={() => setTimeSlot(slot)}
                        className={\`py-1.5 rounded-lg border text-xs font-medium tabular-nums transition-colors \${
                          timeSlot === slot
                            ? 'border-stone-900 bg-stone-900 text-white'
                            : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                        }\`}
                      >
                        {slot}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1.5">
                    席位偏好
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {SEAT_TYPES.map((seat) => (
                      <button
                        type="button"
                        key={seat}
                        onClick={() => setSeatType(seat)}
                        className={\`py-1.5 rounded-lg border text-xs font-medium transition-colors \${
                          seatType === seat
                            ? 'border-amber-800 bg-amber-50 text-amber-900'
                            : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                        }\`}
                      >
                        {seat}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1.5">
                    风味备注
                  </label>
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="如：偏好浅烘花香、需要燕麦奶"
                    className="w-full rounded-lg border border-stone-200 bg-stone-50/50 px-3 py-2 text-sm text-stone-900 focus:border-stone-900 focus:bg-white focus:outline-none"
                  />
                </div>

                {feedback && (
                  <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
                    {feedback}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  {submitting ? '正在保存预约...' : '提交并锁定席位'}
                </button>
              </form>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-stone-900">实时预约队列</h2>
                <div className="flex items-center gap-1.5 text-xs">
                  {(['all', 'confirmed', 'pending', 'completed', 'cancelled'] as const).map(
                    (st) => (
                      <button
                        key={st}
                        onClick={() => setFilterStatus(st)}
                        className={\`px-2.5 py-1 rounded-md border transition-colors \${
                          filterStatus === st
                            ? 'border-stone-900 bg-stone-900 text-white'
                            : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                        }\`}
                      >
                        {st === 'all' ? '全部' : STATUS_META[st].label}
                      </button>
                    ),
                  )}
                </div>
              </div>

              {loading ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-24 rounded-xl border border-stone-200 bg-white animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredBookings.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-stone-300 bg-white/70 p-10 text-center">
                  <p className="text-sm font-medium text-stone-700">当前筛选条件下暂无预约</p>
                  <p className="text-xs text-stone-500 mt-1">在左侧表单提交一条新预约即可实时入库</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredBookings.map((item) => {
                    const meta = STATUS_META[item.data.status] || STATUS_META.pending;
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-stone-200/90 bg-white p-4 hover:border-stone-300 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2.5">
                              <span className="text-sm font-semibold text-stone-900">
                                {item.data.guestName}
                              </span>
                              <span
                                className={\`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium \${meta.style}\`}
                              >
                                {meta.label}
                              </span>
                              <span className="text-xs text-stone-400 tabular-nums">
                                {item.data.phone}
                              </span>
                            </div>
                            <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-stone-500 tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="w-3.5 h-3.5 text-stone-400" />
                                {item.data.date}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 text-stone-400" />
                                {item.data.timeSlot}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Users className="w-3.5 h-3.5 text-stone-400" />
                                {item.data.guests} 位 · {item.data.seatType}
                              </span>
                            </div>
                            {item.data.note && (
                              <p className="mt-2 text-xs text-stone-600 bg-stone-50 rounded-md px-2.5 py-1.5 inline-block">
                                备注：{item.data.note}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {item.data.status !== 'completed' && (
                              <button
                                onClick={() => handleUpdateStatus(item, 'completed')}
                                title="标记已到店"
                                className="p-1.5 rounded-md text-stone-400 hover:text-emerald-700 hover:bg-emerald-50 transition-colors"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                              </button>
                            )}
                            {item.data.status !== 'cancelled' && (
                              <button
                                onClick={() => handleUpdateStatus(item, 'cancelled')}
                                title="取消预约"
                                className="p-1.5 rounded-md text-stone-400 hover:text-amber-700 hover:bg-amber-50 transition-colors"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              onClick={() => handleDelete(item.id)}
                              title="删除记录"
                              className="p-1.5 rounded-md text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
`;

// ============================================================
// Example Project 2: Pulse Linear 敏捷任务看板
// ============================================================

const BOARD_TYPES_TS = `export type TaskStatus = 'backlog' | 'in_progress' | 'in_review' | 'done';
export type TaskPriority = 'urgent' | 'high' | 'medium' | 'low';

export interface TaskData {
  code: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  tag: string;
  estimatePoints: number;
}
`;

const BOARD_TASK_CARD = `import React from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import type { DbRecord } from '../lib/db';
import type { TaskData, TaskPriority, TaskStatus } from '../types';

const PRIORITY_STYLE: Record<TaskPriority, { label: string; dot: string; badge: string }> = {
  urgent: { label: 'Urgent', dot: 'bg-rose-500', badge: 'text-rose-700 bg-rose-50 border-rose-200/80' },
  high: { label: 'High', dot: 'bg-amber-500', badge: 'text-amber-700 bg-amber-50 border-amber-200/80' },
  medium: { label: 'Medium', dot: 'bg-blue-500', badge: 'text-blue-700 bg-blue-50 border-blue-200/80' },
  low: { label: 'Low', dot: 'bg-zinc-400', badge: 'text-zinc-600 bg-zinc-100 border-zinc-200' },
};

const NEXT_STATUS: Record<TaskStatus, TaskStatus | null> = {
  backlog: 'in_progress',
  in_progress: 'in_review',
  in_review: 'done',
  done: null,
};

interface TaskCardProps {
  record: DbRecord<TaskData>;
  onAdvance: (record: DbRecord<TaskData>, next: TaskStatus) => void;
  onDelete: (id: string) => void;
}

export function TaskCard({ record, onAdvance, onDelete }: TaskCardProps) {
  const { data } = record;
  const p = PRIORITY_STYLE[data.priority] || PRIORITY_STYLE.medium;
  const next = NEXT_STATUS[data.status];

  return (
    <div className="group rounded-xl border border-zinc-200/90 bg-white p-3.5 shadow-2xs hover:border-zinc-300 transition-all">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-medium text-zinc-400 tabular-nums">
          {data.code}
        </span>
        <span className={\`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium \${p.badge}\`}>
          <span className={\`w-1.5 h-1.5 rounded-full \${p.dot}\`} />
          {p.label}
        </span>
      </div>

      <h3 className="mt-2 text-[13px] font-medium leading-snug text-zinc-900">
        {data.title}
      </h3>

      <div className="mt-3 pt-2.5 border-t border-zinc-100 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
            {data.tag}
          </span>
          <span className="text-[11px] text-zinc-400">{data.assignee}</span>
        </div>

        <div className="flex items-center gap-1">
          {next && (
            <button
              onClick={() => onAdvance(record, next)}
              title="推进到下一阶段"
              className="p-1 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition-colors"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={() => onDelete(record.id)}
            title="删除任务"
            className="p-1 rounded-md text-zinc-400 hover:text-rose-600 hover:bg-rose-50 transition-colors opacity-60 group-hover:opacity-100"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
`;

const BOARD_APP_TSX = `import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock3,
  Eye,
  Kanban,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { db, type DbRecord } from './lib/db';
import { TaskCard } from './components/TaskCard';
import type { TaskData, TaskPriority, TaskStatus } from './types';

const COLUMNS: Array<{ key: TaskStatus; title: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'backlog', title: 'Backlog', icon: Circle },
  { key: 'in_progress', title: 'In Progress', icon: Clock3 },
  { key: 'in_review', title: 'In Review', icon: Eye },
  { key: 'done', title: 'Done', icon: CheckCircle2 },
];

export default function App() {
  const [tasks, setTasks] = useState<Array<DbRecord<TaskData>>>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [showCreate, setShowCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [assignee, setAssignee] = useState('Alex');
  const [tag, setTag] = useState('Frontend');

  async function loadTasks() {
    setLoading(true);
    try {
      const rows = await db.list<TaskData>('tasks');
      setTasks(rows);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTasks();
  }, []);

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      const matchPriority = priorityFilter === 'all' || t.data.priority === priorityFilter;
      const q = search.trim().toLowerCase();
      const matchQuery =
        !q ||
        t.data.title.toLowerCase().includes(q) ||
        t.data.code.toLowerCase().includes(q) ||
        t.data.tag.toLowerCase().includes(q);
      return matchPriority && matchQuery;
    });
  }, [tasks, search, priorityFilter]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const nextNum = 101 + tasks.length;
    const created = await db.create<TaskData>('tasks', {
      code: \`ENG-\${nextNum}\`,
      title: title.trim(),
      status: 'backlog',
      priority,
      assignee: assignee.trim() || 'Alex',
      tag: tag.trim() || 'Product',
      estimatePoints: 3,
    });
    setTasks((prev) => [created, ...prev]);
    setTitle('');
    setShowCreate(false);
  }

  async function handleAdvance(record: DbRecord<TaskData>, next: TaskStatus) {
    const updated = await db.update<TaskData>('tasks', record.id, {
      ...record.data,
      status: next,
    });
    setTasks((prev) => prev.map((t) => (t.id === record.id ? updated : t)));
  }

  async function handleDelete(id: string) {
    await db.remove('tasks', id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }

  const doneCount = tasks.filter((t) => t.data.status === 'done').length;
  const progressPct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900">
      <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-5 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-lg bg-zinc-900 text-white flex items-center justify-center">
              <Kanban className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight">Sprint 14 · Core Engine</span>
              <span className="rounded-full bg-zinc-100 border border-zinc-200 px-2 py-0.5 text-[11px] font-mono text-zinc-600 tabular-nums">
                {progressPct}% done
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative hidden sm:block">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索编号或标题..."
                className="w-52 rounded-lg border border-zinc-200 bg-zinc-50 pl-8 pr-3 py-1.5 text-xs focus:border-zinc-900 focus:bg-white focus:outline-none"
              />
            </div>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as 'all' | TaskPriority)}
              className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-700 focus:outline-none"
            >
              <option value="all">全部优先级</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>

            <button
              onClick={loadTasks}
              className="p-1.5 rounded-lg border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-900"
              title="刷新"
            >
              <RefreshCw className={\`w-3.5 h-3.5 \${loading ? 'animate-spin' : ''}\`} />
            </button>

            <button
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              新建 Issue
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-5 py-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {COLUMNS.map((col) => {
            const Icon = col.icon;
            const colItems = filtered.filter((t) => t.data.status === col.key);
            return (
              <div
                key={col.key}
                className="rounded-2xl border border-zinc-200/80 bg-zinc-100/50 p-3 flex flex-col min-h-[420px]"
              >
                <div className="flex items-center justify-between px-1 pb-3">
                  <div className="flex items-center gap-2">
                    <Icon className="w-3.5 h-3.5 text-zinc-500" />
                    <span className="text-xs font-semibold text-zinc-800">{col.title}</span>
                  </div>
                  <span className="rounded-full bg-white border border-zinc-200 px-2 py-0.5 text-[11px] font-mono text-zinc-500 tabular-nums">
                    {colItems.length}
                  </span>
                </div>

                <div className="space-y-2.5 flex-1">
                  {colItems.map((item) => (
                    <TaskCard
                      key={item.id}
                      record={item}
                      onAdvance={handleAdvance}
                      onDelete={handleDelete}
                    />
                  ))}
                  {!loading && colItems.length === 0 && (
                    <div className="rounded-xl border border-dashed border-zinc-300/80 p-6 text-center text-xs text-zinc-400">
                      暂无任务
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </main>

      {showCreate && (
        <div className="fixed inset-0 z-50 bg-zinc-950/40 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900">创建新任务 Issue</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">任务标题 *</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                autoFocus
                placeholder="例如：支持导出 CSV 报表功能"
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1">优先级</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TaskPriority)}
                  className="w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs"
                >
                  <option value="urgent">Urgent</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1">负责人</label>
                <input
                  value={assignee}
                  onChange={(e) => setAssignee(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1">模块标签</label>
                <input
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg bg-zinc-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
              >
                保存至 Cloud DB
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
`;

export interface ExampleSeedDefinition {
  id: string;
  name: string;
  description: string;
  files: FileMap;
  initialPrompt: string;
  plannerSummary: string;
  engineerSummary: string;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  reasoningEffort: ReasoningEffort;
  lastContextTokens: number;
  seedSteps: MessageStep[];
  records: Array<{ collection: string; data: Record<string, unknown> }>;
}

function buildSeedSteps(
  prefix: string,
  thinkingNote: string,
  plannerSummary: string,
  files: FileMap,
  writtenPaths: string[],
): MessageStep[] {
  const allEntries = Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([p, c]) => `${p} (${c.split('\n').length} lines)`);

  const steps: MessageStep[] = [
    {
      id: `${prefix}_think_1`,
      type: 'thinking',
      agent: 'planner',
      label: '思考',
      content: thinkingNote,
      status: 'success',
      durationMs: 2400,
    },
    {
      id: `${prefix}_plan_1`,
      type: 'plan',
      agent: 'planner',
      label: '架构规划',
      content: plannerSummary,
      status: 'success',
      durationMs: 4800,
    },
    {
      id: `${prefix}_list_1`,
      type: 'tool',
      agent: 'engineer',
      label: '列出文件',
      toolCallId: `${prefix}_list_1`,
      toolName: 'listFiles',
      argsSummary: '工作区文件树',
      status: 'success',
      summary: `${allEntries.length} 个文件`,
      durationMs: 12,
      detail: {
        files: allEntries,
      },
    },
  ];

  writtenPaths.forEach((filePath, idx) => {
    const content = files[filePath] ?? '';
    const lineCount = content.split('\n').length;
    const isNew = filePath !== 'src/App.tsx';
    steps.push({
      id: `${prefix}_write_${idx + 1}`,
      type: 'tool',
      agent: 'engineer',
      label: '写入文件',
      toolCallId: `${prefix}_write_${idx + 1}`,
      toolName: 'writeFile',
      argsSummary: filePath,
      filePath,
      status: 'success',
      summary: isNew ? `+${lineCount} 行` : `更新 ${lineCount} 行`,
      durationMs: 42 + idx * 29,
      detail: {
        isNew,
        lineCount,
        contentPreview: content.slice(0, 8000),
      },
    });
  });

  return steps;
}

const COFFEE_FILES: FileMap = {
  ...createStarterFiles(),
  'src/types.ts': COFFEE_TYPES_TS,
  'src/components/MenuShowcase.tsx': COFFEE_MENU_COMPONENT,
  'src/App.tsx': COFFEE_APP_TSX,
};

const COFFEE_PLANNER_SUMMARY = `1. **产品目标**：打造日系精品手冲咖啡馆的在线品鉴预约与豆单浏览体验，采用暖石画布与深炭克制视觉风格。
2. **页面与交互模块**：顶部品牌栏与「席位预约 / 当季豆单」切换、预约指标概览卡、新建品鉴预约表单（时段与席位偏好选择）、支持状态筛选与操作流转的实时预约队列。
3. **数据集合规划（Atoms Cloud DB）**：\`bookings\`（客人姓名、电话、日期、时段、人数、席位偏好、状态）、\`menu_items\`（豆单名称、产区、处理法、风味笔记、价格）。
4. **文件变更计划**：\`src/types.ts\`、\`src/components/MenuShowcase.tsx\`、\`src/App.tsx\`。`;

const BOARD_FILES: FileMap = {
  ...createStarterFiles(),
  'src/types.ts': BOARD_TYPES_TS,
  'src/components/TaskCard.tsx': BOARD_TASK_CARD,
  'src/App.tsx': BOARD_APP_TSX,
};

const BOARD_PLANNER_SUMMARY = `1. **产品目标**：构建高密度、低噪点的 Linear 风格研发看板，突出任务编号、优先级与状态流转效率。
2. **页面与交互模块**：顶部 Sprint 进度与搜索筛选工具栏、四列看板（Backlog / In Progress / In Review / Done）、一键流转下一阶段按钮、新建 Issue 弹窗。
3. **数据集合规划（Atoms Cloud DB）**：\`tasks\`（任务编号、标题、状态、优先级、负责人、标签、估算点数）、\`sprints\`（冲刺周期元数据）。
4. **文件变更计划**：\`src/types.ts\`、\`src/components/TaskCard.tsx\`、\`src/App.tsx\`。`;

export const EXAMPLE_PROJECTS: ExampleSeedDefinition[] = [
  {
    id: 'example-coffee-booking',
    name: 'Kōhī 精品咖啡馆预约系统',
    description: '日系极简精品咖啡馆在线预约与风味豆单系统（内置云端 bookings & menu_items 集合）',
    files: COFFEE_FILES,
    initialPrompt:
      '构建一个极简克制的精品咖啡馆「Kōhī Roastery Studio」在线预约与手冲风味豆单系统，接入云端数据库持久化预约与豆单数据。',
    plannerSummary: COFFEE_PLANNER_SUMMARY,
    engineerSummary:
      '已完成「Kōhī Roastery Studio」多文件应用构建，并接入 Atoms Cloud 持久化 `bookings` 与 `menu_items` 两个集合。\n\n- **席位预约与状态流转**：支持按日期、时段、人数与席位偏好提交预约，并在预约队列中一键切换「待确认 / 已确认 / 已完成 / 已取消」状态。\n- **当季手冲豆单**：展示产区、处理法、风味笔记与价格，支持与预约表单联动浏览。\n- **涉及文件**：`src/types.ts`、`src/components/MenuShowcase.tsx`、`src/App.tsx`。',
    durationMs: 28400,
    promptTokens: 11840,
    completionTokens: 4320,
    reasoningEffort: 'high',
    lastContextTokens: 14280,
    seedSteps: buildSeedSteps(
      'coffee',
      '用户希望构建日系极简精品咖啡馆「Kōhī Roastery Studio」的在线预约与手冲豆单系统。需要将预约记录（bookings）和风味豆单（menu_items）全部通过 src/lib/db.ts 持久化至云端集合，并保持克制温暖的编辑风视觉层级。',
      COFFEE_PLANNER_SUMMARY,
      COFFEE_FILES,
      ['src/types.ts', 'src/components/MenuShowcase.tsx', 'src/App.tsx'],
    ),
    records: [
      {
        collection: 'bookings',
        data: {
          guestName: '林清晏',
          phone: '138-6120-9941',
          date: '2026-12-26',
          timeSlot: '14:00',
          guests: 2,
          seatType: '手冲吧台',
          note: '偏好浅烘埃塞水洗，想体验手冲冲煮讲解',
          status: 'confirmed',
        },
      },
      {
        collection: 'bookings',
        data: {
          guestName: '陈明远',
          phone: '139-2041-3318',
          date: '2026-12-26',
          timeSlot: '15:30',
          guests: 4,
          seatType: '窗边长桌',
          note: '下午茶团队小聚，需要 1 杯低因澳白',
          status: 'confirmed',
        },
      },
      {
        collection: 'bookings',
        data: {
          guestName: '苏晚晴',
          phone: '186-0092-4410',
          date: '2026-12-27',
          timeSlot: '11:30',
          guests: 1,
          seatType: '静谧雅座',
          note: '安静阅读，希望靠电源插座',
          status: 'pending',
        },
      },
      {
        collection: 'bookings',
        data: {
          guestName: '周叙白',
          phone: '137-8812-0057',
          date: '2026-12-25',
          timeSlot: '10:00',
          guests: 2,
          seatType: '手冲吧台',
          note: '常客，巴拿马瑰夏双人分享',
          status: 'completed',
        },
      },
      {
        collection: 'menu_items',
        data: {
          name: '巴拿马 · 翡翠庄园绿标瑰夏',
          origin: 'Panama Boquete',
          process: '水洗 Washed',
          notes: '茉莉花 · 佛手柑 · 白桃乌龙尾韵',
          price: 88,
          tag: '烘焙师推荐',
        },
      },
      {
        collection: 'menu_items',
        data: {
          name: '埃塞俄比亚 · 耶加雪菲果丁丁',
          origin: 'Ethiopia Yirgacheffe',
          process: '精致水洗',
          notes: '白花 · 柠檬草 · 蜂蜜甜感',
          price: 48,
          tag: '经典单品',
        },
      },
      {
        collection: 'menu_items',
        data: {
          name: '哥伦比亚 · 粉红波旁',
          origin: 'Colombia Huila',
          process: '厌氧水洗',
          notes: '粉红西柚 · 覆盆子 · 蔗糖醇厚',
          price: 56,
          tag: '当季微批次',
        },
      },
      {
        collection: 'menu_items',
        data: {
          name: '京都焙茶脏脏拿铁',
          origin: 'Seasonal Signature',
          process: '中深烘拼配',
          notes: '宇治焙茶 · 焦糖坚果 · 冰博克奶香',
          price: 42,
          tag: '限定特调',
        },
      },
    ],
  },
  {
    id: 'example-agile-board',
    name: 'Pulse 敏捷任务看板',
    description: 'Linear 风格四列研发任务看板（支持搜索筛选、新建 Issue 与一键推进状态）',
    files: BOARD_FILES,
    initialPrompt:
      '构建一个 Linear 风格的四列敏捷研发任务看板，支持关键词搜索、优先级筛选、新建任务弹窗以及推进任务状态流转，数据接入云端持久化。',
    plannerSummary: BOARD_PLANNER_SUMMARY,
    engineerSummary:
      '已完成「Pulse 敏捷任务看板」多文件实现，所有任务实时存储于 `tasks` 云端集合。\n\n- **四列敏捷看板**：覆盖 Backlog / In Progress / In Review / Done，卡片呈现 Issue 编号、优先级与估算点数。\n- **快捷筛选与流转**：支持关键词实时搜索、优先级过滤、新建 Issue 弹窗及一键推进状态。\n- **涉及文件**：`src/types.ts`、`src/components/TaskCard.tsx`、`src/App.tsx`。',
    durationMs: 34200,
    promptTokens: 13620,
    completionTokens: 5180,
    reasoningEffort: 'high',
    lastContextTokens: 16450,
    seedSteps: buildSeedSteps(
      'board',
      '用户需要 Linear 风格的四列敏捷研发任务看板，重点在于高信息密度、清晰的优先级视觉编码和流畅的列间状态推进，所有任务和冲刺数据通过 src/lib/db.ts 存入 tasks 与 sprints 云端集合。',
      BOARD_PLANNER_SUMMARY,
      BOARD_FILES,
      ['src/types.ts', 'src/components/TaskCard.tsx', 'src/App.tsx'],
    ),
    records: [
      {
        collection: 'tasks',
        data: {
          code: 'ENG-101',
          title: '实现两阶段 Agent SSE 事件流与工具步骤卡片',
          status: 'done',
          priority: 'urgent',
          assignee: 'Alex',
          tag: 'Agent',
          estimatePoints: 5,
        },
      },
      {
        collection: 'tasks',
        data: {
          code: 'ENG-102',
          title: '接入 Sandpack 无头实时预览与 Preview Bridge 通信',
          status: 'done',
          priority: 'high',
          assignee: 'Mia',
          tag: 'Preview',
          estimatePoints: 5,
        },
      },
      {
        collection: 'tasks',
        data: {
          code: 'ENG-103',
          title: '支持 Select Element 悬停高亮与 DOM 路径回传',
          status: 'in_review',
          priority: 'high',
          assignee: 'Mia',
          tag: 'UX',
          estimatePoints: 3,
        },
      },
      {
        collection: 'tasks',
        data: {
          code: 'ENG-104',
          title: '优化 Database 面板动态列解析与空态体验',
          status: 'in_progress',
          priority: 'medium',
          assignee: 'Ryan',
          tag: 'Cloud DB',
          estimatePoints: 3,
        },
      },
      {
        collection: 'tasks',
        data: {
          code: 'ENG-105',
          title: '增加发布前静态安全扫描与自定义域名支持',
          status: 'backlog',
          priority: 'low',
          assignee: 'Alex',
          tag: 'Infra',
          estimatePoints: 8,
        },
      },
      {
        collection: 'sprints',
        data: {
          name: 'Sprint 14 · Core Engine',
          startDate: '2026-12-16',
          endDate: '2026-12-30',
          goal: '打通 AI 生成 → 实时预览 → 云端持久化完整闭环',
        },
      },
    ],
  },
];
