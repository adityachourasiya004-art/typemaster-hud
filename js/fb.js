'use strict';

/* =========================================================
   TYPEMASTER - FIREBASE BACKEND ADAPTER
   ---------------------------------------------------------
   Implements the exact same request/response contract as the
   bundled Node server (server/api.js + server/admin.js) but
   reads and writes Firestore instead of SQLite.

   Because the contract is identical, none of the page scripts
   (dashboard, leaderboard, admin, auth) had to change: they
   still call TM.api.get('/api/...') and get the same JSON.

   Loaded on demand by js/api.js only when a Firebase project
   has been configured in js/firebase-config.js.
========================================================= */

window.TMB = (function () {

  const cfg = window.TM_FIREBASE_CONFIG;
  let auth = null;
  let db = null;
  let ready = false;
  let cachedUser = null;          // last loaded users/{uid} snapshot
  let cachedUid = null;

  /* =======================================================
     SMALL HELPERS
  ======================================================= */

  function fail(status, message) {
    const error = new Error(message);
    error.status = status;
    throw error;
  }

  function isLocalhost() {
    const host = location.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  }

  function clamp(value, low, high, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(high, Math.max(low, n));
  }

  function round(value, digits) {
    const f = Math.pow(10, digits);
    return Math.round(Number(value) * f) / f;
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function todayKey() {
    return nowIso().slice(0, 10);
  }

  function shiftDay(key, delta) {
    const d = new Date(`${key}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  }

  function validateName(value) {
    const name = String(value == null ? '' : value).trim();
    if (name.length < 2) fail(400, 'Name must be at least 2 characters.');
    if (name.length > 60) fail(400, 'Name must be 60 characters or fewer.');
    return name;
  }

  function validateEmail(value) {
    const email = String(value == null ? '' : value).trim().toLowerCase();
    if (email.length > 254) fail(400, 'Email address is too long.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      fail(400, 'Please enter a valid email address.');
    }
    return email;
  }

  function validatePassword(value) {
    const password = String(value == null ? '' : value);
    if (password.length < 8) fail(400, 'Password must be at least 8 characters.');
    if (password.length > 200) fail(400, 'Password must be 200 characters or fewer.');
    if (!/[a-zA-Z]/.test(password)) fail(400, 'Password must contain at least one letter.');
    if (!/[0-9]/.test(password)) fail(400, 'Password must contain at least one number.');
    return password;
  }

  function requireBody(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      fail(400, 'Invalid request body.');
    }
    return body;
  }

  /* =======================================================
     FIREBASE BOOTSTRAP
  ======================================================= */

  function init() {
    if (ready) return;
    if (!window.TM_FIREBASE_READY) {
      fail(503, 'Firebase is not configured yet.');
    }

    const app = firebase.initializeApp({
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain,
      projectId: cfg.projectId,
      storageBucket: cfg.storageBucket,
      messagingSenderId: cfg.messagingSenderId,
      appId: cfg.appId
    });

    auth = app.auth();
    db = app.firestore();

    if (cfg.useEmulators && isLocalhost() && cfg.emulator) {
      auth.useEmulator(cfg.emulator.auth);
      db.useEmulator(cfg.emulator.firestoreHost, cfg.emulator.firestorePort);
    }

    ready = true;
  }

  const usersCol = () => db.collection('users');
  const userDoc = (uid) => usersCol().doc(uid);
  const resultsCol = (uid) => userDoc(uid).collection('results');
  const leaderboardDoc = (uid) => db.collection('leaderboard').doc(uid);
  const settingsDoc = () => db.collection('settings').doc('site');

  function authReady() {
    return new Promise((resolve) => {
      const unsub = auth.onAuthStateChanged((user) => {
        unsub();
        resolve(user);
      });
    });
  }

  function requireUser() {
    const user = auth.currentUser;
    if (!user) fail(401, 'You need to sign in to do that.');
    return user;
  }

  async function loadUserDoc(uid, { cache = true } = {}) {
    if (cache && cachedUid === uid && cachedUser) return cachedUser;
    const snap = await userDoc(uid).get();
    cachedUid = uid;
    cachedUser = snap.exists ? snap.data() : null;
    return cachedUser;
  }

  function invalidateUser(uid) {
    if (!uid || uid === cachedUid) {
      cachedUid = null;
      cachedUser = null;
    }
  }

  async function requireAdmin() {
    const user = requireUser();
    const data = await loadUserDoc(user.uid);
    if (!data || data.role !== 'admin') {
      fail(403, 'Administrator access required.');
    }
    return { user, data };
  }

  /* =======================================================
     SHAPES
  ======================================================= */

  function emptyStats() {
    return {
      totalTests: 0,
      bestWpm: 0,
      averageWpm: 0,
      averageAccuracy: 0,
      totalPracticeSeconds: 0,
      sumWpm: 0,
      sumAccuracy: 0,
      streak: 0,
      lastTestDate: null,
      best: null,
      baselineAvg: null,
      byDifficulty: {
        easy: { tests: 0, bestWpm: 0, sumWpm: 0, sumAccuracy: 0 },
        medium: { tests: 0, bestWpm: 0, sumWpm: 0, sumAccuracy: 0 },
        hard: { tests: 0, bestWpm: 0, sumWpm: 0, sumAccuracy: 0 }
      }
    };
  }

  function publicUser(data, uid) {
    if (!data) return null;
    const s = data.stats || emptyStats();
    return {
      id: uid,
      name: data.name || '',
      email: data.email || '',
      role: data.role || 'user',
      status: data.status || 'active',
      xp: data.xp || 0,
      createdAt: data.createdAt || null,
      lastActivity: data.lastActivity || null,
      stats: {
        totalTests: s.totalTests || 0,
        bestWpm: s.bestWpm || 0,
        averageWpm: round(s.averageWpm || 0, 2),
        averageAccuracy: round(s.averageAccuracy || 0, 2),
        totalPracticeSeconds: s.totalPracticeSeconds || 0
      }
    };
  }

  function resultRow(id, d) {
    return {
      id,
      user_id: d.user_id || null,
      wpm: d.wpm || 0,
      cpm: d.cpm || 0,
      accuracy: d.accuracy || 0,
      correct_characters: d.correct_characters || 0,
      incorrect_characters: d.incorrect_characters || 0,
      backspaces: d.backspaces || 0,
      mistakes: d.mistakes || 0,
      duration: d.duration || 0,
      difficulty: d.difficulty || 'medium',
      category: d.category || 'general',
      paragraph_id: d.paragraph_id || '',
      source: d.source || 'live',
      client_key: d.client_key || '',
      created_at: d.created_at || ''
    };
  }

  /* Effective streak: a stored streak only counts while the last
     test was today or yesterday - identical to the server's
     computeStreak() which walks distinct days backwards. */
  function effectiveStreak(s) {
    if (!s || !s.lastTestDate || !s.streak) return 0;
    const today = todayKey();
    const last = s.lastTestDate;
    if (last === today || last === shiftDay(today, -1)) return s.streak;
    return 0;
  }

  /* =======================================================
     SETTINGS
  ======================================================= */

  async function getSettings() {
    try {
      const snap = await settingsDoc().get();
      if (!snap.exists) {
        return { registrationEnabled: true, leaderboardEnabled: true, siteNotice: '' };
      }
      const s = snap.data() || {};
      return {
        registrationEnabled: s.registrationEnabled !== false,
        leaderboardEnabled: s.leaderboardEnabled !== false,
        siteNotice: s.siteNotice || ''
      };
    } catch (_) {
      return { registrationEnabled: true, leaderboardEnabled: true, siteNotice: '' };
    }
  }

  /* =======================================================
     STATS MAINTENANCE (incremental - one read, three writes)
  ======================================================= */

  function difficultyBucket(s, key) {
    if (!s.byDifficulty) s.byDifficulty = emptyStats().byDifficulty;
    if (!s.byDifficulty[key]) s.byDifficulty[key] = { tests: 0, bestWpm: 0, sumWpm: 0, sumAccuracy: 0 };
    return s.byDifficulty[key];
  }

  function applyResult(stats, result) {
    const s = stats || emptyStats();
    const totalTests = (s.totalTests || 0) + 1;
    const sumWpm = (s.sumWpm || 0) + result.wpm;
    const sumAccuracy = (s.sumAccuracy || 0) + result.accuracy;
    const totalPracticeSeconds = (s.totalPracticeSeconds || 0) + result.duration;

    const bestWpm = Math.max(s.bestWpm || 0, result.wpm);
    const previousBest = s.best;
    const better =
      !previousBest ||
      result.wpm > previousBest.wpm ||
      (result.wpm === previousBest.wpm && result.accuracy > (previousBest.accuracy || 0));

    const today = todayKey();
    const last = s.lastTestDate || null;
    let streak = s.streak || 0;
    if (last === today) {
      streak = Math.max(1, streak);
    } else if (last === shiftDay(today, -1)) {
      streak = streak + 1;
    } else {
      streak = 1;
    }

    const averageWpm = sumWpm / totalTests;
    const averageAccuracy = sumAccuracy / totalTests;

    /* The baseline is locked in at the tenth test and is what the
       dashboard measures improvement against. */
    let baselineAvg = s.baselineAvg;
    if (baselineAvg == null && totalTests >= 10) baselineAvg = averageWpm;

    const bucket = difficultyBucket(s, result.difficulty);
    bucket.tests += 1;
    bucket.sumWpm += result.wpm;
    bucket.sumAccuracy += result.accuracy;
    bucket.bestWpm = Math.max(bucket.bestWpm || 0, result.wpm);

    return Object.assign({}, s, {
      totalTests,
      sumWpm,
      sumAccuracy,
      totalPracticeSeconds,
      bestWpm,
      averageWpm,
      averageAccuracy,
      streak,
      lastTestDate: today,
      baselineAvg,
      best: better
        ? { wpm: result.wpm, accuracy: result.accuracy, createdAt: result.created_at }
        : previousBest,
      byDifficulty: s.byDifficulty,
      updatedAt: nowIso()
    });
  }

  function statsPayload(s) {
    return {
      totalTests: s.totalTests || 0,
      bestWpm: s.bestWpm || 0,
      averageWpm: round(s.averageWpm || 0, 2),
      averageAccuracy: round(s.averageAccuracy || 0, 2),
      totalPracticeSeconds: s.totalPracticeSeconds || 0
    };
  }

  function statsRaw(uid, s) {
    return {
      user_id: uid,
      total_tests: s.totalTests || 0,
      best_wpm: s.bestWpm || 0,
      average_wpm: round(s.averageWpm || 0, 2),
      average_accuracy: round(s.averageAccuracy || 0, 2),
      total_time_seconds: s.totalPracticeSeconds || 0,
      updated_at: s.updatedAt || nowIso()
    };
  }

  function awardXp(data, amount) {
    const current = Number(data.xp) || 0;
    return Math.max(0, current + Math.round(amount));
  }

  function liveXp(result) {
    let xp = 20 + Math.round(result.wpm / 2);
    if (result.accuracy >= 95) xp += 20;
    return xp;
  }

  /* =======================================================
     RESULT NORMALISATION (mirrors server normalizeResult)
  ======================================================= */

  function normalizeResult(input) {
    const body = requireBody(input);
    const clientKey = String(body.clientKey || body.client_key || '').slice(0, 80);
    if (!clientKey) fail(400, 'Missing result identifier.');

    const wpm = clamp(body.wpm, 0, 1000, 0);
    const cpm = clamp(body.cpm, 0, 10000, wpm * 5);
    const accuracy = round(clamp(body.accuracy, 0, 100, 0), 2);
    const duration = clamp(body.duration, 10, 3600, 60);

    const difficulty = ['easy', 'medium', 'hard'].includes(body.difficulty)
      ? body.difficulty
      : 'medium';

    const createdRaw = body.createdAt ? new Date(body.createdAt) : null;
    const createdAt =
      createdRaw && !Number.isNaN(createdRaw.getTime()) ? createdRaw.toISOString() : nowIso();

    return {
      client_key: clientKey,
      wpm: Math.round(wpm),
      cpm: Math.round(cpm),
      accuracy,
      correct_characters: Math.round(clamp(body.correctCharacters, 0, 200000, 0)),
      incorrect_characters: Math.round(clamp(body.incorrectCharacters, 0, 200000, 0)),
      backspaces: Math.round(clamp(body.backspaces, 0, 200000, 0)),
      mistakes: Math.round(clamp(body.mistakes, 0, 200000, 0)),
      duration: Math.round(duration),
      difficulty,
      category: String(body.category || 'general').slice(0, 40),
      paragraph_id: String(body.paragraphId || body.paragraph_id || '').slice(0, 64),
      source: 'live',
      created_at: createdAt
    };
  }

  /* =======================================================
     USER DOCUMENT LIFECYCLE
  ======================================================= */

  async function ensureUserDoc(firebaseUser, overrides) {
    const ref = userDoc(firebaseUser.uid);
    const snap = await ref.get();

    if (snap.exists) {
      const patch = { lastActivity: nowIso() };
      if (overrides && overrides.name && overrides.name !== snap.data().name) {
        patch.name = overrides.name;
      }
      await ref.update(patch);
      invalidateUser(firebaseUser.uid);
      return { data: Object.assign({}, snap.data(), patch), created: false };
    }

    const provider =
      (firebaseUser.providerData || []).some((p) => p.providerId === 'google.com')
        ? 'google'
        : 'password';

    const data = {
      name: (overrides && overrides.name) || firebaseUser.displayName || firebaseUser.email || 'Operator',
      email: (firebaseUser.email || '').toLowerCase(),
      role: 'user',
      status: 'active',
      provider,
      photoURL: firebaseUser.photoURL || null,
      xp: 0,
      quizBest: 0,
      createdAt: nowIso(),
      lastActivity: nowIso(),
      stats: emptyStats()
    };

    await ref.set(data);
    invalidateUser(firebaseUser.uid);
    return { data, created: true };
  }

  function mapAuthError(error) {
    const code = error && error.code;
    switch (code) {
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        fail(401, 'Incorrect email or password.');
        break;
      case 'auth/email-already-in-use':
        fail(409, 'An account with that email already exists.');
        break;
      case 'auth/invalid-email':
        fail(400, 'Please enter a valid email address.');
        break;
      case 'auth/weak-password':
        fail(400, 'Password must be at least 8 characters.');
        break;
      case 'auth/too-many-requests':
      case 'auth/ratelimit-exceeded':
        fail(429, 'Too many attempts. Please wait a few minutes and try again.');
        break;
      case 'auth/network-request-failed':
        fail(0, 'Cannot reach the server. Check your connection and try again.');
        break;
      case 'auth/popup-blocked':
        fail(400, 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.');
        break;
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
      case 'auth/user-cancelled':
        fail(400, 'Sign-in was cancelled before it finished.');
        break;
      case 'auth/account-exists-with-different-credential':
        fail(409, 'An account with that email already exists. Sign in with your password instead.');
        break;
      case 'auth/invalid-action-code':
      case 'auth/expired-action-code':
        fail(400, 'This reset link is invalid or has expired.');
        break;
      case 'auth/user-disabled':
        fail(403, 'This account has been suspended.');
        break;
      case 'auth/requires-recent-login':
        fail(403, 'For security, please sign in again before doing that.');
        break;
      case 'auth/missing-password':
        fail(400, 'Email and password are required.');
        break;
      default:
        fail(400, (error && error.message) || 'Something went wrong. Please try again.');
    }
  }

  /* =======================================================
     AUTH ENDPOINTS
  ======================================================= */

  async function signup(body) {
    const b = requireBody(body);
    const name = validateName(b.name);
    const email = validateEmail(b.email);
    const password = validatePassword(b.password);

    const settings = await getSettings();
    if (!settings.registrationEnabled) {
      fail(403, 'Registration is currently disabled by the administrator.');
    }

    let credential;
    try {
      credential = await auth.createUserWithEmailAndPassword(email, password);
    } catch (error) {
      mapAuthError(error);
    }

    try {
      await credential.user.updateProfile({ displayName: name });
    } catch (_) { /* profile is also stored in Firestore */ }

    const { data } = await ensureUserDoc(credential.user, { name });
    return {
      user: publicUser(data, credential.user.uid),
      message: 'Account created successfully.'
    };
  }

  async function login(body) {
    const b = requireBody(body);
    if (!b.email || !b.password) fail(400, 'Email and password are required.');
    const email = validateEmail(b.email);
    const password = String(b.password);

    let credential;
    try {
      credential = await auth.signInWithEmailAndPassword(email, password);
    } catch (error) {
      mapAuthError(error);
    }

    const { data } = await ensureUserDoc(credential.user);
    if (data.status === 'suspended') {
      try { await auth.signOut(); } catch (_) { /* ignore */ }
      fail(403, 'This account has been suspended.');
    }

    return {
      user: publicUser(data, credential.user.uid),
      message: `Welcome back, ${data.name}.`
    };
  }

  async function googleSignIn() {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    let credential;
    try {
      credential = await auth.signInWithPopup(provider);
    } catch (error) {
      mapAuthError(error);
    }

    const { data } = await ensureUserDoc(credential.user);
    if (data.status === 'suspended') {
      try { await auth.signOut(); } catch (_) { /* ignore */ }
      fail(403, 'This account has been suspended.');
    }

    return {
      user: publicUser(data, credential.user.uid),
      message: `Welcome back, ${data.name}.`
    };
  }

  async function logout() {
    try { await auth.signOut(); } catch (_) { /* already gone */ }
    invalidateUser(null);
    cachedUid = null;
    cachedUser = null;
    return { message: 'Signed out.' };
  }

  async function forgot(body) {
    const b = requireBody(body);
    const email = validateEmail(b.email);
    try {
      await auth.sendPasswordResetEmail(email);
    } catch (error) {
      /* Never reveal whether the address exists. */
      if (error && error.code !== 'auth/user-not-found') mapAuthError(error);
    }
    return {
      message: 'If an account exists for that email, a password reset link has been generated.'
    };
  }

  async function resetPassword(body) {
    const b = requireBody(body);
    const token = String(b.token || b.oobCode || '');
    const password = validatePassword(b.password);
    if (!token) fail(400, 'This reset link is invalid or has expired.');
    try {
      await auth.confirmPasswordReset(token, password);
    } catch (error) {
      mapAuthError(error);
    }
    return { message: 'Password updated. You can now sign in with your new password.' };
  }

  async function changePassword(body) {
    const b = requireBody(body);
    const user = requireUser();

    const isGoogle = (user.providerData || []).some((p) => p.providerId === 'google.com');
    if (isGoogle) {
      fail(400, 'You sign in with Google, so this account has no password to change.');
    }
    if (!b.currentPassword || !b.newPassword) {
      fail(400, 'Email and password are required.');
    }
    const newPassword = validatePassword(b.newPassword);

    try {
      const credential = firebase.auth.EmailAuthProvider.credential(
        user.email,
        String(b.currentPassword)
      );
      await user.reauthenticateWithCredential(credential);
    } catch (error) {
      if (error && error.code === 'auth/wrong-password') {
        fail(400, 'Your current password is incorrect.');
      }
      if (error && error.code === 'auth/invalid-credential') {
        fail(400, 'Your current password is incorrect.');
      }
      mapAuthError(error);
    }

    try {
      await user.updatePassword(newPassword);
    } catch (error) {
      mapAuthError(error);
    }

    return { message: 'Password changed successfully.' };
  }

  async function updateProfile(body) {
    const b = requireBody(body);
    const user = requireUser();
    const name = validateName(b.name);

    try {
      await user.updateProfile({ displayName: name });
    } catch (_) { /* Firestore copy is authoritative for the UI */ }

    await userDoc(user.uid).update({ name, lastActivity: nowIso() });
    invalidateUser(user.uid);
    const data = await loadUserDoc(user.uid, { cache: false });

    /* Keep the public display name on the leaderboard in sync. */
    try {
      const ref = leaderboardDoc(user.uid);
      const snap = await ref.get();
      if (snap.exists) await ref.update({ name, updatedAt: nowIso() });
    } catch (_) { /* leaderboard entry is optional */ }

    return { user: publicUser(data, user.uid), message: 'Profile updated.' };
  }

  /* =======================================================
     RESULTS
  ======================================================= */

  async function findDuplicate(uid, clientKey) {
    const snap = await resultsCol(uid)
      .where('client_key', '==', clientKey)
      .limit(1)
      .get();
    return snap.empty ? null : snap.docs[0];
  }

  async function submitResult(body) {
    const user = requireUser();
    const result = normalizeResult(body);

    const data = await loadUserDoc(user.uid);
    if (!data) fail(401, 'You need to sign in to do that.');
    if (data.status === 'suspended') fail(403, 'This account has been suspended.');

    const duplicate = await findDuplicate(user.uid, result.client_key);
    if (duplicate) {
      return { duplicate: true, message: 'Result already stored.' };
    }

    const row = Object.assign({ user_id: user.uid }, result);
    const xp = liveXp(result);
    const nextStats = applyResult(data.stats, result);
    const nextXp = awardXp(data, xp);
    const nextData = Object.assign({}, data, {
      xp: nextXp,
      lastActivity: nowIso(),
      stats: nextStats
    });

    const ref = resultsCol(user.uid).doc();
    const batch = db.batch();
    batch.set(ref, row);
    batch.set(userDoc(user.uid), nextData);
    batch.set(leaderboardDoc(user.uid), leaderboardEntry(nextData));
    await batch.commit();

    invalidateUser(user.uid);

    return {
      id: ref.id,
      xp,
      streak: effectiveStreak(nextStats),
      stats: statsPayload(nextStats),
      raw: statsRaw(user.uid, nextStats)
    };
  }

  function leaderboardEntry(data) {
    const s = data.stats || emptyStats();
    return {
      name: data.name || 'Operator',
      bestWpm: s.bestWpm || 0,
      averageWpm: round(s.averageWpm || 0, 4),
      averageAccuracy: round(s.averageAccuracy || 0, 4),
      totalTests: s.totalTests || 0,
      practiceSeconds: s.totalPracticeSeconds || 0,
      xp: data.xp || 0,
      updatedAt: nowIso()
    };
  }

  async function migrateResults(body) {
    const user = requireUser();
    const b = requireBody(body);
    const tests = Array.isArray(b.tests) ? b.tests.slice(0, 300) : [];
    if (!tests.length) return { inserted: 0, message: 'Nothing to migrate.' };

    const data = await loadUserDoc(user.uid);
    if (!data) fail(401, 'You need to sign in to do that.');

    let stats = data.stats || emptyStats();
    let xpTotal = 0;
    let inserted = 0;

    const batch = db.batch();
    let ops = 0;

    for (const test of tests) {
      const wpm = Math.round(clamp(test.wpm, 0, 1000, 0));
      const accuracy = round(clamp(test.accuracy, 0, 100, 0), 2);
      const typed = Math.round(clamp(test.typedCharacters, 0, 200000, 0));
      const errors = Math.round(clamp(test.errors, 0, 200000, 0));
      const backspaces = Math.round(clamp(test.backspaces, 0, 200000, 0));
      const duration = Math.round(clamp(test.duration, 10, 3600, 60));
      const difficulty = ['easy', 'medium', 'hard'].includes(test.difficulty)
        ? test.difficulty
        : 'medium';

      const ts = Number(test.timestamp);
      const createdAt = Number.isFinite(ts)
        ? new Date(ts).toISOString()
        : nowIso();

      const clientKey = `legacy:${user.uid}:${Math.round(ts || Date.now())}:${wpm}`;
      const existing = await findDuplicate(user.uid, clientKey);
      if (existing) continue;

      const row = {
        user_id: user.uid,
        wpm,
        cpm: wpm * 5,
        accuracy,
        correct_characters: Math.round((accuracy / 100) * (typed || wpm * 5)),
        incorrect_characters: errors,
        backspaces,
        mistakes: errors,
        duration,
        difficulty,
        category: 'general',
        paragraph_id: '',
        source: 'legacy',
        client_key: clientKey,
        created_at: createdAt
      };

      batch.set(resultsCol(user.uid).doc(), row);
      stats = applyResult(stats, row);
      xpTotal += liveXp(row);
      inserted += 1;
      ops += 1;

      if (ops >= 400) break;
    }

    if (!inserted) return { inserted: 0, message: 'No new records to import.' };

    const nextData = Object.assign({}, data, {
      xp: awardXp(data, xpTotal),
      stats
    });
    batch.set(userDoc(user.uid), nextData);
    batch.set(leaderboardDoc(user.uid), leaderboardEntry(nextData));
    await batch.commit();
    invalidateUser(user.uid);

    return {
      inserted,
      stats: statsPayload(stats),
      message: `${inserted} earlier test(s) imported into your account.`
    };
  }

  async function listResults(query) {
    const user = requireUser();
    const page = Math.max(1, Math.min(100000, parseInt(query.page, 10) || 1));
    const limit = Math.max(1, Math.min(100, parseInt(query.limit, 10) || 20));
    const difficulty = ['easy', 'medium', 'hard'].includes(query.difficulty)
      ? query.difficulty
      : null;
    const from = query.from && !Number.isNaN(new Date(query.from).getTime())
      ? new Date(query.from).toISOString()
      : null;
    const to = query.to && !Number.isNaN(new Date(query.to).getTime())
      ? new Date(query.to).toISOString()
      : null;

    const snap = await resultsCol(user.uid)
      .orderBy('created_at', 'desc')
      .limit(1000)
      .get();

    let items = snap.docs.map((d) => resultRow(d.id, d.data()));

    if (difficulty) items = items.filter((r) => r.difficulty === difficulty);
    if (from) items = items.filter((r) => r.created_at >= from);
    if (to) items = items.filter((r) => r.created_at <= to);

    const total = items.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const start = (page - 1) * limit;

    return {
      items: items.slice(start, start + limit),
      total,
      page,
      limit,
      pages
    };
  }

  async function getResult(id) {
    const user = requireUser();
    const snap = await resultsCol(user.uid).doc(String(id)).get();
    if (!snap.exists) fail(404, 'Result not found.');
    return { result: resultRow(snap.id, snap.data()) };
  }

  async function recentResults(uid, count) {
    const snap = await resultsCol(uid)
      .orderBy('created_at', 'desc')
      .limit(count)
      .get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  /* =======================================================
     STATS ENDPOINTS
  ======================================================= */

  function mean(values) {
    if (!values.length) return 0;
    return values.reduce((a, b) => a + b, 0) / values.length;
  }

  function stddev(values) {
    if (values.length < 2) return 0;
    const m = mean(values);
    return Math.sqrt(mean(values.map((v) => Math.pow(v - m, 2))));
  }

  async function overview() {
    const user = requireUser();
    const data = await loadUserDoc(user.uid);
    if (!data) fail(401, 'You need to sign in to do that.');
    const s = data.stats || emptyStats();

    const recent = await recentResults(user.uid, 10);
    const recentWpm = recent.map((r) => r.wpm);
    const recentAcc = recent.map((r) => r.accuracy);

    const today = todayKey();
    const todays = await resultsCol(user.uid)
      .orderBy('created_at', 'desc')
      .limit(500)
      .get();
    const todayRows = todays.docs
      .map((d) => d.data())
      .filter((r) => String(r.created_at || '').slice(0, 10) === today);

    const baseline = s.baselineAvg;
    const recentAvg = recentWpm.length ? mean(recentWpm) : 0;
    let improvement = 0;
    if (baseline != null && baseline > 0 && recentWpm.length >= 3) {
      improvement = round(((recentAvg - baseline) / baseline) * 100, 1);
    }

    const consistency =
      recentWpm.length < 3
        ? 100
        : Math.max(0, Math.round(100 - (stddev(recentWpm) / (mean(recentWpm) || 1)) * 100));

    const byDifficulty = {};
    ['easy', 'medium', 'hard'].forEach((key) => {
      const b = (s.byDifficulty && s.byDifficulty[key]) || { tests: 0, bestWpm: 0 };
      byDifficulty[key] = {
        tests: b.tests || 0,
        bestWpm: b.bestWpm || 0,
        averageWpm: b.tests ? round(b.sumWpm / b.tests, 2) : 0,
        averageAccuracy: b.tests ? round(b.sumAccuracy / b.tests, 2) : 0
      };
    });

    return {
      totalTests: s.totalTests || 0,
      bestWpm: s.bestWpm || 0,
      averageWpm: round(s.averageWpm || 0, 2),
      averageAccuracy: round(s.averageAccuracy || 0, 2),
      totalPracticeSeconds: s.totalPracticeSeconds || 0,
      streak: effectiveStreak(s),
      xp: data.xp || 0,
      lastActivity: data.lastActivity || null,
      recent: {
        tests: recent.length,
        averageWpm: round(recentAvg, 1),
        averageAccuracy: recentAcc.length ? round(mean(recentAcc), 1) : 0
      },
      improvement,
      consistency,
      best: s.best
        ? { wpm: s.best.wpm, accuracy: s.best.accuracy, createdAt: s.best.createdAt }
        : null,
      today: {
        tests: todayRows.length,
        seconds: todayRows.reduce((sum, r) => sum + (r.duration || 0), 0)
      },
      byDifficulty,
      quizBest: data.quizBest || 0
    };
  }

  async function resultsInRange(uid, range) {
    const since = new Date(Date.now() - range * 86400000).toISOString();
    const snap = await resultsCol(uid)
      .orderBy('created_at', 'desc')
      .limit(2000)
      .get();
    return snap.docs
      .map((d) => d.data())
      .filter((r) => String(r.created_at || '') >= since);
  }

  function groupByDay(rows) {
    const map = new Map();
    rows.forEach((r) => {
      const key = String(r.created_at || '').slice(0, 10);
      if (!key) return;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(r);
    });
    return map;
  }

  async function series(query) {
    const user = requireUser();
    const range = Math.max(1, Math.min(365, parseInt(query.range, 10) || 30));
    const rows = await resultsInRange(user.uid, range);
    const groups = groupByDay(rows);

    const points = Array.from(groups.entries())
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, list]) => ({
        date,
        tests: list.length,
        wpm: Number(mean(list.map((r) => r.wpm)).toFixed(1)),
        accuracy: Number(mean(list.map((r) => r.accuracy)).toFixed(1)),
        bestWpm: Math.max.apply(null, list.map((r) => r.wpm)),
        seconds: list.reduce((sum, r) => sum + (r.duration || 0), 0)
      }));

    return { range, points };
  }

  async function activity(query) {
    const user = requireUser();
    const range = Math.max(1, Math.min(365, parseInt(query.range, 10) || 30));
    const rows = await resultsInRange(user.uid, range);
    const groups = groupByDay(rows);

    const days = [];
    const end = new Date();
    for (let i = range - 1; i >= 0; i -= 1) {
      const d = new Date(end.getTime() - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      const list = groups.get(key) || [];
      days.push({
        date: key,
        tests: list.length,
        seconds: list.reduce((sum, r) => sum + (r.duration || 0), 0),
        wpm: list.length ? Number(mean(list.map((r) => r.wpm)).toFixed(1)) : 0
      });
    }

    return { range, days };
  }

  function challengeSeed(dateStr) {
    let seed = 0;
    for (let i = 0; i < dateStr.length; i += 1) {
      seed = (seed * 31 + dateStr.charCodeAt(i)) >>> 0;
    }
    return seed;
  }

  async function challenge() {
    const date = todayKey();
    const seed = challengeSeed(date);
    const duration = [15, 30, 60, 120][seed % 4];
    const difficulty = ['easy', 'medium', 'hard'][(seed >> 3) % 3];
    const targetAccuracy = 95;
    const xpReward = 75;

    let completed = false;
    if (auth.currentUser) {
      const rows = await resultsInRange(auth.currentUser.uid, 1);
      completed = rows.some(
        (r) =>
          String(r.created_at || '').slice(0, 10) === date &&
          r.duration === duration &&
          r.difficulty === difficulty &&
          r.accuracy >= targetAccuracy
      );
    }

    return {
      date,
      duration,
      difficulty,
      targetAccuracy,
      xpReward,
      completed,
      text: `Complete a ${duration} second ${difficulty} test with at least ${targetAccuracy}% accuracy.`
    };
  }

  async function saveQuiz(body) {
    const user = requireUser();
    const b = requireBody(body);
    const score = Math.round(clamp(b.score, 0, 100, 0));
    const total = Math.round(clamp(b.total, 1, 100, 1));

    const data = await loadUserDoc(user.uid);
    if (!data) fail(401, 'You need to sign in to do that.');

    const xp = score * 10;
    const nextData = Object.assign({}, data, {
      xp: awardXp(data, xp),
      quizBest: Math.max(data.quizBest || 0, score),
      lastActivity: nowIso()
    });
    await userDoc(user.uid).set(nextData);
    invalidateUser(user.uid);

    return { xp, message: 'Quiz result saved.' };
  }

  async function leaderboard(query) {
    const settings = await getSettings();
    if (!settings.leaderboardEnabled) {
      fail(403, 'The leaderboard is currently disabled.');
    }

    const mode = ['best', 'average', 'accuracy', 'tests'].includes(query.mode)
      ? query.mode
      : 'best';
    const limit = Math.max(1, Math.min(100, parseInt(query.limit, 10) || 50));

    const field = { best: 'bestWpm', average: 'averageWpm', accuracy: 'averageAccuracy', tests: 'totalTests' }[mode];

    const snap = await db
      .collection('leaderboard')
      .orderBy(field, 'desc')
      .limit(200)
      .get();

    let rows = snap.docs
      .filter((d) => (d.data().totalTests || 0) > 0)
      .map((d) => ({ id: d.id, ...d.data() }));

    const tieBreak = {
      best: (a, b) => (b.averageAccuracy || 0) - (a.averageAccuracy || 0),
      average: (a, b) => (b.averageAccuracy || 0) - (a.averageAccuracy || 0),
      accuracy: (a, b) => (b.bestWpm || 0) - (a.bestWpm || 0),
      tests: (a, b) => (b.bestWpm || 0) - (a.bestWpm || 0)
    }[mode];

    rows.sort((a, b) => {
      const primary = (b[field] || 0) - (a[field] || 0);
      return primary !== 0 ? primary : tieBreak(a, b);
    });

    return {
      mode,
      entries: rows.slice(0, limit).map((row, index) => ({
        rank: index + 1,
        id: row.id,
        name: row.name || 'Operator',
        xp: row.xp || 0,
        totalTests: row.totalTests || 0,
        bestWpm: row.bestWpm || 0,
        averageWpm: row.averageWpm || 0,
        averageAccuracy: row.averageAccuracy || 0,
        practiceSeconds: row.practiceSeconds || 0
      }))
    };
  }

  /* =======================================================
     ADMIN ENDPOINTS
  ======================================================= */

  async function allUsers(limit = 1000) {
    const snap = await usersCol().orderBy('createdAt', 'desc').limit(limit).get();
    return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  }

  async function allResults(limit = 2000) {
    const snap = await db
      .collectionGroup('results')
      .orderBy('created_at', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d) => ({
      id: d.id,
      uid: d.ref.parent.parent ? d.ref.parent.parent.id : null,
      ...d.data()
    }));
  }

  function paginate(items, page, limit) {
    const total = items.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const current = Math.max(1, Math.min(pages, page));
    const start = (current - 1) * limit;
    return { items: items.slice(start, start + limit), total, page: current, limit, pages };
  }

  async function adminOverview() {
    await requireAdmin();

    const users = await allUsers();
    const results = await allResults();

    const now = Date.now();
    const inDays = (iso, days) => {
      if (!iso) return false;
      const t = new Date(iso).getTime();
      return Number.isFinite(t) && now - t <= days * 86400000;
    };

    const today = todayKey();
    const todayRows = results.filter((r) => String(r.created_at || '').slice(0, 10) === today);
    const active = users.filter((u) => inDays(u.lastActivity, 7));
    const withTests = users.filter((u) => ((u.stats && u.stats.totalTests) || 0) > 0);

    const totalTests = users.reduce((sum, u) => sum + ((u.stats && u.stats.totalTests) || 0), 0);
    const sumWpm = users.reduce((sum, u) => sum + ((u.stats && u.stats.sumWpm) || 0), 0);
    const sumAcc = users.reduce((sum, u) => sum + ((u.stats && u.stats.sumAccuracy) || 0), 0);

    return {
      totalUsers: users.length,
      totalTests,
      activeUsers: active.length,
      averageWpm: totalTests ? round(sumWpm / totalTests, 1) : 0,
      averageAccuracy: totalTests ? round(sumAcc / totalTests, 1) : 0,
      newRegistrations7d: users.filter((u) => inDays(u.createdAt, 7)).length,
      newRegistrations30d: users.filter((u) => inDays(u.createdAt, 30)).length,
      testsToday: todayRows.length,
      testsTodayAverageWpm: todayRows.length
        ? round(mean(todayRows.map((r) => r.wpm || 0)), 1)
        : 0,
      suspendedUsers: users.filter((u) => u.status === 'suspended').length,
      recentUsers: users.slice(0, 5).map((u) => ({
        id: u.uid,
        name: u.name || '',
        email: u.email || '',
        role: u.role || 'user',
        status: u.status || 'active',
        created_at: u.createdAt || '',
        last_activity: u.lastActivity || null
      })),
      topPerformers: withTests
        .slice()
        .sort((a, b) => ((b.stats && b.stats.bestWpm) || 0) - ((a.stats && a.stats.bestWpm) || 0))
        .slice(0, 5)
        .map((u) => ({
          name: u.name || '',
          best_wpm: (u.stats && u.stats.bestWpm) || 0,
          total_tests: (u.stats && u.stats.totalTests) || 0
        })),
      unused: results.length
    };
  }

  async function adminUsers(query) {
    await requireAdmin();

    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(query.limit, 10) || 20));
    const q = String(query.q || '').trim().toLowerCase().slice(0, 100);
    const status = ['active', 'suspended'].includes(query.status) ? query.status : null;
    const role = ['user', 'admin'].includes(query.role) ? query.role : null;

    let users = await allUsers();
    if (q) {
      users = users.filter(
        (u) =>
          String(u.name || '').toLowerCase().includes(q) ||
          String(u.email || '').toLowerCase().includes(q)
      );
    }
    if (status) users = users.filter((u) => (u.status || 'active') === status);
    if (role) users = users.filter((u) => (u.role || 'user') === role);

    const items = users.map((u) => {
      const s = u.stats || emptyStats();
      return {
        id: u.uid,
        name: u.name || '',
        email: u.email || '',
        role: u.role || 'user',
        status: u.status || 'active',
        xp: u.xp || 0,
        createdAt: u.createdAt || null,
        lastActivity: u.lastActivity || null,
        totalTests: s.totalTests || 0,
        bestWpm: s.bestWpm || 0,
        averageWpm: round(s.averageWpm || 0, 1),
        averageAccuracy: round(s.averageAccuracy || 0, 1),
        practiceSeconds: s.totalPracticeSeconds || 0
      };
    });

    return paginate(items, page, limit);
  }

  async function adminUserDetail(id) {
    const admin = await requireAdmin();
    const uid = String(id);
    const snap = await userDoc(uid).get();
    if (!snap.exists) fail(404, 'User not found.');

    const data = snap.data();
    const s = data.stats || emptyStats();
    const recent = await recentResults(uid, 10);

    const byDifficulty = {};
    ['easy', 'medium', 'hard'].forEach((key) => {
      const b = (s.byDifficulty && s.byDifficulty[key]) || { tests: 0, sumWpm: 0 };
      byDifficulty[key] = {
        tests: b.tests || 0,
        averageWpm: b.tests ? round(b.sumWpm / b.tests, 1) : 0
      };
    });

    return {
      user: publicUser(data, uid),
      isSelf: admin.user.uid === uid,
      streak: effectiveStreak(s),
      recent: recent.map((r) => ({
        id: r.id,
        wpm: r.wpm || 0,
        accuracy: r.accuracy || 0,
        duration: r.duration || 0,
        difficulty: r.difficulty || 'medium',
        created_at: r.created_at || ''
      })),
      byDifficulty
    };
  }

  async function adminUserResults(id, query) {
    await requireAdmin();
    const uid = String(id);
    const snap = await userDoc(uid).get();
    if (!snap.exists) fail(404, 'User not found.');

    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(query.limit, 10) || 20));
    const difficulty = ['easy', 'medium', 'hard'].includes(query.difficulty)
      ? query.difficulty
      : null;

    const rows = await resultsCol(uid)
      .orderBy('created_at', 'desc')
      .limit(1000)
      .get();

    let items = rows.docs.map((d) => resultRow(d.id, d.data()));
    if (difficulty) items = items.filter((r) => r.difficulty === difficulty);

    return paginate(items, page, limit);
  }

  async function adminPatchUser(id, body) {
    const admin = await requireAdmin();
    const b = requireBody(body);
    const uid = String(id);
    const snap = await userDoc(uid).get();
    if (!snap.exists) fail(404, 'User not found.');

    const data = snap.data();
    const patch = {};
    const changes = [];

    if (b.status !== undefined) {
      if (!['active', 'suspended'].includes(b.status)) fail(400, 'Invalid status.');
      if (uid === admin.user.uid && b.status === 'suspended') {
        fail(400, 'You cannot suspend your own account.');
      }
      if (b.status !== data.status) {
        patch.status = b.status;
        changes.push(`status -> ${b.status}`);
      }
    }

    if (b.role !== undefined) {
      if (!['user', 'admin'].includes(b.role)) fail(400, 'Invalid role.');
      if (uid === admin.user.uid && b.role !== 'admin') {
        fail(400, 'You cannot remove your own administrator role.');
      }
      if (b.role !== data.role) {
        patch.role = b.role;
        changes.push(`role -> ${b.role}`);
      }
    }

    if (!changes.length) fail(400, 'No valid changes supplied.');

    patch.lastActivity = data.lastActivity || null;
    await userDoc(uid).set(Object.assign({}, data, patch), { merge: true });
    invalidateUser(uid);

    /* A suspended account must disappear from the public board. */
    if (patch.status === 'suspended') {
      try { await leaderboardDoc(uid).delete(); } catch (_) { /* optional */ }
    }

    const updated = Object.assign({}, data, patch);
    return {
      user: publicUser(updated, uid),
      message: `Updated ${changes.join(', ')}.`
    };
  }

  async function adminDeleteUser(id, query) {
    const admin = await requireAdmin();
    const uid = String(id);
    const snap = await userDoc(uid).get();
    if (!snap.exists) fail(404, 'User not found.');

    const data = snap.data();
    const email = String(data.email || '').toLowerCase();

    if (uid === admin.user.uid) fail(400, 'You cannot delete your own account.');

    const confirm = String(query.confirm || '').trim().toLowerCase();
    if (confirm !== email) {
      fail(400, 'Confirmation failed: type the account email address to delete it.');
    }

    /* Results first - Firestore has no cascade. */
    let guard = 0;
    for (;;) {
      const snapResults = await resultsCol(uid).limit(400).get();
      if (snapResults.empty) break;
      const batch = db.batch();
      snapResults.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      guard += 1;
      if (guard > 50) break;
    }

    await userDoc(uid).delete();
    try { await leaderboardDoc(uid).delete(); } catch (_) { /* optional */ }
    invalidateUser(uid);

    return { message: `Account ${email} and all associated records were deleted.` };
  }

  async function adminResults(query) {
    await requireAdmin();

    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(query.limit, 10) || 25));
    const difficulty = ['easy', 'medium', 'hard'].includes(query.difficulty)
      ? query.difficulty
      : null;
    const q = String(query.q || '').trim().toLowerCase().slice(0, 100);
    const userFilter = String(query.user || '').trim();
    const from = query.from && !Number.isNaN(new Date(query.from).getTime())
      ? new Date(query.from).toISOString()
      : null;
    const to = query.to && !Number.isNaN(new Date(query.to).getTime())
      ? new Date(query.to).toISOString()
      : null;

    const [users, results] = await Promise.all([allUsers(), allResults()]);

    const nameById = new Map(users.map((u) => [u.uid, u]));
    let rows = results;

    if (difficulty) rows = rows.filter((r) => r.difficulty === difficulty);
    if (from) rows = rows.filter((r) => String(r.created_at || '') >= from);
    if (to) rows = rows.filter((r) => String(r.created_at || '') <= to);
    if (userFilter) rows = rows.filter((r) => String(r.uid) === userFilter);

    let items = rows.map((r) => {
      const owner = nameById.get(r.uid);
      return {
        id: r.id,
        userId: r.uid,
        userName: owner ? owner.name || '' : '',
        userEmail: owner ? owner.email || '' : '',
        wpm: r.wpm || 0,
        cpm: r.cpm || 0,
        accuracy: r.accuracy || 0,
        correctCharacters: r.correct_characters || 0,
        incorrectCharacters: r.incorrect_characters || 0,
        backspaces: r.backspaces || 0,
        mistakes: r.mistakes || 0,
        duration: r.duration || 0,
        difficulty: r.difficulty || 'medium',
        category: r.category || 'general',
        source: r.source || 'live',
        createdAt: r.created_at || ''
      };
    });

    if (q) {
      items = items.filter(
        (r) =>
          String(r.userName).toLowerCase().includes(q) ||
          String(r.userEmail).toLowerCase().includes(q)
      );
    }

    return paginate(items, page, limit);
  }

  async function adminAnalytics(query) {
    await requireAdmin();

    const range = Math.max(1, Math.min(365, parseInt(query.range, 10) || 30));
    const since = new Date(Date.now() - range * 86400000).toISOString();

    const [users, results] = await Promise.all([allUsers(), allResults()]);
    const rows = results.filter((r) => String(r.created_at || '') >= since);

    const dailyMap = groupByDay(rows);
    const daily = Array.from(dailyMap.entries())
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, list]) => ({
        date,
        tests: list.length,
        wpm: round(mean(list.map((r) => r.wpm || 0)), 1),
        accuracy: round(mean(list.map((r) => r.accuracy || 0)), 1)
      }));

    const wpmLabels = ['0-19', '20-39', '40-59', '60-79', '80-99', '100+'];
    const wpmCounts = [0, 0, 0, 0, 0, 0];
    rows.forEach((r) => {
      const w = Math.max(0, r.wpm || 0);
      const idx = w >= 100 ? 5 : Math.min(4, Math.floor(w / 20));
      wpmCounts[idx] += 1;
    });
    const wpmBuckets = wpmLabels.map((bucket, i) => ({ bucket, count: wpmCounts[i] }));

    const accLabels = ['<80%', '80-89%', '90-94%', '95-97%', '98-100%'];
    const accCounts = [0, 0, 0, 0, 0];
    rows.forEach((r) => {
      const a = r.accuracy || 0;
      let idx = 0;
      if (a >= 98) idx = 4;
      else if (a >= 95) idx = 3;
      else if (a >= 90) idx = 2;
      else if (a >= 80) idx = 1;
      accCounts[idx] += 1;
    });
    const accuracyBuckets = accLabels.map((bucket, i) => ({ bucket, count: accCounts[i] }));

    const diffMap = new Map();
    rows.forEach((r) => {
      const key = r.difficulty || 'medium';
      if (!diffMap.has(key)) diffMap.set(key, []);
      diffMap.get(key).push(r);
    });
    const difficulty = Array.from(diffMap.entries()).map(([key, list]) => ({
      difficulty: key,
      count: list.length,
      wpm: round(mean(list.map((r) => r.wpm || 0)), 1)
    }));

    const perUser = new Map();
    rows.forEach((r) => {
      if (!perUser.has(r.uid)) perUser.set(r.uid, []);
      perUser.get(r.uid).push(r);
    });
    const nameById = new Map(users.map((u) => [u.uid, u]));
    const topUsers = Array.from(perUser.entries())
      .map(([uid, list]) => ({
        id: uid,
        name: (nameById.get(uid) && nameById.get(uid).name) || 'Operator',
        tests: list.length,
        wpm: round(mean(list.map((r) => r.wpm || 0)), 1),
        best: Math.max.apply(null, list.map((r) => r.wpm || 0))
      }))
      .sort((a, b) => b.tests - a.tests)
      .slice(0, 10);

    const regMap = new Map();
    users.forEach((u) => {
      const key = String(u.createdAt || '').slice(0, 10);
      if (!key) return;
      regMap.set(key, (regMap.get(key) || 0) + 1);
    });
    const registrations = Array.from(regMap.entries())
      .filter(([date]) => date >= since.slice(0, 10))
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, count]) => ({ date, count }));

    return { range, daily, wpmBuckets, accuracyBuckets, difficulty, topUsers, registrations };
  }

  async function adminGetSettings() {
    await requireAdmin();
    return { settings: await getSettings() };
  }

  async function adminPutSettings(body) {
    await requireAdmin();
    const b = requireBody(body);
    const patch = {};
    if (b.registrationEnabled !== undefined) patch.registrationEnabled = Boolean(b.registrationEnabled);
    if (b.leaderboardEnabled !== undefined) patch.leaderboardEnabled = Boolean(b.leaderboardEnabled);
    if (b.siteNotice !== undefined) patch.siteNotice = String(b.siteNotice).slice(0, 500);

    await settingsDoc().set(patch, { merge: true });
    return { settings: await getSettings(), message: 'Settings saved.' };
  }

  async function adminProfile(body) {
    const admin = await requireAdmin();
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};

    if (!b.name && !b.email && !b.currentPassword && !b.newPassword) {
      fail(400, 'Invalid request body.');
    }

    const patch = {};
    let message = 'Profile updated.';

    if (b.name !== undefined && b.name !== null && b.name !== '') {
      patch.name = validateName(b.name);
      try {
        await admin.user.updateProfile({ displayName: patch.name });
      } catch (_) { /* Firestore copy is authoritative */ }
    }

    if (b.email !== undefined && b.email !== null && b.email !== '') {
      const email = validateEmail(b.email);
      const isGoogle = (admin.user.providerData || []).some(
        (p) => p.providerId === 'google.com'
      );
      if (isGoogle) {
        fail(400, 'Google accounts cannot change their email address.');
      }
      if (email !== (admin.data.email || '').toLowerCase()) {
        const clash = await usersCol().where('email', '==', email).limit(1).get();
        if (!clash.empty) fail(409, 'That email is already in use.');
        try {
          await admin.user.updateEmail(email);
        } catch (error) {
          mapAuthError(error);
        }
        patch.email = email;
      }
    }

    if (b.currentPassword && b.newPassword) {
      const newPassword = validatePassword(b.newPassword);
      const isGoogle = (admin.user.providerData || []).some(
        (p) => p.providerId === 'google.com'
      );
      if (isGoogle) {
        fail(400, 'You sign in with Google, so this account has no password to change.');
      }
      try {
        const credential = firebase.auth.EmailAuthProvider.credential(
          admin.user.email,
          String(b.currentPassword)
        );
        await admin.user.reauthenticateWithCredential(credential);
      } catch (error) {
        if (error && (error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential')) {
          fail(400, 'Your current password is incorrect.');
        }
        mapAuthError(error);
      }
      try {
        await admin.user.updatePassword(newPassword);
      } catch (error) {
        mapAuthError(error);
      }
      message = 'Password changed successfully.';
    }

    if (Object.keys(patch).length) {
      await userDoc(admin.user.uid).set(
        Object.assign({}, admin.data, patch),
        { merge: true }
      );
      invalidateUser(admin.user.uid);
    }

    const fresh = await loadUserDoc(admin.user.uid, { cache: false });
    return { admin: publicUser(fresh, admin.user.uid), message };
  }

  /* =======================================================
     FEEDBACK (support chatbot widget)
     Same contract as server/api.js + server/admin.js:
     POST /api/feedback, GET /api/feedback (admin),
     PATCH /api/feedback/:id (admin), DELETE /api/feedback/:id (admin)
  ======================================================= */

  const FEEDBACK_CATEGORIES = ['bug', 'idea', 'compliment', 'other'];
  const feedbackCol = () => db.collection('feedback');

  /* Firestore stores the server timestamp as a Firestore Timestamp -
     normalise it to the same ISO string the Node server returns. */
  function isoFrom(value) {
    if (!value) return null;
    if (typeof value.toDate === 'function') return value.toDate().toISOString();
    if (typeof value === 'string') return value;
    return null;
  }

  function feedbackRow(id, data) {
    const d = data || {};
    return {
      id: String(id),
      category: FEEDBACK_CATEGORIES.includes(d.category) ? d.category : 'other',
      message: String(d.message || ''),
      status: d.status === 'handled' ? 'handled' : 'new',
      createdAt: isoFrom(d.createdAt),
      user: d.uid
        ? { id: String(d.uid), name: String(d.name || ''), email: String(d.email || '') }
        : null
    };
  }

  /* Guests cannot be stored in Firestore mode: the security rules
     only accept writes from a signed-in account, so this fails with
     the honest 401 instead of pretending the message was saved. */
  async function createFeedback(body) {
    const user = requireUser();
    const b = requireBody(body);

    const category = String(b.category || '').trim().toLowerCase();
    if (!FEEDBACK_CATEGORIES.includes(category)) {
      fail(400, 'Choose one of these categories: bug, idea, compliment or other.');
    }

    const message = String(b.message || '').trim();
    if (message.length < 5) fail(400, 'Your message must be at least 5 characters.');
    if (message.length > 2000) fail(400, 'Your message must be 2000 characters or fewer.');

    const profile = await loadUserDoc(user.uid);
    const ref = feedbackCol().doc();

    await ref.set({
      uid: user.uid,
      name: String(((profile && profile.name) || user.displayName || '')).slice(0, 60),
      email: String(((profile && profile.email) || user.email || '')).toLowerCase().slice(0, 254),
      category,
      message,
      status: 'new',
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    const snap = await ref.get();
    const row = feedbackRow(ref.id, snap.data());
    return {
      id: row.id,
      createdAt: row.createdAt,
      message: 'Feedback stored. An administrator can read it in the admin console.'
    };
  }

  async function listFeedback() {
    await requireAdmin();
    const snap = await feedbackCol().orderBy('createdAt', 'desc').limit(100).get();
    return { items: snap.docs.map((doc) => feedbackRow(doc.id, doc.data())) };
  }

  async function patchFeedback(id, body) {
    await requireAdmin();
    const b = requireBody(body);

    const status = String(b.status || '');
    if (!['new', 'handled'].includes(status)) {
      fail(400, 'Status must be "new" or "handled".');
    }

    const ref = feedbackCol().doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) fail(404, 'Feedback not found.');

    await ref.update({ status });
    return {
      id: String(id),
      status,
      message: status === 'handled' ? 'Marked as handled.' : 'Reopened.'
    };
  }

  async function deleteFeedback(id) {
    await requireAdmin();
    const ref = feedbackCol().doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) fail(404, 'Feedback not found.');

    await ref.delete();
    return { id: String(id), message: 'Feedback deleted.' };
  }

  /* =======================================================
     ROUTER
  ======================================================= */

  async function request(method, path, body) {
    init();

    const [rawPath, rawQuery] = String(path).split('?');
    const query = {};
    if (rawQuery) {
      new URLSearchParams(rawQuery).forEach((value, key) => {
        query[key] = value;
      });
    }

    const m = method.toUpperCase();
    const p = rawPath.replace(/\/+$/, '') || '/';
    const seg = p.split('/').filter(Boolean);   // ['api','results','abc']

    if (seg[0] !== 'api') fail(404, `Unknown endpoint: ${m} ${p}`);

    /* ---- auth ---- */
    if (p === '/api/auth/me' && m === 'GET') {
      const user = auth.currentUser;
      if (!user) return { user: null };
      const data = await loadUserDoc(user.uid);
      return { user: publicUser(data, user.uid) };
    }
    if (p === '/api/auth/signup' && m === 'POST') return signup(body);
    if (p === '/api/auth/login' && m === 'POST') return login(body);
    if (p === '/api/auth/google' && m === 'POST') return googleSignIn();
    if (p === '/api/auth/logout' && m === 'POST') return logout();
    if (p === '/api/auth/forgot' && m === 'POST') return forgot(body);
    if (p === '/api/auth/reset' && m === 'POST') return resetPassword(body);
    if (p === '/api/auth/change-password' && m === 'POST') return changePassword(body);
    if (p === '/api/profile' && m === 'PATCH') return updateProfile(body);

    /* ---- own data ---- */
    if (p === '/api/results' && m === 'POST') return submitResult(body);
    if (p === '/api/results/migrate' && m === 'POST') return migrateResults(body);
    if (p === '/api/results' && m === 'GET') return listResults(query);
    if (seg[0] === 'api' && seg[1] === 'results' && seg[2] && m === 'GET') {
      return getResult(seg[2]);
    }

    if (p === '/api/stats/overview' && m === 'GET') return overview();
    if (p === '/api/stats/series' && m === 'GET') return series(query);
    if (p === '/api/stats/activity' && m === 'GET') return activity(query);
    if (p === '/api/challenge' && m === 'GET') return challenge();
    if (p === '/api/quiz' && m === 'POST') return saveQuiz(body);
    if (p === '/api/leaderboard' && m === 'GET') return leaderboard(query);

    /* ---- feedback (support chatbot widget) ---- */
    if (p === '/api/feedback' && m === 'POST') return createFeedback(body);
    if (p === '/api/feedback' && m === 'GET') return listFeedback();
    if (seg[0] === 'api' && seg[1] === 'feedback' && seg[2] && m === 'PATCH') {
      return patchFeedback(seg[2], body);
    }
    if (seg[0] === 'api' && seg[1] === 'feedback' && seg[2] && m === 'DELETE') {
      return deleteFeedback(seg[2]);
    }

    /* ---- admin ---- */
    if (seg[1] === 'admin') {
      if (p === '/api/admin/overview' && m === 'GET') return adminOverview();
      if (p === '/api/admin/users' && m === 'GET') return adminUsers(query);
      if (p === '/api/admin/results' && m === 'GET') return adminResults(query);
      if (p === '/api/admin/analytics' && m === 'GET') return adminAnalytics(query);
      if (p === '/api/admin/settings' && m === 'GET') return adminGetSettings();
      if (p === '/api/admin/settings' && m === 'PUT') return adminPutSettings(body);
      if (p === '/api/admin/profile' && m === 'GET') {
        const admin = await requireAdmin();
        return { admin: publicUser(admin.data, admin.user.uid) };
      }
      if (p === '/api/admin/profile' && m === 'POST') return adminProfile(body);

      if (seg[2] === 'users' && seg[3]) {
        const id = decodeURIComponent(seg[3]);
        if (seg[4] === 'results' && m === 'GET') return adminUserResults(id, query);
        if (!seg[4] && m === 'GET') return adminUserDetail(id);
        if (!seg[4] && m === 'PATCH') return adminPatchUser(id, body);
        if (!seg[4] && m === 'DELETE') return adminDeleteUser(id, query);
      }
    }

    fail(404, `Unknown endpoint: ${m} ${p}`);
    return null;
  }

  /* =======================================================
     SESSION
  ======================================================= */

  async function bootstrap() {
    init();
    const firebaseUser = await authReady();
    if (!firebaseUser) return null;

    let data = await loadUserDoc(firebaseUser.uid, { cache: false });
    if (!data) {
      const ensured = await ensureUserDoc(firebaseUser);
      data = ensured.data;
    }
    return publicUser(data, firebaseUser.uid);
  }

  function onAuthChange(callback) {
    init();
    return auth.onAuthStateChanged(callback);
  }

  return {
    init,
    request,
    bootstrap,
    onAuthChange,
    get auth() { return auth; },
    get db() { return db; },
    ready: () => ready
  };
})();
