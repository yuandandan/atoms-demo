import { BRIDGE_PREFIX } from '@atoms-demo/shared';
import { useEffect } from 'react';
import { getOwnerTokenHeaders } from './owner-token';

interface DbBridgeRequest {
  prefix: string;
  type: 'DB_REQUEST';
  reqId: string;
  method: 'list' | 'create' | 'update' | 'remove';
  collection: string;
  id?: string;
  data?: unknown;
}

interface AssetBridgeRequest {
  prefix: string;
  type: 'ASSET_REQUEST';
  reqId: string;
  url: string;
}

const SAFE_UPLOAD_URL_RE =
  /^\/api\/uploads\/[a-zA-Z0-9_-]{1,64}\/[a-zA-Z0-9_-]{1,80}\.(png|jpg|jpeg|webp|gif)$/;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode asset as data URL'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Proxies Atoms Cloud DB requests and user-uploaded /api/uploads/... image requests
 * from Sandpack's cross-origin iframe over postMessage to the host's same-origin endpoints.
 * Eliminates Chrome Private Network Access (loopback CORS) and mixed-content issues.
 */
export function useAppDataBridge(projectId: string | undefined, onMutated?: () => void) {
  useEffect(() => {
    if (!projectId) return;

    const assetDataUrlCache = new Map<string, string>();

    async function handleAssetRequest(payload: AssetBridgeRequest, source: Window | null) {
      const reply = (res: { ok: boolean; dataUrl?: string; error?: string }) => {
        try {
          source?.postMessage(
            {
              prefix: BRIDGE_PREFIX,
              type: 'ASSET_RESPONSE',
              reqId: payload.reqId,
              ...res,
            },
            '*',
          );
        } catch {
          // ignore closed iframe
        }
      };

      const url = typeof payload.url === 'string' ? payload.url.trim() : '';
      if (!SAFE_UPLOAD_URL_RE.test(url)) {
        reply({ ok: false, error: 'Unsupported asset URL' });
        return;
      }

      const cached = assetDataUrlCache.get(url);
      if (cached) {
        reply({ ok: true, dataUrl: cached });
        return;
      }

      try {
        const resp = await fetch(url, {
          headers: getOwnerTokenHeaders(),
        });
        if (!resp.ok) {
          reply({ ok: false, error: `HTTP ${resp.status}` });
          return;
        }
        const blob = await resp.blob();
        const dataUrl = await blobToDataUrl(blob);
        assetDataUrlCache.set(url, dataUrl);
        reply({ ok: true, dataUrl });
      } catch (err) {
        reply({
          ok: false,
          error: err instanceof Error ? err.message : 'Asset bridge request failed',
        });
      }
    }

    async function handleMessage(event: MessageEvent) {
      const payload = event.data as DbBridgeRequest | AssetBridgeRequest | null;
      if (!payload || payload.prefix !== BRIDGE_PREFIX) {
        return;
      }

      const source = event.source as Window | null;

      if (payload.type === 'ASSET_REQUEST') {
        await handleAssetRequest(payload, source);
        return;
      }

      if (payload.type !== 'DB_REQUEST') {
        return;
      }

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
        const authHeaders = getOwnerTokenHeaders();
        let init: RequestInit = {
          method: 'GET',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
        };
        if (payload.method === 'create') {
          init = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ data: payload.data }),
          };
        } else if (payload.method === 'update') {
          init = {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ data: payload.data }),
          };
        } else if (payload.method === 'remove') {
          init = { method: 'DELETE', headers: authHeaders };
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
