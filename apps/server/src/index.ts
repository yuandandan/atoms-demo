import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { REASONING_EFFORTS } from '@atoms-demo/shared';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { trpcServer } from '@hono/trpc-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { env, getEffectiveImageSearchProvider } from './config.js';
import { prisma } from './db.js';
import { logError, logInfo, requestLogger } from './middleware/logger.js';
import { appRouter } from './routers/index.js';
import { appDataRoutes } from './routes/app-data.js';
import { appProxyRoutes } from './routes/app-proxy.js';
import { chatRoutes } from './routes/chat.js';
import { attachSandboxUpgradeHandler, sandboxProxyRoutes } from './routes/sandbox-proxy.js';
import { uploadRoutes } from './routes/uploads.js';
import { getSandboxPolicyLimits, sandboxManager } from './sandbox/index.js';
import { ensureExampleProjectsSeeded } from './services/project-service.js';

export type { AppRouter } from './routers/index.js';

export const app = new Hono();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Atoms-Owner-Token', 'X-Owner-Token'],
    maxAge: 86400,
  }),
);

app.use('*', requestLogger);

app.get('/api/config', async (c) => {
  const containerSandboxAvailable = await sandboxManager.isContainerSandboxAvailable();
  return c.json({
    provider: 'DeepSeek',
    model: env.deepseekModel,
    twoStagePlanner: true,
    agentMaxSteps: env.agentMaxSteps,
    llmConfigured: Boolean(env.deepseekApiKey),
    visionEnabled: true,
    imageSearchProvider: getEffectiveImageSearchProvider(),
    contextWindowTokens: env.contextWindowTokens,
    defaultReasoningEffort: env.defaultReasoningEffort,
    supportedReasoningEfforts: [...REASONING_EFFORTS],
    containerSandboxAvailable,
    sandboxLimits: getSandboxPolicyLimits(),
  });
});

app.get('/api/health', async (c) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return c.json({
      ok: true,
      service: 'atoms-demo-server',
      model: env.deepseekModel,
      llmConfigured: Boolean(env.deepseekApiKey),
      agentMaxSteps: env.agentMaxSteps,
      agentTimeoutMs: env.agentTimeoutMs,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logError('health_check_failed', err);
    return c.json({ ok: false, error: 'Database unavailable' }, 503);
  }
});

app.use(
  '/trpc/*',
  trpcServer({
    router: appRouter,
  }),
);

app.route('/api/app-data', appDataRoutes);
app.route('/api/chat', chatRoutes);
app.route('/api/uploads', uploadRoutes);
app.route('/sandbox', sandboxProxyRoutes);
app.route('/app', appProxyRoutes);

const staticIndexPath = path.join(env.staticDir, 'index.html');
const hasStaticBundle = fs.existsSync(staticIndexPath);

if (hasStaticBundle) {
  const staticMiddleware = serveStatic({ root: env.staticDir });

  app.get('*', async (c, next) => {
    const reqPath = c.req.path;
    if (
      reqPath === '/api' ||
      reqPath.startsWith('/api/') ||
      reqPath === '/trpc' ||
      reqPath.startsWith('/trpc/') ||
      reqPath === '/sandbox' ||
      reqPath.startsWith('/sandbox/') ||
      reqPath === '/app' ||
      reqPath.startsWith('/app/')
    ) {
      return next();
    }

    const res = await staticMiddleware(c, async () => {});
    if (res) {
      if (reqPath.startsWith('/assets/')) {
        res.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (reqPath === '/' || reqPath.endsWith('.html')) {
        res.headers.set('Cache-Control', 'no-cache, must-revalidate');
      }
      return res;
    }

    if (reqPath.startsWith('/assets/')) {
      return c.notFound();
    }

    const html = await fs.promises.readFile(staticIndexPath, 'utf-8');
    c.header('Cache-Control', 'no-cache, must-revalidate');
    return c.html(html);
  });
}

app.onError((err, c) => {
  logError('unhandled_server_error', err, { path: c.req.path, method: c.req.method });
  return c.json({ error: err.message || 'Internal server error' }, 500);
});

async function bootstrap() {
  await ensureExampleProjectsSeeded();
  await sandboxManager.init();
  const containerSandboxAvailable = await sandboxManager.isContainerSandboxAvailable();

  const server = serve(
    {
      fetch: app.fetch,
      port: env.port,
    },
    (info) => {
      logInfo('server_started', {
        port: info.port,
        model: env.deepseekModel,
        agentMaxSteps: env.agentMaxSteps,
        agentTimeoutMs: env.agentTimeoutMs,
        staticServing: hasStaticBundle,
        containerSandboxAvailable,
      });
    },
  );

  attachSandboxUpgradeHandler(server as http.Server);
}

bootstrap().catch((err) => {
  logError('server_bootstrap_failed', err);
  process.exit(1);
});
