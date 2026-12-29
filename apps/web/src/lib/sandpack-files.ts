import {
  type FileMap,
  type FrontendFramework,
  detectEntryScript,
  detectFrontendFramework,
  parsePackageJsonDependencies,
} from '@atoms-demo/shared';
import type { SandpackPredefinedTemplate } from '@codesandbox/sandpack-react';

export const SANDPACK_EXTERNAL_RESOURCES = ['https://cdn.tailwindcss.com'];

export const SANDPACK_CUSTOM_SETUP = {
  entry: '/index.tsx',
  dependencies: {
    'lucide-react': '^0.468.0',
  },
};

export const SANDPACK_BASE_OPTIONS = {
  autorun: true,
  recompileMode: 'delayed' as const,
  recompileDelay: 250,
  externalResources: SANDPACK_EXTERNAL_RESOURCES,
};

/** Server-only or build-only packages that should not be passed into client Sandpack dependencies */
const SERVER_OR_BUILD_ONLY_PKGS = new Set<string>([
  'hono',
  '@hono/node-server',
  'vite',
  'tsx',
  'typescript',
  'vue-tsc',
  '@vitejs/plugin-react',
  '@vitejs/plugin-vue',
  '@sveltejs/vite-plugin-svelte',
  '@types/node',
  '@types/react',
  '@types/react-dom',
]);

export interface ResolvedSandpackConfig {
  framework: FrontendFramework;
  template: SandpackPredefinedTemplate;
  customSetup: {
    entry: string;
    dependencies: Record<string, string>;
  };
  depsKey: string;
}

/**
 * Resolves the appropriate Sandpack template, entry file, and merged client dependencies
 * based on the project's VFS files and package.json.
 */
export function resolveSandpackConfig(files: FileMap): ResolvedSandpackConfig {
  const framework = detectFrontendFramework(files);
  const pkgDeps = parsePackageJsonDependencies(files['package.json']);

  const dependencies: Record<string, string> = {};
  if (framework === 'react') {
    dependencies['lucide-react'] = '^0.468.0';
  }
  for (const [name, version] of Object.entries(pkgDeps)) {
    if (SERVER_OR_BUILD_ONLY_PKGS.has(name)) continue;
    if (name.startsWith('@types/')) continue;
    dependencies[name] = version;
  }

  let template: SandpackPredefinedTemplate = 'react-ts';
  let entry = '/index.tsx';

  if (framework === 'vue') {
    template = 'vue-ts';
    entry = '/src/atoms-entry.ts';
    if (!dependencies.vue) {
      dependencies.vue = '^3.5.13';
    }
  } else if (framework === 'svelte') {
    template = 'svelte';
    entry = '/src/atoms-entry.ts';
  } else if (framework === 'vanilla') {
    template = 'vanilla-ts';
    entry = '/src/atoms-entry.ts';
  }

  const sortedDeps = Object.fromEntries(
    Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b)),
  );
  const depsKey = Object.entries(sortedDeps)
    .map(([k, v]) => `${k}@${v}`)
    .join(',');

  return {
    framework,
    template,
    customSetup: {
      entry,
      dependencies: sortedDeps,
    },
    depsKey,
  };
}

/**
 * Bridge-aware Atoms Cloud SDK injected into Sandpack previews so iframe apps
 * communicate through the host window (immune to Chrome PNA / loopback CORS).
 */
const BRIDGE_DB_SDK_CODE = `// Protected Atoms Cloud SDK (postMessage host bridge + direct fallback)
export interface DbRecord<T = Record<string, unknown>> {
  id: string;
  collection: string;
  data: T;
  createdAt: string;
  updatedAt: string;
}

const BRIDGE_PREFIX = 'ATOMS_BRIDGE:';
let seq = 0;

function bridgeCall<T>(req: {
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
      if (msg.ok) {
        resolve(msg.payload as T);
      } else {
        reject(new Error(msg.error || 'Database request failed'));
      }
    }

    window.addEventListener('message', onMessage);
    window.parent.postMessage(
      {
        prefix: BRIDGE_PREFIX,
        type: 'DB_REQUEST',
        reqId,
        ...req,
      },
      '*',
    );
  });
}

export const db = {
  async list<T = Record<string, unknown>>(collection: string): Promise<Array<DbRecord<T>>> {
    const res = await bridgeCall<{ records: Array<DbRecord<T>> }>({
      method: 'list',
      collection,
    });
    return res.records;
  },

  async create<T = Record<string, unknown>>(collection: string, data: T): Promise<DbRecord<T>> {
    const res = await bridgeCall<{ record: DbRecord<T> }>({
      method: 'create',
      collection,
      data,
    });
    return res.record;
  },

  async update<T = Record<string, unknown>>(
    collection: string,
    id: string,
    data: Partial<T>,
  ): Promise<DbRecord<T>> {
    const res = await bridgeCall<{ record: DbRecord<T> }>({
      method: 'update',
      collection,
      id,
      data,
    });
    return res.record;
  },

  async remove(collection: string, id: string): Promise<void> {
    await bridgeCall<{ ok: boolean }>({
      method: 'remove',
      collection,
      id,
    });
  },
};
`;

/**
 * Framework-agnostic preview bridge for non-React Sandpack runtimes (Vue 3 / Svelte / Vanilla).
 */
const FRAMEWORK_AGNOSTIC_BRIDGE_CODE = `// Protected Atoms Preview Bridge — framework-agnostic edition
const BRIDGE_PREFIX = 'ATOMS_BRIDGE:';

function postToHost(payload: Record<string, unknown>) {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ prefix: BRIDGE_PREFIX, ...payload }, '*');
    }
  } catch {
    // ignore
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

  window.addEventListener(
    'mousemove',
    (e: MouseEvent) => {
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
    },
    true,
  );

  window.addEventListener(
    'click',
    (e: MouseEvent) => {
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
    },
    true,
  );

  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (selectMode && e.key === 'Escape') {
        selectMode = false;
        document.body.style.cursor = '';
        hideOverlay();
        postToHost({ type: 'SELECT_MODE_CANCELLED' });
      }
    },
    true,
  );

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

function buildAtomsEnvCode(projectId: string, ensureMountId?: string): string {
  const ensureMountSnippet = ensureMountId
    ? `
if (typeof document !== 'undefined' && !document.getElementById(${JSON.stringify(ensureMountId)})) {
  const mountEl = document.createElement('div');
  mountEl.id = ${JSON.stringify(ensureMountId)};
  document.body.appendChild(mountEl);
}
`
    : '';

  return `const w = window as unknown as Record<string, unknown>;
w.__ATOMS_PROJECT_ID__ = ${JSON.stringify(projectId)};
${ensureMountSnippet}
// Transparently proxy <img src="/api/uploads/..."> through the host window postMessage bridge
// so user-uploaded images render reliably inside Sandpack's cross-origin iframe (immune to Chrome PNA).
(function installUploadAssetBridge() {
  if (w.__ATOMS_ASSET_BRIDGE_INSTALLED__ || typeof window === 'undefined') return;
  w.__ATOMS_ASSET_BRIDGE_INSTALLED__ = true;

  const BRIDGE_PREFIX = 'ATOMS_BRIDGE:';
  const TRANSPARENT_PIXEL =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const cache = new Map<string, string>();
  const inflight = new Map<string, Promise<string | null>>();
  let seq = 0;

  function fetchAssetViaHost(url: string): Promise<string | null> {
    if (cache.has(url)) return Promise.resolve(cache.get(url)!);
    if (inflight.has(url)) return inflight.get(url)!;

    const promise = new Promise<string | null>((resolve) => {
      if (!window.parent || window.parent === window) {
        resolve(null);
        return;
      }
      const reqId = \`asset_\${Date.now()}_\${++seq}\`;
      const timer = window.setTimeout(() => {
        window.removeEventListener('message', onMsg);
        inflight.delete(url);
        resolve(null);
      }, 15000);

      function onMsg(event: MessageEvent) {
        const msg = event.data;
        if (!msg || msg.prefix !== BRIDGE_PREFIX || msg.type !== 'ASSET_RESPONSE' || msg.reqId !== reqId) {
          return;
        }
        window.clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        inflight.delete(url);
        if (msg.ok && typeof msg.dataUrl === 'string') {
          cache.set(url, msg.dataUrl);
          resolve(msg.dataUrl);
        } else {
          resolve(null);
        }
      }

      window.addEventListener('message', onMsg);
      window.parent.postMessage({ prefix: BRIDGE_PREFIX, type: 'ASSET_REQUEST', reqId, url }, '*');
    });

    inflight.set(url, promise);
    return promise;
  }

  const origSetAttribute = Element.prototype.setAttribute;

  function applyUploadSrc(img: HTMLImageElement, rawSrc: string) {
    img.dataset.atomsOriginalSrc = rawSrc;
    const cached = cache.get(rawSrc);
    if (cached) {
      origSetAttribute.call(img, 'src', cached);
      return;
    }
    // Use transparent 1px placeholder while host fetches to prevent 404 noise on sandbox origin
    origSetAttribute.call(img, 'src', TRANSPARENT_PIXEL);
    void fetchAssetViaHost(rawSrc).then((dataUrl) => {
      if (dataUrl && img.dataset.atomsOriginalSrc === rawSrc) {
        origSetAttribute.call(img, 'src', dataUrl);
      }
    });
  }

  // Intercept setAttribute('src', '/api/uploads/...') before browser fires a 404 request
  Element.prototype.setAttribute = function (name: string, value: string) {
    if (
      this instanceof HTMLImageElement &&
      name.toLowerCase() === 'src' &&
      typeof value === 'string' &&
      value.startsWith('/api/uploads/')
    ) {
      applyUploadSrc(this, value);
      return;
    }
    if (this instanceof HTMLImageElement && name.toLowerCase() === 'src') {
      delete this.dataset.atomsOriginalSrc;
    }
    return origSetAttribute.call(this, name, value);
  };

  function hydrateImg(img: HTMLImageElement) {
    const rawSrc = img.getAttribute('src') || '';
    if (!rawSrc.startsWith('/api/uploads/')) return;
    applyUploadSrc(img, rawSrc);
  }

  function scanNode(node: Node) {
    if (node instanceof HTMLImageElement) {
      hydrateImg(node);
    } else if (node instanceof Element) {
      node.querySelectorAll('img[src^="/api/uploads/"]').forEach((el) => {
        if (el instanceof HTMLImageElement) hydrateImg(el);
      });
    }
  }

  function startObserver() {
    scanNode(document.documentElement);
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.target instanceof HTMLImageElement) {
          hydrateImg(m.target);
        } else if (m.type === 'childList') {
          m.addedNodes.forEach(scanNode);
        }
      }
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src'],
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } else {
    startObserver();
  }
})();

export {};
`;
}

/**
 * Converts project VFS FileMap (relative paths like "src/App.tsx" or "src/App.vue")
 * to Sandpack's leading-slash format and injects runtime DB/asset/preview bridges.
 */
export function buildSandpackFiles(
  files: FileMap,
  projectId: string,
): Record<string, { code: string }> {
  const config = resolveSandpackConfig(files);
  const result: Record<string, { code: string }> = {};

  for (const [rawPath, content] of Object.entries(files)) {
    const normalized = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    if (normalized === '/package.json') continue;
    if (normalized.startsWith('/server/')) continue;
    result[normalized] = { code: content };
  }

  // Always use the bridge-enabled DB SDK inside Sandpack iframe
  result['/src/lib/db.ts'] = { code: BRIDGE_DB_SDK_CODE };

  // Non-React runtimes use framework-agnostic preview-bridge (zero React imports)
  if (config.framework !== 'react') {
    result['/src/lib/preview-bridge.ts'] = { code: FRAMEWORK_AGNOSTIC_BRIDGE_CODE };
  }

  const entryScript = detectEntryScript(files, config.framework);
  const entryWithoutExt = entryScript.replace(/\.(tsx|ts|jsx|js)$/, '');

  const ensureMountId =
    config.framework === 'vue' || config.framework === 'svelte' ? 'app' : undefined;
  result['/src/lib/atoms-env.ts'] = {
    code: buildAtomsEnvCode(projectId, ensureMountId),
  };

  if (config.framework === 'react') {
    result['/index.tsx'] = {
      code: `import './src/lib/atoms-env';
import '.${entryWithoutExt}';
`,
    };
  } else {
    const relFromSrc = entryWithoutExt.startsWith('/src/')
      ? `./${entryWithoutExt.slice('/src/'.length)}`
      : `..${entryWithoutExt}`;
    result['/src/atoms-entry.ts'] = {
      code: `import './lib/atoms-env';
import '${relFromSrc}';
`,
    };
  }

  return result;
}
