'use strict';

/* =========================================================
   TYPEMASTER - HUD CHARTS (dependency-free SVG)
   line()   multi-series line/area chart
   bars()   column chart
   hbar()   horizontal ranking bars
   donut()  segmented ring
   heatmap() practice activity grid
========================================================= */

window.Charts = (function () {

  const NS = 'http://www.w3.org/2000/svg';

  function cssVar(name, fallback) {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  }

  function palette() {
    return {
      cyan: cssVar('--cyan', '#00e5ff'),
      green: cssVar('--green', '#35ff9b'),
      blue: cssVar('--blue', '#4c8dff'),
      danger: cssVar('--danger', '#ff5470'),
      warn: '#ffb020',
      muted: cssVar('--muted', '#7f93a6'),
      line: cssVar('--line', 'rgba(126,160,186,.18)'),
      surface: cssVar('--surface', '#0a0f15'),
      text: cssVar('--text', '#e8f1f7')
    };
  }

  function clear(host) {
    host.innerHTML = '';
  }

  function empty(host, message) {
    clear(host);
    const div = document.createElement('div');
    div.className = 'chart-empty';
    div.textContent = message;
    host.appendChild(div);
  }

  function makeTooltip(host) {
    const tip = document.createElement('div');
    tip.className = 'chart-tooltip';
    host.style.position = 'relative';
    host.appendChild(tip);
    return tip;
  }

  function svgEl(name, attrs = {}) {
    const node = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }

  /* -------------------------------------------------------
     LINE / AREA CHART
  ------------------------------------------------------- */

  function line(host, config) {
    if (!host) return;
    const series = (config.series || []).filter((s) => s.values && s.values.length);
    if (!series.length || !series[0].values.length) {
      empty(host, config.emptyMessage || 'No data recorded yet. Complete a few tests to populate this chart.');
      return;
    }

    clear(host);
    const p = palette();
    const width = 720;
    const height = config.height || 240;
    const pad = { top: 18, right: 14, bottom: 30, left: 42 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const labels = series[0].values.map((v) => v.label);
    const allValues = series.flatMap((s) => s.values.map((v) => Number(v.value) || 0));
    const rawMax = Math.max(...allValues, 1);
    const yMax = config.yMax || Math.ceil(rawMax * 1.15) || 10;
    const steps = 4;

    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': config.ariaLabel || 'Chart' });

    /* grid + y labels */
    for (let i = 0; i <= steps; i++) {
      const y = pad.top + (plotH / steps) * i;
      svg.appendChild(svgEl('line', {
        x1: pad.left, x2: width - pad.right, y1: y, y2: y,
        stroke: p.line, 'stroke-width': 1, 'stroke-dasharray': i === steps ? '0' : '3 5'
      }));
      const label = svgEl('text', {
        x: pad.left - 8, y: y + 4, 'text-anchor': 'end',
        fill: p.muted, 'font-size': 10, 'font-family': 'JetBrains Mono, monospace'
      });
      label.textContent = String(Math.round(yMax - (yMax / steps) * i));
      svg.appendChild(label);
    }

    /* x labels (first / middle / last) */
    const xAt = (i) => pad.left + (labels.length === 1 ? plotW / 2 : (plotW / (labels.length - 1)) * i);
    const tickIndexes = labels.length <= 6
      ? labels.map((_, i) => i)
      : [0, Math.floor(labels.length / 2), labels.length - 1];

    tickIndexes.forEach((i) => {
      const text = svgEl('text', {
        x: xAt(i), y: height - 8, 'text-anchor': 'middle',
        fill: p.muted, 'font-size': 10, 'font-family': 'JetBrains Mono, monospace'
      });
      text.textContent = String(labels[i]).slice(5);
      svg.appendChild(text);
    });

    /* hover guide */
    const guide = svgEl('line', {
      x1: 0, x2: 0, y1: pad.top, y2: pad.top + plotH,
      stroke: p.cyan, 'stroke-width': 1, opacity: 0
    });
    svg.appendChild(guide);

    series.forEach((s, sIndex) => {
      const color = s.color || [p.cyan, p.green, p.blue][sIndex % 3];
      const points = s.values.map((v, i) => [xAt(i), pad.top + plotH - ((Number(v.value) || 0) / yMax) * plotH]);
      const path = points.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt[0].toFixed(1)},${pt[1].toFixed(1)}`).join(' ');

      if (s.area !== false && series.length === 1) {
        const areaPath = `${path} L${points[points.length - 1][0].toFixed(1)},${pad.top + plotH} L${points[0][0].toFixed(1)},${pad.top + plotH} Z`;
        const gradientId = `grad-${Math.random().toString(36).slice(2, 8)}`;
        const defs = svgEl('defs');
        const gradient = svgEl('linearGradient', { id: gradientId, x1: '0', y1: '0', x2: '0', y2: '1' });
        gradient.appendChild(svgEl('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': '0.32' }));
        gradient.appendChild(svgEl('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': '0' }));
        defs.appendChild(gradient);
        svg.appendChild(defs);
        svg.appendChild(svgEl('path', { d: areaPath, fill: `url(#${gradientId})` }));
      }

      const linePath = svgEl('path', {
        d: path, fill: 'none', stroke: color, 'stroke-width': 2.2,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round'
      });
      linePath.style.strokeDasharray = '1600';
      linePath.style.strokeDashoffset = '1600';
      linePath.style.animation = 'none';
      svg.appendChild(linePath);
      requestAnimationFrame(() => {
        linePath.style.transition = 'stroke-dashoffset 1.1s ease';
        linePath.style.strokeDashoffset = '0';
      });

      points.forEach((pt, i) => {
        const dot = svgEl('circle', { cx: pt[0], cy: pt[1], r: 3.4, fill: p.surface, stroke: color, 'stroke-width': 2 });
        svg.appendChild(dot);
        const hit = svgEl('circle', { cx: pt[0], cy: pt[1], r: 12, fill: 'transparent' });
        hit.style.cursor = 'crosshair';
        hit.addEventListener('mouseenter', () => {
          guide.setAttribute('x1', pt[0]);
          guide.setAttribute('x2', pt[0]);
          guide.setAttribute('opacity', '0.5');
          const tip = host.querySelector('.chart-tooltip');
          if (tip) {
            tip.innerHTML = `<b>${s.name}: ${s.values[i].value}${s.suffix || ''}</b><br>${s.values[i].label}`;
            tip.style.left = `${(pt[0] / width) * 100}%`;
            tip.style.top = `${(pt[1] / height) * 100}%`;
            tip.classList.add('show');
          }
        });
        hit.addEventListener('mouseleave', () => {
          guide.setAttribute('opacity', '0');
          const tip = host.querySelector('.chart-tooltip');
          if (tip) tip.classList.remove('show');
        });
        svg.appendChild(hit);
      });
    });

    host.appendChild(svg);
    makeTooltip(host);

    if (config.legend !== false && series.length > 1) {
      const legend = document.createElement('div');
      legend.className = 'chart-legend';
      legend.innerHTML = series
        .map((s, i) => {
          const color = s.color || [p.cyan, p.green, p.blue][i % 3];
          return `<span><i style="background:${color}"></i>${s.name}</span>`;
        })
        .join('');
      host.appendChild(legend);
    }
  }

  /* -------------------------------------------------------
     COLUMN CHART
  ------------------------------------------------------- */

  function bars(host, config) {
    if (!host) return;
    const items = (config.items || []).filter((item) => item.value !== undefined && item.value !== null);
    if (!items.length) {
      empty(host, config.emptyMessage || 'Nothing to display yet.');
      return;
    }

    clear(host);
    const p = palette();
    const width = 720;
    const height = config.height || 230;
    const pad = { top: 22, right: 12, bottom: 34, left: 42 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const yMax = config.yMax || Math.max(...items.map((i) => Number(i.value) || 0), 1);
    const slot = plotW / items.length;
    const barW = Math.max(6, Math.min(slot * 0.62, 46));

    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': config.ariaLabel || 'Bar chart' });

    for (let i = 0; i <= 3; i++) {
      const y = pad.top + (plotH / 3) * i;
      svg.appendChild(svgEl('line', { x1: pad.left, x2: width - pad.right, y1: y, y2: y, stroke: p.line, 'stroke-width': 1, 'stroke-dasharray': i === 3 ? '0' : '3 5' }));
      const label = svgEl('text', { x: pad.left - 8, y: y + 4, 'text-anchor': 'end', fill: p.muted, 'font-size': 10, 'font-family': 'JetBrains Mono, monospace' });
      label.textContent = String(Math.round(yMax - (yMax / 3) * i));
      svg.appendChild(label);
    }

    const color = config.color || p.cyan;

    items.forEach((item, i) => {
      const value = Number(item.value) || 0;
      const h = Math.max(value > 0 ? 3 : 1, (value / yMax) * plotH);
      const x = pad.left + slot * i + (slot - barW) / 2;
      const y = pad.top + plotH - h;

      const rect = svgEl('rect', {
        x, y, width: barW, height: h, rx: 2,
        fill: item.color || color, opacity: value === 0 ? 0.28 : 0.9
      });
      rect.style.transformOrigin = `0 ${pad.top + plotH}px`;
      rect.style.transform = 'scaleY(0)';
      svg.appendChild(rect);
      requestAnimationFrame(() => {
        rect.style.transition = `transform .7s cubic-bezier(.2,.8,.3,1) ${i * 28}ms`;
        rect.style.transform = 'scaleY(1)';
      });

      const hit = svgEl('rect', { x: pad.left + slot * i, y: pad.top, width: slot, height: plotH, fill: 'transparent' });
      hit.style.cursor = 'crosshair';
      hit.addEventListener('mouseenter', () => {
        const tip = host.querySelector('.chart-tooltip');
        if (tip) {
          tip.innerHTML = `<b>${value}${config.suffix || ''}</b><br>${item.label}`;
          tip.style.left = `${((x + barW / 2) / width) * 100}%`;
          tip.style.top = `${(y / height) * 100}%`;
          tip.classList.add('show');
        }
      });
      hit.addEventListener('mouseleave', () => {
        const tip = host.querySelector('.chart-tooltip');
        if (tip) tip.classList.remove('show');
      });
      svg.appendChild(hit);

      const showEvery = Math.ceil(items.length / 8);
      if (i % showEvery === 0) {
        const label = svgEl('text', {
          x: x + barW / 2, y: height - 12, 'text-anchor': 'middle',
          fill: p.muted, 'font-size': 9.5, 'font-family': 'JetBrains Mono, monospace'
        });
        label.textContent = String(item.label).slice(0, 10);
        svg.appendChild(label);
      }
    });

    host.appendChild(svg);
    makeTooltip(host);
  }

  /* -------------------------------------------------------
     HORIZONTAL BARS
  ------------------------------------------------------- */

  function hbar(host, config) {
    if (!host) return;
    const items = config.items || [];
    if (!items.length) {
      empty(host, config.emptyMessage || 'No data available.');
      return;
    }

    clear(host);
    const p = palette();
    const max = Math.max(...items.map((i) => Number(i.value) || 0), 1);
    const color = config.color || p.cyan;

    const list = document.createElement('div');
    list.style.display = 'flex';
    list.style.flexDirection = 'column';
    list.style.gap = '13px';

    items.forEach((item, index) => {
      const row = document.createElement('div');
      row.innerHTML = `
        <div style="display:flex;justify-content:space-between;gap:12px;font-family:var(--font-data);font-size:12px;margin-bottom:6px">
          <span style="color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${item.label}</span>
          <strong style="color:${color};font-variant-numeric:tabular-nums">${item.display || item.value}</strong>
        </div>
        <div style="height:9px;background:var(--surface-3);border:1px solid var(--line);border-radius:2px;overflow:hidden">
          <i style="display:block;height:100%;width:0;background:linear-gradient(90deg,${color},${p.green});transition:width .8s cubic-bezier(.2,.8,.3,1) ${index * 70}ms"></i>
        </div>`;
      list.appendChild(row);
      const fill = row.querySelector('i');
      requestAnimationFrame(() => {
        fill.style.width = `${Math.max(3, ((Number(item.value) || 0) / max) * 100)}%`;
      });
    });

    host.appendChild(list);
  }

  /* -------------------------------------------------------
     DONUT
  ------------------------------------------------------- */

  function donut(host, config) {
    if (!host) return;
    const items = (config.items || []).filter((i) => Number(i.value) > 0);
    const total = items.reduce((sum, i) => sum + Number(i.value || 0), 0);

    if (!total) {
      empty(host, config.emptyMessage || 'No data available.');
      return;
    }

    clear(host);
    const p = palette();
    const colors = [p.cyan, p.green, p.blue, p.warn, p.danger];
    const size = 168;
    const radius = 62;
    const circumference = 2 * Math.PI * radius;

    const wrap = document.createElement('div');
    wrap.className = 'donut-row';

    const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': config.ariaLabel || 'Distribution' });
    const track = svgEl('circle', {
      cx: size / 2, cy: size / 2, r: radius, fill: 'none',
      stroke: p.surface, 'stroke-width': 18
    });
    svg.appendChild(track);

    let offset = 0;
    items.forEach((item, i) => {
      const fraction = Number(item.value) / total;
      const segment = svgEl('circle', {
        cx: size / 2, cy: size / 2, r: radius, fill: 'none',
        stroke: item.color || colors[i % colors.length],
        'stroke-width': 18,
        'stroke-dasharray': `${(fraction * circumference).toFixed(2)} ${circumference.toFixed(2)}`,
        'stroke-dashoffset': `${(-offset * circumference).toFixed(2)}`,
        transform: `rotate(-90 ${size / 2} ${size / 2})`
      });
      segment.style.opacity = '0';
      svg.appendChild(segment);
      requestAnimationFrame(() => {
        segment.style.transition = `opacity .5s ease ${i * 110}ms`;
        segment.style.opacity = '1';
      });
      offset += fraction;
    });

    const center = svgEl('text', {
      x: size / 2, y: size / 2 - 2, 'text-anchor': 'middle',
      fill: p.text, 'font-size': 24, 'font-family': 'JetBrains Mono, monospace', 'font-weight': 700
    });
    center.textContent = config.centerValue || String(total);
    svg.appendChild(center);

    const sub = svgEl('text', {
      x: size / 2, y: size / 2 + 18, 'text-anchor': 'middle',
      fill: p.muted, 'font-size': 9.5, 'font-family': 'JetBrains Mono, monospace'
    });
    sub.textContent = (config.centerLabel || 'TOTAL').toUpperCase();
    svg.appendChild(sub);

    const legend = document.createElement('div');
    legend.className = 'legend-list';
    legend.innerHTML = items
      .map((item, i) => {
        const color = item.color || colors[i % colors.length];
        const pct = Math.round((Number(item.value) / total) * 100);
        return `<div><i style="background:${color}"></i><span>${item.label}</span><strong>${item.value} · ${pct}%</strong></div>`;
      })
      .join('');

    wrap.appendChild(svg);
    wrap.appendChild(legend);
    host.appendChild(wrap);
  }

  /* -------------------------------------------------------
     ACTIVITY HEATMAP
  ------------------------------------------------------- */

  function heatmap(host, config) {
    if (!host) return;
    const days = config.days || [];
    if (!days.length) {
      empty(host, config.emptyMessage || 'No activity recorded yet.');
      return;
    }

    clear(host);
    const max = Math.max(...days.map((d) => d.tests || 0), 1);
    const grid = document.createElement('div');
    grid.className = 'heatmap';

    days.forEach((day) => {
      const cell = document.createElement('i');
      const tests = day.tests || 0;
      const level = tests === 0 ? 0 : Math.min(4, Math.ceil((tests / max) * 4));
      cell.dataset.level = String(level);
      cell.title = `${day.date}: ${tests} test${tests === 1 ? '' : 's'}${day.seconds ? ` · ${Math.round(day.seconds / 60)} min` : ''}`;
      grid.appendChild(cell);
    });

    host.appendChild(grid);

    const legend = document.createElement('div');
    legend.className = 'chart-legend';
    legend.innerHTML = `<span>Less</span>
      <span><i style="background:var(--surface-3);border:1px solid var(--line)"></i></span>
      <span><i style="background:rgba(var(--cyan-rgb),.35)"></i></span>
      <span><i style="background:rgba(var(--cyan-rgb),.7)"></i></span>
      <span><i style="background:var(--green)"></i></span>
      <span>More</span>`;
    host.appendChild(legend);
  }

  /* -------------------------------------------------------
     PERIODIC REFRESH (keeps colours correct after theme swap)
  ------------------------------------------------------- */

  document.addEventListener('tm:theme', () => {
    document.dispatchEvent(new CustomEvent('tm:charts:refresh'));
  });

  return { line, bars, hbar, donut, heatmap, empty, palette };
})();
