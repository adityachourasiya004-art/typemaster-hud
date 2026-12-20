'use strict';

/* =========================================================
   TYPEMASTER - AUTH PAGES
   Handles login, signup, forgot-password and reset-password.
   Requires js/api.js (window.TM) to be loaded first.
   No inline scripts / handlers anywhere (CSP: script-src 'self').
========================================================= */

(function () {

  const TM = window.TM;

  /* ========================================================
     DOM HELPERS
  ======================================================== */

  function $(id) {
    return document.getElementById(id);
  }

  function show(element) {
    if (element) element.classList.remove('hidden');
  }

  function hide(element) {
    if (element) element.classList.add('hidden');
  }

  function showAlert(id, message) {
    const box = $(id);
    if (!box) return;
    box.textContent = message;
    show(box);
  }

  function hideAlert(id) {
    hide($(id));
  }

  /* Field errors: every input declares aria-describedby="<id>Error",
     so the error span id is always `${input.id}Error`. */
  function errorSpanFor(input) {
    return $(input.id + 'Error');
  }

  function setFieldError(input, message) {
    if (!input) return;
    input.classList.add('invalid');
    input.setAttribute('aria-invalid', 'true');
    const span = errorSpanFor(input);
    if (span) span.textContent = message;
  }

  function clearFieldError(input) {
    if (!input) return;
    input.classList.remove('invalid');
    input.removeAttribute('aria-invalid');
    const span = errorSpanFor(input);
    if (span) span.textContent = '';
  }

  /* ========================================================
     ERROR MAPPING
  ======================================================== */

  const STATUS_FALLBACK = {
    0: 'Cannot reach the server. Check your connection and try again.',
    400: 'Some of the details you entered are not valid. Please review the highlighted fields.',
    401: 'Incorrect email or password.',
    403: 'You do not have permission to do that.',
    409: 'An account with that email already exists.',
    429: 'Too many attempts. Please wait a few minutes and try again.'
  };

  function friendlyMessage(error) {
    const status = error && typeof error.status === 'number' ? error.status : null;
    const message = error && error.message ? String(error.message) : '';
    const generic = status !== null ? `Request failed (${status}).` : '';
    if (message && message !== generic) return message;
    if (status !== null && STATUS_FALLBACK[status]) return STATUS_FALLBACK[status];
    return STATUS_FALLBACK[0];
  }

  /* Async submit wrapper: disables the button, shows a busy label,
     routes errors into #formError and always restores the button.
     The handler may call hold() to keep the button busy (e.g. before
     a redirect) so the form cannot be submitted twice. */
  async function submitForm(button, busyLabel, handler) {
    const original = button.textContent;
    let keepBusy = false;

    button.disabled = true;
    button.textContent = busyLabel;
    hideAlert('formError');
    hideAlert('successAlert');

    try {
      await handler(() => { keepBusy = true; });
      return true;
    } catch (error) {
      showAlert('formError', friendlyMessage(error));
      return false;
    } finally {
      if (!keepBusy) {
        button.disabled = false;
        button.textContent = original;
      }
    }
  }

  /* ========================================================
     VALIDATION (mirrors server/auth.js)
  ======================================================== */

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function validateName(value) {
    const trimmed = String(value || '').trim();
    if (trimmed.length < 2) return 'Name must be at least 2 characters.';
    if (trimmed.length > 60) return 'Name must be 60 characters or fewer.';
    return '';
  }

  function validateEmailField(value) {
    const trimmed = String(value || '').trim();
    if (!trimmed) return 'Email is required.';
    if (trimmed.length > 254) return 'Email address is too long.';
    if (!EMAIL_RE.test(trimmed)) return 'Please enter a valid email address.';
    return '';
  }

  function validatePasswordField(value) {
    const password = String(value || '');
    if (password.length < 8) return 'Password must be at least 8 characters.';
    if (password.length > 200) return 'Password must be 200 characters or fewer.';
    if (!/[A-Za-z]/.test(password)) return 'Password must contain at least one letter.';
    if (!/[0-9]/.test(password)) return 'Password must contain at least one number.';
    return '';
  }

  function validateConfirmField(value, otherValue) {
    if (!value) return 'Please confirm your password.';
    if (value !== otherValue) return 'Passwords do not match.';
    return '';
  }

  /* Runs the validator declared with data-validate and paints the result. */
  function validateField(input) {
    if (!input) return false;

    const kind = input.dataset.validate;
    let message = '';

    if (kind === 'name') {
      message = validateName(input.value);
    } else if (kind === 'email') {
      message = validateEmailField(input.value);
    } else if (kind === 'password') {
      message = validatePasswordField(input.value);
    } else if (kind === 'confirm') {
      const other = document.getElementById(input.dataset.match || '');
      message = validateConfirmField(input.value, other ? other.value : '');
    } else if (kind === 'required') {
      if (!String(input.value || '').length) message = 'This field is required.';
    }

    if (message) {
      setFieldError(input, message);
      return false;
    }

    clearFieldError(input);
    return true;
  }

  /* Validate on blur, clear live while the user fixes the field. */
  function wireField(input) {
    if (!input) return;
    input.addEventListener('blur', () => validateField(input));
    input.addEventListener('input', () => {
      if (input.classList.contains('invalid')) validateField(input);
    });
  }

  function validateAll(form) {
    const inputs = Array.prototype.slice.call(form.querySelectorAll('input[data-validate]'));
    let ok = true;
    let firstInvalid = null;

    inputs.forEach((input) => {
      if (!validateField(input)) {
        ok = false;
        if (!firstInvalid) firstInvalid = input;
      }
    });

    /* A failure from a previous submit (wrong password, rate limit, ...)
       would otherwise keep sitting on screen while the user fixes the
       fields, pointing at something they are no longer doing. */
    if (!ok) hideAlert('formError');

    if (firstInvalid) firstInvalid.focus();
    return ok;
  }

  /* ========================================================
     PASSWORD STRENGTH METER
  ======================================================== */

  const STRENGTH_LABELS = ['very weak', 'weak', 'fair', 'good', 'strong'];

  function passwordScore(value) {
    const password = String(value || '');
    if (!password) return 0;

    let score = 0;
    if (password.length >= 8) score += 1;
    if (/[A-Za-z]/.test(password) && /[0-9]/.test(password)) score += 1;
    if (password.length >= 12) score += 1;
    if (/[^A-Za-z0-9]/.test(password) || (/[a-z]/.test(password) && /[A-Z]/.test(password))) score += 1;

    return Math.min(4, score);
  }

  function updateMeter(input, meterId, noteId) {
    const meter = $(meterId);
    const note = $(noteId);
    if (!meter) return;

    const score = passwordScore(input.value);
    meter.setAttribute('data-score', String(score));
    if (note) {
      note.textContent = input.value
        ? `Strength: ${STRENGTH_LABELS[score]}`
        : 'Use 8+ characters with at least one letter and one number.';
    }
  }

  function wireMeter(input, meterId, noteId) {
    if (!input) return;
    updateMeter(input, meterId, noteId);
    input.addEventListener('input', () => updateMeter(input, meterId, noteId));
  }

  /* ========================================================
     SHOW / HIDE PASSWORD TOGGLES
  ======================================================== */

  function wirePasswordToggles() {
    document.querySelectorAll('[data-pw-toggle]').forEach((button) => {
      const input = $(button.getAttribute('data-pw-toggle'));
      if (!input) return;

      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', 'Show password');

      button.addEventListener('click', () => {
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        button.textContent = showing ? 'Show' : 'Hide';
        button.setAttribute('aria-pressed', String(!showing));
        button.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
        input.focus();
      });
    });
  }

  /* ========================================================
     THEME
     Handled centrally by js/api.js (TM.init -> initTheme), which
     also owns the #themeBtn listener on every page.
  ======================================================== */

  /* ========================================================
     SAFE ?next= REDIRECT (no open redirects)
  ======================================================== */

  function safeNext() {
    const raw = new URLSearchParams(window.location.search).get('next');
    if (!raw) return 'progress.html';

    const value = String(raw).trim();

    /* Reject protocol-relative URLs ("//evil.com") and absolute URLs. */
    if (!value || value.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
      return 'progress.html';
    }
    /* Same-origin absolute path. */
    if (value.startsWith('/')) return value;
    /* Relative page inside the site. */
    if (!value.includes('..') && /^[A-Za-z0-9_\-./]+\.html([?#].*)?$/.test(value)) {
      return value;
    }
    return 'progress.html';
  }

  /* ========================================================
     ALREADY SIGNED IN NOTICE
  ======================================================== */

  function showAlreadySignedIn(user) {
    const box = $('alreadyAlert');
    if (!box) return;

    const name = user && user.name ? user.name : 'your account';
    box.innerHTML = `You are already signed in as <strong>${TM.escapeHTML(name)}</strong>. `
      + `<a class="link" href="progress.html">Open your dashboard</a>`
      + ` <span aria-hidden="true">·</span> `
      + `<a class="link" href="#" data-switch-account>Sign out and use another account</a>`;
    show(box);

    /* The form below stays usable, so give the signed-in visitor a real
       way to switch accounts instead of silently replacing the session. */
    const switcher = box.querySelector('[data-switch-account]');
    if (switcher) {
      switcher.addEventListener('click', async (event) => {
        event.preventDefault();
        switcher.textContent = 'Signing out…';
        switcher.setAttribute('aria-disabled', 'true');
        try {
          await TM.api.post('/api/auth/logout');
        } catch (_) {
          /* Session may already be gone server-side; a reload still
             returns the card to its signed-out state. */
        }
        location.reload();
      });
    }
  }

  /* ========================================================
     LOGIN PAGE
  ======================================================== */

  function initLogin() {
    const form = $('loginForm');
    const email = $('loginEmail');
    const password = $('loginPassword');
    const button = $('loginBtn');

    wireField(email);
    wireField(password);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!validateAll(form)) return;

      const next = safeNext();

      await submitForm(button, 'Signing in…', async (hold) => {
        const payload = await TM.api.post('/api/auth/login', {
          email: email.value.trim().toLowerCase(),
          password: password.value
        });

        TM.setUser(payload.user);
        TM.renderAuthArea();
        TM.toast(payload.message || 'Signed in.', 'ok');

        hold();
        button.textContent = 'Redirecting…';
        setTimeout(() => {
          window.location.href = next;
        }, 350);
      });
    });
  }

  /* ========================================================
     SIGNUP PAGE
  ======================================================== */

  function initSignup() {
    const form = $('signupForm');
    const name = $('signupName');
    const email = $('signupEmail');
    const password = $('signupPassword');
    const confirm = $('signupConfirm');
    const button = $('signupBtn');

    [name, email, password, confirm].forEach((input) => wireField(input));

    /* Re-check the confirmation whenever the password changes. */
    password.addEventListener('input', () => {
      if (confirm.classList.contains('invalid')) validateField(confirm);
    });

    wireMeter(password, 'signupMeter', 'signupMeterText');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!validateAll(form)) return;

      await submitForm(button, 'Creating account…', async (hold) => {
        const payload = await TM.api.post('/api/auth/signup', {
          name: name.value.trim(),
          email: email.value.trim().toLowerCase(),
          password: password.value
        });

        TM.setUser(payload.user);
        TM.renderAuthArea();
        TM.toast(payload.message || 'Account created successfully.', 'ok');

        hold();
        button.textContent = 'Redirecting…';
        setTimeout(() => {
          window.location.href = 'progress.html';
        }, 500);
      });
    });
  }

  /* ========================================================
     FORGOT PASSWORD PAGE
  ======================================================== */

  function initForgot() {
    const form = $('forgotForm');
    const email = $('forgotEmail');
    const button = $('forgotBtn');

    wireField(email);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!validateAll(form)) return;

      await submitForm(button, 'Generating…', async () => {
        const payload = await TM.api.post('/api/auth/forgot', {
          email: email.value.trim().toLowerCase()
        });

        /* The server answer is identical whether or not the account exists. */
        const message = (payload && payload.message)
          || 'If an account exists for that email, a password reset link has been generated.';
        showAlert('successAlert', message);
        TM.toast('Reset link requested.', 'ok');

        hideAlert('devAlert');
        if (payload && payload.devLink) {
          const devLink = $('devLink');
          if (devLink) devLink.setAttribute('href', payload.devLink);
          show($('devAlert'));
        }
      });
    });
  }

  /* ========================================================
     RESET PASSWORD PAGE
  ======================================================== */

  function initReset() {
    const form = $('resetForm');
    const password = $('resetPassword');
    const confirm = $('resetConfirm');
    const button = $('resetBtn');

    const params = new URLSearchParams(window.location.search);
    /* `token` is the local server's link format; `oobCode` is what
       Firebase appends to its password-reset action URL. */
    const token = (params.get('token') || params.get('oobCode') || '').trim();

    if (!token) {
      /* Broken / missing token: explain instead of showing a dead form. */
      show($('tokenAlert'));
      hide(form);
      return;
    }

    wireField(password);
    wireField(confirm);

    password.addEventListener('input', () => {
      if (confirm.classList.contains('invalid')) validateField(confirm);
    });

    wireMeter(password, 'resetMeter', 'resetMeterText');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!validateAll(form)) return;

      await submitForm(button, 'Updating…', async (hold) => {
        const payload = await TM.api.post('/api/auth/reset', {
          token,
          password: password.value
        });

        showAlert('successAlert',
          payload && payload.message
            ? payload.message
            : 'Password updated. You can now sign in with your new password.');
        TM.toast('Password updated.', 'ok');

        hold();
        button.textContent = 'Redirecting to sign in…';
        setTimeout(() => {
          window.location.href = 'login.html';
        }, 1500);
      });
    });
  }

  /* ========================================================
     GOOGLE SIGN-IN
     The button ships hidden and is only revealed once a
     Firebase project has been configured (js/firebase-config.js),
     so the local-server build never shows a dead control.
  ======================================================== */

  function wireGoogleButton(buttonId, dividerId, mode) {
    const button = $(buttonId);
    if (!button) return;

    let configured = false;
    try {
      configured = Boolean(window.TM && TM.firebaseReady());
    } catch (_) {
      configured = false;
    }
    if (!configured) return;

    const divider = $(dividerId);
    show(button);
    show(divider);

    const label = button.querySelector('span');
    const restingLabel = label ? label.textContent : '';

    button.addEventListener('click', async () => {
      if (button.disabled) return;

      button.disabled = true;
      if (label) label.textContent = 'Opening Google…';
      hideAlert('formError');

      try {
        const payload = await TM.googleSignIn();
        TM.toast(payload.message || 'Signed in with Google.', 'ok');
        if (label) label.textContent = 'Redirecting…';

        const target = mode === 'signup' ? 'progress.html' : safeNext();
        setTimeout(() => {
          window.location.href = target;
        }, 350);
      } catch (error) {
        showAlert('formError', friendlyMessage(error));
        button.disabled = false;
        if (label) label.textContent = restingLabel;
      }
    });
  }

  /* ========================================================
     BOOT
  ======================================================== */

  function route() {
    if ($('loginForm')) initLogin();
    else if ($('signupForm')) initSignup();
    else if ($('forgotForm')) initForgot();
    else if ($('resetForm')) initReset();
  }

  async function boot() {
    wirePasswordToggles();

    /* Wire the forms first so a slow /api/auth/me cannot block submission. */
    route();

    let user = null;
    try {
      user = await TM.init();
    } catch (_) {
      user = TM.state.user;
    }

    if (user && ($('loginForm') || $('signupForm'))) {
      showAlreadySignedIn(user);
      return;
    }

    /* TM.init() has loaded js/firebase-config.js by now, so
       firebaseReady() is an accurate answer. */
    if ($('googleLoginBtn')) wireGoogleButton('googleLoginBtn', 'loginDivider', 'login');
    if ($('googleSignupBtn')) wireGoogleButton('googleSignupBtn', 'signupDivider', 'signup');
  }

  boot();

})();
