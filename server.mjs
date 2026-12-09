import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('./dist/', import.meta.url)));
const PORT = Number(process.env.PORT || 5180);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mid': 'audio/midi',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...headers,
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/health') {
      send(res, 200, 'ok', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return;
    }

    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    const filePath = resolve(ROOT, `.${pathname}`);
    if (!filePath.startsWith(ROOT + sep)) {
      send(res, 403, 'Forbidden', { 'Content-Type': 'text/plain; charset=utf-8' });
      return;
    }

    let target = filePath;
    let info;
    try {
      info = await stat(target);
      if (info.isDirectory()) {
        target = resolve(target, 'index.html');
        info = await stat(target);
      }
    } catch {
      // Unknown extension → SPA fallback. Missing hashed asset → real 404.
      if (extname(pathname)) {
        send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
        return;
      }
      target = resolve(ROOT, 'index.html');
      info = await stat(target);
    }

    if (!info.isFile()) {
      send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
      return;
    }

    const data = await readFile(target);
    const isHashedAsset = /\/assets\/.+-[A-Za-z0-9_-]{6,}\./.test(pathname);
    send(res, req.method === 'HEAD' ? 200 : 200, req.method === 'HEAD' ? undefined : data, {
      'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
  } catch (error) {
    console.error('[vocal-score] request failed', error);
    if (!res.headersSent) {
      send(res, 500, 'Internal server error', { 'Content-Type': 'text/plain; charset=utf-8' });
    } else {
      res.end();
    }
  }
});

server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.log(`[vocal-score] port ${PORT} is already in use; leaving the existing server in place.`);
    process.exit(0);
  }
  console.error('[vocal-score] server error', error);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[vocal-score] serving ${ROOT}`);
  console.log(`[vocal-score] http://${HOST}:${PORT}/`);
});
