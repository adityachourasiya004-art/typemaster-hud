'use strict';

/* =========================================================
   TYPEMASTER - GLOBAL LEADERBOARD (leaderboard.html)
   Data: GET /api/leaderboard?mode=best|average|accuracy|tests
========================================================= */

(async function () {

  const $ = (id) => document.getElementById(id);
  const TM = window.TM;

  await TM.init();

  const region = $('boardRegion');
  const podium = $('podium');
  const errorBox = $('boardError');
  const modeHelp = $('modeHelp');

  let mode = 'best';
  let entries = [];

  const MODE_HELP = {
    best: 'Ranked by each operator’s personal best speed. Only active accounts with at least one stored test are listed.',
    average: 'Ranked by average WPM across every stored test — the fairest measure of consistent speed.',
    accuracy: 'Ranked by average accuracy. Precision comes first, speed breaks ties.',
    tests: 'Ranked by total completed tests — a measure of dedication rather than raw speed.'
  };

  const MEDALS = ['🥇', '🥈', '🥉'];

  function scoreLabel(entry) {
    switch (mode) {
      case 'average': return `${TM.fmtNum(entry.averageWpm, 1)} WPM`;
      case 'accuracy': return `${TM.fmtNum(entry.averageAccuracy, 1)}%`;
      case 'tests': return `${TM.fmtNum(entry.totalTests)} tests`;
      default: return `${TM.fmtNum(entry.bestWpm)} WPM`;
    }
  }

  function renderPodium() {
    const top = entries.slice(0, 3);
    if (top.length < 3) {
      podium.classList.add('hidden');
      podium.innerHTML = '';
      return;
    }

    /* visual order: 2nd, 1st, 3rd */
    const ordered = [top[1], top[0], top[2]];

    podium.innerHTML = ordered
      .map((entry) => `
        <div class="podium-card ${entry.rank === 1 ? 'first' : ''}">
          <div class="rank">RANK #${entry.rank}</div>
          <div class="medal">${MEDALS[entry.rank - 1]}</div>
          <h3 title="${TM.escapeHTML(entry.name)}">${TM.escapeHTML(entry.name)}</h3>
          <div class="score">${scoreLabel(entry)}</div>
          <div class="meta">${TM.fmtNum(entry.totalTests)} tests · ${TM.fmtNum(entry.xp)} XP</div>
        </div>`)
      .join('');

    podium.classList.remove('hidden');
  }

  function renderTable() {
    if (!entries.length) {
      region.innerHTML = '<div class="state-block">No ranked operators yet. Complete a typing test to claim the first spot.</div>';
      $('boardCount').textContent = '0 operators';
      return;
    }

    region.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th class="num">Rank</th>
              <th>Operator</th>
              <th class="num">Best WPM</th>
              <th class="num">Avg WPM</th>
              <th class="num">Avg Acc</th>
              <th class="num">Tests</th>
              <th class="num">Practice</th>
              <th class="num">XP</th>
            </tr>
          </thead>
          <tbody>
            ${entries.map((entry) => `
              <tr>
                <td class="num cell-strong">${entry.rank <= 3 ? MEDALS[entry.rank - 1] : ''} #${entry.rank}</td>
                <td class="cell-strong">${TM.escapeHTML(entry.name)}</td>
                <td class="num ${entry.rank === 1 && mode === 'best' ? 'row-wpm' : ''}">${TM.fmtNum(entry.bestWpm)}</td>
                <td class="num">${TM.fmtNum(entry.averageWpm, 1)}</td>
                <td class="num">${TM.fmtNum(entry.averageAccuracy, 1)}%</td>
                <td class="num">${TM.fmtNum(entry.totalTests)}</td>
                <td class="num">${TM.fmtDuration(entry.practiceSeconds)}</td>
                <td class="num">${TM.fmtNum(entry.xp)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;

    $('boardCount').textContent = `${entries.length} operator${entries.length === 1 ? '' : 's'} · mode: ${mode}`;
  }

  async function load() {
    errorBox.classList.add('hidden');
    region.innerHTML = '<div class="state-block state-loading">Loading rankings…</div>';
    podium.classList.add('hidden');
    modeHelp.textContent = MODE_HELP[mode];

    try {
      const data = await TM.api.get(`/api/leaderboard?mode=${encodeURIComponent(mode)}&limit=50`);
      entries = data.entries || [];
      renderPodium();
      renderTable();

      const signedIn = TM.isSignedIn();
      $('boardSub').textContent =
        `${entries.length} ranked operator${entries.length === 1 ? '' : 's'} · ${signedIn ? 'your results are included automatically' : 'sign in to appear on the board'}`;
    } catch (error) {
      entries = [];
      if (error.status === 403) {
        errorBox.textContent = 'The leaderboard has been disabled by an administrator.';
        errorBox.classList.remove('hidden');
        region.innerHTML = '<div class="state-block">Leaderboard disabled.</div>';
        $('boardSub').textContent = 'Rankings temporarily unavailable';
      } else {
        errorBox.textContent = `Could not load rankings: ${error.message}`;
        errorBox.classList.remove('hidden');
        region.innerHTML = `<div class="state-block state-error">${TM.escapeHTML(error.message)}</div>`;
        $('boardSub').textContent = 'Rankings unavailable';
      }
    }
  }

  document.querySelectorAll('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('[data-mode]').forEach((btn) => btn.classList.remove('active'));
      button.classList.add('active');
      mode = button.dataset.mode;
      load();
    });
  });

  $('refreshBoard').addEventListener('click', () => {
    load().then(() => TM.toast('Rankings refreshed.', 'info', 1600));
  });

  await load();

})();
