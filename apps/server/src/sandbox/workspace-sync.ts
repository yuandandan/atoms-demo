import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { type FileMap, normalizeVfsPath } from '@atoms-demo/shared';
import { sandboxConfig } from './config.js';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** Files generated & owned by the container runtime (never overwritten/deleted by user VFS) */
const CONTAINER_SCAFFOLD_FILES = new Set([
  'vite.config.ts',
  'tsconfig.json',
  'index.html',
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

function buildContainerViteConfig(): string {
  return `import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const projectId = process.env.ATOMS_PROJECT_ID || '';
const explicitBase = process.env.ATOMS_BASE_PATH || '';
const base = explicitBase || (projectId ? \`/sandbox/\${projectId}/\` : '/');
const sandboxApiPrefix = projectId ? \`/sandbox/\${projectId}/api\` : '/api';

export default defineConfig({
  base,
  cacheDir: '/tmp/.vite',
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    fs: {
      allow: ['/workspace', '/opt/sandbox-deps'],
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
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
  },
});
`;
}

function buildContainerTsConfig(): string {
  return `${JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        module: 'ESNext',
        moduleResolution: 'Bundler',
        jsx: 'react-jsx',
        strict: true,
        noUnusedLocals: false,
        noUnusedParameters: false,
        skipLibCheck: true,
        noEmit: true,
        isolatedModules: true,
        esModuleInterop: true,
        resolveJsonModule: true,
        allowSyntheticDefaultImports: true,
      },
      include: ['src', 'server'],
    },
    null,
    2,
  )}\n`;
}

function buildContainerPackageJson(vfsPackageJson?: string): string {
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
  return `${JSON.stringify(
    {
      name,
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
      devDependencies: {
        '@types/node': '^22.14.0',
        '@types/react': '^18.3.20',
        '@types/react-dom': '^18.3.5',
        '@vitejs/plugin-react': '^4.3.4',
        tsx: '^4.19.3',
        typescript: '^5.8.3',
        vite: '^6.2.5',
      },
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

function extractTitle(html: string | undefined): string {
  if (!html) return 'Atoms Container Preview';
  const match = html.match(/<title>([^<]{1,120})<\/title>/i);
  return match?.[1]?.trim() || 'Atoms Container Preview';
}

function buildContainerIndexHtml(projectId: string, publicIndexHtml?: string): string {
  const title = extractTitle(publicIndexHtml);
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
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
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
    // Never touch pre-warmed node_modules symlink, build dist, git, or persistent SQLite data/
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

/**
 * Writes the full project VFS snapshot plus protected container Vite/TS/Server scaffolding to disk.
 * Preserves node_modules symlink, dist/, and persistent data/app.db across syncs.
 */
export async function syncWorkspaceToDisk(projectId: string, files: FileMap): Promise<string> {
  const workspaceDir = getSandboxWorkspaceDir(projectId);
  await fs.mkdir(path.join(workspaceDir, 'data'), { recursive: true });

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
    desiredFiles.set(relPath, content);
  }

  // Always inject container-hardened runtime scaffolding & dual-transport DB SDK
  desiredFiles.set('package.json', buildContainerPackageJson(files['package.json']));
  desiredFiles.set('vite.config.ts', buildContainerViteConfig());
  desiredFiles.set('tsconfig.json', buildContainerTsConfig());
  desiredFiles.set('index.html', buildContainerIndexHtml(projectId, files['public/index.html']));
  desiredFiles.set('src/lib/db.ts', buildContainerDbSdk(projectId));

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
      await fs.rm(path.join(workspaceDir, rel), { force: true }).catch(() => {});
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
 */
export async function upsertWorkspaceFileOnDisk(
  projectId: string,
  rawPath: string,
  content: string,
): Promise<void> {
  const normalized = normalizeVfsPath(rawPath);
  if (!normalized.ok) return;
  const relPath = normalized.path;
  if (
    CONTAINER_SCAFFOLD_FILES.has(relPath) ||
    relPath === 'src/lib/db.ts' ||
    relPath === 'src/lib/api.ts'
  ) {
    return;
  }

  const workspaceDir = getSandboxWorkspaceDir(projectId);
  await fs.mkdir(path.join(workspaceDir, 'data'), { recursive: true });

  if (relPath === 'package.json') {
    await writeTextFileIfChanged(
      path.join(workspaceDir, 'package.json'),
      buildContainerPackageJson(content),
    );
    return;
  }

  if (relPath === 'public/index.html') {
    await writeTextFileIfChanged(
      path.join(workspaceDir, 'index.html'),
      buildContainerIndexHtml(projectId, content),
    );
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
}

/**
 * Incrementally deletes a VFS file from the container workspace.
 */
export async function deleteWorkspaceFileOnDisk(projectId: string, rawPath: string): Promise<void> {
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
  await fs.rm(targetAbs, { force: true }).catch(() => {});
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
 * Freezes built production assets (dist/, server/, package.json) from a dev workspace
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

  // 4. Initial SQLite seed ONLY on first publish; preserve live production data/app.db on updates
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
