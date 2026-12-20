'use strict';

/* =========================================================
   TYPEMASTER - ADMIN API ROUTES
   Every route here validates the admin role on the server.
========================================================= */

const db = require('./db');
const { HttpError, requireAdmin, hashPassword, validateEmail, validateName, publicUser } = require('./auth');

const routes = [];

function route(method, pattern, handler) {
  routes.push({ method, pattern, handler });
}

function expectObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid request body.');
  return body;
}

function int(value, min, max, fallback = null) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback !== null ? fallback : (() => { throw new HttpError(400, 'Invalid number.'); })();
  return Math.min(Math.max(Math.round(parsed), min), max);
}

function str(value, max, fallback = '') {
  if (value === undefined || value === null) return fallback;
  return String(value).slice(0, max);
}

/* =========================================================
   OVERVIEW
========================================================= */

route('GET', '/api/admin/overview', (ctx) => {
  requireAdmin(ctx.req);

  const now = new Date();
  const iso = (d) => d.toISOString();
  const daysAgo = (n) => iso(new Date(now.getTime() - n * 24 * 60 * 60 * 1000));
  const today = iso(now).slice(0, 10);

  const totals = db.db.prepare('SELECT COUNT(*) AS users FROM users').get();
  const tests = db.db.prepare('SELECT COUNT(*) AS tests FROM typing_results').get();
  const platform = db.db.prepare('SELECT COALESCE(AVG(wpm),0) AS wpm, COALESCE(AVG(accuracy),0) AS acc FROM typing_results').get();

  const activeUsers = db.db
    .prepare("SELECT COUNT(*) AS c FROM users WHERE last_activity >= ?")
    .get(daysAgo(7));

  const newUsers7 = db.db.prepare('SELECT COUNT(*) AS c FROM users WHERE created_at >= ?').get(daysAgo(7));
  const newUsers30 = db.db.prepare('SELECT COUNT(*) AS c FROM users WHERE created_at >= ?').get(daysAgo(30));
  const testsToday = db.db
    .prepare('SELECT COUNT(*) AS c, COALESCE(AVG(wpm),0) AS wpm FROM typing_results WHERE substr(created_at,1,10) = ?')
    .get(today);

  const recentUsers = db.db
    .prepare('SELECT id, name, email, role, status, created_at, last_activity FROM users ORDER BY created_at DESC LIMIT 5')
    .all();

  const topPerformers = db.db
    .prepare(
      `SELECT u.name, us.best_wpm, us.total_tests
         FROM user_stats us JOIN users u ON u.id = us.user_id
        WHERE us.total_tests > 0 AND u.status = 'active'
        ORDER BY us.best_wpm DESC LIMIT 5`
    )
    .all();

  const suspended = db.db.prepare("SELECT COUNT(*) AS c FROM users WHERE status = 'suspended'").get();

  return {
    totalUsers: Number(totals.users),
    totalTests: Number(tests.tests),
    activeUsers: Number(activeUsers.c),
    averageWpm: Number(Number(platform.wpm).toFixed(1)),
    averageAccuracy: Number(Number(platform.acc).toFixed(1)),
    newRegistrations7d: Number(newUsers7.c),
    newRegistrations30d: Number(newUsers30.c),
    testsToday: Number(testsToday.c),
    testsTodayAverageWpm: Number(Number(testsToday.wpm).toFixed(1)),
    suspendedUsers: Number(suspended.c),
    recentUsers,
    topPerformers
  };
});

/* =========================================================
   USER MANAGEMENT
========================================================= */

route('GET', '/api/admin/users', (ctx) => {
  requireAdmin(ctx.req);
  const { query } = ctx;

  const page = int(query.page, 1, 100000, 1);
  const limit = int(query.limit, 1, 100, 20);
  const search = str(query.q, 100).trim().toLowerCase();
  const status = ['active', 'suspended'].includes(query.status) ? query.status : null;
  const role = ['user', 'admin'].includes(query.role) ? query.role : null;

  const clauses = [];
  const params = [];

  if (search) {
    clauses.push('(LOWER(u.name) LIKE ? OR LOWER(u.email) LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  if (status) { clauses.push('u.status = ?'); params.push(status); }
  if (role) { clauses.push('u.role = ?'); params.push(role); }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const total = Number(db.db.prepare(`SELECT COUNT(*) AS c FROM users u ${where}`).get(...params).c);

  const rows = db.db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.status, u.xp, u.created_at, u.last_activity,
              COALESCE(us.total_tests,0) AS total_tests,
              COALESCE(us.best_wpm,0) AS best_wpm,
              COALESCE(us.average_wpm,0) AS average_wpm,
              COALESCE(us.average_accuracy,0) AS average_accuracy,
              COALESCE(us.total_time_seconds,0) AS total_time_seconds
         FROM users u
         LEFT JOIN user_stats us ON us.user_id = u.id
         ${where}
        ORDER BY u.created_at DESC
        LIMIT ? OFFSET ?`
    )
    .all(...params, limit, (page - 1) * limit);

  return {
    items: rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      status: r.status,
      xp: Number(r.xp || 0),
      createdAt: r.created_at,
      lastActivity: r.last_activity,
      totalTests: Number(r.total_tests),
      bestWpm: Number(r.best_wpm),
      averageWpm: Number(Number(r.average_wpm).toFixed(1)),
      averageAccuracy: Number(Number(r.average_accuracy).toFixed(1)),
      practiceSeconds: Number(r.total_time_seconds)
    })),
    total,
    page,
    limit,
    pages: Math.max(1, Math.ceil(total / limit))
  };
});

route('GET', '/api/admin/users/:id', (ctx) => {
  const admin = requireAdmin(ctx.req);
  const user = db.findUserById(ctx.params.id);
  if (!user) throw new HttpError(404, 'User not found.');

  const stats = db.getUserStats(user.id);
  const streak = db.computeStreak(user.id);
  const recent = db.db
    .prepare('SELECT id, wpm, accuracy, duration, difficulty, created_at FROM typing_results WHERE user_id = ? ORDER BY created_at DESC LIMIT 10')
    .all(Number(user.id));

  const byDifficulty = {};
  for (const level of ['easy', 'medium', 'hard']) {
    const row = db.db
      .prepare('SELECT COUNT(*) AS tests, COALESCE(AVG(wpm),0) AS avg FROM typing_results WHERE user_id = ? AND difficulty = ?')
      .get(Number(user.id), level);
    byDifficulty[level] = { tests: Number(row.tests), averageWpm: Number(Number(row.avg).toFixed(1)) };
  }

  return {
    user: publicUser(user),
    isSelf: Number(admin.id) === Number(user.id),
    streak,
    recent,
    byDifficulty
  };
});

route('GET', '/api/admin/users/:id/results', (ctx) => {
  requireAdmin(ctx.req);
  const user = db.findUserById(ctx.params.id);
  if (!user) throw new HttpError(404, 'User not found.');

  return db.listUserResults(user.id, {
    page: int(ctx.query.page, 1, 100000, 1),
    limit: int(ctx.query.limit, 1, 100, 20),
    difficulty: ['easy', 'medium', 'hard'].includes(ctx.query.difficulty) ? ctx.query.difficulty : null
  });
});

route('PATCH', '/api/admin/users/:id', (ctx) => {
  const admin = requireAdmin(ctx.req);
  const payload = expectObject(ctx.body);
  const user = db.findUserById(ctx.params.id);
  if (!user) throw new HttpError(404, 'User not found.');

  const changes = [];

  if (payload.status !== undefined) {
    const status = String(payload.status);
    if (!['active', 'suspended'].includes(status)) throw new HttpError(400, 'Invalid status.');
    if (Number(admin.id) === Number(user.id) && status === 'suspended') {
      throw new HttpError(400, 'You cannot suspend your own account.');
    }
    db.db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, Number(user.id));
    if (status === 'suspended') db.destroyAllSessions(user.id);
    changes.push(`status -> ${status}`);
  }

  if (payload.role !== undefined) {
    const role = String(payload.role);
    if (!['user', 'admin'].includes(role)) throw new HttpError(400, 'Invalid role.');
    if (Number(admin.id) === Number(user.id) && role !== 'admin') {
      throw new HttpError(400, 'You cannot remove your own administrator role.');
    }
    db.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, Number(user.id));
    changes.push(`role -> ${role}`);
  }

  if (!changes.length) throw new HttpError(400, 'No valid changes supplied.');

  return { user: publicUser(db.findUserById(user.id)), message: `Updated ${changes.join(', ')}.` };
});

route('DELETE', '/api/admin/users/:id', (ctx) => {
  const admin = requireAdmin(ctx.req);
  const user = db.findUserById(ctx.params.id);
  if (!user) throw new HttpError(404, 'User not found.');

  if (Number(admin.id) === Number(user.id)) {
    throw new HttpError(400, 'You cannot delete your own account.');
  }

  /* Type-to-confirm: the caller must supply the exact email address. */
  const confirm = str(ctx.query.confirm, 254).trim().toLowerCase();
  if (confirm !== user.email) {
    throw new HttpError(400, 'Confirmation failed: type the account email address to delete it.');
  }

  db.db.prepare('DELETE FROM users WHERE id = ?').run(Number(user.id));
  return { message: `Account ${user.email} and all associated records were deleted.` };
});

/* =========================================================
   TEST RECORDS
========================================================= */

route('GET', '/api/admin/results', (ctx) => {
  requireAdmin(ctx.req);
  const { query } = ctx;

  const page = int(query.page, 1, 100000, 1);
  const limit = int(query.limit, 1, 100, 25);
  const difficulty = ['easy', 'medium', 'hard'].includes(query.difficulty) ? query.difficulty : null;
  const search = str(query.q, 100).trim().toLowerCase();
  const userId = query.user ? int(query.user, 1, 100000000, null) : null;

  const clauses = [];
  const params = [];

  if (difficulty) { clauses.push('r.difficulty = ?'); params.push(difficulty); }
  if (userId) { clauses.push('r.user_id = ?'); params.push(userId); }
  if (search) { clauses.push('(LOWER(u.name) LIKE ? OR LOWER(u.email) LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  if (query.from) { clauses.push('r.created_at >= ?'); params.push(new Date(query.from).toISOString()); }
  if (query.to) { clauses.push('r.created_at <= ?'); params.push(new Date(query.to).toISOString()); }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const total = Number(
    db.db.prepare(`SELECT COUNT(*) AS c FROM typing_results r JOIN users u ON u.id = r.user_id ${where}`).get(...params).c
  );

  const rows = db.db
    .prepare(
      `SELECT r.*, u.name AS user_name, u.email AS user_email
         FROM typing_results r
         JOIN users u ON u.id = r.user_id
         ${where}
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT ? OFFSET ?`
    )
    .all(...params, limit, (page - 1) * limit);

  return {
    items: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      userName: r.user_name,
      userEmail: r.user_email,
      wpm: r.wpm,
      cpm: r.cpm,
      accuracy: r.accuracy,
      correctCharacters: r.correct_characters,
      incorrectCharacters: r.incorrect_characters,
      backspaces: r.backspaces,
      mistakes: r.mistakes,
      duration: r.duration,
      difficulty: r.difficulty,
      category: r.category,
      source: r.source,
      createdAt: r.created_at
    })),
    total,
    page,
    limit,
    pages: Math.max(1, Math.ceil(total / limit))
  };
});

/* =========================================================
   ANALYTICS
========================================================= */

route('GET', '/api/admin/analytics', (ctx) => {
  requireAdmin(ctx.req);
  const range = int(ctx.query.range, 1, 365, 30);
  const since = new Date(Date.now() - range * 24 * 60 * 60 * 1000).toISOString();

  const daily = db.db
    .prepare(
      `SELECT substr(created_at,1,10) AS date,
              COUNT(*) AS tests,
              AVG(wpm) AS wpm,
              AVG(accuracy) AS accuracy
         FROM typing_results
        WHERE created_at >= ?
        GROUP BY date
        ORDER BY date ASC`
    )
    .all(since);

  const wpmBuckets = db.db
    .prepare(
      `SELECT CASE
                WHEN wpm < 20 THEN '0-19'
                WHEN wpm < 40 THEN '20-39'
                WHEN wpm < 60 THEN '40-59'
                WHEN wpm < 80 THEN '60-79'
                WHEN wpm < 100 THEN '80-99'
                ELSE '100+'
              END AS bucket,
              COUNT(*) AS count
         FROM typing_results WHERE created_at >= ?
        GROUP BY bucket
        ORDER BY MIN(wpm)`
    )
    .all(since);

  const accBuckets = db.db
    .prepare(
      `SELECT CASE
                WHEN accuracy < 80 THEN '<80%'
                WHEN accuracy < 90 THEN '80-89%'
                WHEN accuracy < 95 THEN '90-94%'
                WHEN accuracy < 98 THEN '95-97%'
                ELSE '98-100%'
              END AS bucket,
              COUNT(*) AS count
         FROM typing_results WHERE created_at >= ?
        GROUP BY bucket
        ORDER BY MIN(accuracy)`
    )
    .all(since);

  const difficulty = db.db
    .prepare('SELECT difficulty, COUNT(*) AS count, AVG(wpm) AS wpm FROM typing_results WHERE created_at >= ? GROUP BY difficulty')
    .all(since);

  const topUsers = db.db
    .prepare(
      `SELECT u.id, u.name, COUNT(r.id) AS tests, AVG(r.wpm) AS wpm, MAX(r.wpm) AS best
         FROM typing_results r JOIN users u ON u.id = r.user_id
        WHERE r.created_at >= ?
        GROUP BY u.id
        ORDER BY tests DESC
        LIMIT 10`
    )
    .all(since);

  const registrations = db.db
    .prepare('SELECT substr(created_at,1,10) AS date, COUNT(*) AS count FROM users WHERE created_at >= ? GROUP BY date ORDER BY date ASC')
    .all(since);

  return {
    range,
    daily: daily.map((r) => ({
      date: r.date,
      tests: Number(r.tests),
      wpm: Number(Number(r.wpm).toFixed(1)),
      accuracy: Number(Number(r.accuracy).toFixed(1))
    })),
    wpmBuckets: wpmBuckets.map((r) => ({ bucket: r.bucket, count: Number(r.count) })),
    accuracyBuckets: accBuckets.map((r) => ({ bucket: r.bucket, count: Number(r.count) })),
    difficulty: difficulty.map((r) => ({ difficulty: r.difficulty, count: Number(r.count), wpm: Number(Number(r.wpm).toFixed(1)) })),
    topUsers: topUsers.map((r) => ({ id: r.id, name: r.name, tests: Number(r.tests), wpm: Number(Number(r.wpm).toFixed(1)), best: Number(r.best) })),
    registrations: registrations.map((r) => ({ date: r.date, count: Number(r.count) }))
  };
});

/* =========================================================
   SETTINGS
========================================================= */

route('GET', '/api/admin/settings', (ctx) => {
  requireAdmin(ctx.req);
  return { settings: db.getSettings() };
});

route('PUT', '/api/admin/settings', (ctx) => {
  requireAdmin(ctx.req);
  const payload = expectObject(ctx.body);

  const patch = {};
  if (payload.registrationEnabled !== undefined) patch.registrationEnabled = Boolean(payload.registrationEnabled);
  if (payload.leaderboardEnabled !== undefined) patch.leaderboardEnabled = Boolean(payload.leaderboardEnabled);
  if (payload.siteNotice !== undefined) patch.siteNotice = str(payload.siteNotice, 500);

  const settings = db.updateSettings(patch);
  return { settings, message: 'Settings saved.' };
});

/* =========================================================
   ADMIN PROFILE (own account, separate from user management)
========================================================= */

route('GET', '/api/admin/profile', (ctx) => {
  const admin = requireAdmin(ctx.req);
  return { admin: publicUser(admin) };
});

route('POST', '/api/admin/profile', (ctx) => {
  const admin = requireAdmin(ctx.req);
  const payload = expectObject(ctx.body);

  if (payload.name !== undefined) {
    const error = validateName(payload.name);
    if (error) throw new HttpError(400, error);
    db.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(payload.name).trim(), Number(admin.id));
  }

  if (payload.email !== undefined) {
    const error = validateEmail(payload.email);
    if (error) throw new HttpError(400, error);
    const email = String(payload.email).trim().toLowerCase();
    const existing = db.findUserByEmail(email);
    if (existing && Number(existing.id) !== Number(admin.id)) throw new HttpError(409, 'That email is already in use.');
    db.db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, Number(admin.id));
  }

  if (payload.currentPassword && payload.newPassword) {
    const { verifyPassword } = require('./auth');
    if (!verifyPassword(String(payload.currentPassword), admin.password_hash)) {
      throw new HttpError(400, 'Your current password is incorrect.');
    }
    const { validatePassword } = require('./auth');
    const error = validatePassword(String(payload.newPassword));
    if (error) throw new HttpError(400, error);
    db.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(payload.newPassword)), Number(admin.id));
  }

  return { admin: publicUser(db.findUserById(admin.id)), message: 'Profile updated.' };
});

/* =========================================================
   FEEDBACK (filed through the support chatbot widget)
   ========================================================= */

route('GET', '/api/feedback', (ctx) => {
  requireAdmin(ctx.req);

  const limit = int(ctx.query.limit, 1, 100, 100);
  const rows = db.db
    .prepare(
      `SELECT id, user_id, user_name, user_email, category, message, status, created_at
         FROM feedback
        ORDER BY created_at DESC, id DESC
        LIMIT ?`
    )
    .all(limit);

  return {
    items: rows.map((r) => ({
      id: Number(r.id),
      category: r.category,
      message: r.message,
      status: r.status,
      createdAt: r.created_at,
      user:
        r.user_id === null || r.user_id === undefined
          ? null
          : { id: Number(r.user_id), name: r.user_name, email: r.user_email }
    }))
  };
});

route('PATCH', '/api/feedback/:id', (ctx) => {
  requireAdmin(ctx.req);
  const payload = expectObject(ctx.body);

  const status = String(payload.status || '');
  if (!['new', 'handled'].includes(status)) {
    throw new HttpError(400, 'Status must be "new" or "handled".');
  }

  const existing = db.db.prepare('SELECT id FROM feedback WHERE id = ?').get(Number(ctx.params.id));
  if (!existing) throw new HttpError(404, 'Feedback not found.');

  db.db.prepare('UPDATE feedback SET status = ? WHERE id = ?').run(status, Number(ctx.params.id));
  return {
    id: Number(ctx.params.id),
    status,
    message: status === 'handled' ? 'Marked as handled.' : 'Reopened.'
  };
});

route('DELETE', '/api/feedback/:id', (ctx) => {
  requireAdmin(ctx.req);

  const result = db.db.prepare('DELETE FROM feedback WHERE id = ?').run(Number(ctx.params.id));
  if (!Number(result.changes)) throw new HttpError(404, 'Feedback not found.');

  return { id: Number(ctx.params.id), message: 'Feedback deleted.' };
});

module.exports = routes;
