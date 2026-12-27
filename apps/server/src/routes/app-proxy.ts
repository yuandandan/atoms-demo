import http from 'node:http';
import { Hono } from 'hono';
import { prisma } from '../db.js';
import { logError } from '../middleware/logger.js';
import { sandboxManager } from '../sandbox/index.js';

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderPausedHtml(projectName: string): string {
  const safeName = escapeHtml(projectName);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeName} · 暂不开放</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; background: #fafafa; color: #18181b; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; }
    .card { max-width: 420px; width: 100%; background: #ffffff; border: 1px solid #e4e4e7; border-radius: 18px; padding: 30px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.06); }
    .badge { display: inline-flex; align-items: center; gap: 7px; padding: 5px 11px; border-radius: 999px; font-size: 12px; font-weight: 500; background: #fef3c7; color: #b45309; border: 1px solid #fde68a; }
    .dot { width: 7px; height: 7px; border-radius: 999px; background: #f59e0b; }
    h1 { margin: 16px 0 8px; font-size: 19px; font-weight: 600; letter-spacing: -0.015em; }
    p { margin: 0; font-size: 13.5px; line-height: 1.65; color: #52525b; }
    .hint { margin-top: 10px; font-size: 12px; color: #71717a; }
    .actions { margin-top: 22px; display: flex; gap: 10px; }
    a { flex: 1; height: 38px; border-radius: 10px; text-decoration: none; font-size: 13px; font-weight: 500; display: inline-flex; align-items: center; justify-content: center; background: #18181b; color: #ffffff; }
    a:hover { opacity: 0.9; }
  </style>
</head>
<body>
  <div class="card" data-testid="app-paused-card">
    <div class="badge"><span class="dot"></span>暂不开放</div>
    <h1>应用当前暂不开放</h1>
    <p>「${safeName}」已被作者暂时关闭访问，请稍后再试。</p>
    <p class="hint">待作者在工作台恢复上线后，再次打开此链接即可自动恢复访问。</p>
    <div class="actions">
      <a href="/">返回 Atoms 首页</a>
    </div>
  </div>
</body>
</html>`;
}

function renderNotFoundHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>未找到该应用 · Atoms</title>
  <style>
    body { margin: 0; font-family: Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; background: #fafafa; color: #18181b; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; }
    .card { max-width: 400px; width: 100%; background: #ffffff; border: 1px solid #e4e4e7; border-radius: 16px; padding: 28px; text-align: center; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06); }
    h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
    p { margin: 0; font-size: 13px; color: #71717a; line-height: 1.6; }
    a { margin-top: 20px; display: inline-flex; align-items: center; justify-content: center; height: 36px; padding: 0 18px; border-radius: 9px; background: #18181b; color: #fff; text-decoration: none; font-size: 13px; font-weight: 500; }
  </style>
</head>
<body>
  <div class="card">
    <h1>未找到该应用</h1>
    <p>该访问链接不存在，或已被作者取消发布。</p>
    <a href="/">返回 Atoms 首页</a>
  </div>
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
        upstreamReq.destroy(new Error('Upstream production container proxy timeout'));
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

export const appProxyRoutes = new Hono();

appProxyRoutes.all('/:slug', (c) => {
  const slug = c.req.param('slug');
  const url = new URL(c.req.url);
  return c.redirect(`/app/${encodeURIComponent(slug)}/${url.search}`, 302);
});

appProxyRoutes.all('/:slug/*', async (c) => {
  const slug = c.req.param('slug');
  if (!SAFE_SLUG_RE.test(slug)) {
    return c.json({ error: 'Invalid deployment slug' }, 400);
  }

  const deployment = await prisma.deployment.findUnique({
    where: { slug },
    include: {
      project: {
        select: { id: true, name: true, ownerToken: true },
      },
    },
  });

  const url = new URL(c.req.url);
  const strippedPath = url.pathname.replace(new RegExp(`^/app/${slug}`), '') || '/';
  const isApiRequest = strippedPath === '/api' || strippedPath.startsWith('/api/');
  const accept = c.req.header('accept') || '';
  const wantsJson =
    isApiRequest || (accept.includes('application/json') && !accept.includes('text/html'));

  if (!deployment) {
    if (wantsJson) {
      return c.json({ error: 'Published application not found' }, 404);
    }
    return c.html(renderNotFoundHtml(), 404);
  }

  // Strictly enforce paused state: NEVER wake container while paused!
  if (deployment.status === 'paused') {
    c.header('Cache-Control', 'no-store');
    if (wantsJson) {
      return c.json(
        {
          error: '该应用已被作者暂停访问',
          status: 'paused',
          slug,
        },
        503,
      );
    }
    return c.html(renderPausedHtml(deployment.project.name), 503);
  }

  // Snapshot deployments live on /share/:slug
  if (deployment.deployMode !== 'container') {
    return c.redirect(`/share/${encodeURIComponent(slug)}`, 302);
  }

  const provider = sandboxManager.dockerProvider;
  const available = await provider.isAvailable();
  if (!available) {
    return c.json({ error: 'Container deployment engine is currently unavailable' }, 503);
  }

  let endpoint = await provider.getProdUpstreamEndpoint(slug);
  if (!endpoint) {
    // Scale-to-Zero on-demand automatic wake (serialized per-slug by provider lock)
    try {
      await provider.ensureProdRunning(slug, deployment.projectId, deployment.project.ownerToken);
      endpoint = await provider.getProdUpstreamEndpoint(slug);
    } catch (err) {
      logError('prod_gateway_wake_failed', err, { slug, projectId: deployment.projectId });
      return c.json(
        {
          error: '线上发布容器唤醒失败',
          detail: err instanceof Error ? err.message : 'Unknown error',
        },
        503,
      );
    }
  }

  if (!endpoint) {
    return c.json({ error: 'Published container endpoint unavailable' }, 503);
  }

  provider.touchProdActivity(slug);
  const upstreamPath = `${strippedPath}${url.search}`;

  try {
    return await proxyHttpRequest(endpoint.host, endpoint.port, upstreamPath, c.req.raw);
  } catch (err) {
    // Single self-heal retry if container was externally stopped just before proxy call
    try {
      await provider.ensureProdRunning(slug, deployment.projectId, deployment.project.ownerToken);
      const freshEndpoint = await provider.getProdUpstreamEndpoint(slug);
      if (freshEndpoint) {
        provider.touchProdActivity(slug);
        return await proxyHttpRequest(
          freshEndpoint.host,
          freshEndpoint.port,
          upstreamPath,
          c.req.raw,
        );
      }
    } catch {
      // fall through to 502
    }
    return c.json(
      {
        error: 'Failed to reach published container',
        detail: err instanceof Error ? err.message : 'Connection refused',
      },
      502,
    );
  }
});
