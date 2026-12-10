/**
 * Interactive animated visualizations for docs/methodology.html (AIndex v2).
 * Reads live build-time calibration parameters from #methodologyCalibrationData
 * so curves and formulas stay 100% synchronized with the live leaderboard.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function sigmoid(x) {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function el(tag, attrs = {}, text = '') {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  if (text) node.textContent = text;
  return node;
}

function loadCalibration() {
  const script = document.getElementById('methodologyCalibrationData');
  if (!script) return null;
  try {
    return JSON.parse(script.textContent || '{}');
  } catch {
    return null;
  }
}

const prefersReducedMotion =
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------------------------------------------------------------------------
 * 1. Animated 5-Stage Scoring Pipeline
 * ------------------------------------------------------------------------- */
function initPipelineViz(cal) {
  const root = document.getElementById('mvizPipeline');
  if (!root) return;

  const refDate = cal?.freshness?.reference_date || '2026-12-08';
  const cutoffDate = cal?.freshness?.cutoff_date || '2026-10-09';
  const stages = [
    {
      num: '1',
      name: 'Exact Observations',
      sub: '0–100 direct scores + 1 rep / family',
      detail:
        'Each model configuration retains only direct exact-configuration observations (never borrowed across effort tiers). One fixed representative per variantGroup enters calibration.',
      formula: 'rep(group) = max(variantPriority, asc slug)',
    },
    {
      num: '2',
      name: '60-Day Freshness',
      sub: 'Anchor / Specialist / Bridge / Frozen',
      detail: `Rolling 60-day window (${cutoffDate} → ${refDate}) automatically promotes fresh core tests to Active Anchors, enables active specialists, links retired tests as Historical Bridges, and isolates stale snapshots.`,
      formula: 'active_anchor: ≥50% recent · specialist: ≥5 recent',
    },
    {
      num: '3',
      name: '2PL-IRT Calibration',
      sub: 'Bounded a ∈ [0.58, 1.73] & difficulty d',
      detail:
        'Regularized L-BFGS-B MAP fits each benchmark’s difficulty d_j and discrimination a_j once per board on deduplicated representatives, then freezes (a_j, d_j) for all exact configs.',
      formula: 'p_ij = σ(a_j · (θ_ib − d_j)), N_eff = 10',
    },
    {
      num: '4',
      name: 'Active TCC (0–100)',
      sub: 'Solve θ_ib → project onto active anchors',
      detail:
        'Safeguarded 1D Newton-Raphson solves each model’s board ability θ_ib (with strict version deduplication and symmetric specialist cap 0.45), then projects onto the active anchor suite.',
      formula: 'TCC_ib = (100/|R_b|) · Σ σ(a_j · (θ_ib − d_j))',
    },
    {
      num: '5',
      name: 'AIndex v2 ±SE',
      sub: '24/24/25/17/10 + empirical ±SE',
      detail:
        'Weighted sum across five boards yields the final 0–100 score. Empirical residual dispersion φ_b propagates through the TCC slope to report honest ±SE and evidence tier.',
      formula: 'SE = √(Σ (w_b/100)² · SE_b²)',
    },
  ];

  const cardsWrap = root.querySelector('.mviz-pipeline');
  const detailBox = root.querySelector('.mviz-stage-detail');
  const playBtn = root.querySelector('[data-action="toggle-play"]');
  if (!cardsWrap || !detailBox) return;

  let activeIdx = 0;
  let playing = !prefersReducedMotion;
  let timer = null;

  cardsWrap.innerHTML = '';
  const buttons = stages.map((st, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mviz-stage';
    btn.innerHTML = `<span class="mviz-stage-num">${st.num}</span><span class="mviz-stage-name">${st.name}</span><span class="mviz-stage-sub">${st.sub}</span>`;
    btn.addEventListener('click', () => {
      activeIdx = idx;
      render();
      restartTimer();
    });
    cardsWrap.appendChild(btn);
    return btn;
  });

  function render() {
    buttons.forEach((btn, i) => {
      btn.classList.toggle('is-active', i === activeIdx);
      btn.setAttribute('aria-current', i === activeIdx ? 'step' : 'false');
    });
    const st = stages[activeIdx];
    detailBox.innerHTML = `<span><strong>Step ${st.num} · ${st.name}:</strong> ${st.detail}</span><code>${st.formula}</code>`;
    root.classList.toggle('is-paused', !playing);
    if (playBtn) {
      playBtn.textContent = playing ? 'Pause Tour' : 'Auto Tour';
      playBtn.setAttribute('aria-pressed', String(playing));
    }
  }

  function restartTimer() {
    if (timer) clearInterval(timer);
    if (!playing) return;
    timer = setInterval(() => {
      activeIdx = (activeIdx + 1) % stages.length;
      render();
    }, 3200);
  }

  if (playBtn) {
    playBtn.addEventListener('click', () => {
      playing = !playing;
      render();
      restartTimer();
    });
  }

  render();
  restartTimer();
}

/* ---------------------------------------------------------------------------
 * 2. Animated 60-Day Freshness Window & Cross-Era Bridge Timeline
 * ------------------------------------------------------------------------- */
function initFreshnessViz() {
  const root = document.getElementById('mvizFreshness');
  if (!root) return;

  const svgHost = root.querySelector('.mviz-svg-wrap');
  const caption = root.querySelector('.mviz-caption');
  const scrubber = root.querySelector('input[type="range"]');
  const playBtn = root.querySelector('[data-action="toggle-play"]');
  if (!svgHost || !scrubber || !caption) return;

  const tracks = [
    {
      label: 'Terminal-Bench v4.1',
      sub: 'New Core',
      start: 56,
      end: 100,
      role: 'core',
      y: 44,
    },
    {
      label: 'Terminal-Bench v4.0',
      sub: 'Prior Core',
      start: 10,
      end: 72,
      role: 'core',
      y: 88,
    },
    {
      label: 'FrontierPhysics',
      sub: 'Active Specialist',
      start: 62,
      end: 100,
      role: 'specialist',
      y: 132,
    },
    {
      label: 'Static Snapshot (Sep)',
      sub: 'Frozen Snapshot',
      start: 8,
      end: 48,
      role: 'frozen',
      y: 176,
    },
  ];

  // Window width = 26 timeline units (~60 days)
  const WIN_W = 26;
  const X0 = 166;
  const X1 = 688;
  const toX = (t) => X0 + (t / 100) * (X1 - X0);

  let pos = 100; // 40..100
  let playing = !prefersReducedMotion;
  let rafId = null;
  let lastTs = 0;

  const svg = el('svg', {
    viewBox: '0 0 720 226',
    class: 'mviz-svg',
    role: 'img',
    'aria-label': 'Rolling 60-day freshness window and cross-era bridge animation',
  });

  // Subtle background axes
  svg.appendChild(el('rect', { x: X0, y: 18, width: X1 - X0, height: 184, rx: 6, fill: '#ffffff', stroke: '#dce2ec' }));
  for (const [t, lbl] of [[0, '2026 Q1'], [33, '2026 Q2'], [66, '2026 Q3'], [100, 'Dec 2026']]) {
    const x = toX(t);
    svg.appendChild(el('line', { x1: x, y1: 18, x2: x, y2: 202, stroke: '#edf1f7', 'stroke-width': 1 }));
    svg.appendChild(el('text', { x, y: 218, 'text-anchor': 'middle', fill: '#697386', 'font-size': 11, 'font-weight': 600 }, lbl));
  }

  // Sliding 60-day window highlight
  const winRect = el('rect', {
    x: toX(74),
    y: 18,
    width: toX(100) - toX(74),
    height: 184,
    rx: 4,
    fill: 'rgba(15, 118, 110, 0.09)',
    stroke: '#0f766e',
    'stroke-width': 1.5,
    'stroke-dasharray': '5 4',
  });
  const winLabel = el('text', { x: toX(87), y: 13, 'text-anchor': 'middle', fill: '#0f766e', 'font-size': 11, 'font-weight': 800 }, '60-Day Freshness Window');
  svg.appendChild(winRect);
  svg.appendChild(winLabel);

  // Equating bridge connector between v4.0 and v4.1 in overlap region [56..72]
  const bridgeGroup = el('g', { opacity: 0.9 });
  const bx1 = toX(58);
  const bx2 = toX(70);
  bridgeGroup.appendChild(
    el('rect', {
      x: bx1,
      y: 44,
      width: bx2 - bx1,
      height: 44,
      rx: 4,
      fill: 'rgba(185, 91, 28, 0.14)',
      stroke: '#b95b1c',
      'stroke-dasharray': '3 3',
      'stroke-width': 1.2,
    }),
  );
  bridgeGroup.appendChild(
    el('text', { x: (bx1 + bx2) / 2, y: 70, 'text-anchor': 'middle', fill: '#b95b1c', 'font-size': 10, 'font-weight': 800 }, 'Bridge'),
  );
  svg.appendChild(bridgeGroup);

  const trackNodes = tracks.map((tr) => {
    svg.appendChild(el('text', { x: 10, y: tr.y + 4, fill: '#151922', 'font-size': 11.5, 'font-weight': 700 }, tr.label));
    const barBg = el('rect', {
      x: toX(tr.start),
      y: tr.y - 10,
      width: toX(tr.end) - toX(tr.start),
      height: 20,
      rx: 10,
      fill: '#98a2b3',
      opacity: 0.85,
    });
    const badge = el('text', {
      x: toX(tr.start) + 10,
      y: tr.y + 4,
      fill: '#ffffff',
      'font-size': 10.5,
      'font-weight': 800,
    });
    svg.appendChild(barBg);
    svg.appendChild(badge);
    return { tr, barBg, badge };
  });

  svgHost.innerHTML = '';
  svgHost.appendChild(svg);

  function classifyAt(tr, now) {
    const winStart = now - WIN_W;
    const activeOverlap = Math.max(0, Math.min(tr.end, now) - Math.max(tr.start, winStart));
    const inWindow = activeOverlap >= 6;
    if (tr.start > now) {
      return { tier: 'Not Yet Released', color: '#cbd5e1', opacity: 0.35 };
    }
    if (tr.role === 'core') {
      if (inWindow) return { tier: 'Active Anchor', color: '#0f766e', opacity: 0.94 };
      return { tier: 'Historical Bridge', color: '#b95b1c', opacity: 0.88 };
    }
    if (tr.role === 'specialist') {
      if (inWindow) return { tier: 'Active Specialist', color: '#315c96', opacity: 0.92 };
      return { tier: 'Frozen (Isolated)', color: '#98a2b3', opacity: 0.6 };
    }
    if (inWindow) return { tier: 'Active Specialist', color: '#315c96', opacity: 0.92 };
    return { tier: 'Frozen (Isolated)', color: '#98a2b3', opacity: 0.55 };
  }

  function renderFrame() {
    const winStart = Math.max(0, pos - WIN_W);
    const wx = toX(winStart);
    const ww = toX(pos) - wx;
    winRect.setAttribute('x', wx.toFixed(1));
    winRect.setAttribute('width', ww.toFixed(1));
    winLabel.setAttribute('x', (wx + ww / 2).toFixed(1));

    const v41Released = pos >= 58;
    bridgeGroup.setAttribute('opacity', v41Released ? '1' : '0.15');

    for (const { tr, barBg, badge } of trackNodes) {
      const state = classifyAt(tr, pos);
      const visEnd = Math.min(tr.end, pos);
      const w = Math.max(0, toX(visEnd) - toX(tr.start));
      barBg.setAttribute('width', Math.max(w, tr.start <= pos ? 18 : 0).toFixed(1));
      barBg.setAttribute('fill', state.color);
      barBg.setAttribute('opacity', String(state.opacity));
      badge.textContent = w > 118 ? state.tier : '';
    }

    scrubber.value = String(Math.round(pos));
    if (pos < 58) {
      caption.innerHTML =
        '<strong>Earlier Era (v4.0 Active):</strong> <code>Terminal-Bench v4.0</code> is the Active Anchor and the September snapshot still falls inside the 60-day window.';
    } else if (pos < 78) {
      caption.innerHTML =
        '<strong>Generation Handoff (Overlap Bridge):</strong> Models tested on both <code>v4.0</code> and <code>v4.1</code> calibrate the difficulty shift between generations so scores remain continuous.';
    } else {
      caption.innerHTML =
        '<strong>Current Live Window (Dec 2026):</strong> <code>v4.1</code> is the Active Anchor, retired <code>v4.0</code> automatically becomes a <strong>Historical Bridge</strong>, and the unrefreshed September snapshot isolates cleanly as <strong>Frozen</strong>.';
    }
  }

  function step(ts) {
    if (!playing) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    pos += dt * 11;
    if (pos > 106) pos = 36;
    renderFrame();
    rafId = requestAnimationFrame(step);
  }

  function syncPlayUi() {
    if (playBtn) {
      playBtn.textContent = playing ? 'Pause Timeline' : 'Play Timeline';
      playBtn.setAttribute('aria-pressed', String(playing));
    }
  }

  scrubber.addEventListener('input', () => {
    playing = false;
    syncPlayUi();
    pos = Number(scrubber.value);
    renderFrame();
  });

  if (playBtn) {
    playBtn.addEventListener('click', () => {
      playing = !playing;
      lastTs = 0;
      syncPlayUi();
      if (playing) {
        if (pos >= 100) pos = 36;
        rafId = requestAnimationFrame(step);
      } else if (rafId) {
        cancelAnimationFrame(rafId);
      }
    });
  }

  syncPlayUi();
  renderFrame();
  if (playing) {
    pos = 40;
    rafId = requestAnimationFrame(step);
  }
}

/* ---------------------------------------------------------------------------
 * 3. Interactive Live 2PL-IRT & TCC Simulator (Real Fitted Parameters!)
 * ------------------------------------------------------------------------- */
function initIrtTccViz(cal) {
  const root = document.getElementById('mvizIrtTcc');
  if (!root || !cal?.boards) return;

  const boardBtnsWrap = root.querySelector('[data-role="board-tabs"]');
  const svgHost = root.querySelector('.mviz-svg-wrap');
  const slider = root.querySelector('input[type="range"]');
  const thetaReadout = root.querySelector('.mviz-theta-readout');
  const tccValue = root.querySelector('.mviz-tcc-value');
  const predList = root.querySelector('.mviz-pred-list');
  const sweepBtn = root.querySelector('[data-action="sweep"]');
  const presetBtns = root.querySelectorAll('[data-theta]');
  if (!boardBtnsWrap || !svgHost || !slider || !predList) return;

  const BOARD_META = [
    ['coding', 'Coding (24%)'],
    ['agentic-tool-work', 'Agentic (24%)'],
    ['hard-reasoning', 'Reasoning (25%)'],
    ['knowledge-science', 'Knowledge (17%)'],
    ['instruction-context', 'Context (10%)'],
  ];

  let activeBoard = 'coding';
  let theta = 2.4;
  let sweeping = false;
  let sweepDir = 1;
  let rafId = null;
  let lastTs = 0;

  const THETA_MIN = -1.5;
  const THETA_MAX = 4.5;
  const PX0 = 46;
  const PX1 = 446;
  const PY0 = 18;
  const PY1 = 216;
  const toX = (t) => PX0 + ((t - THETA_MIN) / (THETA_MAX - THETA_MIN)) * (PX1 - PX0);
  const toY = (pct) => PY1 - (pct / 100) * (PY1 - PY0);

  boardBtnsWrap.innerHTML = '';
  const tabButtons = BOARD_META.map(([id, label]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mviz-btn';
    btn.textContent = label;
    btn.addEventListener('click', () => {
      activeBoard = id;
      rebuildSvg();
      updateDynamic();
    });
    boardBtnsWrap.appendChild(btn);
    return [id, btn];
  });

  let markerLine = null;
  let markerHLine = null;
  let tccDot = null;
  let itemDots = [];
  let enabledItems = [];
  let activeAnchors = [];

  function curvePath(fn) {
    const pts = [];
    for (let i = 0; i <= 72; i++) {
      const t = THETA_MIN + (i / 72) * (THETA_MAX - THETA_MIN);
      pts.push(`${i === 0 ? 'M' : 'L'}${toX(t).toFixed(1)},${toY(fn(t)).toFixed(1)}`);
    }
    return pts.join(' ');
  }

  function tccAt(t) {
    if (!activeAnchors.length) return 0;
    const sum = activeAnchors.reduce((acc, it) => acc + sigmoid(it.a * (t - it.d)) * 100, 0);
    return sum / activeAnchors.length;
  }

  function rebuildSvg() {
    tabButtons.forEach(([id, btn]) => {
      const on = id === activeBoard;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });

    const board = cal.boards[activeBoard];
    enabledItems = (board?.items || []).filter((it) => it.enabled);
    activeAnchors = enabledItems.filter((it) => it.tier === 'active_anchor');

    const svg = el('svg', {
      viewBox: '0 0 470 248',
      class: 'mviz-svg',
      role: 'img',
      'aria-label': `2PL-IRT and TCC curve simulator for ${activeBoard}`,
    });

    // Plot area & gridlines
    svg.appendChild(el('rect', { x: PX0, y: PY0, width: PX1 - PX0, height: PY1 - PY0, fill: '#ffffff', stroke: '#dce2ec', rx: 4 }));
    for (const pct of [0, 25, 50, 75, 100]) {
      const y = toY(pct);
      svg.appendChild(el('line', { x1: PX0, y1: y, x2: PX1, y2: y, stroke: '#edf1f7', 'stroke-width': 1 }));
      svg.appendChild(el('text', { x: PX0 - 7, y: y + 4, 'text-anchor': 'end', fill: '#697386', 'font-size': 10, 'font-weight': 600 }, `${pct}`));
    }
    for (const t of [-1, 0, 1, 2, 3, 4]) {
      const x = toX(t);
      svg.appendChild(el('line', { x1: x, y1: PY0, x2: x, y2: PY1, stroke: '#edf1f7', 'stroke-width': 1 }));
      svg.appendChild(el('text', { x, y: PY1 + 15, 'text-anchor': 'middle', fill: '#697386', 'font-size': 10, 'font-weight': 600 }, `θ=${t}`));
    }
    svg.appendChild(el('text', { x: (PX0 + PX1) / 2, y: 242, 'text-anchor': 'middle', fill: '#697386', 'font-size': 10.5, 'font-weight': 700 }, 'Latent Board Ability (θ)'));

    // Item S-curves
    itemDots = [];
    for (const it of enabledItems) {
      const color =
        it.tier === 'active_anchor'
          ? 'rgba(15, 118, 110, 0.42)'
          : it.tier === 'active_specialist'
          ? 'rgba(49, 92, 150, 0.36)'
          : 'rgba(185, 91, 28, 0.38)';
      const dash = it.tier === 'bridge' ? '4 4' : it.tier === 'active_specialist' ? '2 3' : '';
      const attrs = {
        d: curvePath((t) => sigmoid(it.a * (t - it.d)) * 100),
        fill: 'none',
        stroke: color,
        'stroke-width': it.tier === 'active_anchor' ? 1.8 : 1.3,
      };
      if (dash) attrs['stroke-dasharray'] = dash;
      svg.appendChild(el('path', attrs));

      const dotColor =
        it.tier === 'active_anchor' ? '#0f766e' : it.tier === 'active_specialist' ? '#315c96' : '#b95b1c';
      const dot = el('circle', { cx: toX(theta), cy: toY(50), r: 3.2, fill: dotColor, opacity: 0.85 });
      itemDots.push({ it, dot });
    }

    // Bold Active-Anchor TCC curve
    svg.appendChild(
      el('path', {
        d: curvePath(tccAt),
        fill: 'none',
        stroke: '#0f766e',
        'stroke-width': 3.2,
        'stroke-linecap': 'round',
      }),
    );

    // Dynamic crosshair lines + dots
    markerLine = el('line', { x1: toX(theta), y1: PY0, x2: toX(theta), y2: PY1, stroke: '#151922', 'stroke-width': 1.2, 'stroke-dasharray': '3 3', opacity: 0.55 });
    markerHLine = el('line', { x1: PX0, y1: toY(50), x2: toX(theta), y2: toY(50), stroke: '#0f766e', 'stroke-width': 1.3, 'stroke-dasharray': '3 3', opacity: 0.7 });
    svg.appendChild(markerLine);
    svg.appendChild(markerHLine);
    for (const { dot } of itemDots) svg.appendChild(dot);

    tccDot = el('circle', { cx: toX(theta), cy: toY(50), r: 6, fill: '#0f766e', stroke: '#ffffff', 'stroke-width': 2.2 });
    svg.appendChild(tccDot);

    svgHost.innerHTML = '';
    svgHost.appendChild(svg);

    // Build prediction bar rows once per board
    predList.innerHTML = '';
    for (const it of enabledItems) {
      const row = document.createElement('div');
      row.className = 'mviz-pred-row';
      row.dataset.key = it.key;
      const tierTag = it.tier === 'active_anchor' ? 'Anchor' : it.tier === 'active_specialist' ? 'Spec' : 'Bridge';
      row.innerHTML = `<div class="mviz-pred-head"><span class="mviz-pred-name" title="${it.label}">${it.label} <small style="color:var(--muted);font-weight:600">(${tierTag}, d=${it.d >= 0 ? '+' : ''}${it.d.toFixed(2)})</small></span><span class="mviz-pred-pct">0.0%</span></div><div class="mviz-pred-track"><div class="mviz-pred-fill is-${it.tier}" style="width:0%"></div></div>`;
      predList.appendChild(row);
    }
  }

  function updateDynamic() {
    const score = tccAt(theta);
    const cx = toX(theta);
    const cy = toY(score);

    if (markerLine) {
      markerLine.setAttribute('x1', cx.toFixed(1));
      markerLine.setAttribute('x2', cx.toFixed(1));
    }
    if (markerHLine) {
      markerHLine.setAttribute('y1', cy.toFixed(1));
      markerHLine.setAttribute('y2', cy.toFixed(1));
      markerHLine.setAttribute('x2', cx.toFixed(1));
    }
    if (tccDot) {
      tccDot.setAttribute('cx', cx.toFixed(1));
      tccDot.setAttribute('cy', cy.toFixed(1));
    }
    for (const { it, dot } of itemDots) {
      const pct = sigmoid(it.a * (theta - it.d)) * 100;
      dot.setAttribute('cx', cx.toFixed(1));
      dot.setAttribute('cy', toY(pct).toFixed(1));
    }

    slider.value = theta.toFixed(2);
    if (thetaReadout) thetaReadout.textContent = `θ = ${theta >= 0 ? '+' : ''}${theta.toFixed(2)}`;
    if (tccValue) tccValue.textContent = score.toFixed(1);

    const rows = predList.querySelectorAll('.mviz-pred-row');
    enabledItems.forEach((it, idx) => {
      const pct = sigmoid(it.a * (theta - it.d)) * 100;
      const row = rows[idx];
      if (!row) return;
      const pctEl = row.querySelector('.mviz-pred-pct');
      const fillEl = row.querySelector('.mviz-pred-fill');
      if (pctEl) pctEl.textContent = `${pct.toFixed(1)}%`;
      if (fillEl) fillEl.style.width = `${pct.toFixed(1)}%`;
    });
  }

  function stepSweep(ts) {
    if (!sweeping) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    theta += sweepDir * dt * 1.15;
    if (theta >= 3.8) {
      theta = 3.8;
      sweepDir = -1;
    } else if (theta <= -0.6) {
      theta = -0.6;
      sweepDir = 1;
    }
    updateDynamic();
    rafId = requestAnimationFrame(stepSweep);
  }

  function setSweeping(next) {
    sweeping = next;
    lastTs = 0;
    if (sweepBtn) {
      sweepBtn.textContent = sweeping ? 'Stop Sweep' : 'Animate θ';
      sweepBtn.setAttribute('aria-pressed', String(sweeping));
    }
    if (sweeping) {
      rafId = requestAnimationFrame(stepSweep);
    } else if (rafId) {
      cancelAnimationFrame(rafId);
    }
  }

  slider.addEventListener('input', () => {
    setSweeping(false);
    theta = Number(slider.value);
    updateDynamic();
  });

  if (sweepBtn) {
    sweepBtn.addEventListener('click', () => setSweeping(!sweeping));
  }

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      setSweeping(false);
      theta = Number(btn.dataset.theta);
      updateDynamic();
    });
  });

  rebuildSvg();
  updateDynamic();
}

/* ---------------------------------------------------------------------------
 * 4. Empirical ±SE Uncertainty & Symmetric Specialist Interactive Explorer
 * ------------------------------------------------------------------------- */
function initSeAndSpecialistViz() {
  const root = document.getElementById('mvizSeSpec');
  if (!root) return;

  // Part A: Evidence Tier ±SE Bell Curve
  const tierBtns = root.querySelectorAll('[data-se-tier]');
  const seSvgHost = root.querySelector('[data-role="se-svg"]');
  const seStats = root.querySelector('[data-role="se-stats"]');

  const TIERS = {
    full: {
      label: 'Full Active (10/10 anchors)',
      pillClass: '',
      mean: 58.0,
      se: 2.68,
      color: '#0f766e',
      note: 'All 10 active anchors observed → highest Fisher information I(θ) → tightest empirical ±SE.',
    },
    partial: {
      label: 'Partial Active (5/10 anchors)',
      pillClass: 'is-partial',
      mean: 58.0,
      se: 3.95,
      color: '#315c96',
      note: 'Half of active anchors observed + bridges → same unbiased expected score, wider ±SE instead of a missing-as-zero cliff.',
    },
    bridge: {
      label: 'Historical Bridge (0/10 active)',
      pillClass: 'is-bridge',
      mean: 58.0,
      se: 5.45,
      color: '#b95b1c',
      note: 'Linked strictly through historical bridges → fairly equated onto the active TCC scale with transparent uncertainty.',
    },
  };

  let curTier = 'full';
  let animSe = TIERS.full.se;
  let targetSe = TIERS.full.se;
  let seRaf = null;

  const seSvg = el('svg', { viewBox: '0 0 340 120', class: 'mviz-svg', role: 'img', 'aria-label': 'Empirical ±SE density curve' });
  seSvg.appendChild(el('line', { x1: 20, y1: 96, x2: 320, y2: 96, stroke: '#dce2ec', 'stroke-width': 1.5 }));
  for (const sc of [40, 50, 58, 66, 76]) {
    const x = 20 + ((sc - 36) / 44) * 300;
    seSvg.appendChild(el('text', { x, y: 112, 'text-anchor': 'middle', fill: '#697386', 'font-size': 9.5, 'font-weight': 600 }, String(sc)));
  }
  const ciBand = el('rect', { x: 140, y: 18, width: 40, height: 78, fill: 'rgba(15,118,110,0.12)', rx: 3 });
  const bellFill = el('path', { fill: 'rgba(15,118,110,0.18)', stroke: 'none' });
  const bellStroke = el('path', { fill: 'none', stroke: '#0f766e', 'stroke-width': 2.5 });
  const meanLine = el('line', { x1: 170, y1: 16, x2: 170, y2: 96, stroke: '#151922', 'stroke-dasharray': '3 3', 'stroke-width': 1.2 });
  seSvg.appendChild(ciBand);
  seSvg.appendChild(bellFill);
  seSvg.appendChild(bellStroke);
  seSvg.appendChild(meanLine);
  if (seSvgHost) {
    seSvgHost.innerHTML = '';
    seSvgHost.appendChild(seSvg);
  }

  function drawSeBell(seVal, color) {
    const xOf = (s) => 20 + ((s - 36) / 44) * 300;
    const mean = 58.0;
    const peak = 1 / (2.68 * Math.sqrt(2 * Math.PI));
    const pts = [];
    for (let i = 0; i <= 68; i++) {
      const s = 36 + (i / 68) * 44;
      const z = (s - mean) / seVal;
      const pdf = Math.exp(-0.5 * z * z) / (seVal * Math.sqrt(2 * Math.PI));
      const y = 96 - Math.min(1, pdf / peak) * 74;
      pts.push([xOf(s), y]);
    }
    const dLine = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const dFill = `${dLine} L${xOf(80).toFixed(1)},96 L${xOf(36).toFixed(1)},96 Z`;
    bellStroke.setAttribute('d', dLine);
    bellStroke.setAttribute('stroke', color);
    bellFill.setAttribute('d', dFill);
    bellFill.setAttribute('fill', color);
    bellFill.setAttribute('fill-opacity', '0.16');
    const lx = xOf(mean - seVal);
    const rx = xOf(mean + seVal);
    ciBand.setAttribute('x', lx.toFixed(1));
    ciBand.setAttribute('width', (rx - lx).toFixed(1));
    ciBand.setAttribute('fill', color);
    ciBand.setAttribute('fill-opacity', '0.11');
  }

  function animateSe() {
    const diff = targetSe - animSe;
    if (Math.abs(diff) < 0.02 || prefersReducedMotion) {
      animSe = targetSe;
      drawSeBell(animSe, TIERS[curTier].color);
      seRaf = null;
      return;
    }
    animSe += diff * 0.2;
    drawSeBell(animSe, TIERS[curTier].color);
    seRaf = requestAnimationFrame(animateSe);
  }

  function selectTier(key) {
    curTier = key;
    const cfg = TIERS[key];
    targetSe = cfg.se;
    tierBtns.forEach((b) => {
      const on = b.dataset.seTier === key;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    if (seStats) {
      seStats.innerHTML = `<span class="mviz-se-pill ${cfg.pillClass}">${cfg.label}</span><span><strong>${cfg.mean.toFixed(1)} ± ${cfg.se.toFixed(2)}</strong></span><div style="width:100%;color:var(--muted);font-size:11.5px;line-height:1.45">${cfg.note}</div>`;
    }
    if (!seRaf) seRaf = requestAnimationFrame(animateSe);
  }

  tierBtns.forEach((b) => b.addEventListener('click', () => selectTier(b.dataset.seTier)));
  selectTier('full');

  // Part B: Symmetric Specialist Residual Explorer
  const specSlider = root.querySelector('[data-role="spec-slider"]');
  const symBar = root.querySelector('.mviz-sym-bar');
  const specOut = root.querySelector('[data-role="spec-out"]');
  if (specSlider && symBar && specOut) {
    const updateSpec = () => {
      const obs = Number(specSlider.value); // 0..100, expected = 50
      const resid = obs - 50;
      // Bounded symmetric TCC impact under 0.45 cap (illustrative ~ +/- 1.8 pts max)
      const delta = Math.tanh(resid / 34) * 1.85;
      const pctW = Math.min(48, (Math.abs(delta) / 1.9) * 48);
      if (delta >= 0) {
        symBar.style.left = '50%';
        symBar.style.width = `${pctW.toFixed(1)}%`;
        symBar.style.background = '#0f766e';
      } else {
        symBar.style.left = `${(50 - pctW).toFixed(1)}%`;
        symBar.style.width = `${pctW.toFixed(1)}%`;
        symBar.style.background = '#b4235a';
      }
      const sign = delta > 0.005 ? '+' : '';
      const verdict =
        Math.abs(resid) < 3
          ? 'Matches anchor expectation → ~0 shift'
          : resid > 0
          ? 'Exceeds expectation → raises θ symmetrically (capped at 0.45 weight)'
          : 'Below expectation → lowers θ symmetrically (no one-sided cherry-picking)';
      specOut.innerHTML = `<span>Observed <strong>${obs}%</strong> vs Expected <strong>50%</strong></span><span>TCC Shift: <strong style="color:${delta >= 0 ? 'var(--accent)' : 'var(--accent-4)'}">${sign}${delta.toFixed(2)} pts</strong></span><div style="width:100%;color:var(--muted);font-size:11.5px;line-height:1.45">${verdict}</div>`;
    };
    specSlider.addEventListener('input', updateSpec);
    updateSpec();
  }
}

function initAll() {
  const cal = loadCalibration();
  initPipelineViz(cal);
  initFreshnessViz();
  initIrtTccViz(cal);
  initSeAndSpecialistViz();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAll);
  } else {
    initAll();
  }
}
