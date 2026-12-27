import fs from 'node:fs/promises';
import path from 'node:path';
import { type FileMap, normalizeVfsPath } from '@atoms-demo/shared';
import { sandboxConfig } from './config.js';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/** Files generated & owned by the container runtime (never overwritten/deleted by user VFS) */
const CONTAINER_SCAFFOLD_FILES = new Set(['vite.config.ts', 'tsconfig.json', 'index.html']);

export function assertValidProjectId(projectId: string): string {
  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new Error(`Invalid project ID for sandbox: "${projectId}"`);
  }
  return projectId;
}

export function getSandboxContainerName(projectId: string): string {
  const safe = assertValidProjectId(projectId).toLowerCase();
  return `atoms-sb-${safe}`;
}

export function getSandboxWorkspaceDir(projectId: string): string {
  const safe = assertValidProjectId(projectId);
  return path.join(sandboxConfig.workspacesDir, safe);
}

export function getSandboxHostWorkspaceDir(projectId: string): string {
  const safe = assertValidProjectId(projectId);
  return path.posix.join(sandboxConfig.hostWorkspacesDir.replace(/\\/g, '/'), safe);
}

function buildContainerViteConfig(): string {
  return `import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const projectId = process.env.ATOMS_PROJECT_ID || '';
const base = projectId ? \`/sandbox/\${projectId}/\` : '/';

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
      include: ['src'],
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
        react: '^18.3.1',
        'react-dom': '^18.3.1',
        'lucide-react': '^0.468.0',
      },
      devDependencies: {
        '@types/react': '^18.3.20',
        '@types/react-dom': '^18.3.5',
        '@vitejs/plugin-react': '^4.3.4',
        typescript: '^5.8.3',
        vite: '^6.2.5',
      },
    },
    null,
    2,
  )}\n`;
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
 * - Opened standalone at /sandbox/:projectId/: calls same-origin /api/app-data REST directly.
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
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') {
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
 * Writes the full project VFS snapshot plus protected container Vite/TS scaffolding to disk.
 * Removes stale user files that are no longer in the VFS while preserving node_modules symlink.
 */
export async function syncWorkspaceToDisk(projectId: string, files: FileMap): Promise<string> {
  const workspaceDir = getSandboxWorkspaceDir(projectId);
  await fs.mkdir(workspaceDir, { recursive: true });

  const desiredFiles = new Map<string, string>();

  for (const [rawPath, content] of Object.entries(files)) {
    const normalized = normalizeVfsPath(rawPath);
    if (!normalized.ok) continue;
    const relPath = normalized.path;
    if (CONTAINER_SCAFFOLD_FILES.has(relPath)) continue;
    if (relPath === 'package.json') continue;
    if (relPath === 'src/lib/db.ts') continue;
    desiredFiles.set(relPath, content);
  }

  // Always inject container-hardened runtime scaffolding & dual-transport DB SDK
  desiredFiles.set('package.json', buildContainerPackageJson(files['package.json']));
  desiredFiles.set('vite.config.ts', buildContainerViteConfig());
  desiredFiles.set('tsconfig.json', buildContainerTsConfig());
  desiredFiles.set('index.html', buildContainerIndexHtml(projectId, files['public/index.html']));
  desiredFiles.set('src/lib/db.ts', buildContainerDbSdk(projectId));

  // Remove stale files from previous versions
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
 * Incrementally writes a single updated VFS file into the container workspace (triggers Vite HMR).
 */
export async function upsertWorkspaceFileOnDisk(
  projectId: string,
  rawPath: string,
  content: string,
): Promise<void> {
  const normalized = normalizeVfsPath(rawPath);
  if (!normalized.ok) return;
  const relPath = normalized.path;
  if (CONTAINER_SCAFFOLD_FILES.has(relPath) || relPath === 'src/lib/db.ts') return;

  const workspaceDir = getSandboxWorkspaceDir(projectId);
  await fs.mkdir(workspaceDir, { recursive: true });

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
    relPath === 'src/lib/db.ts'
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
