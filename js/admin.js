'use strict';

/* =========================================================
   TYPEMASTER - ADMIN COMMAND CONSOLE
   Requires js/api.js (window.TM) and js/charts.js (window.Charts).
   Every data region shows loading / empty / error states and
   every API failure is caught before it can break the page.
   ========================================================= */

(function () {

  /* ---------------------------------------------------------
     THEME
     Handled centrally by js/api.js (TM.init -> initTheme).
  --------------------------------------------------------- */

  /* ---------------------------------------------------------
     SMALL HELPERS
  --------------------------------------------------------- */

  const $ = (id) => document.getElementById(id);

  const esc = (value) => TM.escapeHTML(value === null || value === undefined ? '' : value);
  const num = (value, digits = 0) => TM.fmtNum(value, digits);
  const date = (iso, withTime) => TM.fmtDate(iso, withTime);
  const duration = (seconds) => TM.fmtDuration(seconds);

  function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = String(text);
  }

  function emptyState(host, message) {
    if (!host) return;
    host.innerHTML = `<div class="state-block">${esc(message)}</div>`;
  }

  function alertBox(kind, message) {
    return `<div class="alert alert-${kind}">${esc(message)}</div>`;
  }

  function isAuthError(error) {
    return Boolean(error) && error.status === 401;
  }

  function isForbidden(error) {
    return Boolean(error) && error.status === 403;
  }

  function redirectToLogin() {
    window.location.replace('login.html?next=admin.html');
  }

  function errorMessage(error, fallback) {
    return (error && error.message) || fallback;
  }

  /* ---------------------------------------------------------
     RENDER HELPERS (pills, pagination, tables)
  --------------------------------------------------------- */

  function rolePill(role) {
    return role === 'admin'
      ? '<span class="pill pill-cyan">Admin</span>'
      : '<span class="pill">User</span>';
  }

  function statusPill(status) {
    return status === 'active'
      ? '<span class="pill pill-green">Active</span>'
      : '<span class="pill pill-red">Suspended</span>';
  }

  const DIFF_PILL = { easy: 'pill-green', medium: 'pill-warn', hard: 'pill-red' };

  function difficultyPill(difficulty) {
    const key = String(difficulty || '').toLowerCase();
    return `<span class="pill ${DIFF_PILL[key] || ''}">${esc(difficulty || '—')}</span>`;
  }

  function paginationHTML(page, pages, total, limit) {
    const safePages = Math.max(1, Number(pages) || 1);
    const safePage = Math.min(Math.max(1, Number(page) || 1), safePages);
    const from = total > 0 ? (safePage - 1) * limit + 1 : 0;
    const to = Math.min(safePage * limit, total);

    return `
      <div class="pagination">
        <span>Showing ${num(from)}–${num(to)} of ${num(total)} · Page ${safePage} / ${safePages}</span>
        <div class="pages">
          <button type="button" class="mini-btn" data-page="prev" ${safePage <= 1 ? 'disabled' : ''}>Prev</button>
          <button type="button" class="mini-btn" data-page="next" ${safePage >= safePages ? 'disabled' : ''}>Next</button>
        </div>
      </div>`;
  }

  /* ---------------------------------------------------------
     SECTION MACHINERY (lazy load + loading/error wrappers)
  --------------------------------------------------------- */

  const loaded = {};
  const loaders = {};
  const afterShow = {};
  let activeSection = 'overview';

  async function runSection(name, loader) {
    const state = $(name + 'State');
    const content = $(name + 'Content');

    if (state) TM.setState(state, 'loading', 'Loading data…');
    if (content) content.classList.add('hidden');

    try {
      await loader();
    } catch (error) {
      if (isAuthError(error)) {
        redirectToLogin();
        return false;
      }
      if (state) TM.setState(state, 'error', errorMessage(error, 'Failed to load this section.'));
      return false;
    }

    if (state) state.innerHTML = '';
    if (content) content.classList.remove('hidden');
    if (afterShow[name]) afterShow[name]();
    return true;
  }

  async function loadSection(name) {
    const loader = loaders[name];
    if (!loader) return false;
    const ok = await runSection(name, loader);
    if (ok) loaded[name] = true;
    return ok;
  }

  function activateSection(name) {
    activeSection = name;

    document.querySelectorAll('.admin-nav-item[data-section]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.section === name);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === 'section-' + name);
    });

    if (loaded[name]) {
      if (afterShow[name]) afterShow[name]();
    } else {
      loadSection(name);
    }
  }

  /* =========================================================
     OVERVIEW
  ========================================================= */

  let overviewData = null; /* { ov, an } */

  function renderOverview(ov) {
    setText('kpiTotalUsers', num(ov.totalUsers));
    setText('kpiTotalTests', num(ov.totalTests));
    setText('kpiActiveUsers', num(ov.activeUsers));
    setText('kpiAvgWpm', num(ov.averageWpm, 1));
    setText('kpiAvgAcc', num(ov.averageAccuracy, 1) + '%');
    setText('kpiTestsToday', num(ov.testsToday));
    setText('kpiTestsTodaySub', 'Avg WPM today: ' + num(ov.testsTodayAverageWpm, 1));
    setText('kpiNewUsers', num(ov.newRegistrations7d));
    setText('kpiNewUsersSub', 'Last 30 days: ' + num(ov.newRegistrations30d));
    setText('kpiSuspended', num(ov.suspendedUsers));

    /* Recent registrations */
    const recentHost = $('recentUsersHost');
    const recent = ov.recentUsers || [];
    if (!recent.length) {
      emptyState(recentHost, 'No registrations yet.');
    } else {
      const rows = recent.map((u) => `
        <tr>
          <td class="cell-strong">${esc(u.name)}</td>
          <td class="cell-muted">${esc(u.email)}</td>
          <td>${rolePill(u.role)}</td>
          <td>${statusPill(u.status)}</td>
          <td class="cell-muted">${esc(date(u.created_at))}</td>
        </tr>`).join('');

      recentHost.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Joined</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    }

    /* Top performers */
    const topHost = $('topPerformersHost');
    const top = ov.topPerformers || [];
    if (!top.length) {
      emptyState(topHost, 'No test activity recorded yet.');
    } else {
      const colors = ['var(--cyan)', 'var(--green)', 'var(--blue)', '#ffb020', 'var(--danger)'];
      const items = top.map((p, index) => `
        <div>
          <i style="background:${colors[index % colors.length]}"></i>
          <span>${esc(p.name)}</span>
          <strong>${num(p.best_wpm)} WPM · ${num(p.total_tests)} tests</strong>
        </div>`).join('');
      topHost.innerHTML = `<div class="legend-list">${items}</div>`;
    }
  }

  function drawOverviewChart() {
    const host = $('overviewChart');
    if (!host || !overviewData) return;

    if (!overviewData.an) {
      TM.setState(host, 'error', 'Test volume chart unavailable — use Refresh to retry.');
      return;
    }

    const daily = overviewData.an.daily || [];
    Charts.bars(host, {
      items: daily.map((d) => ({ label: d.date, value: d.tests })),
      emptyMessage: 'No tests were recorded in the last 30 days.'
    });
  }

  loaders.overview = async function () {
    const ov = await TM.api.get('/api/admin/overview');
    overviewData = overviewData || { ov: null, an: null };
    overviewData.ov = ov;
    renderOverview(ov);

    try {
      overviewData.an = await TM.api.get('/api/admin/analytics?range=30');
    } catch (error) {
      if (isAuthError(error)) throw error;
      overviewData.an = null;
    }
  };

  afterShow.overview = drawOverviewChart;

  /* =========================================================
     USERS
  ========================================================= */

  const usersState = { page: 1, pages: 1, q: '', status: '', role: '' };

  function renderUsers(data) {
    const host = $('usersHost');
    if (!host) return;
    usersState.pages = Math.max(1, Number(data.pages) || 1);

    const items = data.items || [];

    if (!items.length) {
      const message = Number(data.total) > 0
        ? 'No records on this page — go back a page or change the filters.'
        : 'No users match the current filters.';
      emptyState(host, message);
      if (Number(data.total) > 0) {
        host.insertAdjacentHTML('beforeend', paginationHTML(data.page, data.pages, data.total, data.limit));
      }
      return;
    }

    const rows = items.map((u) => `
      <tr>
        <td class="cell-strong">${esc(u.name)}</td>
        <td class="cell-muted">${esc(u.email)}</td>
        <td>${rolePill(u.role)}</td>
        <td>${statusPill(u.status)}</td>
        <td class="num">${num(u.totalTests)}</td>
        <td class="num">${num(u.bestWpm)}</td>
        <td class="num">${num(u.averageWpm, 1)}</td>
        <td class="num">${num(u.averageAccuracy, 1)}%</td>
        <td class="cell-muted">${esc(date(u.createdAt))}</td>
        <td>
          <div class="row-actions">
            <button type="button" class="mini-btn" data-action="view" data-id="${u.id}">View</button>
            <button type="button" class="mini-btn ${u.status === 'active' ? 'danger' : ''}"
              data-action="toggle" data-id="${u.id}" data-status="${esc(u.status)}">
              ${u.status === 'active' ? 'Suspend' : 'Activate'}
            </button>
            <button type="button" class="mini-btn danger"
              data-action="delete" data-id="${u.id}" data-email="${esc(u.email)}">Delete</button>
          </div>
        </td>
      </tr>`).join('');

    host.innerHTML = `
      <div class="table-wrap table-mid">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Status</th>
              <th class="num">Tests</th>
              <th class="num">Best WPM</th>
              <th class="num">Avg WPM</th>
              <th class="num">Avg Acc</th>
              <th>Joined</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${paginationHTML(data.page, data.pages, data.total, data.limit)}`;
  }

  loaders.users = async function () {
    const params = new URLSearchParams();
    params.set('page', String(usersState.page));
    params.set('limit', '20');
    if (usersState.q) params.set('q', usersState.q);
    if (usersState.status) params.set('status', usersState.status);
    if (usersState.role) params.set('role', usersState.role);

    const data = await TM.api.get('/api/admin/users?' + params.toString());
    renderUsers(data);
  };

  /* ---- user row actions ---- */

  async function toggleUserStatus(button) {
    const id = button.dataset.id;
    const next = button.dataset.status === 'active' ? 'suspended' : 'active';
    button.disabled = true;

    try {
      const data = await TM.api.patch('/api/admin/users/' + encodeURIComponent(id), { status: next });
      TM.toast(data.message || 'User status updated.', 'ok');
      await loadSection('users');
    } catch (error) {
      button.disabled = false;
      if (isAuthError(error)) {
        redirectToLogin();
        return;
      }
      /* The server blocks self-suspension — surface its message. */
      TM.toast(errorMessage(error, 'Could not update this user.'), 'error');
    }
  }

  /* ---- user profile modal ---- */

  let modalUserId = null;

  function openUserModal(id) {
    modalUserId = id;
    const body = $('userModalBody');
    setText('userModalSub', 'Loading profile…');
    TM.setState(body, 'loading', 'Loading user profile…');
    $('userModal').classList.remove('hidden');
    loadUserModalData();
  }

  async function loadUserModalData() {
    const body = $('userModalBody');
    try {
      const [profile, results] = await Promise.all([
        TM.api.get('/api/admin/users/' + encodeURIComponent(modalUserId)),
        TM.api.get('/api/admin/users/' + encodeURIComponent(modalUserId) + '/results?limit=10')
      ]);
      renderUserModal(profile, results);
    } catch (error) {
      if (isAuthError(error)) {
        redirectToLogin();
        return;
      }
      TM.setState(body, 'error', errorMessage(error, 'Could not load this profile.'));
    }
  }

  function renderUserModal(profile, results) {
    const body = $('userModalBody');
    const u = profile.user;
    const stats = u.stats || {};
    const diff = profile.byDifficulty || {};
    const recent = (results && results.items) || [];

    setText('userModalSub', `${u.email} · ID ${u.id}`);

    const diffRows = ['easy', 'medium', 'hard'].map((level) => {
      const entry = diff[level] || { tests: 0, averageWpm: 0 };
      const color = level === 'easy' ? 'var(--green)' : level === 'medium' ? '#ffb020' : 'var(--danger)';
      const label = level.charAt(0).toUpperCase() + level.slice(1);
      return `<div><i style="background:${color}"></i><span>${label}</span>
        <strong>${num(entry.tests)} tests · ${num(entry.averageWpm, 1)} wpm</strong></div>`;
    }).join('');

    let recentBlock;
    if (!recent.length) {
      recentBlock = '<p class="cell-muted">No test results recorded yet.</p>';
    } else {
      const rows = recent.map((r) => `
        <tr>
          <td class="cell-muted">${esc(date(r.created_at, true))}</td>
          <td class="num cell-strong">${num(r.wpm)}</td>
          <td class="num">${num(r.accuracy, 1)}%</td>
          <td>${difficultyPill(r.difficulty)}</td>
          <td class="num cell-muted">${esc(duration(r.duration))}</td>
        </tr>`).join('');

      recentBlock = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th class="num">WPM</th>
                <th class="num">Accuracy</th>
                <th>Difficulty</th>
                <th class="num">Duration</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    }

    const isSelf = Boolean(profile.isSelf);

    body.innerHTML = `
      <div class="admin-modal-head">
        <div>
          <h3>${esc(u.name)}</h3>
          <p class="cell-muted">${esc(u.email)}</p>
        </div>
        <div class="row-actions">${rolePill(u.role)}${statusPill(u.status)}</div>
      </div>

      <p class="stat-sub">Joined ${esc(date(u.createdAt))} · Last activity ${esc(date(u.lastActivity, true))} · Streak ${num(profile.streak)} day(s)</p>

      <div class="result-grid">
        <div><span>XP</span><strong>${num(u.xp)}</strong></div>
        <div><span>Tests</span><strong>${num(stats.totalTests)}</strong></div>
        <div><span>Best WPM</span><strong>${num(stats.bestWpm)}</strong></div>
        <div><span>Avg WPM</span><strong>${num(stats.averageWpm, 1)}</strong></div>
        <div><span>Avg Acc</span><strong>${num(stats.averageAccuracy, 1)}%</strong></div>
        <div><span>Practice</span><strong>${esc(duration(stats.totalPracticeSeconds))}</strong></div>
        <div><span>Streak</span><strong>${num(profile.streak)}d</strong></div>
        <div><span>Role</span><strong>${u.role === 'admin' ? 'Admin' : 'User'}</strong></div>
      </div>

      <span class="eyebrow">DIFFICULTY BREAKDOWN</span>
      <div class="legend-list">${diffRows}</div>

      <span class="eyebrow">LAST 10 RESULTS</span>
      ${recentBlock}

      <span class="eyebrow">EDIT ACCESS</span>
      ${isSelf ? '<div class="alert alert-info">This is your own account — the server blocks self-suspension and self-removal.</div>' : ''}
      <div class="form-field">
        <label>Status</label>
        <select data-field="status">
          <option value="active"${u.status === 'active' ? ' selected' : ''}>Active</option>
          <option value="suspended"${u.status === 'suspended' ? ' selected' : ''}>Suspended</option>
        </select>
      </div>
      <div class="form-field">
        <label>Role</label>
        <select data-field="role">
          <option value="user"${u.role === 'user' ? ' selected' : ''}>User</option>
          <option value="admin"${u.role === 'admin' ? ' selected' : ''}>Admin</option>
        </select>
      </div>
      <div data-slot="editMsg"></div>
      <button type="button" class="primary-btn" data-action="save-edit">Save changes</button>
    `;
  }

  /* ---- delete confirmation modal ---- */

  let pendingDelete = null;

  function openConfirmModal(button) {
    pendingDelete = { id: button.dataset.id, email: button.dataset.email || '' };

    setText('confirmTitle', 'Delete ' + pendingDelete.email);
    setText(
      'confirmDesc',
      'This permanently removes the account "' + pendingDelete.email +
      '" together with every test record it owns. Type the exact email address below to unlock the delete button.'
    );

    const label = $('confirmEmailLabel');
    if (label) label.textContent = 'Type the exact account email to confirm';
    $('confirmEmailInput').placeholder = 'user@example.com';

    $('confirmMsg').innerHTML = '';
    $('confirmEmailInput').value = '';
    $('confirmDeleteBtn').disabled = true;
    $('confirmModal').classList.remove('hidden');
    $('confirmEmailInput').focus();
  }

  /* =========================================================
     TEST RECORDS
  ========================================================= */

  const testsState = { page: 1, pages: 1, q: '', difficulty: '', from: '', to: '', data: null };

  function renderTests(data) {
    const host = $('testsHost');
    if (!host) return;
    testsState.pages = Math.max(1, Number(data.pages) || 1);

    const items = data.items || [];

    if (!items.length) {
      const message = Number(data.total) > 0
        ? 'No records on this page — go back a page or change the filters.'
        : 'No test records match the current filters.';
      emptyState(host, message);
      if (Number(data.total) > 0) {
        host.insertAdjacentHTML('beforeend', paginationHTML(data.page, data.pages, data.total, data.limit));
      }
      return;
    }

    const rows = items.map((r) => `
      <tr>
        <td class="cell-muted">${esc(date(r.createdAt, true))}</td>
        <td>
          <span class="cell-strong">${esc(r.userName)}</span><br>
          <small class="cell-muted">${esc(r.userEmail)}</small>
        </td>
        <td class="num cell-strong">${num(r.wpm)}</td>
        <td class="num">${num(r.cpm)}</td>
        <td class="num">${num(r.accuracy, 1)}%</td>
        <td class="num">${num(r.correctCharacters)}</td>
        <td class="num">${num(r.mistakes)}</td>
        <td class="num">${num(r.backspaces)}</td>
        <td class="num cell-muted">${esc(duration(r.duration))}</td>
        <td>${difficultyPill(r.difficulty)}</td>
        <td class="cell-muted">${esc(r.category || '—')}</td>
        <td class="cell-muted">${esc(r.source || '—')}</td>
        <td>
          <div class="row-actions">
            <button type="button" class="mini-btn" data-action="view-test" data-id="${r.id}">View</button>
          </div>
        </td>
      </tr>`).join('');

    host.innerHTML = `
      <div class="table-wrap table-wide">
        <table>
          <thead>
            <tr>
              <th>Date / time</th>
              <th>User</th>
              <th class="num">WPM</th>
              <th class="num">CPM</th>
              <th class="num">Accuracy</th>
              <th class="num">Correct</th>
              <th class="num">Errors</th>
              <th class="num">Backspaces</th>
              <th class="num">Duration</th>
              <th>Difficulty</th>
              <th>Category</th>
              <th>Source</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${paginationHTML(data.page, data.pages, data.total, data.limit)}`;
  }

  loaders.tests = async function () {
    const params = new URLSearchParams();
    params.set('page', String(testsState.page));
    params.set('limit', '25');
    if (testsState.q) params.set('q', testsState.q);
    if (testsState.difficulty) params.set('difficulty', testsState.difficulty);
    if (testsState.from) params.set('from', testsState.from);
    if (testsState.to) params.set('to', testsState.to + 'T23:59:59');

    const data = await TM.api.get('/api/admin/results?' + params.toString());
    testsState.data = data;
    renderTests(data);
  };

  function openTestModal(id) {
    const data = testsState.data;
    const record = data && (data.items || []).find((item) => String(item.id) === String(id));

    if (!record) {
      TM.toast('That record is not on the loaded page.', 'error');
      return;
    }

    setText('testModalSub', `Result #${record.id} · user ${record.userId}`);

    $('testModalBody').innerHTML = `
      <div class="admin-modal-head">
        <div>
          <h3>${esc(record.userName)}</h3>
          <p class="cell-muted">${esc(record.userEmail)}</p>
        </div>
        ${difficultyPill(record.difficulty)}
      </div>

      <div class="result-grid">
        <div><span>WPM</span><strong>${num(record.wpm)}</strong></div>
        <div><span>CPM</span><strong>${num(record.cpm)}</strong></div>
        <div><span>Accuracy</span><strong>${num(record.accuracy, 1)}%</strong></div>
        <div><span>Duration</span><strong>${esc(duration(record.duration))}</strong></div>
        <div><span>Correct</span><strong>${num(record.correctCharacters)}</strong></div>
        <div><span>Incorrect</span><strong>${num(record.incorrectCharacters)}</strong></div>
        <div><span>Errors</span><strong>${num(record.mistakes)}</strong></div>
        <div><span>Backspaces</span><strong>${num(record.backspaces)}</strong></div>
      </div>

      <span class="eyebrow">RECORD META</span>
      <div class="legend-list">
        <div><i style="background:var(--cyan)"></i><span>Recorded</span><strong>${esc(date(record.createdAt, true))}</strong></div>
        <div><i style="background:var(--green)"></i><span>Category</span><strong>${esc(record.category || '—')}</strong></div>
        <div><i style="background:var(--blue)"></i><span>Source</span><strong>${esc(record.source || '—')}</strong></div>
        <div><i style="background:#ffb020"></i><span>Result ID</span><strong>${record.id}</strong></div>
      </div>`;

    $('testModal').classList.remove('hidden');
  }

  /* =========================================================
     ANALYTICS
  ========================================================= */

  let analyticsRange = 30;
  let analyticsData = null;

  loaders.analytics = async function () {
    const data = await TM.api.get('/api/admin/analytics?range=' + analyticsRange);
    analyticsData = data;
  };

  function drawAnalytics() {
    const d = analyticsData;
    if (!d) return;

    const daily = d.daily || [];
    const wpmBuckets = d.wpmBuckets || [];
    const accBuckets = d.accuracyBuckets || [];
    const difficulty = d.difficulty || [];
    const topUsers = d.topUsers || [];
    const registrations = d.registrations || [];

    const totalTests = wpmBuckets.reduce((sum, b) => sum + Number(b.count || 0), 0);
    const totalDifficulty = difficulty.reduce((sum, x) => sum + Number(x.count || 0), 0);

    Charts.bars($('chartTestsDay'), {
      items: daily.map((r) => ({ label: r.date, value: r.tests })),
      emptyMessage: 'No tests were recorded in this range.'
    });

    Charts.donut($('chartWpmDist'), {
      items: wpmBuckets.map((b) => ({ label: b.bucket + ' WPM', value: b.count })),
      centerValue: num(totalTests),
      centerLabel: 'Tests',
      emptyMessage: 'No tests were recorded in this range.'
    });

    Charts.hbar($('chartAccDist'), {
      items: accBuckets.map((b) => ({ label: TM.escapeHTML(b.bucket), value: b.count, display: num(b.count) })),
      emptyMessage: 'No accuracy data in this range.'
    });

    Charts.donut($('chartDifficulty'), {
      items: difficulty.map((x) => {
        const level = String(x.difficulty || 'unknown');
        return {
          label: level.charAt(0).toUpperCase() + level.slice(1),
          value: x.count
        };
      }),
      centerValue: num(totalDifficulty),
      centerLabel: 'Tests',
      emptyMessage: 'No difficulty data in this range.'
    });

    Charts.hbar($('chartTopUsers'), {
      items: topUsers.map((u) => ({
        label: TM.escapeHTML(u.name),
        value: u.tests,
        display: `${num(u.tests)} tests · ${num(u.wpm, 1)} wpm`
      })),
      emptyMessage: 'No user activity in this range.'
    });

    Charts.bars($('chartRegs'), {
      items: registrations.map((r) => ({ label: r.date, value: r.count })),
      color: Charts.palette().green,
      emptyMessage: 'No new registrations in this range.'
    });
  }

  afterShow.analytics = drawAnalytics;

  /* =========================================================
     FEEDBACK (filed through the support chatbot widget)
     TM.api.feedback.list() / setStatus() / remove() - the same
     three calls the widget itself uses, so both ends stay on
     one contract.
  ========================================================= */

  const FB_CATEGORY_PILL = {
    bug: 'pill-red',
    idea: 'pill-cyan',
    compliment: 'pill-green',
    other: ''
  };

  function feedbackCategoryPill(category) {
    const key = String(category || '').toLowerCase();
    return `<span class="pill ${FB_CATEGORY_PILL[key] || ''}">${esc(category || 'other')}</span>`;
  }

  function feedbackStatusPill(status) {
    return status === 'handled'
      ? '<span class="pill pill-green">Handled</span>'
      : '<span class="pill pill-warn">New</span>';
  }

  function updateFeedbackBadge(count) {
    const badge = $('feedbackNewBadge');
    if (!badge) return;
    const total = Number(count) || 0;
    badge.textContent = String(total);
    badge.classList.toggle('hidden', total <= 0);
  }

  function countNewFeedback(items) {
    return (items || []).filter((item) => item && item.status === 'new').length;
  }

  function renderFeedback(data) {
    const host = $('feedbackHost');
    if (!host) return;

    const items = data.items || [];
    updateFeedbackBadge(countNewFeedback(items));

    if (!items.length) {
      emptyState(host, 'No feedback has been filed yet.');
      return;
    }

    const rows = items.map((f) => {
      const from = f.user
        ? `<span class="cell-strong">${esc(f.user.name || 'Unnamed user')}</span><br>` +
          `<small class="cell-muted">${esc(f.user.email || '')}</small>`
        : '<span class="cell-muted">Guest</span>';

      const toggle = f.status === 'new'
        ? `<button type="button" class="mini-btn" data-action="fb-handled" data-id="${f.id}">Mark handled</button>`
        : `<button type="button" class="mini-btn" data-action="fb-reopen" data-id="${f.id}">Reopen</button>`;

      return `
        <tr>
          <td class="cell-muted">${esc(date(f.createdAt, true))}</td>
          <td>${from}</td>
          <td>${feedbackCategoryPill(f.category)}</td>
          <td><span style="white-space:pre-wrap;word-break:break-word;">${esc(f.message)}</span></td>
          <td>${feedbackStatusPill(f.status)}</td>
          <td>
            <div class="row-actions">
              ${toggle}
              <button type="button" class="mini-btn danger" data-action="fb-delete" data-id="${f.id}">Delete</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    host.innerHTML = `
      <div class="table-wrap table-wide">
        <table>
          <thead>
            <tr>
              <th>Received</th>
              <th>From</th>
              <th>Category</th>
              <th>Message</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  loaders.feedback = async function () {
    const data = await TM.api.feedback.list();
    renderFeedback(data);
  };

  /* ---- feedback row actions ---- */

  async function setFeedbackStatus(button, status) {
    const id = button.dataset.id;
    button.disabled = true;

    try {
      const data = await TM.api.feedback.setStatus(id, status);
      TM.toast(data.message || 'Feedback updated.', 'ok');
      await loadSection('feedback');
    } catch (error) {
      button.disabled = false;
      if (isAuthError(error)) {
        redirectToLogin();
        return;
      }
      TM.toast(errorMessage(error, 'Could not update this feedback.'), 'error');
    }
  }

  function openFeedbackConfirm(button) {
    pendingDelete = { id: button.dataset.id, kind: 'feedback', confirmWord: 'delete' };

    setText('confirmTitle', 'Delete feedback #' + pendingDelete.id);
    setText(
      'confirmDesc',
      'This permanently removes feedback message #' + pendingDelete.id +
      ' from the admin console. This cannot be undone. Type DELETE below to unlock the delete button.'
    );

    const label = $('confirmEmailLabel');
    if (label) label.textContent = 'Type DELETE to confirm';
    $('confirmEmailInput').placeholder = 'DELETE';

    $('confirmMsg').innerHTML = '';
    $('confirmEmailInput').value = '';
    $('confirmDeleteBtn').disabled = true;
    $('confirmModal').classList.remove('hidden');
    $('confirmEmailInput').focus();
  }

  /* =========================================================
     SETTINGS
  ========================================================= */

  loaders.settings = async function () {
    const data = await TM.api.get('/api/admin/settings');
    const s = data.settings || {};
    $('setRegistration').checked = Boolean(s.registrationEnabled);
    $('setLeaderboard').checked = Boolean(s.leaderboardEnabled);
    $('setNotice').value = s.siteNotice || '';
  };

  async function saveSettings() {
    const btn = $('settingsSaveBtn');
    const msg = $('settingsMsg');
    btn.disabled = true;
    msg.innerHTML = '';

    try {
      const data = await TM.api.put('/api/admin/settings', {
        registrationEnabled: $('setRegistration').checked,
        leaderboardEnabled: $('setLeaderboard').checked,
        siteNotice: $('setNotice').value
      });

      const s = data.settings || {};
      $('setRegistration').checked = Boolean(s.registrationEnabled);
      $('setLeaderboard').checked = Boolean(s.leaderboardEnabled);
      $('setNotice').value = s.siteNotice || '';
      TM.toast(data.message || 'Settings saved.', 'ok');
    } catch (error) {
      if (isAuthError(error)) {
        redirectToLogin();
        return;
      }
      msg.innerHTML = alertBox('error', errorMessage(error, 'Could not save settings.'));
    } finally {
      btn.disabled = false;
    }
  }

  /* =========================================================
     PROFILE
  ========================================================= */

  function renderProfileSummary(admin) {
    const host = $('profileSummary');
    if (!host || !admin) return;
    const stats = admin.stats || {};

    host.innerHTML = `
      <div><span>Role</span><strong>${admin.role === 'admin' ? 'Admin' : 'User'}</strong></div>
      <div><span>Status</span><strong>${admin.status === 'active' ? 'Active' : 'Suspended'}</strong></div>
      <div><span>XP</span><strong>${num(admin.xp)}</strong></div>
      <div><span>Tests</span><strong>${num(stats.totalTests)}</strong></div>
      <div><span>Best WPM</span><strong>${num(stats.bestWpm)}</strong></div>
      <div><span>Avg WPM</span><strong>${num(stats.averageWpm, 1)}</strong></div>
      <div><span>Joined</span><strong>${esc(date(admin.createdAt))}</strong></div>
      <div><span>Last activity</span><strong>${esc(date(admin.lastActivity, true))}</strong></div>`;
  }

  loaders.profile = async function () {
    const data = await TM.api.get('/api/admin/profile');
    const admin = data.admin || {};
    $('profileName').value = admin.name || '';
    $('profileEmail').value = admin.email || '';
    renderProfileSummary(admin);
  };

  async function saveProfile() {
    const btn = $('profileSaveBtn');
    const msg = $('profileMsg');
    btn.disabled = true;
    msg.innerHTML = '';

    try {
      const data = await TM.api.post('/api/admin/profile', {
        name: $('profileName').value.trim(),
        email: $('profileEmail').value.trim()
      });

      TM.toast(data.message || 'Profile updated.', 'ok');
      if (data.admin) {
        TM.setUser(data.admin);
        TM.renderAuthArea();
        renderProfileSummary(data.admin);
      }
    } catch (error) {
      if (isAuthError(error)) {
        redirectToLogin();
        return;
      }
      msg.innerHTML = alertBox('error', errorMessage(error, 'Could not save your profile.'));
    } finally {
      btn.disabled = false;
    }
  }

  async function savePassword() {
    const btn = $('pwSaveBtn');
    const msg = $('pwMsg');
    btn.disabled = true;
    msg.innerHTML = '';

    try {
      const data = await TM.api.post('/api/admin/profile', {
        currentPassword: $('pwCurrent').value,
        newPassword: $('pwNew').value
      });

      TM.toast(data.message || 'Password updated.', 'ok');
      $('pwCurrent').value = '';
      $('pwNew').value = '';
      msg.innerHTML = '';
    } catch (error) {
      if (isAuthError(error)) {
        redirectToLogin();
        return;
      }
      msg.innerHTML = alertBox('error', errorMessage(error, 'Could not update the password.'));
    } finally {
      btn.disabled = false;
    }
  }

  /* =========================================================
     MODALS (open / close plumbing)
  ========================================================= */

  function closeModal(modal) {
    if (modal) modal.classList.add('hidden');
  }

  function wireModals() {
    ['userModal', 'confirmModal', 'testModal'].forEach((id) => {
      const modal = $(id);
      if (!modal) return;
      modal.addEventListener('click', (event) => {
        if (event.target === modal) closeModal(modal);
      });
    });

    $('userModalClose').addEventListener('click', () => closeModal($('userModal')));
    $('testModalClose').addEventListener('click', () => closeModal($('testModal')));
    $('confirmModalClose').addEventListener('click', () => {
      pendingDelete = null;
      closeModal($('confirmModal'));
    });
    $('confirmCancelBtn').addEventListener('click', () => {
      pendingDelete = null;
      closeModal($('confirmModal'));
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      closeModal($('userModal'));
      closeModal($('confirmModal'));
      closeModal($('testModal'));
    });
  }

  /* =========================================================
     EVENT WIRING
  ========================================================= */

  function wireEvents() {

    /* Sidebar navigation */
    document.querySelectorAll('.admin-nav-item[data-section]').forEach((btn) => {
      btn.addEventListener('click', () => activateSection(btn.dataset.section));
    });

    $('backToSiteBtn').addEventListener('click', () => {
      window.location.href = 'index.html';
    });

    /* Dash actions */
    $('refreshBtn').addEventListener('click', () => {
      loadSection(activeSection);
    });

    $('signOutBtn').addEventListener('click', async () => {
      const btn = $('signOutBtn');
      btn.disabled = true;
      try {
        await TM.api.post('/api/auth/logout');
      } catch (_) {
        /* Session may already be gone — leave the page anyway. */
      }
      window.location.href = 'index.html';
    });

    /* Boot state retry (generic network failure) */
    $('bootState').addEventListener('click', (event) => {
      if (event.target.closest('[data-retry]')) boot();
    });

    /* Users filters */
    let userSearchTimer = null;
    $('userSearch').addEventListener('input', () => {
      window.clearTimeout(userSearchTimer);
      userSearchTimer = window.setTimeout(() => {
        usersState.q = $('userSearch').value.trim();
        usersState.page = 1;
        loadSection('users');
      }, 350);
    });

    $('userStatusFilter').addEventListener('change', () => {
      usersState.status = $('userStatusFilter').value;
      usersState.page = 1;
      loadSection('users');
    });

    $('userRoleFilter').addEventListener('change', () => {
      usersState.role = $('userRoleFilter').value;
      usersState.page = 1;
      loadSection('users');
    });

    $('userRefreshBtn').addEventListener('click', () => loadSection('users'));

    /* Users table delegation (pagination + row actions) */
    $('usersHost').addEventListener('click', async (event) => {
      const pageBtn = event.target.closest('[data-page]');
      if (pageBtn) {
        const direction = pageBtn.dataset.page;
        if (direction === 'prev' && usersState.page > 1) {
          usersState.page -= 1;
          loadSection('users');
        } else if (direction === 'next' && usersState.page < usersState.pages) {
          usersState.page += 1;
          loadSection('users');
        }
        return;
      }

      const actionBtn = event.target.closest('[data-action]');
      if (!actionBtn) return;

      const action = actionBtn.dataset.action;
      if (action === 'view') openUserModal(actionBtn.dataset.id);
      else if (action === 'toggle') toggleUserStatus(actionBtn);
      else if (action === 'delete') openConfirmModal(actionBtn);
    });

    /* User modal: save status/role */
    $('userModalBody').addEventListener('click', async (event) => {
      const saveBtn = event.target.closest('[data-action="save-edit"]');
      if (!saveBtn) return;

      const body = $('userModalBody');
      const statusField = body.querySelector('[data-field="status"]');
      const roleField = body.querySelector('[data-field="role"]');
      const msgSlot = body.querySelector('[data-slot="editMsg"]');
      if (!statusField || !roleField || !msgSlot) return;

      saveBtn.disabled = true;
      msgSlot.innerHTML = '';

      try {
        const data = await TM.api.patch('/api/admin/users/' + encodeURIComponent(modalUserId), {
          status: statusField.value,
          role: roleField.value
        });
        TM.toast(data.message || 'User updated.', 'ok');
        await loadUserModalData();
        await loadSection('users');
      } catch (error) {
        saveBtn.disabled = false;
        if (isAuthError(error)) {
          redirectToLogin();
          return;
        }
        msgSlot.innerHTML = alertBox('error', errorMessage(error, 'Could not save changes.'));
      }
    });

    /* Delete confirmation: type-to-confirm (email for accounts, DELETE for feedback) */
    $('confirmEmailInput').addEventListener('input', () => {
      const value = $('confirmEmailInput').value.trim().toLowerCase();
      const expected = pendingDelete
        ? String(pendingDelete.confirmWord || pendingDelete.email || '').toLowerCase()
        : '';
      $('confirmDeleteBtn').disabled = !pendingDelete || value !== expected;
    });

    $('confirmDeleteBtn').addEventListener('click', async () => {
      if (!pendingDelete) return;
      const btn = $('confirmDeleteBtn');
      const kind = pendingDelete.kind;
      btn.disabled = true;

      try {
        let data;
        if (kind === 'feedback') {
          data = await TM.api.feedback.remove(pendingDelete.id);
        } else {
          const path = '/api/admin/users/' + encodeURIComponent(pendingDelete.id) +
            '?confirm=' + encodeURIComponent(pendingDelete.email);
          data = await TM.api.del(path);
        }
        TM.toast(data.message || 'Deleted.', 'ok');
        pendingDelete = null;
        closeModal($('confirmModal'));
        await loadSection(kind === 'feedback' ? 'feedback' : 'users');
      } catch (error) {
        btn.disabled = false;
        if (isAuthError(error)) {
          redirectToLogin();
          return;
        }
        $('confirmMsg').innerHTML = alertBox('error', errorMessage(error, 'Delete failed.'));
      }
    });

    /* Tests filters */
    let testSearchTimer = null;
    $('testSearch').addEventListener('input', () => {
      window.clearTimeout(testSearchTimer);
      testSearchTimer = window.setTimeout(() => {
        testsState.q = $('testSearch').value.trim();
        testsState.page = 1;
        loadSection('tests');
      }, 350);
    });

    $('testDifficulty').addEventListener('change', () => {
      testsState.difficulty = $('testDifficulty').value;
      testsState.page = 1;
      loadSection('tests');
    });

    $('testFrom').addEventListener('change', () => {
      testsState.from = $('testFrom').value;
      testsState.page = 1;
      loadSection('tests');
    });

    $('testTo').addEventListener('change', () => {
      testsState.to = $('testTo').value;
      testsState.page = 1;
      loadSection('tests');
    });

    $('testRefreshBtn').addEventListener('click', () => loadSection('tests'));

    /* Tests table delegation (pagination + view) */
    $('testsHost').addEventListener('click', (event) => {
      const pageBtn = event.target.closest('[data-page]');
      if (pageBtn) {
        const direction = pageBtn.dataset.page;
        if (direction === 'prev' && testsState.page > 1) {
          testsState.page -= 1;
          loadSection('tests');
        } else if (direction === 'next' && testsState.page < testsState.pages) {
          testsState.page += 1;
          loadSection('tests');
        }
        return;
      }

      const viewBtn = event.target.closest('[data-action="view-test"]');
      if (viewBtn) openTestModal(viewBtn.dataset.id);
    });

    /* Analytics range selector */
    $('rangeBtns').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-range]');
      if (!btn) return;
      const range = Number(btn.dataset.range);
      if (!Number.isFinite(range) || range === analyticsRange) return;

      analyticsRange = range;
      $('rangeBtns').querySelectorAll('.time-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      loadSection('analytics');
    });

    /* Feedback refresh + row delegation (status toggle + delete) */
    $('feedbackRefreshBtn').addEventListener('click', () => loadSection('feedback'));

    $('feedbackHost').addEventListener('click', async (event) => {
      const actionBtn = event.target.closest('[data-action]');
      if (!actionBtn) return;

      const action = actionBtn.dataset.action;
      if (action === 'fb-handled') await setFeedbackStatus(actionBtn, 'handled');
      else if (action === 'fb-reopen') await setFeedbackStatus(actionBtn, 'new');
      else if (action === 'fb-delete') openFeedbackConfirm(actionBtn);
    });

    /* Settings */
    $('settingsSaveBtn').addEventListener('click', saveSettings);

    /* Profile */
    $('profileSaveBtn').addEventListener('click', saveProfile);
    $('pwSaveBtn').addEventListener('click', savePassword);

    /* Redraw charts after a theme swap */
    document.addEventListener('tm:charts:refresh', () => {
      if (activeSection === 'overview') drawOverviewChart();
      if (activeSection === 'analytics') drawAnalytics();
    });
  }

  /* =========================================================
     CLOCK
  ========================================================= */

  function tickClock() {
    setText('dashSub', 'SYSTEM TIME · ' + TM.fmtDate(new Date().toISOString(), true) + ' · SECURE ADMIN CHANNEL');
  }

  /* =========================================================
     BOOT (401 -> login, 403 -> access panel)
  ========================================================= */

  async function boot() {
    const bootState = $('bootState');

    bootState.className = 'state-block state-loading';
    TM.setState(bootState, 'loading', 'Establishing secure admin session…');
    bootState.classList.remove('hidden');
    $('deniedPanel').classList.add('hidden');
    $('adminContent').classList.add('hidden');

    await TM.init();

    let ov;
    try {
      ov = await TM.api.get('/api/admin/overview');
    } catch (error) {
      if (isAuthError(error)) {
        redirectToLogin();
        return;
      }
      if (isForbidden(error)) {
        bootState.classList.add('hidden');
        $('deniedPanel').classList.remove('hidden');
        return;
      }
      bootState.className = 'state-block state-error';
      bootState.innerHTML =
        `${esc(errorMessage(error, 'Cannot reach the command server.'))}` +
        '<button type="button" class="mini-btn retry-btn" data-retry>Retry</button>';
      return;
    }

    /* Access confirmed — reveal the console. */
    bootState.classList.add('hidden');
    $('adminContent').classList.remove('hidden');

    overviewData = { ov, an: null };
    renderOverview(ov);
    loaded.overview = true;
    $('overviewState').innerHTML = '';
    $('overviewContent').classList.remove('hidden');

    try {
      overviewData.an = await TM.api.get('/api/admin/analytics?range=30');
    } catch (error) {
      if (isAuthError(error)) {
        redirectToLogin();
        return;
      }
      overviewData.an = null;
    }

    /* Sidebar Feedback badge - silent, never blocks the console. */
    TM.api.feedback.list()
      .then((data) => updateFeedbackBadge(countNewFeedback(data.items)))
      .catch(() => { /* stays hidden until the section loads successfully */ });

    activateSection('overview');
  }

  /* =========================================================
     INIT
  ========================================================= */

  wireModals();
  wireEvents();
  tickClock();
  window.setInterval(tickClock, 20000);

  boot().catch((error) => {
    const bootState = $('bootState');
    bootState.className = 'state-block state-error';
    bootState.innerHTML =
      `${esc(errorMessage(error, 'Unexpected error while starting the console.'))}` +
      '<button type="button" class="mini-btn retry-btn" data-retry>Retry</button>';
  });

})();
