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

  // Inject runtime project ID module executed before src/main.tsx
  result['/src/lib/atoms-env.ts'] = {
    code: `const w = window as unknown as Record<string, string>;
w.__ATOMS_PROJECT_ID__ = ${JSON.stringify(projectId)};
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
