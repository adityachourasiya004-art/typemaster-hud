'use strict';

/* =========================================================
   TYPEMASTER - HTTP SERVER
   Zero-dependency server: node:http + node:sqlite + node:crypto
   Serves the static HUD frontend and the JSON API.
========================================================= */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const db = require('./db');
const { attachUser, HttpError, hashPassword } = require('./auth');

const publicRoutes = require('./api');
const adminRoutes = require('./admin');

const ROOT = db.ROOT;
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const routes = [...publicRoutes, ...adminRoutes];

/* ---------------------------------------------------------
   ROUTER
--------------------------------------------------------- */

const compiled = routes.map((r) => {
  const keys = [];
  const pattern = r.pattern
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        keys.push(segment.slice(1));
        return '([^/]+)';
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { method: r.method, regex: new RegExp(`^${pattern}$`), keys, handler: r.handler };
});

/* ---------------------------------------------------------
   STATIC FILE SERVER
--------------------------------------------------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

const BLOCKED_PREFIXES = ['/server/', '/data/', '/node_modules/', '/.'];

/* Project metadata and secrets are never downloadable. */
const BLOCKED_FILES = new Set([
  '/package.json',
  '/package-lock.json',
  '/.env',
  '/.gitignore',
  '/README.md',
  '/.DS_Store'
]);

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';

  const blocked =
    BLOCKED_FILES.has(rel) ||
    BLOCKED_PREFIXES.some((prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix));
  if (blocked || rel.includes('..')) {
    sendJSON(res, 403, { error: 'Forbidden.' });
    return true;
  }

  const filePath = path.join(ROOT, rel);
  if (!filePath.startsWith(ROOT)) {
    sendJSON(res, 403, { error: 'Forbidden.' });
    return true;
  }

  let target = filePath;
  let stat;
  try {
    stat = fs.statSync(target);
    if (stat.isDirectory()) {
      target = path.join(target, 'index.html');
      stat = fs.statSync(target);
    }
  } catch (_) {
    /* Unknown path: fall through to 404 (or SPA-less extensionless lookup). */
    if (!path.extname(target)) {
      try {
        target = `${target}.html`;
        stat = fs.statSync(target);
      } catch (__) {
        stat = null;
      }
    }
  }

  if (!stat || !stat.isFile()) return false;

  const ext = path.extname(target).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const cache = ext === '.html' ? 'no-cache' : 'public, max-age=300';

  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Cache-Control': cache
  });

  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  fs.createReadStream(target).pipe(res);
  return true;
}

/* ---------------------------------------------------------
   HELPERS
--------------------------------------------------------- */

function sendJSON(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (_) {
        reject(new HttpError(400, 'Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

/* ---------------------------------------------------------
   SECURITY HEADERS
--------------------------------------------------------- */

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'"
    ].join('; ')
  );
}

/* ---------------------------------------------------------
   ADMIN SEEDING (never exposed to the frontend)
--------------------------------------------------------- */

function seedAdmin() {
  const existing = db.db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get();
  if (Number(existing.c) > 0) return;

  const email = (process.env.ADMIN_EMAIL || 'admin@typemaster.local').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'TypeMaster#Admin2026';
  const name = process.env.ADMIN_NAME || 'Administrator';

  db.createUser({ name, email, passwordHash: hashPassword(password), role: 'admin' });
  console.log('------------------------------------------------------------');
  console.log('  Administrator account created');
  console.log(`  email:    ${email}`);
  console.log(`  password: ${password}`);
  console.log('  Change it from the Admin Dashboard after your first sign-in.');
  console.log('  (Set ADMIN_EMAIL / ADMIN_PASSWORD before first start to override.)');
  console.log('------------------------------------------------------------');
}

/* ---------------------------------------------------------
   SERVER
--------------------------------------------------------- */

async function handleRequest(req, res) {
  securityHeaders(res);

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname.startsWith('/api/')) {
    attachUser(req);

    const query = Object.fromEntries(url.searchParams.entries());
    let body = {};

    if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') {
      try {
        body = await readBody(req);
      } catch (error) {
        return sendJSON(res, error.status || 400, { error: error.message });
      }
    }

    for (const entry of compiled) {
      if (entry.method !== req.method) continue;
      const match = entry.regex.exec(pathname);
      if (!match) continue;

      const params = {};
      entry.keys.forEach((key, index) => {
        params[key] = decodeURIComponent(match[index + 1]);
      });

      try {
        const origin = `${req.headers.origin || `http://${req.headers.host || 'localhost'}`}`;
        const payload = await entry.handler({ req, res, params, query, body, ip: req.socket.remoteAddress, origin });
        if (!res.headersSent) sendJSON(res, res.statusCode && res.statusCode !== 200 ? res.statusCode : 200, payload);
      } catch (error) {
        if (error instanceof HttpError) {
          /* rate-limit rejections carry a `retryAfter` so clients can show
             (and honour) the exact time until the window resets. */
          const retryAfter = error.extra && Number(error.extra.retryAfter);
          if (retryAfter > 0) res.setHeader('Retry-After', String(Math.ceil(retryAfter)));
          return sendJSON(res, error.status, { error: error.message, ...(error.extra || {}) });
        }
        console.error(`[api] ${req.method} ${pathname} failed:`, error);
        return sendJSON(res, 500, { error: 'Something went wrong on the server. Please try again.' });
      }
      return;
    }

    return sendJSON(res, 404, { error: `Unknown endpoint: ${req.method} ${pathname}` });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJSON(res, 405, { error: 'Method not allowed.' });
  }

  if (!serveStatic(req, res, pathname)) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title>
       <style>body{background:#05070a;color:#e6edf3;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}
       a{color:#00e5ff}</style></head>
       <body><div style="text-align:center"><h1>404 // SIGNAL LOST</h1><p>The requested channel does not exist.</p>
       <p><a href="/">Return to TypeMaster</a></p></div></body></html>`
    );
  }
}

seedAdmin();

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    console.error('[server]', error);
    if (!res.headersSent) sendJSON(res, 500, { error: 'Internal server error.' });
    else res.end();
  });
});

server.listen(PORT, HOST, () => {
  const mode = process.env.TYPERMASTER_DB ? process.env.TYPERMASTER_DB : path.join('data', 'typemaster.db');
  console.log('============================================================');
  console.log('  TYPEMASTER HUD PLATFORM');
  console.log(`  listening on http://localhost:${PORT}`);
  console.log(`  database: ${mode}`);
  console.log('============================================================');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    try { db.db.close(); } catch (_) { /* ignore */ }
    process.exit(0);
  });
}
