import type { FileMap } from '@atoms-demo/shared';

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
 * Converts project VFS FileMap (relative paths like "src/App.tsx")
 * to Sandpack's leading-slash format ("/src/App.tsx") and injects runtime DB bridge.
 */
export function buildSandpackFiles(
  files: FileMap,
  projectId: string,
): Record<string, { code: string }> {
  const result: Record<string, { code: string }> = {};

  for (const [rawPath, content] of Object.entries(files)) {
    const normalized = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    if (normalized === '/package.json') continue;
    result[normalized] = { code: content };
  }

  // Always use the bridge-enabled DB SDK inside Sandpack iframe
  result['/src/lib/db.ts'] = { code: BRIDGE_DB_SDK_CODE };

  // Inject runtime project ID module and upload-asset bridge executed before src/main.tsx
  result['/src/lib/atoms-env.ts'] = {
    code: `const w = window as unknown as Record<string, unknown>;
w.__ATOMS_PROJECT_ID__ = ${JSON.stringify(projectId)};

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

  // Intercept React's setAttribute('src', '/api/uploads/...') before browser fires a 404 request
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
`,
  };

  result['/index.tsx'] = {
    code: `import './src/lib/atoms-env';
import './src/main';
`,
  };

  return result;
}
