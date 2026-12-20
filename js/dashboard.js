'use strict';

/* =========================================================
   TYPEMASTER - PERSONAL DASHBOARD (progress.html)
   Signed-in data comes from the database, guest data from
   this browser's local store. Both render through the same
   model so the UI never changes shape.
========================================================= */

(async function () {

  const $ = (id) => document.getElementById(id);
  const TM = window.TM;
  const Charts = window.Charts;

  await TM.init();

  const user = TM.state.user;
  let model = null;
  let historyPage = 1;
  let historyPages = 1;

  /* -------------------------------------------------------
     LOCAL (GUEST) HELPERS
  ------------------------------------------------------- */

  function readLocal() {
    let stored = {};
    try {
      stored = JSON.parse(localStorage.getItem('typemasterProgress') || '{}');
    } catch (_) {
      stored = {};
    }
    return {
      tests: Array.isArray(stored.tests) ? stored.tests : [],
      totalXP: Number(stored.totalXP) || 0,
      quizScores: Array.isArray(stored.quizScores) ? stored.quizScores : [],
      streak: Number(stored.streak) || 0
    };
  }

  function groupByDay(tests) {
    const map = new Map();
    for (const test of tests) {
      const d = new Date(test.timestamp || test.date);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (!map.has(key)) map.set(key, { date: key, tests: 0, wpm: 0, accuracy: 0, seconds: 0, _w: [], _a: [] });
      const entry = map.get(key);
      entry.tests += 1;
      entry.seconds += Number(test.duration) || 60;
      entry._w.push(Number(test.wpm) || 0);
      entry._a.push(Number(test.accuracy) || 0);
    }
    return [...map.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((entry) => ({
        date: entry.date,
        tests: entry.tests,
        seconds: entry.seconds,
        wpm: Number((entry._w.reduce((s, v) => s + v, 0) / entry._w.length).toFixed(1)),
        accuracy: Number((entry._a.reduce((s, v) => s + v, 0) / entry._a.length).toFixed(1))
      }));
  }

  function lastNDays(days) {
    const out = [];
    const cursor = new Date();
    cursor.setHours(0, 0, 0, 0);
    cursor.setDate(cursor.getDate() - (days - 1));
    for (let i = 0; i < days; i++) {
      const d = new Date(cursor);
      d.setDate(cursor.getDate() + i);
      out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    }
    return out;
  }

  function localModel() {
    const local = readLocal();
    const tests = local.tests;
    const daily = groupByDay(tests);

    const total = tests.length;
    const bestWpm = total ? Math.max(...tests.map((t) => Number(t.wpm) || 0)) : 0;
    const avgWpm = total ? tests.reduce((s, t) => s + (Number(t.wpm) || 0), 0) / total : 0;
    const avgAcc = total ? tests.reduce((s, t) => s + (Number(t.accuracy) || 0), 0) / total : 0;
    const seconds = tests.reduce((s, t) => s + (Number(t.duration) || 60), 0);

    let improvement = 0;
    if (total >= 4) {
      const half = Math.floor(total / 2);
      const early = tests.slice(0, half);
      const late = tests.slice(-half);
      const e = early.reduce((s, t) => s + (Number(t.wpm) || 0), 0) / early.length;
      const l = late.reduce((s, t) => s + (Number(t.wpm) || 0), 0) / late.length;
      improvement = e > 0 ? Number((((l - e) / e) * 100).toFixed(1)) : 0;
    }

    const recent = tests.slice(-10);
    let consistency = 100;
    if (recent.length >= 3) {
      const values = recent.map((t) => Number(t.wpm) || 0);
      const mean = values.reduce((s, v) => s + v, 0) / values.length;
      const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
      consistency = mean > 0 ? Math.max(0, Math.round(100 - (sd / mean) * 100)) : 100;
    }

    const byDifficulty = { easy: { tests: 0, bestWpm: 0, averageWpm: 0 }, medium: { tests: 0, bestWpm: 0, averageWpm: 0 }, hard: { tests: 0, bestWpm: 0, averageWpm: 0 } };
    for (const level of Object.keys(byDifficulty)) {
      const rows = tests.filter((t) => (t.difficulty || 'medium') === level);
      byDifficulty[level] = {
        tests: rows.length,
        bestWpm: rows.length ? Math.max(...rows.map((t) => Number(t.wpm) || 0)) : 0,
        averageWpm: rows.length ? Number((rows.reduce((s, t) => s + (Number(t.wpm) || 0), 0) / rows.length).toFixed(1)) : 0
      };
    }

    const best = tests.length
      ? tests.reduce((a, b) => ((Number(b.wpm) || 0) > (Number(a.wpm) || 0) ? b : a))
      : null;

    const todayKey = lastNDays(1)[0];
    const todayTests = daily.filter((d) => d.date === todayKey);

    const series30 = lastNDays(30).map((date) => {
      const found = daily.find((d) => d.date === date);
      return found || { date, tests: 0, seconds: 0, wpm: 0, accuracy: 0 };
    });

    return {
      guest: true,
      overview: {
        totalTests: total,
        bestWpm,
        averageWpm: Number(avgWpm.toFixed(1)),
        averageAccuracy: Number(avgAcc.toFixed(1)),
        totalPracticeSeconds: seconds,
        streak: local.streak,
        xp: local.totalXP,
        recent: {
          tests: recent.length,
          averageWpm: recent.length ? Number((recent.reduce((s, t) => s + (Number(t.wpm) || 0), 0) / recent.length).toFixed(1)) : 0,
          averageAccuracy: recent.length ? Number((recent.reduce((s, t) => s + (Number(t.accuracy) || 0), 0) / recent.length).toFixed(1)) : 0
        },
        improvement,
        consistency,
        best: best ? { wpm: Number(best.wpm) || 0, accuracy: Number(best.accuracy) || 0, createdAt: best.date || null } : null,
        today: { tests: todayTests.reduce((s, d) => s + d.tests, 0), seconds: todayTests.reduce((s, d) => s + d.seconds, 0) },
        byDifficulty,
        quizBest: local.quizScores.length ? Math.max(...local.quizScores.map((q) => Number(q.score) || 0)) : 0
      },
      series30,
      series180: groupByDay(tests),
      activity: series30.map((d) => ({ date: d.date, tests: d.tests, seconds: d.seconds })),
      localTests: tests
    };
  }

  /* -------------------------------------------------------
     ACCOUNT MODEL
  ------------------------------------------------------- */

  async function accountModel() {
    const [overview, series30, activity, longSeries] = await Promise.all([
      TM.api.get('/api/stats/overview'),
      TM.api.get('/api/stats/series?range=30'),
      TM.api.get('/api/stats/activity?range=30'),
      TM.api.get('/api/stats/series?range=180')
    ]);

    const byDay = new Map(series30.points.map((p) => [p.date, p]));
    const padded30 = lastNDays(30).map((date) => {
      const p = byDay.get(date);
      return p ? { date, tests: p.tests, wpm: p.wpm, accuracy: p.accuracy, seconds: p.seconds } : { date, tests: 0, wpm: 0, accuracy: 0, seconds: 0 };
    });

    return {
      guest: false,
      overview,
      series30: padded30,
      series180: longSeries.points.map((p) => ({ date: p.date, tests: p.tests, wpm: p.wpm, accuracy: p.accuracy, seconds: p.seconds })),
      activity: activity.days,
      localTests: []
    };
  }

  /* -------------------------------------------------------
     RENDER: HEADER + TILES
  ------------------------------------------------------- */

  function renderHeader() {
    const title = $('dashTitle');
    const sub = $('dashSub');
    const banner = $('guestBanner');

    if (user) {
      title.textContent = `${user.name}'s Deck`;
      sub.textContent = `Signed in as ${user.email} · records synced to the database`;
      banner.classList.add('hidden');
    } else {
      title.textContent = 'Operator Dashboard';
      sub.textContent = 'Guest session · local browser records only';
      banner.classList.remove('hidden');
    }
  }

  function renderTiles() {
    const o = model.overview;

    $('statTests').textContent = TM.fmtNum(o.totalTests);
    $('statTestsSub').textContent = `${o.today.tests} today`;

    $('statBest').textContent = `${TM.fmtNum(o.bestWpm)}`;
    $('statBestSub').textContent = o.best ? `set ${TM.fmtDate(o.best.createdAt)}` : 'no record yet';

    $('statAvg').textContent = TM.fmtNum(o.averageWpm, 1);
    $('statAvgSub').textContent = `recent ${TM.fmtNum(o.recent.averageWpm, 1)} wpm`;

    $('statAcc').textContent = `${TM.fmtNum(o.averageAccuracy, 1)}%`;
    $('statAccSub').textContent = `recent ${TM.fmtNum(o.recent.averageAccuracy, 1)}%`;

    $('statTime').textContent = TM.fmtDuration(o.totalPracticeSeconds);
    $('statTimeSub').textContent = `${TM.fmtNum(Math.round(o.totalPracticeSeconds / 60))} minutes total`;

    $('statStreak').textContent = `${o.streak} day${o.streak === 1 ? '' : 's'}`;
    $('statStreakSub').textContent = o.streak >= 3 ? 'on fire 🔥' : 'practise daily to build it';

    $('statXp').textContent = TM.fmtNum(o.xp);

    const imp = Number(o.improvement) || 0;
    const impEl = $('statImprovement');
    impEl.textContent = `${imp > 0 ? '+' : ''}${imp}%`;
    impEl.classList.remove('cyan', 'green');
    if (imp > 0) impEl.classList.add('green');
    else if (imp < 0) impEl.style.color = 'var(--danger)';
    else impEl.style.color = '';
    $('statImprovementSub').textContent = o.totalTests >= 4 ? 'first half → recent half' : 'needs 4+ tests';
  }

  /* -------------------------------------------------------
     RENDER: CHARTS
  ------------------------------------------------------- */

  function renderCharts() {
    const series = model.series30;
    const hasData = series.some((d) => d.tests > 0);

    Charts.line($('wpmChart'), {
      ariaLabel: 'Daily average WPM over the last 30 days',
      emptyMessage: hasData ? 'No data.' : 'Complete a typing test and your WPM curve appears here.',
      series: [{
        name: 'Avg WPM',
        color: Charts.palette().cyan,
        suffix: ' wpm',
        values: series.map((d) => ({ label: d.date, value: d.tests ? d.wpm : null }))
          .map((v, i) => ({ label: series[i].date, value: v.value === null ? 0 : v.value }))
      }]
    });

    Charts.line($('accChart'), {
      ariaLabel: 'Daily average accuracy over the last 30 days',
      yMax: 100,
      emptyMessage: hasData ? 'No data.' : 'Your accuracy trend will appear after a few runs.',
      series: [{
        name: 'Avg Accuracy',
        color: Charts.palette().green,
        suffix: '%',
        values: series.map((d) => ({ label: d.date, value: d.tests ? d.accuracy : 0 }))
      }]
    });

    Charts.heatmap($('activityHeat'), {
      days: model.activity,
      emptyMessage: 'No activity recorded in the last 30 days.'
    });

    const o = model.overview;
    Charts.donut($('difficultyDonut'), {
      centerValue: String(o.totalTests),
      centerLabel: 'tests',
      items: [
        { label: 'Beginner', value: o.byDifficulty.easy.tests, color: Charts.palette().green },
        { label: 'Intermediate', value: o.byDifficulty.medium.tests, color: Charts.palette().cyan },
        { label: 'Advanced', value: o.byDifficulty.hard.tests, color: Charts.palette().blue }
      ],
      emptyMessage: 'No tests recorded yet.'
    });

    /* Recent runs list */
    const recentSource = model.guest ? [...model.localTests].reverse().slice(0, 5) : null;
    const recentHost = $('recentRuns');

    if (model.guest) {
      if (!recentSource.length) {
        recentHost.innerHTML = '<div class="state-block">Your latest runs appear here.</div>';
      } else {
        recentHost.innerHTML = `<div class="history-list">${recentSource.map(rowLocalHTML).join('')}</div>`;
      }
    } else {
      TM.api.get('/api/results?limit=5')
        .then((data) => {
          if (!data.items.length) {
            recentHost.innerHTML = '<div class="state-block">Your latest runs appear here.</div>';
            return;
          }
          recentHost.innerHTML = `<div class="history-list">${data.items.map(rowServerHTML).join('')}</div>`;
        })
        .catch((error) => {
          recentHost.innerHTML = `<div class="state-block state-error">${TM.escapeHTML(error.message)}</div>`;
        });
    }
  }

  function rowServerHTML(item) {
    return `
      <div class="history-item">
        <span>${TM.fmtDate(item.created_at, true)}</span>
        <strong class="row-wpm">${item.wpm} WPM</strong>
        <strong>${Math.round(item.accuracy)}%</strong>
        <span>${item.duration}s · ${difficultyLabel(item.difficulty)}</span>
        <span>${item.category}</span>
      </div>`;
  }

  function rowLocalHTML(item) {
    return `
      <div class="history-item">
        <span>${TM.escapeHTML(item.date || '')}</span>
        <strong class="row-wpm">${Number(item.wpm) || 0} WPM</strong>
        <strong>${Math.round(Number(item.accuracy) || 0)}%</strong>
        <span>${Number(item.duration) || 60}s · ${difficultyLabel(item.difficulty)}</span>
        <span>local</span>
      </div>`;
  }

  function difficultyLabel(value) {
    return { easy: 'Beginner', medium: 'Intermediate', hard: 'Advanced' }[value] || 'Intermediate';
  }

  /* -------------------------------------------------------
     RENDER: INSIGHTS
  ------------------------------------------------------- */

  function renderInsights() {
    const o = model.overview;
    const host = $('insightsList');

    const sortedDiff = Object.entries(o.byDifficulty)
      .filter(([, v]) => v.tests > 0)
      .sort((a, b) => b[1].bestWpm - a[1].bestWpm);

    const rows = [
      ['Personal best', o.best ? `${o.best.wpm} WPM · ${Math.round(o.best.accuracy)}%` : 'No record yet'],
      ['Recent average', `${o.recent.averageWpm} WPM over the last ${o.recent.tests} run${o.recent.tests === 1 ? '' : 's'}`],
      ['Improvement', `${o.improvement > 0 ? '+' : ''}${o.improvement}% across all stored tests`],
      ['Consistency', `${o.consistency}% — ${o.consistency >= 85 ? 'very steady output' : o.consistency >= 70 ? 'stable with some variance' : 'work on an even rhythm'}`],
      ['Strongest level', sortedDiff.length ? `${difficultyLabel(sortedDiff[0][0])} · best ${sortedDiff[0][1].bestWpm} WPM` : 'Not enough data'],
      ['Quiz best', o.quizBest ? `${o.quizBest}/10 correct` : 'No quiz completed yet'],
      ['Today', `${o.today.tests} test${o.today.tests === 1 ? '' : 's'} · ${TM.fmtDuration(o.today.seconds)}`]
    ];

    host.innerHTML = rows
      .map(([label, value]) => `
        <div class="history-item" style="grid-template-columns:1fr 1.4fr">
          <span>${TM.escapeHTML(label)}</span>
          <strong>${TM.escapeHTML(String(value))}</strong>
        </div>`)
      .join('');
  }

  /* -------------------------------------------------------
     RENDER: ANALYTICS
  ------------------------------------------------------- */

  function renderAnalytics() {
    const data = model.series180;

    /* --- weekly buckets (ISO-ish week starting Monday) --- */
    const weeks = new Map();
    for (const day of data) {
      const d = new Date(`${day.date}T00:00:00Z`);
      const dayNum = (d.getUTCDay() + 6) % 7;
      d.setUTCDate(d.getUTCDate() - dayNum);
      const key = d.toISOString().slice(0, 10);
      if (!weeks.has(key)) weeks.set(key, { key, wpm: [], tests: 0 });
      const bucket = weeks.get(key);
      bucket.tests += day.tests;
      if (day.tests) bucket.wpm.push(day.wpm);
    }

    const weekList = [...weeks.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .slice(-12)
      .map((w) => ({
        label: `W${w.key.slice(5).replace('-', '/')}`,
        value: w.wpm.length ? Number((w.wpm.reduce((s, v) => s + v, 0) / w.wpm.length).toFixed(1)) : 0
      }));

    Charts.bars($('weeklyChart'), {
      items: weekList,
      suffix: ' wpm',
      color: Charts.palette().cyan,
      emptyMessage: 'Weekly averages appear once you have a few weeks of data.'
    });

    const last30 = model.series30;
    Charts.bars($('dailyChart'), {
      items: last30.map((d) => ({ label: d.date.slice(5), value: d.tests })),
      color: Charts.palette().green,
      emptyMessage: 'Daily test volume appears here.'
    });

    /* --- monthly summary table --- */
    const months = new Map();
    for (const day of data) {
      const key = day.date.slice(0, 7);
      if (!months.has(key)) months.set(key, { key, tests: 0, wpm: [], acc: [], best: 0, seconds: 0 });
      const m = months.get(key);
      m.tests += day.tests;
      m.seconds += day.seconds;
      if (day.tests) {
        m.wpm.push(day.wpm);
        m.acc.push(day.accuracy);
        m.best = Math.max(m.best, day.wpm);
      }
    }

    const monthRows = [...months.values()].sort((a, b) => b.key.localeCompare(a.key)).slice(0, 6);
    const monthHost = $('monthlyRegion');

    if (!monthRows.length) {
      monthHost.innerHTML = '<div class="state-block">No monthly data yet.</div>';
    } else {
      monthHost.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Month</th><th class="num">Tests</th><th class="num">Avg WPM</th><th class="num">Best</th><th class="num">Avg Acc</th></tr>
            </thead>
            <tbody>
              ${monthRows.map((m) => `
                <tr>
                  <td class="cell-strong">${m.key}</td>
                  <td class="num">${m.tests}</td>
                  <td class="num">${(m.wpm.reduce((s, v) => s + v, 0) / Math.max(1, m.wpm.length)).toFixed(1)}</td>
                  <td class="num">${Math.round(m.best)}</td>
                  <td class="num">${(m.acc.reduce((s, v) => s + v, 0) / Math.max(1, m.acc.length)).toFixed(1)}%</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }

    /* --- consistency: last 10 runs --- */
    const o = model.overview;
    const recentHost = $('consistencyChart');
    let recentValues = [];

    if (model.guest) {
      recentValues = model.localTests.slice(-10).map((t, i) => ({ label: `#${i + 1}`, value: Number(t.wpm) || 0 }));
    }

    const drawConsistency = (values) => {
      Charts.bars(recentHost, {
        items: values,
        suffix: ' wpm',
        color: Charts.palette().blue,
        emptyMessage: 'Your last 10 runs appear here once you have completed a few tests.'
      });
      const note = document.createElement('p');
      note.className = 'cell-muted';
      note.style.marginTop = '12px';
      note.textContent = `Consistency index: ${o.consistency}% — the closer to 100, the steadier your pace.`;
      recentHost.appendChild(note);
    };

    if (model.guest) {
      drawConsistency(recentValues);
    } else {
      TM.api.get('/api/results?limit=10')
        .then((data) => {
          const items = [...data.items].reverse();
          drawConsistency(items.map((r, i) => ({ label: `#${i + 1}`, value: r.wpm })));
        })
        .catch(() => drawConsistency([]));
    }
  }

  /* -------------------------------------------------------
     HISTORY (paginated, API for accounts / local for guests)
  ------------------------------------------------------- */

  async function renderHistory() {
    const region = $('historyRegion');
    const pager = $('historyPager');
    region.innerHTML = '<div class="state-block state-loading">Loading history…</div>';

    const difficulty = $('historyDifficulty').value;
    const from = $('historyFrom').value;
    const to = $('historyTo').value;

    try {
      if (user) {
        const params = new URLSearchParams({ page: String(historyPage), limit: '15' });
        if (difficulty) params.set('difficulty', difficulty);
        if (from) params.set('from', from);
        if (to) params.set('to', `${to}T23:59:59.999Z`);

        const data = await TM.api.get(`/api/results?${params.toString()}`);
        historyPages = data.pages;
        pager.classList.toggle('hidden', data.total === 0);

        if (!data.items.length) {
          region.innerHTML = '<div class="state-block">No results match these filters yet.</div>';
        } else {
          region.innerHTML = `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th><th class="num">WPM</th><th class="num">CPM</th><th class="num">Accuracy</th>
                    <th class="num">Correct</th><th class="num">Errors</th><th class="num">Duration</th>
                    <th>Difficulty</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  ${data.items.map((r) => `
                    <tr>
                      <td class="cell-muted">${TM.fmtDate(r.created_at, true)}</td>
                      <td class="num cell-strong">${r.wpm}</td>
                      <td class="num">${r.cpm}</td>
                      <td class="num">${Number(r.accuracy).toFixed(1)}%</td>
                      <td class="num">${r.correct_characters}</td>
                      <td class="num">${r.incorrect_characters}</td>
                      <td class="num">${r.duration}s</td>
                      <td><span class="pill ${r.difficulty === 'hard' ? 'pill-warn' : r.difficulty === 'easy' ? 'pill-green' : 'pill-cyan'}">${difficultyLabel(r.difficulty)}</span></td>
                      <td><div class="row-actions"><button class="mini-btn" type="button" data-result="${r.id}">View</button></div></td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>`;
        }

        $('historyPageInfo').textContent = `Page ${data.page} of ${data.pages} · ${data.total} results`;
        $('historyPrev').disabled = data.page <= 1;
        $('historyNext').disabled = data.page >= data.pages;
      } else {
        /* guest: local list with filters applied client-side */
        let items = [...readLocal().tests].reverse();
        if (difficulty) items = items.filter((t) => (t.difficulty || 'medium') === difficulty);
        if (from) items = items.filter((t) => new Date(t.timestamp || t.date) >= new Date(`${from}T00:00:00`));
        if (to) items = items.filter((t) => new Date(t.timestamp || t.date) <= new Date(`${to}T23:59:59`));

        historyPages = Math.max(1, Math.ceil(items.length / 15));
        historyPage = Math.min(historyPage, historyPages);
        const pageItems = items.slice((historyPage - 1) * 15, historyPage * 15);
        pager.classList.toggle('hidden', items.length === 0);

        if (!pageItems.length) {
          region.innerHTML = '<div class="state-block">No local results match these filters.</div>';
        } else {
          region.innerHTML = `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th><th class="num">WPM</th><th class="num">Accuracy</th>
                    <th class="num">Errors</th><th class="num">Duration</th><th>Difficulty</th><th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  ${pageItems.map((r) => `
                    <tr>
                      <td class="cell-muted">${TM.escapeHTML(r.date || '')}</td>
                      <td class="num cell-strong">${Number(r.wpm) || 0}</td>
                      <td class="num">${Number(r.accuracy) || 0}%</td>
                      <td class="num">${Number(r.errors) || 0}</td>
                      <td class="num">${Number(r.duration) || 60}s</td>
                      <td><span class="pill pill-cyan">${difficultyLabel(r.difficulty)}</span></td>
                      <td><span class="pill">local</span></td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>`;
        }

        $('historyPageInfo').textContent = `Page ${historyPage} of ${historyPages} · ${items.length} results (sign in to sync)`;
        $('historyPrev').disabled = historyPage <= 1;
        $('historyNext').disabled = historyPage >= historyPages;
      }

      region.querySelectorAll('[data-result]').forEach((button) => {
        button.addEventListener('click', () => openDetail(button.dataset.result));
      });
    } catch (error) {
      region.innerHTML = `<div class="state-block state-error">${TM.escapeHTML(error.message)}</div>`;
      pager.classList.add('hidden');
    }
  }

  /* -------------------------------------------------------
     RESULT DETAIL MODAL
  ------------------------------------------------------- */

  async function openDetail(id) {
    const modal = $('detailModal');
    const body = $('detailBody');
    body.innerHTML = '<div class="state-block state-loading">Loading record…</div>';
    modal.classList.remove('hidden');

    try {
      const data = await TM.api.get(`/api/results/${id}`);
      const r = data.result;
      body.innerHTML = `
        <div class="result-grid">
          <div><span>WPM</span><strong>${r.wpm}</strong></div>
          <div><span>CPM</span><strong>${r.cpm}</strong></div>
          <div><span>Accuracy</span><strong>${Number(r.accuracy).toFixed(1)}%</strong></div>
          <div><span>Duration</span><strong>${r.duration}s</strong></div>
          <div><span>Correct</span><strong>${r.correct_characters}</strong></div>
          <div><span>Incorrect</span><strong>${r.incorrect_characters}</strong></div>
          <div><span>Backspaces</span><strong>${r.backspaces}</strong></div>
          <div><span>Mistakes</span><strong>${r.mistakes}</strong></div>
        </div>
        <div class="history-item" style="grid-template-columns:1fr 1fr">
          <span>Difficulty</span><strong>${difficultyLabel(r.difficulty)}</strong>
        </div>
        <div class="history-item" style="grid-template-columns:1fr 1fr; margin-top:8px">
          <span>Category</span><strong>${TM.escapeHTML(r.category)}</strong>
        </div>
        <div class="history-item" style="grid-template-columns:1fr 1fr; margin-top:8px">
          <span>Recorded</span><strong>${TM.fmtDate(r.created_at, true)}</strong>
        </div>`;
    } catch (error) {
      body.innerHTML = `<div class="state-block state-error">${TM.escapeHTML(error.message)}</div>`;
    }
  }

  /* -------------------------------------------------------
     ACHIEVEMENTS
  ------------------------------------------------------- */

  function renderAchievements() {
    const o = model.overview;
    const unlock = (name) => {
      const el = document.querySelector(`[data-achievement="${name}"]`);
      if (el) el.classList.add('unlocked');
    };
    const lockAll = () => document.querySelectorAll('[data-achievement]').forEach((el) => el.classList.remove('unlocked'));
    lockAll();

    if (o.totalTests >= 1) unlock('first');
    if (o.bestWpm >= 50) unlock('speed');
    if (o.averageAccuracy >= 98 || (o.best && o.best.accuracy >= 98)) unlock('accuracy');
    if (o.totalTests >= 10) unlock('tests');
    if (o.streak >= 3) unlock('streak');
    if (o.quizBest >= 8) unlock('ninja');
  }

  /* -------------------------------------------------------
     PROFILE TAB
  ------------------------------------------------------- */

  function renderProfile() {
    if (!user) {
      $('profileName').textContent = 'Guest';
      $('profileEmail').textContent = '—';
      $('profileJoined').textContent = '—';
      $('profileRole').textContent = 'Guest mode';
      $('profileNameInput').value = '';
      $('profileNameInput').disabled = true;
      $('saveProfile').disabled = true;
      $('passwordForm').classList.add('hidden');
      $('logoutBtn').textContent = 'Sign In Instead';
      return;
    }

    $('profileName').textContent = user.name;
    $('profileEmail').textContent = user.email;
    $('profileJoined').textContent = TM.fmtDate(user.createdAt);
    $('profileRole').textContent = user.role === 'admin' ? 'Administrator' : 'Member';
    $('profileNameInput').value = user.name;
  }

  function passwordScore(value) {
    let score = 0;
    if (value.length >= 8) score += 1;
    if (/[A-Za-z]/.test(value)) score += 1;
    if (/[0-9]/.test(value)) score += 1;
    if (value.length >= 12 || /[^A-Za-z0-9]/.test(value)) score += 1;
    return value ? score : 0;
  }

  const newPasswordInput = $('newPassword');
  if (newPasswordInput) {
    newPasswordInput.addEventListener('input', () => {
      $('passwordMeter').dataset.score = String(passwordScore(newPasswordInput.value));
    });
  }

  const profileForm = $('profileForm');
  if (profileForm) {
    profileForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const name = $('profileNameInput').value.trim();
      const errorEl = $('profileNameError');
      errorEl.textContent = '';

      if (name.length < 2) {
        errorEl.textContent = 'Name must be at least 2 characters.';
        return;
      }

      const button = $('saveProfile');
      button.disabled = true;
      try {
        const data = await TM.api.patch('/api/profile', { name });
        TM.setUser(data.user);
        TM.renderAuthArea();
        renderProfile();
        renderHeader();
        TM.toast(data.message, 'ok');
      } catch (error) {
        errorEl.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
  }

  const passwordForm = $('passwordForm');
  if (passwordForm) {
    passwordForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const current = $('currentPassword').value;
      const next = $('newPassword').value;
      const confirm = $('confirmPassword').value;

      $('currentPasswordError').textContent = '';
      $('newPasswordError').textContent = '';
      $('confirmPasswordError').textContent = '';

      let valid = true;
      if (!current) { $('currentPasswordError').textContent = 'Enter your current password.'; valid = false; }
      if (passwordScore(next) < 3) { $('newPasswordError').textContent = 'Use 8+ characters with a letter and a number.'; valid = false; }
      if (next !== confirm) { $('confirmPasswordError').textContent = 'Passwords do not match.'; valid = false; }
      if (!valid) return;

      const button = $('savePassword');
      button.disabled = true;
      try {
        const data = await TM.api.post('/api/auth/change-password', { currentPassword: current, newPassword: next });
        TM.toast(data.message, 'ok');
        passwordForm.reset();
        $('passwordMeter').dataset.score = '0';
      } catch (error) {
        $('currentPasswordError').textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
  }

  const logoutBtn = $('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      if (!user) {
        location.href = 'login.html?next=progress.html';
        return;
      }
      logoutBtn.disabled = true;
      try {
        await TM.api.post('/api/auth/logout');
      } catch (_) { /* already signed out */ }
      TM.setUser(null);
      TM.toast('Signed out.', 'ok');
      setTimeout(() => location.reload(), 600);
    });
  }

  $('clearLocalBtn').addEventListener('click', () => {
    if (!confirm('Delete all locally stored guest data from this browser? Account records are not affected.')) return;
    localStorage.removeItem('typemasterProgress');
    localStorage.removeItem('tm_pending_results');
    TM.toast('Local device data cleared.', 'ok');
    setTimeout(() => location.reload(), 700);
  });

  /* -------------------------------------------------------
     TABS
  ------------------------------------------------------- */

  const renderers = {
    overview: () => { renderTiles(); renderCharts(); renderInsights(); renderAchievements(); },
    history: () => { historyPage = 1; renderHistory(); },
    analytics: () => renderAnalytics(),
    profile: () => renderProfile()
  };

  const rendered = { overview: false, history: false, analytics: false, profile: false };

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const name = tab.dataset.tab;

      document.querySelectorAll('.tab').forEach((t) => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });

      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.dataset.panel === name);
      });

      if (!rendered[name]) {
        rendered[name] = true;
        renderers[name]();
      }
    });
  });

  $('historyRefresh').addEventListener('click', () => { historyPage = 1; renderHistory(); });
  $('historyDifficulty').addEventListener('change', () => { historyPage = 1; renderHistory(); });
  $('historyPrev').addEventListener('click', () => { if (historyPage > 1) { historyPage -= 1; renderHistory(); } });
  $('historyNext').addEventListener('click', () => { if (historyPage < historyPages) { historyPage += 1; renderHistory(); } });

  const closeDetail = () => $('detailModal').classList.add('hidden');
  $('closeDetail').addEventListener('click', closeDetail);
  $('detailCloseBtn').addEventListener('click', closeDetail);
  $('detailModal').addEventListener('click', (event) => {
    if (event.target === $('detailModal')) closeDetail();
  });

  document.addEventListener('tm:charts:refresh', () => {
    if (rendered.overview) renderCharts();
    if (rendered.analytics) renderAnalytics();
  });

  /* -------------------------------------------------------
     BOOT
  ------------------------------------------------------- */

  const errorBox = $('loadError');
  renderHeader();

  try {
    model = user ? await accountModel() : localModel();
    rendered.overview = true;
    renderers.overview();
    rendered.profile = true;
    renderers.profile();
    errorBox.classList.add('hidden');
  } catch (error) {
    errorBox.textContent = `Could not load your records: ${error.message}`;
    errorBox.classList.remove('hidden');
    $('dashSub').textContent = 'Records unavailable';
    const region = $('insightsList');
    if (region) region.innerHTML = `<div class="state-block state-error">${TM.escapeHTML(error.message)}</div>`;
    renderProfile();
  }

})();
