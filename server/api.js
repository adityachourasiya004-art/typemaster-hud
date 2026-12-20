'use strict';

/* =========================================================
   TYPEMASTER - PUBLIC / USER API ROUTES
========================================================= */

const db = require('./db');
const {
  HttpError,
  hashPassword,
  verifyPassword,
  validateName,
  validateEmail,
  validatePassword,
  sessionCookie,
  clearSessionCookie,
  requireAuth,
  rateLimit,
  rateLimitError,
  clientIP,
  clearRateLimit,
  publicUser
} = require('./auth');

const routes = [];

function route(method, pattern, handler) {
  routes.push({ method, pattern, handler });
}

/* ---------------------------------------------------------
   SMALL UTILITIES
--------------------------------------------------------- */

function expectObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Invalid request body.');
  }
  return body;
}

function num(value, min, max, fallback = null) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    if (fallback !== null) return fallback;
    throw new HttpError(400, 'A numeric field is invalid.');
  }
  return Math.min(Math.max(parsed, min), max);
}

function int(value, min, max, fallback = null) {
  return Math.round(num(value, min, max, fallback));
}

function str(value, max, fallback = '') {
  if (value === undefined || value === null) return fallback;
  return String(value).slice(0, max);
}

function pickDifficulty(value) {
  const d = String(value || 'medium').toLowerCase();
  return ['easy', 'medium', 'hard'].includes(d) ? d : 'medium';
}

function clampDate(value, fallback) {
  if (!value) return fallback;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
}

/* =========================================================
   AUTH ROUTES
========================================================= */

route('POST', '/api/auth/signup', (ctx) => {
  const { req, res, body, ip } = ctx;
  const settings = db.getSettings();

  if (!settings.registrationEnabled) {
    throw new HttpError(403, 'Registration is currently disabled by the administrator.');
  }

  if (!rateLimit(`signup:${ip}`, 10, 15 * 60 * 1000)) {
    throw rateLimitError(`signup:${ip}`, 'Too many account attempts from this device.');
  }

  const payload = expectObject(body);
  const name = String(payload.name || '').trim();
  const email = String(payload.email || '').trim().toLowerCase();
  const password = String(payload.password || '');

  const nameError = validateName(name);
  if (nameError) throw new HttpError(400, nameError);
  const emailError = validateEmail(email);
  if (emailError) throw new HttpError(400, emailError);
  const passwordError = validatePassword(password);
  if (passwordError) throw new HttpError(400, passwordError);

  if (db.findUserByEmail(email)) {
    throw new HttpError(409, 'An account with that email already exists.');
  }

  const user = db.createUser({ name, email, passwordHash: hashPassword(password) });
  const session = db.createSession(user.id, req.headers['user-agent']);
  res.setHeader('Set-Cookie', sessionCookie(session.token));
  clearRateLimit(`signup:${ip}`);

  return { user: publicUser(user), message: 'Account created successfully.' };
});

route('POST', '/api/auth/login', (ctx) => {
  const { req, res, body, ip } = ctx;

  if (!rateLimit(`login:${ip}`, 12, 15 * 60 * 1000)) {
    throw rateLimitError(`login:${ip}`, 'Too many sign-in attempts.');
  }

  const payload = expectObject(body);
  const email = String(payload.email || '').trim().toLowerCase();
  const password = String(payload.password || '');

  if (!email || !password) throw new HttpError(400, 'Email and password are required.');

  const user = db.findUserByEmail(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, 'Incorrect email or password.');
  }
  if (user.status !== 'active') {
    throw new HttpError(403, 'This account has been suspended.');
  }

  const session = db.createSession(user.id, req.headers['user-agent']);
  db.updateUserActivity(user.id);
  res.setHeader('Set-Cookie', sessionCookie(session.token));
  clearRateLimit(`login:${ip}`);

  return { user: publicUser(user), message: `Welcome back, ${user.name}.` };
});

route('POST', '/api/auth/logout', (ctx) => {
  const { req, res } = ctx;
  if (req.sessionToken) db.destroySession(req.sessionToken);
  res.setHeader('Set-Cookie', clearSessionCookie());
  return { message: 'Signed out.' };
});

route('GET', '/api/auth/me', (ctx) => {
  const { req } = ctx;
  return { user: req.user ? publicUser(req.user) : null };
});

route('POST', '/api/auth/forgot', (ctx) => {
  const { body, ip } = ctx;

  if (!rateLimit(`forgot:${ip}`, 5, 15 * 60 * 1000)) {
    throw rateLimitError(`forgot:${ip}`, 'Too many password-reset requests.');
  }

  const payload = expectObject(body);
  const email = String(payload.email || '').trim().toLowerCase();
  const emailError = validateEmail(email);
  if (emailError) throw new HttpError(400, emailError);

  const user = db.findUserByEmail(email);

  /* Always answer the same way so accounts cannot be enumerated. */
  const response = {
    message: 'If an account exists for that email, a password reset link has been generated.'
  };

  if (user && user.status === 'active') {
    const token = db.createPasswordReset(user.id);
    const link = `${ctx.origin}/reset-password.html?token=${encodeURIComponent(token)}`;
    // No SMTP provider is configured in this project: the link is logged to the
    // server console, and returned in dev mode so local testing stays possible.
    console.log(`[password-reset] ${email} -> ${link}`);
    if (process.env.DEV_RESET_LINKS === '1') {
      response.devLink = link;
      response.devToken = token;
    }
  }

  return response;
});

route('POST', '/api/auth/reset', (ctx) => {
  const { body } = ctx;
  const payload = expectObject(body);
  const token = String(payload.token || '');
  const password = String(payload.password || '');

  const passwordError = validatePassword(password);
  if (passwordError) throw new HttpError(400, passwordError);

  const reset = db.consumePasswordReset(token);
  if (!reset) throw new HttpError(400, 'This reset link is invalid or has expired.');

  const passwordHash = hashPassword(password);
  db.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, Number(reset.user_id));
  db.destroyAllSessions(reset.user_id);

  return { message: 'Password updated. You can now sign in with your new password.' };
});

route('POST', '/api/auth/change-password', (ctx) => {
  const { req, body } = ctx;
  const user = requireAuth(req);
  const payload = expectObject(body);

  const current = String(payload.currentPassword || '');
  const next = String(payload.newPassword || '');

  if (!verifyPassword(current, user.password_hash)) {
    throw new HttpError(400, 'Your current password is incorrect.');
  }

  const passwordError = validatePassword(next);
  if (passwordError) throw new HttpError(400, passwordError);

  db.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), Number(user.id));
  return { message: 'Password changed successfully.' };
});

route('PATCH', '/api/profile', (ctx) => {
  const { req, body } = ctx;
  const user = requireAuth(req);
  const payload = expectObject(body);

  if (payload.name !== undefined) {
    const nameError = validateName(payload.name);
    if (nameError) throw new HttpError(400, nameError);
    db.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(payload.name).trim(), Number(user.id));
  }

  const updated = db.findUserById(user.id);
  return { user: publicUser(updated), message: 'Profile updated.' };
});

/* =========================================================
   TYPING RESULTS
========================================================= */

function normalizeResult(payload) {
  const wpm = int(payload.wpm, 0, 1000);
  const accuracy = num(payload.accuracy, 0, 100);
  const duration = int(payload.duration, 10, 3600);
  const correct = int(payload.correctCharacters, 0, 200000);
  const incorrect = int(payload.incorrectCharacters, 0, 200000);

  return {
    wpm,
    cpm: int(payload.cpm, 0, 10000, wpm * 5),
    accuracy: Number(accuracy.toFixed(2)),
    correctCharacters: correct,
    incorrectCharacters: incorrect,
    backspaces: int(payload.backspaces, 0, 200000),
    mistakes: int(payload.mistakes, 0, 200000),
    duration,
    difficulty: pickDifficulty(payload.difficulty),
    category: str(payload.category, 40, 'general'),
    paragraphId: str(payload.paragraphId, 64, ''),
    clientKey: str(payload.clientKey, 80, ''),
    createdAt: payload.createdAt ? clampDate(payload.createdAt, db.nowISO()) : db.nowISO(),
    xp: 0
  };
}

function resultXP(result) {
  let xp = 20 + Math.round(result.wpm / 2);
  if (result.accuracy >= 95) xp += 20;
  return xp;
}

route('POST', '/api/results', (ctx) => {
  const { req, body } = ctx;
  const user = requireAuth(req);
  const payload = expectObject(body);

  if (!payload.clientKey) throw new HttpError(400, 'Missing result identifier.');
  if (db.resultExistsByClientKey(payload.clientKey)) {
    return { duplicate: true, message: 'Result already stored.' };
  }

  const result = normalizeResult(payload);
  result.xp = resultXP(result);

  const id = db.insertResult(user.id, result);
  const stats = db.getUserStats(user.id);

  return {
    id,
    xp: result.xp,
    streak: db.computeStreak(user.id),
    stats: publicUser(db.findUserById(user.id)).stats,
    raw: stats
  };
});

route('POST', '/api/results/migrate', (ctx) => {
  const { req, body } = ctx;
  const user = requireAuth(req);
  const payload = expectObject(body);

  const tests = Array.isArray(payload.tests) ? payload.tests.slice(0, 300) : [];
  if (!tests.length) return { inserted: 0, message: 'Nothing to migrate.' };

  const inserted = db.migrateLegacyResults(user.id, tests);
  return {
    inserted,
    stats: publicUser(db.findUserById(user.id)).stats,
    message: inserted ? `${inserted} earlier test(s) imported into your account.` : 'No new records to import.'
  };
});

route('GET', '/api/results', (ctx) => {
  const { req, query } = ctx;
  const user = requireAuth(req);

  const difficulty = query.difficulty ? pickDifficulty(query.difficulty) : null;
  const page = int(query.page, 1, 100000, 1);
  const limit = int(query.limit, 1, 100, 20);
  const from = query.from ? clampDate(query.from, null) : null;
  const to = query.to ? clampDate(query.to, null) : null;

  return db.listUserResults(user.id, { page, limit, difficulty, from, to });
});

route('GET', '/api/results/:id', (ctx) => {
  const { req, params } = ctx;
  const user = requireAuth(req);
  const result = db.getUserResult(params.id, user.id);
  if (!result) throw new HttpError(404, 'Result not found.');
  return { result };
});

/* =========================================================
   STATISTICS
========================================================= */

route('GET', '/api/stats/overview', (ctx) => {
  const { req } = ctx;
  const user = requireAuth(req);

  const stats = db.getUserStats(user.id);
  const recent = db.db
    .prepare('SELECT wpm, accuracy, duration, difficulty, created_at FROM typing_results WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 10')
    .all(Number(user.id));

  const all = db.db
    .prepare('SELECT wpm, accuracy, created_at FROM typing_results WHERE user_id = ? ORDER BY created_at ASC')
    .all(Number(user.id));

  const recentAvgWpm = recent.length ? recent.reduce((s, r) => s + r.wpm, 0) / recent.length : 0;
  const recentAvgAcc = recent.length ? recent.reduce((s, r) => s + r.accuracy, 0) / recent.length : 0;

  /* Improvement: last half vs first half of all recorded tests. */
  let improvement = 0;
  if (all.length >= 4) {
    const half = Math.floor(all.length / 2);
    const early = all.slice(0, half);
    const late = all.slice(-half);
    const earlyAvg = early.reduce((s, r) => s + r.wpm, 0) / early.length;
    const lateAvg = late.reduce((s, r) => s + r.wpm, 0) / late.length;
    improvement = earlyAvg > 0 ? Number((((lateAvg - earlyAvg) / earlyAvg) * 100).toFixed(1)) : 0;
  }

  /* Consistency: coefficient of variation of the last 10 WPM values. */
  let consistency = 100;
  if (recent.length >= 3) {
    const values = recent.map((r) => r.wpm);
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
    const sd = Math.sqrt(variance);
    consistency = mean > 0 ? Math.max(0, Math.round(100 - (sd / mean) * 100)) : 100;
  }

  const byDifficulty = {};
  for (const level of ['easy', 'medium', 'hard']) {
    const row = db.db
      .prepare('SELECT COUNT(*) AS tests, COALESCE(MAX(wpm),0) AS best, COALESCE(AVG(wpm),0) AS avg, COALESCE(AVG(accuracy),0) AS acc FROM typing_results WHERE user_id = ? AND difficulty = ?')
      .get(Number(user.id), level);
    byDifficulty[level] = {
      tests: Number(row.tests),
      bestWpm: Math.round(Number(row.best)),
      averageWpm: Number(Number(row.avg).toFixed(1)),
      averageAccuracy: Number(Number(row.acc).toFixed(1))
    };
  }

  const best = db.db
    .prepare('SELECT wpm, accuracy, created_at FROM typing_results WHERE user_id = ? ORDER BY wpm DESC, accuracy DESC LIMIT 1')
    .get(Number(user.id));

  const today = db.nowISO().slice(0, 10);
  const todayRow = db.db
    .prepare("SELECT COUNT(*) AS tests, COALESCE(SUM(duration),0) AS seconds FROM typing_results WHERE user_id = ? AND substr(created_at,1,10) = ?")
    .get(Number(user.id), today);

  return {
    totalTests: Number(stats.total_tests),
    bestWpm: Number(stats.best_wpm),
    averageWpm: Number(stats.average_wpm),
    averageAccuracy: Number(stats.average_accuracy),
    totalPracticeSeconds: Number(stats.total_time_seconds),
    streak: db.computeStreak(user.id),
    xp: Number(user.xp || 0),
    lastActivity: user.last_activity,
    recent: {
      tests: recent.length,
      averageWpm: Number(recentAvgWpm.toFixed(1)),
      averageAccuracy: Number(recentAvgAcc.toFixed(1))
    },
    improvement,
    consistency,
    best: best ? { wpm: Number(best.wpm), accuracy: Number(best.accuracy), createdAt: best.created_at } : null,
    today: { tests: Number(todayRow.tests), seconds: Number(todayRow.seconds) },
    byDifficulty,
    quizBest: (() => {
      const row = db.db.prepare('SELECT MAX(score) AS best FROM quiz_results WHERE user_id = ?').get(Number(user.id));
      return row && row.best !== null ? Number(row.best) : 0;
    })()
  };
});

route('GET', '/api/stats/series', (ctx) => {
  const { req, query } = ctx;
  const user = requireAuth(req);

  const range = int(query.range, 1, 365, 30);
  const since = new Date(Date.now() - range * 24 * 60 * 60 * 1000).toISOString();

  const rows = db.db
    .prepare(
      `SELECT substr(created_at,1,10) AS date,
              COUNT(*) AS tests,
              AVG(wpm) AS wpm,
              AVG(accuracy) AS accuracy,
              MAX(wpm) AS best_wpm,
              SUM(duration) AS seconds
         FROM typing_results
        WHERE user_id = ? AND created_at >= ?
        GROUP BY date
        ORDER BY date ASC`
    )
    .all(Number(user.id), since);

  return {
    range,
    points: rows.map((r) => ({
      date: r.date,
      tests: Number(r.tests),
      wpm: Number(Number(r.wpm).toFixed(1)),
      accuracy: Number(Number(r.accuracy).toFixed(1)),
      bestWpm: Number(r.best_wpm),
      seconds: Number(r.seconds)
    }))
  };
});

route('GET', '/api/stats/activity', (ctx) => {
  const { req, query } = ctx;
  const user = requireAuth(req);

  const range = int(query.range, 1, 365, 30);
  const since = new Date(Date.now() - range * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const rows = db.db
    .prepare(
      `SELECT substr(created_at,1,10) AS date, COUNT(*) AS tests, COALESCE(SUM(duration),0) AS seconds, COALESCE(AVG(wpm),0) AS wpm
         FROM typing_results
        WHERE user_id = ? AND substr(created_at,1,10) >= ?
        GROUP BY date`
    )
    .all(Number(user.id), since);

  const map = new Map(rows.map((r) => [r.date, r]));
  const days = [];
  const cursor = new Date(since + 'T00:00:00.000Z');

  while (cursor.toISOString().slice(0, 10) <= db.nowISO().slice(0, 10)) {
    const date = cursor.toISOString().slice(0, 10);
    const row = map.get(date);
    days.push({
      date,
      tests: row ? Number(row.tests) : 0,
      seconds: row ? Number(row.seconds) : 0,
      wpm: row ? Number(Number(row.wpm).toFixed(1)) : 0
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return { range, days };
});

/* =========================================================
   DAILY CHALLENGE
========================================================= */

route('GET', '/api/challenge', (ctx) => {
  const { req } = ctx;
  const user = req.user;

  const dayKey = db.nowISO().slice(0, 10);
  let seed = 0;
  for (const ch of dayKey) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;

  const durations = [15, 30, 60, 120];
  const difficulties = ['easy', 'medium', 'hard'];
  const duration = durations[seed % durations.length];
  const difficulty = difficulties[(seed >> 3) % difficulties.length];
  const targetAccuracy = 95;

  let completed = false;
  if (user) {
    const row = db.db
      .prepare(
        `SELECT COUNT(*) AS c FROM typing_results
          WHERE user_id = ? AND duration = ? AND difficulty = ? AND accuracy >= ? AND substr(created_at,1,10) = ?`
      )
      .get(Number(user.id), duration, difficulty, targetAccuracy, dayKey);
    completed = Number(row.c) > 0;
  }

  return {
    date: dayKey,
    duration,
    difficulty,
    targetAccuracy,
    xpReward: 75,
    completed,
    text: `Complete a ${duration} second ${difficulty} test with at least ${targetAccuracy}% accuracy.`
  };
});

/* =========================================================
   LEADERBOARD
========================================================= */

route('GET', '/api/leaderboard', (ctx) => {
  const { query } = ctx;
  const settings = db.getSettings();

  if (!settings.leaderboardEnabled) {
    throw new HttpError(403, 'The leaderboard is currently disabled.');
  }

  const mode = ['best', 'average', 'accuracy', 'tests'].includes(query.mode) ? query.mode : 'best';
  const limit = int(query.limit, 1, 100, 50);

  const orderBy = {
    best: 'us.best_wpm DESC, us.average_accuracy DESC',
    average: 'us.average_wpm DESC, us.average_accuracy DESC',
    accuracy: 'us.average_accuracy DESC, us.best_wpm DESC',
    tests: 'us.total_tests DESC, us.best_wpm DESC'
  }[mode];

  const rows = db.db
    .prepare(
      `SELECT u.id, u.name, u.xp, u.status,
              us.total_tests, us.best_wpm, us.average_wpm, us.average_accuracy, us.total_time_seconds, us.updated_at
         FROM user_stats us
         JOIN users u ON u.id = us.user_id
        WHERE us.total_tests > 0 AND u.status = 'active'
        ORDER BY ${orderBy}
        LIMIT ?`
    )
    .all(limit);

  return {
    mode,
    entries: rows.map((r, index) => ({
      rank: index + 1,
      id: r.id,
      name: r.name,
      xp: Number(r.xp || 0),
      totalTests: Number(r.total_tests),
      bestWpm: Number(r.best_wpm),
      averageWpm: Number(r.average_wpm),
      averageAccuracy: Number(r.average_accuracy),
      practiceSeconds: Number(r.total_time_seconds)
    }))
  };
});

/* =========================================================
   QUIZ RESULTS (persisted for signed-in users)
========================================================= */

route('POST', '/api/quiz', (ctx) => {
  const { req, body } = ctx;
  const user = requireAuth(req);
  const payload = expectObject(body);

  const score = int(payload.score, 0, 100);
  const total = int(payload.total, 1, 100);

  db.insertQuizResult(user.id, score, total);
  return { xp: score * 10, message: 'Quiz result saved.' };
});

/* =========================================================
   FEEDBACK / SUPPORT REQUESTS
   Filed from the chatbot widget on every page. Guests are
   allowed; the submitter's account details are attached only
   when a session exists.
   ========================================================= */

const FEEDBACK_CATEGORIES = ['bug', 'idea', 'compliment', 'other'];

route('POST', '/api/feedback', (ctx) => {
  const { req, body, ip } = ctx;
  const user = req.user || null;

  /* Per signed-in user when there is a session, per IP otherwise -
     5 messages per 15 minutes, reported through the shared helper
     so the429 message states the exact wait. */
  const key = user ? `feedback:user:${user.id}` : `feedback:ip:${ip}`;
  if (!rateLimit(key, 5, 15 * 60 * 1000)) {
    throw rateLimitError(key, 'Too many feedback messages from this device.');
  }

  const payload = expectObject(body);
  const category = String(payload.category || '').trim().toLowerCase();
  if (!FEEDBACK_CATEGORIES.includes(category)) {
    throw new HttpError(400, 'Choose one of these categories: bug, idea, compliment or other.');
  }

  const message = String(payload.message || '').trim();
  if (message.length < 5) throw new HttpError(400, 'Your message must be at least 5 characters.');
  if (message.length > 2000) throw new HttpError(400, 'Your message must be 2000 characters or fewer.');

  const createdAt = db.nowISO();
  const stored = db.db
    .prepare(
      `INSERT INTO feedback (user_id, user_name, user_email, category, message, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'new', ?)`
    )
    .run(
      user ? Number(user.id) : null,
      user ? user.name : null,
      user ? user.email : null,
      category,
      message,
      createdAt
    );

  return {
    id: Number(stored.lastInsertRowid),
    createdAt,
    message: 'Feedback stored. An administrator can read it in the admin console.'
  };
});

module.exports = routes;
