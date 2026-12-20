'use strict';

/* =========================================================
   TYPEMASTER - SHARED FRONTEND CLIENT
   Used by every page: auth state, nav rendering, toasts,
   formatting helpers and the typed API wrapper.
========================================================= */

window.TM = (function () {

  const state = {
    user: null,
    ready: false,
    pending: null
  };

  /* -------------------------------------------------------
     BACKEND SELECTION
     Two interchangeable backends expose the identical
     /api contract:
       - Firebase (Auth + Firestore) when js/firebase-config.js
         has been filled in
       - the bundled Node + SQLite server otherwise
     The Firebase SDK is fetched on demand, so pages that never
     touch the API - and any site still running the local
     server - never pay for the ~500 KB download.
  ------------------------------------------------------- */

  function firebaseReady() {
    return Boolean(window.TM_FIREBASE_READY);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-tm-src="' + src + '"]');
      if (existing) {
        if (existing.dataset.tmLoaded === '1') {
          resolve();
          return;
        }
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('Failed to load ' + src)));
        return;
      }

      const el = document.createElement('script');
      el.src = src;
      el.async = false;
      el.setAttribute('data-tm-src', src);
      el.onload = () => {
        el.dataset.tmLoaded = '1';
        resolve();
      };
      el.onerror = () => reject(new Error('Failed to load ' + src));
      document.head.appendChild(el);
    });
  }

  let backendPromise = null;

  function ensureBackend() {
    if (!backendPromise) {
      backendPromise = (async () => {
        if (typeof window.TM_FIREBASE_CONFIG === 'undefined') {
          await loadScript('js/firebase-config.js');
        }
        if (!firebaseReady()) return null;

        await loadScript('js/vendor/firebase-app-compat.js');
        await loadScript('js/vendor/firebase-auth-compat.js');
        await loadScript('js/vendor/firebase-firestore-compat.js');
        await loadScript('js/fb.js');

        if (!window.TMB) throw new Error('The Firebase backend failed to initialise.');
        window.TMB.init();
        return window.TMB;
      })().catch((error) => {
        backendPromise = null;   /* allow a retry on the next call */
        throw error;
      });
    }
    return backendPromise;
  }

  /* Firestore errors carry a `code`, not an HTTP status - translate
     them so the page-level error handling (401 -> login, 403 ->
     message, 0 -> offline) keeps working on both backends. */
  function normaliseError(error) {
    if (error && typeof error.status === 'number') return error;

    const code = (error && error.code) || '';
    const mapped = new Error((error && error.message) || 'Request failed. Please try again.');

    if (code === 'permission-denied') {
      mapped.status = 403;
      mapped.message = 'You do not have permission to do that.';
    } else if (code === 'unauthenticated') {
      mapped.status = 401;
      mapped.message = 'You need to sign in to do that.';
    } else if (code === 'not-found') {
      mapped.status = 404;
      mapped.message = 'That record no longer exists.';
    } else if (code === 'unavailable' || code === 'network-request-failed') {
      mapped.status = 0;
      mapped.message = 'Cannot reach the server. Check your connection and try again.';
    } else {
      mapped.status = 400;
    }

    return mapped;
  }

  async function request(method, path, body) {
    let backend = null;
    try {
      backend = await ensureBackend();
    } catch (error) {
      throw normaliseError(error);
    }

    if (backend) {
      try {
        return await backend.request(method, path, body);
      } catch (error) {
        throw normaliseError(error);
      }
    }

    const options = {
      method,
      headers: { Accept: 'application/json' },
      credentials: 'same-origin'
    };

    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await fetch(path, options);
    } catch (_) {
      const error = new Error('Cannot reach the server. Check your connection and try again.');
      error.status = 0;
      throw error;
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch (_) {
      payload = null;
    }

    if (!response.ok) {
      const error = new Error((payload && payload.error) || `Request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }

    return payload;
  }

  /* -------------------------------------------------------
     GOOGLE SIGN-IN (Firebase only)
  ------------------------------------------------------- */

  async function googleSignIn() {
    let backend = null;
    try {
      backend = await ensureBackend();
    } catch (error) {
      throw normaliseError(error);
    }

    if (!backend) {
      const error = new Error(
        'Google sign-in needs a Firebase project. Finish the steps in SETUP-FIREBASE.md first.'
      );
      error.status = 503;
      throw error;
    }

    const payload = await backend.request('POST', '/api/auth/google', {});
    state.user = payload.user;
    state.ready = true;
    renderAuthArea();
    return payload;
  }

  const api = {
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body),
    patch: (path, body) => request('PATCH', path, body),
    put: (path, body) => request('PUT', path, body),
    del: (path) => request('DELETE', path),

    /* Support chatbot widget - the same endpoints exist on both
       backends (Node server and Firebase), so callers never have
       to know which one is active. */
    feedback: {
      create: (category, message) => request('POST', '/api/feedback', { category, message }),
      list: () => request('GET', '/api/feedback'),
      setStatus: (id, status) =>
        request('PATCH', '/api/feedback/' + encodeURIComponent(id), { status }),
      remove: (id) => request('DELETE', '/api/feedback/' + encodeURIComponent(id))
    }
  };

  /* -------------------------------------------------------
     SESSION
  ------------------------------------------------------- */

  function bootstrap() {
    if (state.ready) return Promise.resolve(state.user);
    if (state.pending) return state.pending;

    state.pending = (async () => {
      try {
        const backend = await ensureBackend();
        if (backend) {
          state.user = await backend.bootstrap();
        } else {
          const data = await request('GET', '/api/auth/me');
          state.user = data.user;
        }
      } catch (_) {
        state.user = null;
      } finally {
        state.ready = true;
        state.pending = null;
      }
      return state.user;
    })();

    return state.pending;
  }

  function setUser(user) {
    state.user = user;
    state.ready = true;
  }

  function isSignedIn() {
    return Boolean(state.user);
  }

  function isAdmin() {
    return Boolean(state.user && state.user.role === 'admin');
  }

  /* -------------------------------------------------------
     NAVIGATION
  ------------------------------------------------------- */

  function initials(name) {
    return String(name || '?')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join('');
  }

  function renderAuthArea() {
    const area = document.getElementById('authArea');
    if (!area) return;

    if (!state.ready) {
      area.innerHTML = '<span class="nav-skeleton" aria-hidden="true"></span>';
      return;
    }

    if (!state.user) {
      area.innerHTML = `
        <a class="nav-btn ghost" href="login.html">Sign In</a>
        <a class="nav-btn primary" href="signup.html">Create Account</a>`;
      return;
    }

    const user = state.user;
    const adminLink = user.role === 'admin'
      ? '<a class="nav-btn ghost" href="admin.html">Admin</a>'
      : '';

    area.innerHTML = `
      <a class="user-chip" href="progress.html" title="Open your dashboard">
        <span class="avatar">${escapeHTML(initials(user.name))}</span>
        <span class="user-chip-text">
          <strong>${escapeHTML(user.name)}</strong>
          <small>${user.xp || 0} XP</small>
        </span>
      </a>
      ${adminLink}
      <button class="nav-btn ghost" type="button" data-action="logout">Sign Out</button>`;

    const logout = area.querySelector('[data-action="logout"]');
    if (logout) {
      logout.addEventListener('click', async () => {
        logout.disabled = true;
        try {
          await api.post('/api/auth/logout');
        } catch (_) { /* session may already be gone */ }
        setUser(null);
        renderAuthArea();
        toast('Signed out.', 'ok');
        setTimeout(() => {
          if (/\/(progress|admin)\.html/.test(location.pathname)) location.href = 'index.html';
          else location.reload();
        }, 500);
      });
    }
  }

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  /* -------------------------------------------------------
     TOASTS
  ------------------------------------------------------- */

  let toastHost = null;

  function toast(message, type = 'info', duration = 3200) {
    if (!toastHost) {
      toastHost = document.createElement('div');
      toastHost.className = 'toast-host';
      toastHost.setAttribute('role', 'status');
      toastHost.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastHost);
    }

    const item = document.createElement('div');
    item.className = `toast toast-${type}`;
    item.innerHTML = `<span class="toast-dot"></span><span>${escapeHTML(message)}</span>`;
    toastHost.appendChild(item);

    requestAnimationFrame(() => item.classList.add('show'));

    setTimeout(() => {
      item.classList.remove('show');
      setTimeout(() => item.remove(), 320);
    }, duration);
  }

  /* -------------------------------------------------------
     FORMATTING
  ------------------------------------------------------- */

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function fmtClock(seconds) {
    const s = Math.max(0, Math.ceil(seconds));
    return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  }

  function fmtDate(iso, withTime = false) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    if (!withTime) return date;
    return `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtDuration(totalSeconds) {
    const s = Math.max(0, Math.round(totalSeconds || 0));
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor((s % 3600) / 60);
    if (hours > 0) return `${hours}h ${pad(minutes)}m`;
    if (minutes > 0) return `${minutes}m ${s % 60}s`;
    return `${s}s`;
  }

  function fmtNum(value, digits = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '0';
    return n.toLocaleString(undefined, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  }

  /* -------------------------------------------------------
     LOADING / EMPTY / ERROR STATES
  ------------------------------------------------------- */

  function setState(host, kind, message) {
    if (!host) return;
    const cls = ['state-block', `state-${kind}`].join(' ');
    host.innerHTML = `<div class="${cls}">${escapeHTML(message)}</div>`;
  }

  /* -------------------------------------------------------
     NAV TOGGLE + GLOBAL SHORTCUTS
  ------------------------------------------------------- */

  function initChrome() {
    initTheme();

    const toggle = document.getElementById('navToggle');
    const links = document.querySelector('.nav-links');
    if (!links) return;

    /* The menu may be laid out inline (desktop) or collapsed behind the
       hamburger (<= 1180px). `open` only changes anything below that
       breakpoint, but state is kept consistent either way so aria-expanded
       never lies about what is on screen. */
    const isOpen = () => links.classList.contains('open');

    const setMenu = (open) => {
      links.classList.toggle('open', open);
      if (toggle) {
        toggle.classList.toggle('active', open);
        toggle.setAttribute('aria-expanded', String(open));
      }
    };

    const closeMenu = () => setMenu(false);

    if (toggle && toggle.dataset.tmChrome !== '1') {
      toggle.dataset.tmChrome = '1';

      toggle.addEventListener('click', () => setMenu(!isOpen()));

      /* Close after choosing a destination. */
      links.querySelectorAll('a').forEach((link) => {
        link.addEventListener('click', closeMenu);
      });

      /* Escape closes the menu and returns focus to the trigger. */
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !isOpen()) return;
        closeMenu();
        toggle.focus();
      });

      /* Clicking anywhere outside the menu closes it. */
      document.addEventListener('click', (event) => {
        if (!isOpen()) return;
        const target = event.target;
        if (links.contains(target) || toggle.contains(target)) return;
        closeMenu();
      });

      /* Growing past the breakpoint drops the mobile-only state so the
         menu cannot come back "stuck open" on the next narrow resize. */
      const desktop = window.matchMedia('(min-width: 1181px)');
      const onBreakpoint = () => { if (desktop.matches) closeMenu(); };
      if (typeof desktop.addEventListener === 'function') desktop.addEventListener('change', onBreakpoint);
      else if (typeof desktop.addListener === 'function') desktop.addListener(onBreakpoint);
    }
  }

  /* -------------------------------------------------------
     THEME (dark HUD is the default; shared by every page)
  ------------------------------------------------------- */

  function applyTheme(theme) {
    const light = theme === 'light';
    document.body.classList.toggle('light', light);

    const btn = document.getElementById('themeBtn');
    if (btn) {
      btn.textContent = light ? '☀️' : '🌙';
      btn.setAttribute('aria-label', light ? 'Switch to dark HUD mode' : 'Switch to light mode');
      btn.setAttribute('title', light ? 'Switch to dark HUD mode' : 'Switch to light mode');
    }

    return light;
  }

  function initTheme() {
    let stored = 'dark';
    try {
      stored = localStorage.getItem('tm_theme') || 'dark';
    } catch (_) {
      stored = 'dark';
    }
    applyTheme(stored === 'light' ? 'light' : 'dark');

    const btn = document.getElementById('themeBtn');
    if (!btn || btn.dataset.tmWired === '1') return;

    btn.dataset.tmWired = '1';
    btn.addEventListener('click', () => {
      const next = document.body.classList.contains('light') ? 'dark' : 'light';
      try {
        localStorage.setItem('tm_theme', next);
      } catch (_) {
        /* storage blocked: theme still applies for this page view */
      }
      applyTheme(next);
      document.dispatchEvent(new CustomEvent('tm:theme', { detail: { theme: next } }));
    });
  }

  /* -------------------------------------------------------
     LEGACY LOCAL DATA -> DATABASE
  ------------------------------------------------------- */

  async function migrateLegacyIfNeeded(user) {
    if (!user) return null;

    let legacy = null;
    try {
      legacy = JSON.parse(localStorage.getItem('typemasterProgress') || 'null');
    } catch (_) {
      legacy = null;
    }

    const tests = legacy && Array.isArray(legacy.tests) ? legacy.tests : [];
    if (!tests.length) return null;

    try {
      const result = await api.post('/api/results/migrate', { tests });
      if (result.inserted > 0) {
        legacy.tests = [];
        localStorage.setItem('typemasterProgress', JSON.stringify(legacy));
        toast(result.message, 'ok', 4500);
      }
      return result;
    } catch (error) {
      console.warn('Legacy migration failed:', error.message);
      return null;
    }
  }

  /* -------------------------------------------------------
     OFFLINE RESULT QUEUE (synced once the user is signed in)
  ------------------------------------------------------- */

  async function syncPendingResults() {
    let queue = [];
    try {
      queue = JSON.parse(localStorage.getItem('tm_pending_results') || '[]');
    } catch (_) {
      queue = [];
    }
    if (!Array.isArray(queue) || !queue.length) return 0;

    const remaining = [];
    let synced = 0;

    for (const payload of queue) {
      try {
        await api.post('/api/results', payload);
        synced += 1;
      } catch (error) {
        if (error.status === 401) break;
        remaining.push(payload);
      }
    }

    try {
      localStorage.setItem('tm_pending_results', JSON.stringify(remaining.slice(-50)));
    } catch (_) { /* ignore */ }

    if (synced) toast(`${synced} queued result(s) synced to your account.`, 'ok', 4000);
    return synced;
  }

  /* -------------------------------------------------------
     CONFIGURATION GUARD
     On Firebase Hosting (or the hosting emulator) there is no
     Node server to fall back to, so an unconfigured project
     would silently degrade to guest-only mode. Say so loudly
     instead of letting it look like a bug.
  ------------------------------------------------------- */

  function warnIfUnconfigured() {
    if (firebaseReady()) return;

    const host = location.hostname;
    const onFirebaseHost =
      /\.web\.app$/.test(host) ||
      /\.firebaseapp\.com$/.test(host) ||
      location.port === '5000';

    if (!onFirebaseHost) return;

    try {
      if (sessionStorage.getItem('tm_fb_warned') === '1') return;
      sessionStorage.setItem('tm_fb_warned', '1');
    } catch (_) {
      /* storage blocked: still worth warning once per page view */
    }

    toast(
      'Firebase is not configured yet — follow SETUP-FIREBASE.md to enable cloud storage and Google sign-in.',
      'warn',
      9000
    );
  }

  /* -------------------------------------------------------
     BOOTSTRAP
  ------------------------------------------------------- */

  async function init() {
    initChrome();

    const user = await bootstrap();
    renderAuthArea();
    warnIfUnconfigured();

    if (user) {
      await migrateLegacyIfNeeded(user);
      await syncPendingResults();
    }

    document.dispatchEvent(new CustomEvent('tm:ready', { detail: { user } }));
    return user;
  }

  return {
    state,
    api,
    request,
    bootstrap,
    setUser,
    isSignedIn,
    isAdmin,
    firebaseReady,
    googleSignIn,
    renderAuthArea,
    toast,
    escapeHTML,
    initials,
    fmtClock,
    fmtDate,
    fmtDuration,
    fmtNum,
    setState,
    init
  };
})();
