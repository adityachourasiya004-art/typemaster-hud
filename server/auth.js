'use strict';

/* =========================================================
   TYPEMASTER - AUTHENTICATION & SECURITY
   Passwords hashed with scrypt (node:crypto), sessions are
   random tokens stored only as SHA-256 hashes.
========================================================= */

const crypto = require('node:crypto');
const db = require('./db');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const SESSION_COOKIE = 'tm_session';
const COOKIE_MAX_AGE = 1000 * 60 * 60 * 24 * 30;

/* ---------------------------------------------------------
   PASSWORD HASHING
--------------------------------------------------------- */

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password), salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024
  });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), derived.toString('base64')].join('$');
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored).split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, N, r, p, saltB64, hashB64] = parts;
    const expected = Buffer.from(hashB64, 'base64');
    const derived = crypto.scryptSync(String(password), Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024
    });
    return crypto.timingSafeEqual(expected, derived);
  } catch (_) {
    return false;
  }
}

/* ---------------------------------------------------------
   VALIDATION
--------------------------------------------------------- */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validateName(name) {
  const value = String(name || '').trim();
  if (value.length < 2) return 'Name must be at least 2 characters.';
  if (value.length > 60) return 'Name must be 60 characters or fewer.';
  return null;
}

function validateEmail(email) {
  const value = String(email || '').trim().toLowerCase();
  if (value.length > 254) return 'Email address is too long.';
  if (!EMAIL_RE.test(value)) return 'Please enter a valid email address.';
  return null;
}

function validatePassword(password) {
  const value = String(password || '');
  if (value.length < 8) return 'Password must be at least 8 characters.';
  if (value.length > 200) return 'Password must be 200 characters or fewer.';
  if (!/[A-Za-z]/.test(value)) return 'Password must contain at least one letter.';
  if (!/[0-9]/.test(value)) return 'Password must contain at least one number.';
  return null;
}

/* ---------------------------------------------------------
   COOKIES
--------------------------------------------------------- */

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function sessionCookie(token) {
  const secure = process.env.COOKIE_SECURE === '1' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(COOKIE_MAX_AGE / 1000)}${secure}`;
}

function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/* ---------------------------------------------------------
   REQUEST CONTEXT
--------------------------------------------------------- */

function attachUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  req.sessionToken = token || null;
  const row = db.getSessionUser(token);
  if (!row) {
    req.user = null;
    return null;
  }
  if (row.status !== 'active') {
    db.destroySession(token);
    req.user = null;
    return null;
  }
  req.user = row;
  return row;
}

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra || null;
  }
}

function requireAuth(req) {
  if (!req.user) throw new HttpError(401, 'You need to sign in to do that.');
  return req.user;
}

function requireAdmin(req) {
  const user = requireAuth(req);
  if (user.role !== 'admin') throw new HttpError(403, 'Administrator access required.');
  return user;
}

/* ---------------------------------------------------------
   RATE LIMITING (in-memory, per IP)
--------------------------------------------------------- */

const buckets = new Map();

function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.reset <= now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

/* Seconds until a blocked key opens up again (0 when not blocked). */
function rateLimitRetryAfter(key) {
  const bucket = buckets.get(key);
  if (!bucket) return 0;
  const left = bucket.reset - Date.now();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/* Builds the 429 a caller should throw, telling the user exactly when they
   can try again instead of an open-ended "wait a few minutes". */
function rateLimitError(key, message) {
  const seconds = rateLimitRetryAfter(key) || 60;
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const wait = minutes >= 60
    ? `${Math.ceil(minutes / 60)} hour${Math.ceil(minutes / 60) === 1 ? '' : 's'}`
    : `${minutes} minute${minutes === 1 ? '' : 's'}`;
  return new HttpError(429, `${message} Try again in ${wait}.`, { retryAfter: seconds });
}

function clientIP(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) return String(forwarded).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function clearRateLimit(key) {
  buckets.delete(key);
}

/* Periodically drop stale buckets so memory stays small. */
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.reset <= now) buckets.delete(key);
}, 60 * 1000).unref();

/* ---------------------------------------------------------
   PUBLIC USER SHAPE (never leaks hashes or internals)
--------------------------------------------------------- */

function publicUser(user) {
  if (!user) return null;
  const stats = db.getUserStats(user.id);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    xp: Number(user.xp || 0),
    createdAt: user.created_at,
    lastActivity: user.last_activity,
    stats: {
      totalTests: Number(stats.total_tests),
      bestWpm: Number(stats.best_wpm),
      averageWpm: Number(stats.average_wpm),
      averageAccuracy: Number(stats.average_accuracy),
      totalPracticeSeconds: Number(stats.total_time_seconds)
    }
  };
}

module.exports = {
  SESSION_COOKIE,
  HttpError,
  hashPassword,
  verifyPassword,
  validateName,
  validateEmail,
  validatePassword,
  parseCookies,
  sessionCookie,
  clearSessionCookie,
  attachUser,
  requireAuth,
  requireAdmin,
  rateLimit,
  rateLimitError,
  clientIP,
  clearRateLimit,
  publicUser
};
