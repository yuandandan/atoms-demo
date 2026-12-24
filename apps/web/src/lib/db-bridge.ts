import { BRIDGE_PREFIX } from '@atoms-demo/shared';
import { useEffect } from 'react';

interface DbBridgeRequest {
  prefix: string;
  type: 'DB_REQUEST';
  reqId: string;
  method: 'list' | 'create' | 'update' | 'remove';
  collection: string;
  id?: string;
  data?: unknown;
}

/**
 * Proxies Atoms Cloud DB requests from Sandpack's cross-origin iframe over postMessage
 * to the host's same-origin /api/app-data endpoints.
 * Eliminates Chrome Private Network Access (loopback CORS) and mixed-content issues.
 */
export function useAppDataBridge(projectId: string | undefined, onMutated?: () => void) {
  useEffect(() => {
    if (!projectId) return;

    async function handleMessage(event: MessageEvent) {
      const payload = event.data as DbBridgeRequest | null;
      if (!payload || payload.prefix !== BRIDGE_PREFIX || payload.type !== 'DB_REQUEST') {
        return;
      }

      const source = event.source as Window | null;
      const reply = (res: { ok: boolean; payload?: unknown; error?: string }) => {
        try {
          source?.postMessage(
            {
              prefix: BRIDGE_PREFIX,
              type: 'DB_RESPONSE',
              reqId: payload.reqId,
              ...res,
            },
            '*',
          );
        } catch {
          // ignore closed iframe
        }
      };

      const base = `/api/app-data/${encodeURIComponent(projectId!)}/${encodeURIComponent(payload.collection)}`;
      const url = payload.id ? `${base}/${encodeURIComponent(payload.id)}` : base;

      try {
        let init: RequestInit = {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        };
        if (payload.method === 'create') {
          init = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ data: payload.data }),
          };
        } else if (payload.method === 'update') {
          init = {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ data: payload.data }),
          };
        } else if (payload.method === 'remove') {
          init = { method: 'DELETE' };
        }

        const resp = await fetch(url, init);
        const json = await resp.json().catch(() => null);
        if (!resp.ok) {
          reply({
            ok: false,
            error: (json && typeof json.error === 'string' && json.error) || `HTTP ${resp.status}`,
          });
          return;
        }

        if (payload.method !== 'list') {
          onMutated?.();
        }
        reply({ ok: true, payload: json });
      } catch (err) {
        reply({
          ok: false,
          error: err instanceof Error ? err.message : 'Database bridge request failed',
        });
      }
    }

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [projectId, onMutated]);
}
