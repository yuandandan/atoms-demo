import http from 'node:http';
import net from 'node:net';
import type { ContainerStatus } from '@atoms-demo/shared';
import { Hono } from 'hono';
import { prisma } from '../db.js';
import {
  OWNER_TOKEN_COOKIE_NAME,
  extractOwnerTokenFromHono,
  extractOwnerTokenFromNodeHeaders,
} from '../lib/auth.js';
import { logInfo } from '../middleware/logger.js';
import { sandboxManager } from '../sandbox/index.js';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function renderUnavailableHtml(projectId: string, status: ContainerStatus, reason: string): string {
  const statusLabel: Record<ContainerStatus, string> = {
    creating: '应用启动中',
    running: '运行中',
    paused: '已暂停',
    stopped: '省电休眠中',
    destroyed: '待唤醒',
    error: '运行异常',
  };
  const label = statusLabel[status] || status;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Atoms 云端运行空间 · ${label}</title>
  <style>
    body { margin: 0; font-family: Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; background: #fafafa; color: #18181b; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; box-sizing: border-box; }
    .card { max-width: 440px; width: 100%; background: #ffffff; border: 1px solid #e4e4e7; border-radius: 16px; padding: 28px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06); }
    .badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; background: #f4f4f5; color: #52525b; }
    .dot { width: 7px; height: 7px; border-radius: 999px; background: #f59e0b; }
    h1 { margin: 14px 0 8px; font-size: 18px; font-weight: 600; letter-spacing: -0.01em; }
    p { margin: 0; font-size: 13px; line-height: 1.6; color: #52525b; }
    button { margin-top: 20px; width: 100%; height: 38px; border: none; border-radius: 10px; background: #18181b; color: #ffffff; font-size: 13px; font-weight: 500; cursor: pointer; }
    button:disabled { opacity: 0.6; cursor: wait; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge"><span class="dot"></span>${label}</div>
    <h1>云端运行空间当前未运行</h1>
    <p>${reason}</p>
    <button id="wakeBtn" onclick="wake()">立即唤醒并刷新</button>
  </div>
  <script>
    function readOwnerToken() {
      try {
        const m = document.cookie.match(/(?:^|;\\s*)${OWNER_TOKEN_COOKIE_NAME}=([^;]+)/);
        if (m && m[1]) return decodeURIComponent(m[1]);
      } catch {}
      try {
        return localStorage.getItem('atoms_demo_owner_token') || '';
      } catch {
        return '';
      }
    }
    async function wake() {
      const btn = document.getElementById('wakeBtn');
      btn.disabled = true;
      btn.textContent = '正在唤醒运行空间...';
      try {
        const ownerToken = readOwnerToken();
        const res = await fetch('/trpc/sandbox.start', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(ownerToken ? { 'x-atoms-owner-token': ownerToken } : {}),
          },
          body: JSON.stringify({ projectId: ${JSON.stringify(projectId)}, ownerToken }),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        window.location.reload();
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '唤醒失败，点击重试';
      }
    }
  </script>
</body>
</html>`;
}

function proxyHttpRequest(
  host: string,
  port: number,
  upstreamPath: string,
  req: Request,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const outgoingHeaders: Record<string, string> = {};
    req.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower) || lower === 'host') return;
      outgoingHeaders[key] = value;
    });
    outgoingHeaders.host = `${host}:${port}`;

    const method = req.method.toUpperCase();
    const send = (bodyBuffer?: Buffer) => {
      if (bodyBuffer && bodyBuffer.length > 0) {
        outgoingHeaders['content-length'] = String(bodyBuffer.length);
      }

      const upstreamReq = http.request(
        {
          hostname: host,
          port,
          path: upstreamPath,
          method,
          headers: outgoingHeaders,
          timeout: 30_000,
        },
        (upstreamRes) => {
          const chunks: Buffer[] = [];
          upstreamRes.on('data', (chunk: Buffer) => chunks.push(chunk));
          upstreamRes.on('end', () => {
            const headers = new Headers();
            for (const [k, v] of Object.entries(upstreamRes.headers)) {
              if (!v || HOP_BY_HOP_HEADERS.has(k.toLowerCase())) continue;
              if (Array.isArray(v)) {
                for (const item of v) headers.append(k, item);
              } else {
                headers.set(k, v);
              }
            }
            const contentType = headers.get('content-type') || '';
            if (contentType.includes('text/html')) {
              headers.set('cache-control', 'no-store, must-revalidate');
            }
            const status = upstreamRes.statusCode ?? 502;
            const body =
              status === 204 || status === 304 || method === 'HEAD' ? null : Buffer.concat(chunks);
            resolve(new Response(body, { status, headers }));
          });
          upstreamRes.on('error', reject);
        },
      );

      upstreamReq.on('timeout', () => {
        upstreamReq.destroy(new Error('Upstream container proxy timeout'));
      });
      upstreamReq.on('error', reject);

      if (bodyBuffer && bodyBuffer.length > 0) {
        upstreamReq.write(bodyBuffer);
      }
      upstreamReq.end();
    };

    if (method !== 'GET' && method !== 'HEAD' && req.body) {
      req
        .arrayBuffer()
        .then((ab) => send(Buffer.from(ab)))
        .catch(reject);
    } else {
      send();
    }
  });
}

export const sandboxProxyRoutes = new Hono();

sandboxProxyRoutes.all('/:projectId', async (c) => {
  const projectId = c.req.param('projectId');
  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    return c.json({ error: 'Invalid sandbox project ID' }, 400);
  }
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, ownerToken: true, isExample: true },
  });
  if (!project) {
    return c.json({ error: 'Sandbox project not found' }, 404);
  }
  const ownerToken = extractOwnerTokenFromHono(c);
  if (!project.isExample && (!ownerToken || project.ownerToken !== ownerToken)) {
    return c.json({ error: '无权限访问该运行空间' }, 403);
  }
  const url = new URL(c.req.url);
  return c.redirect(`/sandbox/${encodeURIComponent(projectId)}/${url.search}`, 302);
});

sandboxProxyRoutes.all('/:projectId/*', async (c) => {
  const projectId = c.req.param('projectId');
  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    return c.json({ error: 'Invalid sandbox project ID' }, 400);
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, ownerToken: true, isExample: true },
  });
  if (!project) {
    return c.json({ error: 'Sandbox project not found' }, 404);
  }
  const ownerToken = extractOwnerTokenFromHono(c);
  if (!project.isExample && (!ownerToken || project.ownerToken !== ownerToken)) {
    return c.json({ error: '无权限访问该运行空间' }, 403);
  }

  const provider = sandboxManager.dockerProvider;
  const available = await provider.isAvailable();
  if (!available) {
    return c.json({ error: 'Container sandbox engine is not available on this host' }, 503);
  }

  let endpoint = await provider.getUpstreamEndpoint(projectId);
  if (!endpoint) {
    // Re-check live Docker state in case container was reconciled or state changed
    const state = await provider.getStatus(projectId, false);
    if (state.status === 'running') {
      endpoint = await provider.getUpstreamEndpoint(projectId);
    }

    if (!endpoint) {
      const accept = c.req.header('accept') || '';
      const reasonMap: Record<ContainerStatus, string> = {
        creating: '应用正在启动中，请稍候片刻刷新。',
        running: '应用预览地址暂未就绪，请稍后重试。',
        paused: '应用已进入暂停态，点击唤醒即可快速恢复。',
        stopped: '应用已进入省电休眠态并释放内存，代码与数据均完整保留。',
        destroyed: '运行实例已自动释放资源，唤醒后将基于最新项目快照快速恢复。',
        error: state.error || '应用运行异常，可尝试重新唤醒恢复服务。',
      };
      const reason = reasonMap[state.status] || '应用当前未运行。';

      if (accept.includes('application/json') && !accept.includes('text/html')) {
        return c.json(
          {
            error: 'Sandbox container is not running',
            projectId,
            status: state.status,
            message: reason,
          },
          503,
        );
      }

      c.header('Cache-Control', 'no-store');
      return c.html(renderUnavailableHtml(projectId, state.status, reason), 503);
    }
  }

  provider.touchActivity(projectId);
  const url = new URL(c.req.url);
  const upstreamPath = `${url.pathname}${url.search}`;

  try {
    return await proxyHttpRequest(endpoint.host, endpoint.port, upstreamPath, c.req.raw);
  } catch (err) {
    // Automatic health self-heal: if container is running but Vite died, restart once and retry
    const healed = await provider.healDevContainer(projectId).catch(() => null);
    if (healed) {
      provider.touchActivity(projectId);
      try {
        return await proxyHttpRequest(healed.host, healed.port, upstreamPath, c.req.raw);
      } catch {
        // fall through to 502
      }
    }
    return c.json(
      {
        error: 'Failed to reach sandbox container',
        detail: err instanceof Error ? err.message : 'Connection refused',
      },
      502,
    );
  }
});

/**
 * Attaches raw TCP WebSocket Upgrade tunneling on the underlying Node HTTP server
 * so Vite HMR over `/sandbox/:projectId/*` works transparently through HTTPS + Nginx.
 */
export function attachSandboxUpgradeHandler(server: http.Server): void {
  server.on('upgrade', (req, clientSocket, head) => {
    const rawUrl = req.url || '';
    const match = rawUrl.match(/^\/sandbox\/([a-zA-Z0-9_-]+)(\/.*|\?.*)?$/);
    if (!match) {
      clientSocket.destroy();
      return;
    }

    const projectId = match[1]!;
    void (async () => {
      const project = await prisma.project
        .findUnique({
          where: { id: projectId },
          select: { id: true, ownerToken: true, isExample: true },
        })
        .catch(() => null);
      if (!project) {
        clientSocket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
        return;
      }
      const ownerToken = extractOwnerTokenFromNodeHeaders(req.headers);
      if (!project.isExample && (!ownerToken || project.ownerToken !== ownerToken)) {
        clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      const provider = sandboxManager.dockerProvider;
      const endpoint = await provider.getUpstreamEndpoint(projectId);
      if (!endpoint) {
        clientSocket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      provider.touchActivity(projectId);

      const upstreamSocket = net.connect(endpoint.port, endpoint.host, () => {
        const lines: string[] = [`${req.method || 'GET'} ${rawUrl} HTTP/1.1`];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
          const name = req.rawHeaders[i]!;
          const value = req.rawHeaders[i + 1] ?? '';
          if (name.toLowerCase() === 'host') {
            lines.push(`Host: ${endpoint.host}:${endpoint.port}`);
          } else {
            lines.push(`${name}: ${value}`);
          }
        }
        lines.push('', '');
        upstreamSocket.write(lines.join('\r\n'));
        if (head.length > 0) {
          upstreamSocket.write(head);
        }
        upstreamSocket.pipe(clientSocket);
        clientSocket.pipe(upstreamSocket);
      });

      const cleanup = () => {
        if (!clientSocket.destroyed) clientSocket.destroy();
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
      };

      upstreamSocket.on('error', () => {
        if (!clientSocket.destroyed) {
          clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        }
        cleanup();
      });
      clientSocket.on('error', cleanup);
      clientSocket.on('close', cleanup);
      upstreamSocket.on('close', cleanup);
    })();
  });

  logInfo('sandbox_ws_upgrade_handler_attached', { pathPrefix: '/sandbox/:projectId/*' });
}
