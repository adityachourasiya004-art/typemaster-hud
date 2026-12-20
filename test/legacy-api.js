'use strict';
/* End-to-end API test for the TypeMaster backend (Node + SQLite mode).
   Run it through `npm run test:legacy`, which boots an isolated server
   on a throwaway database - or point TM_TEST_BASE at an already
   running server (default http://localhost:3000). */
const BASE = process.env.TM_TEST_BASE || 'http://localhost:3000';
let passed = 0, failed = 0;
const cookies = { user: '', admin: '' };

function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.log('  FAIL ' + name + (extra ? ' -> ' + extra : '')); }
}

async function call(method, path, { body, cookie, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch (_) {}
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  return { status: res.status, data, setCookie: sc.join('; '), headers: res.headers };
}

(async () => {
  console.log('--- static ---');
  const idx = await fetch(BASE + '/');
  check('GET / -> 200 html', idx.status === 200 && (idx.headers.get('content-type') || '').includes('text/html'));
  const css = await fetch(BASE + '/style.css');
  check('GET /style.css -> 200', css.status === 200);
  const nope = await fetch(BASE + '/server/db.js');
  check('GET /server/db.js blocked', nope.status === 403, String(nope.status));
  const esc = await fetch(BASE + '/..%2f..%2fpackage.json');
  check('path traversal blocked', esc.status === 403 || esc.status === 404, String(esc.status));

  console.log('--- auth: signup/login/me ---');
  const email = `tester${Date.now()}@example.com`;
  let r = await call('POST', '/api/auth/signup', { body: { name: 'Test Pilot', email, password: 'secret123' } });
  check('signup ok', r.status === 200 && r.data.user && r.data.user.email === email, JSON.stringify(r.data));
  check('signup sets cookie', /tm_session=/.test(r.setCookie));
  cookies.user = r.setCookie.split(';')[0];
  check('no password hash leaked', !JSON.stringify(r.data).includes('password'));

  r = await call('POST', '/api/auth/signup', { body: { name: 'Valid Name', email, password: 'secret123' } });
  check('duplicate signup rejected 409', r.status === 409, String(r.status));

  r = await call('POST', '/api/auth/signup', { body: { name: 'Bad', email: 'not-an-email', password: 'short' } });
  check('invalid signup rejected 400', r.status === 400, String(r.status));

  r = await call('POST', '/api/auth/login', { body: { email, password: 'wrongpass1' } });
  check('bad login 401', r.status === 401, String(r.status));

  r = await call('POST', '/api/auth/login', { body: { email, password: 'secret123' } });
  check('login ok', r.status === 200 && r.data.user.name === 'Test Pilot');
  cookies.user = r.setCookie.split(';')[0];

  r = await call('GET', '/api/auth/me', { cookie: cookies.user });
  check('me returns user', r.status === 200 && r.data.user && r.data.user.email === email);
  const userId = r.data.user.id;

  r = await call('GET', '/api/auth/me');
  check('me anonymous -> null', r.data && r.data.user === null);

  console.log('--- results + stats ---');
  const key = 'test-' + Date.now();
  const results = [
    { wpm: 62, cpm: 310, accuracy: 97.5, correctCharacters: 300, incorrectCharacters: 8, backspaces: 4, mistakes: 8, duration: 60, difficulty: 'medium', category: 'general', clientKey: key },
    { wpm: 55, cpm: 275, accuracy: 94, correctCharacters: 260, incorrectCharacters: 17, backspaces: 9, mistakes: 17, duration: 30, difficulty: 'easy', category: 'general', clientKey: key + '-2' },
    { wpm: 70, cpm: 350, accuracy: 99, correctCharacters: 340, incorrectCharacters: 3, backspaces: 1, mistakes: 3, duration: 120, difficulty: 'hard', category: 'programming', clientKey: key + '-3' }
  ];
  for (const res of results) {
    const out = await call('POST', '/api/results', { cookie: cookies.user, body: res });
    check('save result ' + res.wpm + 'wpm', out.status === 200 && out.data.id, JSON.stringify(out.data));
  }
  const dup = await call('POST', '/api/results', { cookie: cookies.user, body: results[0] });
  check('duplicate clientKey ignored', dup.status === 200 && dup.data.duplicate === true, JSON.stringify(dup.data));

  const anon = await call('POST', '/api/results', { body: results[0] });
  check('anonymous result rejected 401', anon.status === 401, String(anon.status));

  r = await call('GET', '/api/results?limit=2', { cookie: cookies.user });
  check('history paginated', r.status === 200 && r.data.items.length === 2 && r.data.total === 3 && r.data.pages === 2, JSON.stringify({ s: r.status, ...r.data && { total: r.data.total, pages: r.data.pages } }));

  r = await call('GET', '/api/stats/overview', { cookie: cookies.user });
  const ov = r.data;
  check('overview totals', ov.totalTests === 3 && ov.bestWpm === 70, JSON.stringify(ov && { t: ov.totalTests, b: ov.bestWpm }));
  check('overview averages', Math.abs(ov.averageWpm - 62.33) < 0.1 && ov.averageAccuracy > 96.7, JSON.stringify({ w: ov.averageWpm, a: ov.averageAccuracy }));
  check('overview practice time', ov.totalPracticeSeconds === 210, String(ov.totalPracticeSeconds));
  check('overview byDifficulty', ov.byDifficulty.easy.tests === 1 && ov.byDifficulty.hard.bestWpm === 70);

  r = await call('GET', '/api/stats/series?range=30', { cookie: cookies.user });
  check('series has today point', r.status === 200 && r.data.points.length >= 1 && r.data.points[0].tests === 3, JSON.stringify(r.data));

  r = await call('GET', '/api/stats/activity?range=7', { cookie: cookies.user });
  check('activity returns 8 days incl zeros', r.status === 200 && r.data.days.length === 8 && r.data.days[7].tests === 3, JSON.stringify(r.data && r.data.days.length));

  r = await call('GET', '/api/challenge', { cookie: cookies.user });
  /* The challenge is seeded from the current date, so which of today's
     results satisfy it varies day to day - derive the expectation from the
     results this test just posted instead of hard-coding one. */
  const challenge = r.data || {};
  const matchesChallenge = results.some(
    (res) =>
      res.duration === challenge.duration &&
      res.difficulty === challenge.difficulty &&
      res.accuracy >= challenge.targetAccuracy
  );
  check(
    'daily challenge',
    r.status === 200 &&
      r.data.duration >= 15 &&
      r.data.completed === matchesChallenge &&
      typeof r.data.xpReward === 'number',
    JSON.stringify({ ...r.data, expected: matchesChallenge })
  );

  r = await call('GET', '/api/results/999999', { cookie: cookies.user });
  check('missing result 404', r.status === 404, String(r.status));

  console.log('--- profile / password ---');
  r = await call('PATCH', '/api/profile', { cookie: cookies.user, body: { name: 'Renamed Pilot' } });
  check('rename ok', r.status === 200 && r.data.user.name === 'Renamed Pilot', JSON.stringify(r.data));

  r = await call('POST', '/api/auth/change-password', { cookie: cookies.user, body: { currentPassword: 'nope1234', newPassword: 'newpass123' } });
  check('wrong current password 400', r.status === 400, String(r.status));

  r = await call('POST', '/api/auth/change-password', { cookie: cookies.user, body: { currentPassword: 'secret123', newPassword: 'brandnew123' } });
  check('change password ok', r.status === 200, JSON.stringify(r.data));

  r = await call('POST', '/api/auth/login', { body: { email, password: 'brandnew123' } });
  check('login with new password', r.status === 200, String(r.status));
  cookies.user = r.setCookie.split(';')[0];

  console.log('--- forgot / reset ---');
  r = await call('POST', '/api/auth/forgot', { body: { email } });
  check('forgot always 200', r.status === 200 && !!r.data.message, JSON.stringify(r.data));
  const devToken = r.data.devToken;
  check('dev token returned when DEV_RESET_LINKS=1', !!devToken);
  if (devToken) {
    r = await call('POST', '/api/auth/reset', { body: { token: devToken, password: 'resetpass123' } });
    check('reset ok', r.status === 200, JSON.stringify(r.data));
    r = await call('POST', '/api/auth/reset', { body: { token: devToken, password: 'resetpass123' } });
    check('token single-use', r.status === 400, String(r.status));
    r = await call('POST', '/api/auth/login', { body: { email, password: 'resetpass123' } });
    check('login after reset', r.status === 200);
    cookies.user = r.setCookie.split(';')[0];
  }

  console.log('--- leaderboard ---');
  r = await call('GET', '/api/leaderboard?mode=best&limit=10');
  check('leaderboard public', r.status === 200 && Array.isArray(r.data.entries) && r.data.entries.length >= 1, JSON.stringify(r.data && r.data.entries.length));

  console.log('--- admin ---');
  r = await call('POST', '/api/auth/login', { body: { email: 'admin@typemaster.local', password: 'TypeMaster#Admin2026' } });
  check('admin login', r.status === 200 && r.data.user.role === 'admin', JSON.stringify(r.data));
  cookies.admin = r.setCookie.split(';')[0];

  r = await call('GET', '/api/admin/overview', { cookie: cookies.admin });
  check('admin overview', r.status === 200 && r.data.totalUsers >= 2 && r.data.totalTests >= 3, JSON.stringify(r.data));

  r = await call('GET', '/api/admin/overview', { cookie: cookies.user });
  check('normal user blocked from admin 403', r.status === 403, String(r.status));
  r = await call('GET', '/api/admin/users');
  check('anonymous blocked from admin 401', r.status === 401, String(r.status));

  r = await call('GET', '/api/admin/users?q=tester', { cookie: cookies.admin });
  check('admin user search', r.status === 200 && r.data.items.length >= 1 && r.data.items[0].bestWpm === 70, JSON.stringify(r.data.items && r.data.items[0]));

  r = await call('GET', `/api/admin/users/${userId}/results`, { cookie: cookies.admin });
  check('admin views user history', r.status === 200 && r.data.total === 3, JSON.stringify(r.data.total));

  r = await call('GET', '/api/admin/results?difficulty=hard', { cookie: cookies.admin });
  check('admin test filter', r.status === 200 && r.data.total === 1, String(r.data.total));

  r = await call('GET', '/api/admin/analytics?range=30', { cookie: cookies.admin });
  check('admin analytics', r.status === 200 && r.data.daily.length >= 1 && r.data.wpmBuckets.length >= 1, JSON.stringify(r.data.daily.length));

  r = await call('PATCH', `/api/admin/users/${userId}`, { cookie: cookies.admin, body: { status: 'suspended' } });
  check('suspend user', r.status === 200 && r.data.user.status === 'suspended', JSON.stringify(r.data));

  const dead = await call('GET', '/api/auth/me', { cookie: cookies.user });
  check('suspended session revoked', dead.data.user === null, JSON.stringify(dead.data));

  r = await call('POST', '/api/auth/login', { body: { email, password: 'resetpass123' } });
  check('suspended cannot login', r.status === 403, String(r.status));
  cookies.user = r.setCookie ? r.setCookie.split(';')[0] : '';

  r = await call('PATCH', `/api/admin/users/${userId}`, { cookie: cookies.admin, body: { status: 'active' } });
  check('reactivate', r.status === 200 && r.data.user.status === 'active');
  r = await call('POST', '/api/auth/login', { body: { email, password: 'resetpass123' } });
  check('reactivated can login', r.status === 200);
  cookies.user = r.setCookie.split(';')[0];

  r = await call('PATCH', `/api/admin/users/${userId}`, { cookie: cookies.user, body: { role: 'admin' } });
  check('user cannot promote self 403', r.status === 403, String(r.status));

  r = await call('PATCH', `/api/admin/users/1`, { cookie: cookies.admin, body: { status: 'suspended' } });
  check('admin cannot suspend self', r.status === 400, String(r.status));

  r = await call('DELETE', `/api/admin/users/${userId}`, { cookie: cookies.admin });
  check('delete needs email confirmation', r.status === 400, String(r.status));
  r = await call('DELETE', `/api/admin/users/${userId}?confirm=${encodeURIComponent(email)}`, { cookie: cookies.admin });
  check('delete with confirmation', r.status === 200, JSON.stringify(r.data));
  r = await call('GET', `/api/admin/users/${userId}`, { cookie: cookies.admin });
  check('deleted user gone', r.status === 404, String(r.status));

  console.log('--- settings ---');
  r = await call('PUT', '/api/admin/settings', { cookie: cookies.admin, body: { leaderboardEnabled: false } });
  check('disable leaderboard', r.status === 200 && r.data.settings.leaderboardEnabled === false, JSON.stringify(r.data));
  r = await call('GET', '/api/leaderboard');
  check('leaderboard respects setting 403', r.status === 403, String(r.status));
  r = await call('PUT', '/api/admin/settings', { cookie: cookies.admin, body: { leaderboardEnabled: true, registrationEnabled: true } });
  check('restore settings', r.status === 200);

  const email2 = `quiz${Date.now()}@example.com`;
  r = await call('POST', '/api/auth/signup', { body: { name: 'Quiz Tester', email: email2, password: 'secret123' } });
  cookies.quiz = r.setCookie.split(';')[0];
  r = await call('POST', '/api/quiz', { cookie: cookies.quiz, body: { score: 8, total: 10 } });
  check('quiz saved', r.status === 200 && r.data.xp === 80, JSON.stringify(r.data));
  r = await call('GET', '/api/stats/overview', { cookie: cookies.quiz });
  check('quiz best tracked', r.status === 200 && r.data.quizBest === 8, JSON.stringify(r.data && r.data.quizBest));

  console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); process.exit(2); });
