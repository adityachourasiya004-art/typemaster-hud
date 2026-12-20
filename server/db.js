'use strict';

/* =========================================================
   TYPEMASTER - DATABASE LAYER
   Uses the built-in node:sqlite driver (zero dependencies).
   Persistent file stored in ./data/typemaster.db
========================================================= */

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DB_PATH = process.env.TYPERMASTER_DB || path.join(DATA_DIR, 'typemaster.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA synchronous = NORMAL;');

/* ---------------------------------------------------------
   SCHEMA
--------------------------------------------------------- */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT    NOT NULL,
  email          TEXT    NOT NULL UNIQUE,
  password_hash  TEXT    NOT NULL,
  role           TEXT    NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  status         TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  xp             INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT    NOT NULL,
  last_activity  TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL,
  expires_at  INTEGER NOT NULL,
  user_agent  TEXT
);

CREATE TABLE IF NOT EXISTS typing_results (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wpm                INTEGER NOT NULL,
  cpm                INTEGER NOT NULL,
  accuracy           REAL    NOT NULL,
  correct_characters INTEGER NOT NULL DEFAULT 0,
  incorrect_characters INTEGER NOT NULL DEFAULT 0,
  backspaces         INTEGER NOT NULL DEFAULT 0,
  mistakes           INTEGER NOT NULL DEFAULT 0,
  duration           INTEGER NOT NULL,
  difficulty         TEXT    NOT NULL DEFAULT 'medium',
  category           TEXT    NOT NULL DEFAULT 'general',
  paragraph_id       TEXT,
  source             TEXT    NOT NULL DEFAULT 'live',
  client_key         TEXT    UNIQUE,
  created_at         TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS user_stats (
  user_id             INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total_tests         INTEGER NOT NULL DEFAULT 0,
  best_wpm            INTEGER NOT NULL DEFAULT 0,
  average_wpm         REAL    NOT NULL DEFAULT 0,
  average_accuracy    REAL    NOT NULL DEFAULT 0,
  total_time_seconds  INTEGER NOT NULL DEFAULT 0,
  updated_at          TEXT
);

CREATE TABLE IF NOT EXISTS quiz_results (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score       INTEGER NOT NULL,
  total       INTEGER NOT NULL,
  created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  used        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name   TEXT,
  user_email  TEXT,
  category    TEXT    NOT NULL CHECK (category IN ('bug','idea','compliment','other')),
  message     TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new','handled')),
  created_at  TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_results_user_created ON typing_results(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_results_user_wpm     ON typing_results(user_id, wpm DESC);
CREATE INDEX IF NOT EXISTS idx_results_created      ON typing_results(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_results_difficulty   ON typing_results(difficulty, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_user        ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry      ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_users_status         ON users(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quiz_user            ON quiz_results(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_created     ON feedback(created_at DESC);
`;

db.exec(SCHEMA);

/* ---------------------------------------------------------
   HELPERS
--------------------------------------------------------- */

function nowISO() {
  return new Date().toISOString();
}

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) { /* already rolled back */ }
    throw error;
  }
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/* ---------------------------------------------------------
   SETTINGS
--------------------------------------------------------- */

const DEFAULT_SETTINGS = {
  registration_enabled: '1',
  leaderboard_enabled: '1',
  site_notice: ''
};

(function seedSettings() {
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) insert.run(key, value);
})();

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULT_SETTINGS };
  for (const row of rows) out[row.key] = row.value;
  return {
    registrationEnabled: out.registration_enabled === '1',
    leaderboardEnabled: out.leaderboard_enabled === '1',
    siteNotice: out.site_notice || ''
  };
}

function updateSettings(patch) {
  const map = {
    registrationEnabled: 'registration_enabled',
    leaderboardEnabled: 'leaderboard_enabled',
    siteNotice: 'site_notice'
  };
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  transaction(() => {
    for (const [prop, key] of Object.entries(map)) {
      if (patch[prop] === undefined) continue;
      const value = typeof patch[prop] === 'boolean' ? (patch[prop] ? '1' : '0') : String(patch[prop]).slice(0, 500);
      stmt.run(key, value);
    }
  });
  return getSettings();
}

/* ---------------------------------------------------------
   USERS
--------------------------------------------------------- */

function findUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
}

function findUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
}

function createUser({ name, email, passwordHash, role = 'user' }) {
  const created = nowISO();
  const result = db
    .prepare('INSERT INTO users (name, email, password_hash, role, status, created_at, last_activity) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(name, email, passwordHash, role, 'active', created, created);

  const id = Number(result.lastInsertRowid);
  db.prepare('INSERT INTO user_stats (user_id, total_tests, updated_at) VALUES (?, 0, ?)').run(id, created);
  return findUserById(id);
}

function updateUserActivity(userId) {
  db.prepare('UPDATE users SET last_activity = ? WHERE id = ?').run(nowISO(), Number(userId));
}

function addXp(userId, amount) {
  if (!amount) return;
  db.prepare('UPDATE users SET xp = MAX(0, xp + ?) WHERE id = ?').run(Math.round(amount), Number(userId));
}

function countUsers() {
  return Number(db.prepare('SELECT COUNT(*) AS c FROM users').get().c);
}

/* ---------------------------------------------------------
   USER STATISTICS (always derived from real results)
--------------------------------------------------------- */

function recomputeUserStats(userId) {
  const id = Number(userId);
  const agg = db
    .prepare(
      `SELECT COUNT(*) AS tests,
              COALESCE(MAX(wpm), 0) AS best,
              COALESCE(AVG(wpm), 0) AS avg_wpm,
              COALESCE(AVG(accuracy), 0) AS avg_acc,
              COALESCE(SUM(duration), 0) AS seconds
         FROM typing_results WHERE user_id = ?`
    )
    .get(id);

  db.prepare(
    `INSERT INTO user_stats (user_id, total_tests, best_wpm, average_wpm, average_accuracy, total_time_seconds, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       total_tests = excluded.total_tests,
       best_wpm = excluded.best_wpm,
       average_wpm = excluded.average_wpm,
       average_accuracy = excluded.average_accuracy,
       total_time_seconds = excluded.total_time_seconds,
       updated_at = excluded.updated_at`
  ).run(
    id,
    Number(agg.tests),
    Math.round(Number(agg.best)),
    Number(Number(agg.avg_wpm).toFixed(2)),
    Number(Number(agg.avg_acc).toFixed(2)),
    Number(agg.seconds),
    nowISO()
  );

  return getUserStats(id);
}

function getUserStats(userId) {
  const row = db.prepare('SELECT * FROM user_stats WHERE user_id = ?').get(Number(userId));
  if (row) return row;
  return {
    user_id: Number(userId),
    total_tests: 0,
    best_wpm: 0,
    average_wpm: 0,
    average_accuracy: 0,
    total_time_seconds: 0,
    updated_at: null
  };
}

/* Distinct practice-day streak, ending today or yesterday. */
function computeStreak(userId) {
  const rows = db
    .prepare('SELECT DISTINCT substr(created_at, 1, 10) AS day FROM typing_results WHERE user_id = ? ORDER BY day DESC LIMIT 400')
    .all(Number(userId));

  if (!rows.length) return 0;

  const days = new Set(rows.map((r) => r.day));
  const cursor = new Date();
  if (!days.has(cursor.toISOString().slice(0, 10))) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    if (!days.has(cursor.toISOString().slice(0, 10))) return 0;
  }

  let streak = 0;
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

/* ---------------------------------------------------------
   SESSIONS
--------------------------------------------------------- */

function createSession(userId, userAgent) {
  const token = randomToken(32);
  const expiresAt = Date.now() + 1000 * 60 * 60 * 24 * 30; // 30 days
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(token), Number(userId), nowISO(), expiresAt, String(userAgent || '').slice(0, 200));
  return { token, expiresAt };
}

function getSessionUser(token) {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.*, s.expires_at AS session_expires
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(sha256(token), Date.now());
  return row || null;
}

function destroySession(token) {
  if (!token) return false;
  const res = db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  return Number(res.changes) > 0;
}

function destroyAllSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(Number(userId));
}

/* ---------------------------------------------------------
   PASSWORD RESETS
--------------------------------------------------------- */

function createPasswordReset(userId) {
  const token = randomToken(32);
  db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at, used) VALUES (?, ?, ?, 0)')
    .run(sha256(token), Number(userId), Date.now() + 1000 * 60 * 30);
  return token;
}

function consumePasswordReset(token) {
  if (!token) return null;
  const row = db
    .prepare('SELECT * FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > ?')
    .get(sha256(token), Date.now());
  if (!row) return null;
  db.prepare('UPDATE password_resets SET used = 1 WHERE token_hash = ?').run(row.token_hash);
  return row;
}

/* ---------------------------------------------------------
   TYPING RESULTS
--------------------------------------------------------- */

function insertResult(userId, data) {
  const created = data.createdAt || nowISO();
  const id = transaction(() => {
    const res = db
      .prepare(
        `INSERT INTO typing_results
           (user_id, wpm, cpm, accuracy, correct_characters, incorrect_characters,
            backspaces, mistakes, duration, difficulty, category, paragraph_id,
            source, client_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        Number(userId),
        Math.round(data.wpm),
        Math.round(data.cpm),
        Number(Number(data.accuracy).toFixed(2)),
        Math.round(data.correctCharacters || 0),
        Math.round(data.incorrectCharacters || 0),
        Math.round(data.backspaces || 0),
        Math.round(data.mistakes || 0),
        Math.round(data.duration),
        data.difficulty,
        data.category,
        data.paragraphId || null,
        data.source || 'live',
        data.clientKey || null,
        created
      );

    const rowId = Number(res.lastInsertRowid);
    addXp(userId, data.xp || 0);
    updateUserActivity(userId);
    recomputeUserStats(userId);
    return rowId;
  });
  return id;
}

function resultExistsByClientKey(clientKey) {
  if (!clientKey) return false;
  return Boolean(db.prepare('SELECT id FROM typing_results WHERE client_key = ?').get(clientKey));
}

function listUserResults(userId, { page = 1, limit = 20, difficulty = null, from = null, to = null } = {}) {
  const clauses = ['user_id = ?'];
  const params = [Number(userId)];

  if (difficulty) { clauses.push('difficulty = ?'); params.push(difficulty); }
  if (from) { clauses.push('created_at >= ?'); params.push(from); }
  if (to) { clauses.push('created_at <= ?'); params.push(to); }

  const where = clauses.join(' AND ');
  const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM typing_results WHERE ${where}`).get(...params).c);
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const items = db
    .prepare(`SELECT * FROM typing_results WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, safeLimit, offset);

  return {
    items,
    total,
    page: safePage,
    limit: safeLimit,
    pages: Math.max(1, Math.ceil(total / safeLimit))
  };
}

function getUserResult(id, userId) {
  const row = db.prepare('SELECT * FROM typing_results WHERE id = ?').get(Number(id));
  if (!row) return null;
  if (userId !== null && Number(row.user_id) !== Number(userId)) return null;
  return row;
}

/* ---------------------------------------------------------
   MIGRATION OF LEGACY LOCAL DATA
--------------------------------------------------------- */

function migrateLegacyResults(userId, tests) {
  const inserted = [];
  let xpAwarded = 0;
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO typing_results
       (user_id, wpm, cpm, accuracy, correct_characters, incorrect_characters,
        backspaces, mistakes, duration, difficulty, category, source, client_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'legacy', ?, ?)`
  );

  transaction(() => {
    for (const test of tests) {
      const wpm = Math.max(0, Math.min(1000, Math.round(Number(test.wpm) || 0)));
      const accuracy = Math.max(0, Math.min(100, Number(test.accuracy) || 0));
      const timestamp = Number(test.timestamp) || Date.now();
      const created = new Date(timestamp).toISOString();
      const key = `legacy:${userId}:${timestamp}:${wpm}`;

      const res = stmt.run(
        Number(userId),
        wpm,
        Math.round(wpm * 5),
        Number(accuracy.toFixed(2)),
        Math.round((accuracy / 100) * (Number(test.typedCharacters) || wpm * 5)),
        Math.round(Number(test.errors) || 0),
        Math.round(Number(test.backspaces) || 0),
        Math.round(Number(test.errors) || 0),
        Math.round(Number(test.duration) || 60),
        ['easy', 'medium', 'hard'].includes(test.difficulty) ? test.difficulty : 'medium',
        'general',
        key,
        created
      );
      if (Number(res.changes) > 0) {
        inserted.push(key);
        /* XP is derived from the record itself, using the same formula as
           live results, so imported history keeps its experience value. */
        xpAwarded += 20 + Math.round(wpm / 2) + (accuracy >= 95 ? 20 : 0);
      }
    }
    if (xpAwarded > 0) addXp(userId, xpAwarded);
    recomputeUserStats(userId);
  });

  return inserted.length;
}

/* ---------------------------------------------------------
   QUIZ
--------------------------------------------------------- */

function insertQuizResult(userId, score, total) {
  transaction(() => {
    db.prepare('INSERT INTO quiz_results (user_id, score, total, created_at) VALUES (?, ?, ?, ?)')
      .run(Number(userId), Math.round(score), Math.round(total), nowISO());
    addXp(userId, Math.round(score) * 10);
    updateUserActivity(userId);
  });
}

/* ---------------------------------------------------------
   EXPORTS
--------------------------------------------------------- */

module.exports = {
  db,
  ROOT,
  nowISO,
  transaction,
  randomToken,
  sha256,
  getSettings,
  updateSettings,
  findUserByEmail,
  findUserById,
  createUser,
  updateUserActivity,
  addXp,
  countUsers,
  recomputeUserStats,
  getUserStats,
  computeStreak,
  createSession,
  getSessionUser,
  destroySession,
  destroyAllSessions,
  createPasswordReset,
  consumePasswordReset,
  insertResult,
  resultExistsByClientKey,
  listUserResults,
  getUserResult,
  migrateLegacyResults,
  insertQuizResult
};
