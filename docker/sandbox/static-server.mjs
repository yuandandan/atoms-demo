#!/usr/bin/env node
/**
 * Lightweight fallback static + SPA server for production container deployments
 * that do not have a custom server/index.ts (e.g. legacy container projects).
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const port = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
const host = process.env.HOST || '0.0.0.0';
const staticDir = path.resolve(process.env.SERVE_STATIC_DIR || '/opt/sandbox/workspace/dist');
const basePath = (process.env.ATOMS_BASE_PATH || '').replace(/\/+$/, '');

const MIME = {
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

const indexHtmlPath = path.join(staticDir, 'index.html');

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  let pathname = decodeURIComponent(url.pathname);
  if (basePath && pathname.startsWith(basePath)) {
    pathname = pathname.slice(basePath.length) || '/';
  }

  if (pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({ ok: true, mode: 'static-fallback', timestamp: new Date().toISOString() }),
    );
    return;
  }

  const safeRel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
  const candidate = path.join(staticDir, safeRel === '/' ? 'index.html' : safeRel);

  const serveFile = (filePath) => {
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    const isAsset = filePath.includes(`${path.sep}assets${path.sep}`);
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': isAsset
        ? 'public, max-age=31536000, immutable'
        : 'no-cache, must-revalidate',
    });
    fs.createReadStream(filePath).pipe(res);
  };

  if (
    candidate.startsWith(staticDir) &&
    fs.existsSync(candidate) &&
    fs.statSync(candidate).isFile()
  ) {
    serveFile(candidate);
    return;
  }

  if (pathname.startsWith('/assets/')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  if (fs.existsSync(indexHtmlPath)) {
    serveFile(indexHtmlPath);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('dist/index.html not found');
});

server.listen(port, host, () => {
  console.log(`[atoms-static-server] listening on http://${host}:${port} serving ${staticDir}`);
});
