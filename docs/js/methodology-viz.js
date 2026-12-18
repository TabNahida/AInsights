/**
 * Interactive animated visualizations and full ZH/EN bilingual controller
 * for docs/methodology.html (AIndex v2 · Continuous 2PL-IRT with Anchor-First FPC).
 * Reads live build-time calibration parameters from #methodologyCalibrationData
 * so curves, tables, and formulas stay 100% synchronized with the live leaderboard.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const LANGUAGE_STORAGE_KEY = 'ainsights-language';
const DEFAULT_LANGUAGE = 'zh-CN';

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

function normalizeLang(raw) {
  if (!raw) return null;
  const low = String(raw).trim().toLowerCase();
  if (low === 'en' || low.startsWith('en-')) return 'en';
  if (low === 'zh' || low.startsWith('zh-')) return 'zh-CN';
  return null;
}

function detectInitialLanguage() {
  try {
    const params = new URLSearchParams(window.location.search || '');
    const fromQuery = normalizeLang(params.get('lang'));
    if (fromQuery) return fromQuery;
  } catch {
    // ignore URL parsing issues in synthetic test DOMs
  }
  try {
    const stored = normalizeLang(window.localStorage?.getItem(LANGUAGE_STORAGE_KEY));
    if (stored) return stored;
  } catch {
    // ignore storage restrictions
  }
  return DEFAULT_LANGUAGE;
}

const prefersReducedMotion =
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------------------------------------------------------------------------
 * Bilingual Static Copy Dictionary (ZH overlays over English SSR fallback)
 * ------------------------------------------------------------------------- */
function buildZhCopy(cal) {
  const fr = cal?.freshness || {};
  const p = cal?.params || {};
  const winDays = fr.window_days ?? 60;
  const refDate = fr.reference_date || '最新模型发布日';
  const cutoffDate = fr.cutoff_date || `-${winDays}天`;
  const aLo = p.a_lo || '0.41';
  const aHi = p.a_hi || '2.46';
  const nEff = p.n_eff ?? 10;
  const scoreSd = p.scoring_prior_theta_sd ?? 4.5;
  const epsLo = p.score_eps ?? 0.005;
  const epsHiCap = (1 - (p.score_eps_upper ?? 0.03)).toFixed(2);
  const fpcMinOv = p.fpc_min_direct_overlap ?? 15;
  const specCap = Number(p.specialist_budget ?? 0.45).toFixed(2);
  const weightsSlash = p.weights_slash || '24/24/25/17/10';
  const weightsPctZh = p.weights_pct_zh || '24%、24%、25%、17%、10%';
  const formulaTermsZh =
    p.formula_terms_zh ||
    '0.24 × 代码 + 0.24 × 智能体 + 0.25 × 推理 + 0.17 × 知识 + 0.10 × 上下文';

  return {
    pageTitle: 'AInsights Index 方法论 - AI Insights Analysis',
    navHome: '首页',
    navRanking: '完整排名',
    navCompare: '模型对比',
    navSources: '数据源',
    heroEyebrow: '方法论 · AIndex v2（连续 2PL-IRT · 锚点优先跨代等值）',
    heroTitle: 'AInsights Index 计算方法论',
    heroDesc: `AIndex v2 使用正则化连续双参数项目反应理论（2PL-IRT）与三阶段锚点优先固定参数等值（Anchor-First FPC），在五大能力板块（${weightsPctZh}）上分别估计模型的潜在能力。系统通过自动 ${winDays} 天新鲜度分层筛选当前的活跃锚点与活跃专项评测，在不扭曲活跃量尺、不惩罚早期旗舰模型、也不产生“缺失记零断崖”的前提下将历史桥梁评测等值映射到统一量尺，并通过测验特征曲线（TCC）投影到直观的 0–100 预期得分，同时发布经验校准的 ±SE 不确定度。`,
    glanceTitle: '默认排名计算总览',
    pipeHeader: '交互式计分流水线 · 点击任意步骤查看细节',
    step1:
      '保留精确配置下的 0–100 直接实测分数（绝不跨推理档位借分），并在校准前按 <code>variantPriority</code> 降序、slug 升序为每个 <code>variantGroup</code> 选定唯一固定代表模型。',
    step2: `基于滚动 ${winDays} 天窗口（当前参考窗口：<code>${cutoffDate}</code> 至 <code>${refDate}</code>），确定性地将每个能力池中的评测划分为<strong>活跃锚点（Active Anchor）</strong>、<strong>活跃专项（Active Specialist）</strong>、<strong>历史桥梁（Historical Bridge）</strong>或<strong>冻结快照（Frozen Snapshot</strong>，更新前自动隔离）。`,
    step3: `采用三阶段<strong>锚点优先固定参数校准（Anchor-First FPC）</strong>逐板块拟合有界连续 2PL-IRT 题目难度（<code>d_j</code>）与区分度（<code>a_j ∈ [${aLo}, ${aHi}]</code>）：先仅用活跃锚点校准并锁定基准量尺；再将具备足够锚点重叠（≥ ${fpcMinOv} 个全锚点重叠模型）的活跃专项与历史桥梁直接等值到规范锚点能力 <code>θ</code> 并锁定；最后在保持前两阶段参数冻结的前提下联合校准稀疏远古桥梁。`,
    step4: `使用放宽的评分先验（<code>σ_score = ${scoreSd}</code>，消除前沿模型向均值收缩的偏误）、饱和上限保护（<code>y ≤ ${epsHiCap}</code>，防止 98–99% 饱和旧题在 logit 空间爆炸）、严格同家族版本去重及对称专项权重上限（${specCap}），求解各模型精准的 MAP 板块能力 <code>θ_ib</code>，再通过测验特征曲线（TCC，0–100）投影到活跃锚点套件。`,
    step5: `按固定权重（${weightsSlash}）加权汇总五大板块 TCC 得分，输出最终 0–100 的 AIndex v2 指数、基于经验离散度校准的 <code>±SE</code> 不确定度，以及明确的证据层级（<code>全活跃覆盖</code> / <code>部分活跃</code> / <code>历史桥梁</code>）。`,
    boardsTitle: `五大能力板块（${weightsSlash}）`,
    boardsDesc:
      '每个能力板块汇聚对应维度的独立评测基准。板块权重在更新之间保持固定，而活跃锚点套件会随着新评测上线与旧评测退役自动演进。',
    thBoard: '能力板块',
    thWeight: '权重',
    thAnchors: `活跃锚点（近 ${winDays} 天）`,
    thSpecialists: '活跃专项',
    thBridges: '历史桥梁',
    freshTitle: `自动 ${winDays} 天新鲜度分层`,
    freshDesc: `评测基准每隔数月便会饱和或退役。为避免写死静态测试集导致旧题停更后误伤新发布模型，AIndex v2 会相对于数据集中最新模型的发布日期，自动评估每个评测的近期覆盖率：`,
    tierAnchor: `<strong>活跃锚点（Active Anchor）</strong>：在最近 ${winDays} 天发布模型中覆盖率 ≥ 50% 的核心家族评测（同一评测家族至多保留一个最新版本）。它们共同定义 0–100 的 TCC 参考刻度。`,
    tierSpec: `<strong>活跃专项（Active Specialist）</strong>：最近 ${winDays} 天内至少有 5 条实测记录的独立专项评测。采用<strong>对称计分</strong>（高于预期加分、低于预期扣分），单板块合计权重上限为 ${specCap}。`,
    tierBridge:
      '<strong>历史桥梁（Historical Bridge）</strong>：累计观测数 ≥ 10 的早期或已退役核心家族评测。通过锚点优先 FPC 等值映射到锁定的活跃锚点量尺，且仅在对应板块缺失活跃锚点时生效（该板块活跃锚点全齐时权重为 0），保证新老模型完全对称、既无系统性时代压低也无“缺考记零”断崖。',
    tierFrozen: `<strong>冻结快照（Frozen Snapshot）</strong>：最近 ${winDays} 天观测数不足 5 条的静态快照会自动从实时计分中隔离（仍可在「测试项」页面浏览），一旦上游恢复更新即自动重新激活。`,
    freshVizHeader: `动态 ${winDays} 天滑动窗口与跨代桥梁示意`,
    freshTimeline: '时间轴',
    freshRolling: `滚动 ${winDays} 天`,
    legAnchor: '活跃锚点',
    legSpec: '活跃专项',
    legBridge: '历史桥梁',
    legFrozen: '冻结（已隔离）',
    irtTitle: '连续 2PL-IRT 校准、锚点优先跨代等值与 TCC 0–100 分',
    irtP1: `对每条实测百分比分数 <code>y_ij ∈ (0, 1)</code>（裁剪至 <code>[${epsLo}, ${epsHiCap}]</code>，避免已饱和的 98–99% 旧评测在 logit 空间发生极端外推），连续分数 logit 2PL-IRT 将模型预期正确率建模为：`,
    irtP2: `<code>p_ij = σ(a_j × (θ_ib − d_j))</code>，其中有界区分度 <code>a_j ∈ [${aLo}, ${aHi}]</code>，有效样本精度 <code>N_eff = ${nEff}</code>。`,
    irtP3: `<strong>三阶段锚点优先固定参数校准（Anchor-First FPC）</strong>可彻底防止数百个未测新锚点的早期模型扭曲活跃量尺或压弯桥梁斜率：（1）首先仅用活跃锚点在锚点覆盖代表模型上拟合并冻结 <code>(a, d)</code>；（2）再将活跃专项与高重叠历史桥梁（≥ ${fpcMinOv} 个全锚点重叠模型）直接对规范锚点能力 <code>θ</code> 进行等值校准并冻结；（3）最后在保持前两阶段冻结的前提下，联合校准低重叠远古桥梁。单模型计分采用带步长保护的一维 Newton-Raphson 求解器，配合放宽先验 <code>σ_score = ${scoreSd}</code> 与同家族严格版本去重（每家族仅取最新实测版本）。`,
    irtP4:
      '潜在能力 <code>θ_ib</code> 通过该板块活跃锚点套件 <code>R_b</code> 上的<strong>测验特征曲线（TCC）</strong>映射到 0–100 分制：',
    irtFormula: `<code>AIndex = ${formulaTermsZh}</code>`,
    irtVizHeader: '实时 2PL-IRT 与 TCC 曲线模拟器（使用线上真实拟合参数）',
    presetBridge: '2025 桥梁模型',
    presetMid: '中端模型',
    presetFrontier: '前沿旗舰',
    irtAbilityLabel: '潜在能力 θ',
    legAnchorTcc: '活跃锚点与粗线 TCC',
    legSpec2: '活跃专项',
    legBridgeDash: '历史桥梁（虚线）',
    tccHeroLabel: '预测板块 TCC 分',
    seTitle: '经验 ±SE 不确定度与证据层级',
    seP1:
      '每个板块根据校准残差计算拟二项经验离散因子 <code>φ_b</code>，从而得到真实的潜在能力标准误 <code>SE(θ_ib) = sqrt(φ_b / I_unit(θ_ib))</code>。利用 Delta 方法通过 TCC 斜率传播为 0–100 分制下的板块标准误 <code>SE(board_score_ib)</code>，再跨五板块合成最终公布的 <code>±SE</code>：',
    seP2:
      '入榜要求模型在全部五个板块均至少有一项有效评测，且全局覆盖至少五个独立评测家族。每个上榜模型均标注透明的证据层级：<strong>全活跃覆盖（Full Active</strong>，全部 10 项活跃锚点均有实测）、<strong>部分活跃（Partial Active</strong>，至少覆盖 1 项活跃锚点）或<strong>历史桥梁（Historical Bridge</strong>，完全通过历史桥梁评测等值链接）。',
    seMiniTitle: '证据覆盖度 → 经验 ±SE 分布',
    btnTierFull: '全活跃 (10/10)',
    btnTierPartial: '部分活跃 (5/10)',
    btnTierBridge: '历史桥梁 (0/10)',
    specMiniTitle: `对称活跃专项调节效应（单板块上限 ${specCap}）`,
    specObserved: '实测表现',
    specVs50: '对比预期 50%',
    symLow: '−1.9 分（低于预期）',
    symMid: '0（中性）',
    symHigh: '+1.9 分（高于预期）',
    regTitle: '评测池与实时拟合参数',
    regDesc:
      '下表列出五大能力池中的全部评测基准、当前自动判定的新鲜度分层及最新拟合的 2PL-IRT 参数（<code>a</code> = 区分度斜率，<code>d</code> = 题目难度）。',
    thRegBoard: '能力板块',
    thRegBench: '评测基准',
    thRegTier: '新鲜度分层',
    thRegParams: '拟合参数',
    thRegScope: '评测范围说明',
    dedupTitle: '去重策略、六维雷达图、敏感性审计与自定义实验室',
    dedupP1:
      '默认去重榜单按 <code>variantPriority</code> 降序、slug 升序，为每个 <code>variantGroup</code> 选择唯一固定代表配置。当在「完整排名」关闭去重查看全部精确配置时，每个推理档位均使用同一套冻结的去重项目参数独立计分。',
    dedupP2:
      '模型详情与对比雷达图的前五轴直接展示 AIndex v2 五大板块的 TCC 分数；第六轴展示所选视觉评测（默认 AA MMMU-Pro），不改动 AIndex 主分。旧版多方法 IRT 敏感性审计保留为可选离线参考工具；「完整排名」页的自定义计算实验室允许读者自由调整板块权重或逐项评测组合，而不改变正式发布排名。',
    footerHtml:
      '数据来源：<a href="https://artificialanalysis.ai/evaluations/artificial-analysis-intelligence-index" target="_blank" rel="noreferrer">Artificial Analysis</a> 及链接的独立公开评测基准。AInsights Index / AIndex v2 基于实测结果重新计算连续 2PL-IRT 分数，并同步公布 ±SE 不确定度与证据层级诊断。',
  };
}

/* ---------------------------------------------------------------------------
 * 1. Animated 5-Stage Scoring Pipeline
 * ------------------------------------------------------------------------- */
function initPipelineViz(cal, getLang) {
  const root = document.getElementById('mvizPipeline');
  if (!root) return () => {};

  const refDate = cal?.freshness?.reference_date || '2026-12-14';
  const cutoffDate = cal?.freshness?.cutoff_date || '2026-10-15';
  const aLo = cal?.params?.a_lo || '0.41';
  const aHi = cal?.params?.a_hi || '2.46';
  const scoreSd = cal?.params?.scoring_prior_theta_sd ?? 4.5;
  const fpcMin = cal?.params?.fpc_min_direct_overlap ?? 15;
  const weightsSlash = cal?.params?.weights_slash || '24/24/25/17/10';

  const STAGES = {
    en: [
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
        name: 'Anchor-First FPC',
        sub: `Lock anchors → equate bridges (a ∈ [${aLo}, ${aHi}])`,
        detail: `Three-stage Fixed-Parameter Calibration fits and freezes Active Anchors first, equates overlapping specialists & bridges (≥${fpcMin} anchor overlaps) directly onto canonical θ, then links deep-legacy bridges cleanly.`,
        formula: 'p_ij = σ(a_j · (θ_ib − d_j)), N_eff = 10',
      },
      {
        num: '4',
        name: 'Active TCC (0–100)',
        sub: `Solve θ_ib (σ=${scoreSd}) → project active anchors`,
        detail:
          'Safeguarded 1D Newton-Raphson solves each model’s board ability θ_ib with relaxed frontier prior, saturation cap y ≤ 0.97, strict version deduplication, and symmetric specialist cap 0.45, then projects onto active anchors.',
        formula: 'TCC_ib = (100/|R_b|) · Σ σ(a_j · (θ_ib − d_j))',
      },
      {
        num: '5',
        name: 'AIndex v2 ±SE',
        sub: `${weightsSlash} + empirical ±SE`,
        detail:
          'Weighted sum across five boards yields the final 0–100 score. Empirical residual dispersion φ_b propagates through the TCC slope to report honest ±SE and evidence tier.',
        formula: 'SE = √(Σ (w_b/100)² · SE_b²)',
      },
    ],
    'zh-CN': [
      {
        num: '1',
        name: '精确观测与代表',
        sub: '0–100 直接实测 · 每家族 1 代表',
        detail:
          '每个模型配置仅保留精确配置的直接实测成绩（绝不跨推理档位借分）。校准前为每个 variantGroup 选定唯一固定代表模型，避免同族多档位倾斜拟合。',
        formula: 'rep(group) = max(variantPriority, asc slug)',
      },
      {
        num: '2',
        name: '60 天新鲜度分层',
        sub: '锚点 / 专项 / 桥梁 / 冻结隔离',
        detail: `滚动 60 天窗口（${cutoffDate} → ${refDate}）自动将活跃核心评测设为活跃锚点、启用活跃专项、将退役核心评测转为历史桥梁，并将过期静态快照隔离出主榜。`,
        formula: '活跃锚点: ≥50% 近期覆盖 · 活跃专项: ≥5 条近期',
      },
      {
        num: '3',
        name: '锚点优先等值校准',
        sub: `锁定锚点 → 等值桥梁 (a ∈ [${aLo}, ${aHi}])`,
        detail: `三阶段固定参数校准（FPC）：先仅用活跃锚点建立并冻结基准量尺，再将高重叠专项与历史桥梁（≥${fpcMin} 个全锚点重叠）直接等值到规范 θ，最后联合校准稀疏远古桥梁，消除旧模型系统压低。`,
        formula: 'p_ij = σ(a_j · (θ_ib − d_j)), N_eff = 10',
      },
      {
        num: '4',
        name: '活跃 TCC 投影 (0–100)',
        sub: `求解 θ_ib (σ=${scoreSd}) → 投影活跃锚点`,
        detail:
          '带步长保护的一维 Newton-Raphson 求解板块能力 θ_ib，结合放宽前沿先验、饱和上限保护（y ≤ 0.97）、同家族版本去重与 0.45 对称专项上限，再投影到当前活跃锚点平均期望分。',
        formula: 'TCC_ib = (100/|R_b|) · Σ σ(a_j · (θ_ib − d_j))',
      },
      {
        num: '5',
        name: 'AIndex v2 与 ±SE',
        sub: `${weightsSlash} 权重 · 经验 ±SE`,
        detail:
          '五大能力板块按固定权重汇总输出 0–100 总分，同时将经验残差离散度 φ_b 经 TCC 斜率传播为真实的 ±SE 置信区间与证据层级标签。',
        formula: 'SE = √(Σ (w_b/100)² · SE_b²)',
      },
    ],
  };

  const cardsWrap = root.querySelector('.mviz-pipeline');
  const detailBox = root.querySelector('.mviz-stage-detail');
  const playBtn = root.querySelector('[data-action="toggle-play"]');
  if (!cardsWrap || !detailBox) return () => {};

  let activeIdx = 0;
  let playing = !prefersReducedMotion;
  let timer = null;
  let buttons = [];

  function buildCards() {
    const stages = STAGES[getLang()] || STAGES.en;
    cardsWrap.innerHTML = '';
    buttons = stages.map((st, idx) => {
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
  }

  function render() {
    const lang = getLang();
    const stages = STAGES[lang] || STAGES.en;
    buttons.forEach((btn, i) => {
      btn.classList.toggle('is-active', i === activeIdx);
      btn.setAttribute('aria-current', i === activeIdx ? 'step' : 'false');
    });
    const st = stages[activeIdx];
    const stepPrefix = lang === 'zh-CN' ? `步骤 ${st.num}` : `Step ${st.num}`;
    detailBox.innerHTML = `<span><strong>${stepPrefix} · ${st.name}：</strong> ${st.detail}</span><code>${st.formula}</code>`;
    root.classList.toggle('is-paused', !playing);
    if (playBtn) {
      playBtn.textContent =
        lang === 'zh-CN'
          ? playing
            ? '暂停演示'
            : '自动轮播'
          : playing
          ? 'Pause Tour'
          : 'Auto Tour';
      playBtn.setAttribute('aria-pressed', String(playing));
    }
  }

  function restartTimer() {
    if (timer) clearInterval(timer);
    if (!playing) return;
    timer = setInterval(() => {
      activeIdx = (activeIdx + 1) % 5;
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

  buildCards();
  render();
  restartTimer();

  return () => {
    buildCards();
    render();
  };
}

/* ---------------------------------------------------------------------------
 * 2. Animated 60-Day Freshness Window & Cross-Era Bridge Timeline
 * ------------------------------------------------------------------------- */
function initFreshnessViz(getLang) {
  const root = document.getElementById('mvizFreshness');
  if (!root) return () => {};

  const svgHost = root.querySelector('.mviz-svg-wrap');
  const caption = root.querySelector('.mviz-caption');
  const scrubber = root.querySelector('input[type="range"]');
  const playBtn = root.querySelector('[data-action="toggle-play"]');
  if (!svgHost || !scrubber || !caption) return () => {};

  const tracks = [
    { labelEn: 'Terminal-Bench v4.1', labelZh: 'Terminal-Bench v4.1', start: 56, end: 100, role: 'core', y: 44 },
    { labelEn: 'Terminal-Bench v4.0', labelZh: 'Terminal-Bench v4.0', start: 10, end: 72, role: 'core', y: 88 },
    { labelEn: 'FrontierPhysics', labelZh: 'FrontierPhysics', start: 62, end: 100, role: 'specialist', y: 132 },
    { labelEn: 'Static Snapshot (Sep)', labelZh: '静态快照（9月停更）', start: 8, end: 48, role: 'frozen', y: 176 },
  ];

  const WIN_W = 26;
  const X0 = 166;
  const X1 = 688;
  const toX = (t) => X0 + (t / 100) * (X1 - X0);

  let pos = 100;
  let playing = !prefersReducedMotion;
  let rafId = null;
  let lastTs = 0;

  const svg = el('svg', {
    viewBox: '0 0 720 226',
    class: 'mviz-svg',
    role: 'img',
    'aria-label': 'Rolling 60-day freshness window and cross-era bridge animation',
  });

  svg.appendChild(el('rect', { x: X0, y: 18, width: X1 - X0, height: 184, rx: 6, fill: '#ffffff', stroke: '#dce2ec' }));
  const axisTickNodes = [];
  for (const [t, lblEn, lblZh] of [
    [0, '2026 Q1', '2026 Q1'],
    [33, '2026 Q2', '2026 Q2'],
    [66, '2026 Q3', '2026 Q3'],
    [100, 'Dec 2026', '2026年12月'],
  ]) {
    const x = toX(t);
    svg.appendChild(el('line', { x1: x, y1: 18, x2: x, y2: 202, stroke: '#edf1f7', 'stroke-width': 1 }));
    const txt = el('text', { x, y: 218, 'text-anchor': 'middle', fill: '#697386', 'font-size': 11, 'font-weight': 600 }, lblEn);
    svg.appendChild(txt);
    axisTickNodes.push({ txt, lblEn, lblZh });
  }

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
  const bridgeText = el('text', { x: (bx1 + bx2) / 2, y: 70, 'text-anchor': 'middle', fill: '#b95b1c', 'font-size': 10, 'font-weight': 800 }, 'Bridge');
  bridgeGroup.appendChild(bridgeText);
  svg.appendChild(bridgeGroup);

  const trackNodes = tracks.map((tr) => {
    const labelNode = el('text', { x: 10, y: tr.y + 4, fill: '#151922', 'font-size': 11.5, 'font-weight': 700 }, tr.labelEn);
    svg.appendChild(labelNode);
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
    return { tr, labelNode, barBg, badge };
  });

  svgHost.innerHTML = '';
  svgHost.appendChild(svg);

  function classifyAt(tr, now, lang) {
    const winStart = now - WIN_W;
    const activeOverlap = Math.max(0, Math.min(tr.end, now) - Math.max(tr.start, winStart));
    const inWindow = activeOverlap >= 6;
    const zh = lang === 'zh-CN';
    if (tr.start > now) {
      return { tier: zh ? '尚未发布' : 'Not Yet Released', color: '#cbd5e1', opacity: 0.35 };
    }
    if (tr.role === 'core') {
      if (inWindow) return { tier: zh ? '活跃锚点' : 'Active Anchor', color: '#0f766e', opacity: 0.94 };
      return { tier: zh ? '历史桥梁' : 'Historical Bridge', color: '#b95b1c', opacity: 0.88 };
    }
    if (tr.role === 'specialist') {
      if (inWindow) return { tier: zh ? '活跃专项' : 'Active Specialist', color: '#315c96', opacity: 0.92 };
      return { tier: zh ? '冻结（已隔离）' : 'Frozen (Isolated)', color: '#98a2b3', opacity: 0.6 };
    }
    if (inWindow) return { tier: zh ? '活跃专项' : 'Active Specialist', color: '#315c96', opacity: 0.92 };
    return { tier: zh ? '冻结（已隔离）' : 'Frozen (Isolated)', color: '#98a2b3', opacity: 0.55 };
  }

  function renderFrame() {
    const lang = getLang();
    const zh = lang === 'zh-CN';
    const winStart = Math.max(0, pos - WIN_W);
    const wx = toX(winStart);
    const ww = toX(pos) - wx;
    winRect.setAttribute('x', wx.toFixed(1));
    winRect.setAttribute('width', ww.toFixed(1));
    winLabel.setAttribute('x', (wx + ww / 2).toFixed(1));
    winLabel.textContent = zh ? '60 天新鲜度窗口' : '60-Day Freshness Window';
    bridgeText.textContent = zh ? '桥梁等值' : 'Bridge';

    for (const tick of axisTickNodes) {
      tick.txt.textContent = zh ? tick.lblZh : tick.lblEn;
    }

    const v41Released = pos >= 58;
    bridgeGroup.setAttribute('opacity', v41Released ? '1' : '0.15');

    for (const { tr, labelNode, barBg, badge } of trackNodes) {
      labelNode.textContent = zh ? tr.labelZh : tr.labelEn;
      const state = classifyAt(tr, pos, lang);
      const visEnd = Math.min(tr.end, pos);
      const w = Math.max(0, toX(visEnd) - toX(tr.start));
      barBg.setAttribute('width', Math.max(w, tr.start <= pos ? 18 : 0).toFixed(1));
      barBg.setAttribute('fill', state.color);
      barBg.setAttribute('opacity', String(state.opacity));
      badge.textContent = w > (zh ? 84 : 118) ? state.tier : '';
    }

    scrubber.value = String(Math.round(pos));
    if (pos < 58) {
      caption.innerHTML = zh
        ? '<strong>较早时期（v4.0 为活跃锚点）：</strong> <code>Terminal-Bench v4.0</code> 担任当前活跃锚点，9 月快照仍在 60 天有效窗口内。'
        : '<strong>Earlier Era (v4.0 Active):</strong> <code>Terminal-Bench v4.0</code> is the Active Anchor and the September snapshot still falls inside the 60-day window.';
    } else if (pos < 78) {
      caption.innerHTML = zh
        ? '<strong>代际交接（重叠桥梁期）：</strong> 同时测过 <code>v4.0</code> 与 <code>v4.1</code> 的重叠模型通过锚点优先 FPC 校准两代难度偏移，确保跨代分数平滑连续。'
        : '<strong>Generation Handoff (Overlap Bridge):</strong> Models tested on both <code>v4.0</code> and <code>v4.1</code> calibrate the difficulty shift via Anchor-First FPC so scores remain continuous.';
    } else {
      caption.innerHTML = zh
        ? '<strong>当前实时窗口（2026年12月）：</strong> <code>v4.1</code> 成为活跃锚点，已退役的 <code>v4.0</code> 自动转为<strong>历史桥梁</strong>，未再更新的 9 月快照则干净隔离为<strong>冻结状态</strong>。'
        : '<strong>Current Live Window (Dec 2026):</strong> <code>v4.1</code> is the Active Anchor, retired <code>v4.0</code> automatically becomes a <strong>Historical Bridge</strong>, and the unrefreshed September snapshot isolates cleanly as <strong>Frozen</strong>.';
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
    const zh = getLang() === 'zh-CN';
    if (playBtn) {
      playBtn.textContent = zh
        ? playing
          ? '暂停时间轴'
          : '播放时间轴'
        : playing
        ? 'Pause Timeline'
        : 'Play Timeline';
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

  return () => {
    syncPlayUi();
    renderFrame();
  };
}

/* ---------------------------------------------------------------------------
 * 3. Interactive Live 2PL-IRT & TCC Simulator (Real Fitted Parameters!)
 * ------------------------------------------------------------------------- */
function initIrtTccViz(cal, getLang) {
  const root = document.getElementById('mvizIrtTcc');
  if (!root || !cal?.boards) return () => {};

  const boardBtnsWrap = root.querySelector('[data-role="board-tabs"]');
  const svgHost = root.querySelector('.mviz-svg-wrap');
  const slider = root.querySelector('input[type="range"]');
  const thetaReadout = root.querySelector('.mviz-theta-readout');
  const tccValue = root.querySelector('.mviz-tcc-value');
  const predList = root.querySelector('.mviz-pred-list');
  const sweepBtn = root.querySelector('[data-action="sweep"]');
  const presetBtns = root.querySelectorAll('[data-theta]');
  if (!boardBtnsWrap || !svgHost || !slider || !predList) return () => {};

  const BOARD_META = [
    ['coding', 'Coding (24%)', '代码编程 (24%)'],
    ['agentic-tool-work', 'Agentic (24%)', '智能体与办公 (24%)'],
    ['hard-reasoning', 'Reasoning (25%)', '高难推理 (25%)'],
    ['knowledge-science', 'Knowledge (17%)', '知识与科学 (17%)'],
    ['instruction-context', 'Context (10%)', '文档与长上下文 (10%)'],
  ];

  let activeBoard = 'coding';
  let theta = 1.5;
  let sweeping = false;
  let sweepDir = 1;
  let rafId = null;
  let lastTs = 0;

  const THETA_MIN = -2.5;
  const THETA_MAX = 3.5;
  const PX0 = 46;
  const PX1 = 446;
  const PY0 = 18;
  const PY1 = 216;
  const toX = (t) => PX0 + ((t - THETA_MIN) / (THETA_MAX - THETA_MIN)) * (PX1 - PX0);
  const toY = (pct) => PY1 - (pct / 100) * (PY1 - PY0);

  boardBtnsWrap.innerHTML = '';
  const tabButtons = BOARD_META.map(([id, labelEn, labelZh]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mviz-btn';
    btn.textContent = labelEn;
    btn.addEventListener('click', () => {
      activeBoard = id;
      rebuildSvg();
      updateDynamic();
    });
    boardBtnsWrap.appendChild(btn);
    return { id, btn, labelEn, labelZh };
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

  function syncSweepLabel() {
    const zh = getLang() === 'zh-CN';
    if (sweepBtn) {
      sweepBtn.textContent = zh
        ? sweeping
          ? '停止演示'
          : '动画演示 θ'
        : sweeping
        ? 'Stop Sweep'
        : 'Animate θ';
      sweepBtn.setAttribute('aria-pressed', String(sweeping));
    }
  }

  function rebuildSvg() {
    const zh = getLang() === 'zh-CN';
    tabButtons.forEach(({ id, btn, labelEn, labelZh }) => {
      const on = id === activeBoard;
      btn.textContent = zh ? labelZh : labelEn;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    syncSweepLabel();

    const board = cal.boards[activeBoard];
    enabledItems = (board?.items || []).filter((it) => it.enabled);
    activeAnchors = enabledItems.filter((it) => it.tier === 'active_anchor');

    const svg = el('svg', {
      viewBox: '0 0 470 248',
      class: 'mviz-svg',
      role: 'img',
      'aria-label': `2PL-IRT and TCC curve simulator for ${activeBoard}`,
    });

    svg.appendChild(el('rect', { x: PX0, y: PY0, width: PX1 - PX0, height: PY1 - PY0, fill: '#ffffff', stroke: '#dce2ec', rx: 4 }));
    for (const pct of [0, 25, 50, 75, 100]) {
      const y = toY(pct);
      svg.appendChild(el('line', { x1: PX0, y1: y, x2: PX1, y2: y, stroke: '#edf1f7', 'stroke-width': 1 }));
      svg.appendChild(el('text', { x: PX0 - 7, y: y + 4, 'text-anchor': 'end', fill: '#697386', 'font-size': 10, 'font-weight': 600 }, `${pct}`));
    }
    for (const t of [-2, -1, 0, 1, 2, 3]) {
      const x = toX(t);
      svg.appendChild(el('line', { x1: x, y1: PY0, x2: x, y2: PY1, stroke: '#edf1f7', 'stroke-width': 1 }));
      svg.appendChild(el('text', { x, y: PY1 + 15, 'text-anchor': 'middle', fill: '#697386', 'font-size': 10, 'font-weight': 600 }, `θ=${t}`));
    }
    svg.appendChild(
      el(
        'text',
        { x: (PX0 + PX1) / 2, y: 242, 'text-anchor': 'middle', fill: '#697386', 'font-size': 10.5, 'font-weight': 700 },
        zh ? '板块潜在能力 (θ)' : 'Latent Board Ability (θ)',
      ),
    );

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

    svg.appendChild(
      el('path', {
        d: curvePath(tccAt),
        fill: 'none',
        stroke: '#0f766e',
        'stroke-width': 3.2,
        'stroke-linecap': 'round',
      }),
    );

    markerLine = el('line', { x1: toX(theta), y1: PY0, x2: toX(theta), y2: PY1, stroke: '#151922', 'stroke-width': 1.2, 'stroke-dasharray': '3 3', opacity: 0.55 });
    markerHLine = el('line', { x1: PX0, y1: toY(50), x2: toX(theta), y2: toY(50), stroke: '#0f766e', 'stroke-width': 1.3, 'stroke-dasharray': '3 3', opacity: 0.7 });
    svg.appendChild(markerLine);
    svg.appendChild(markerHLine);
    for (const { dot } of itemDots) svg.appendChild(dot);

    tccDot = el('circle', { cx: toX(theta), cy: toY(50), r: 6, fill: '#0f766e', stroke: '#ffffff', 'stroke-width': 2.2 });
    svg.appendChild(tccDot);

    svgHost.innerHTML = '';
    svgHost.appendChild(svg);

    predList.innerHTML = '';
    for (const it of enabledItems) {
      const row = document.createElement('div');
      row.className = 'mviz-pred-row';
      row.dataset.key = it.key;
      const tierTag =
        it.tier === 'active_anchor'
          ? zh
            ? '锚点'
            : 'Anchor'
          : it.tier === 'active_specialist'
          ? zh
            ? '专项'
            : 'Spec'
          : zh
          ? '桥梁'
          : 'Bridge';
      row.innerHTML = `<div class="mviz-pred-head"><span class="mviz-pred-name" title="${it.label}">${it.label} <small style="color:var(--muted);font-weight:600">(${tierTag}, a=${it.a.toFixed(2)}, d=${it.d >= 0 ? '+' : ''}${it.d.toFixed(2)})</small></span><span class="mviz-pred-pct">0.0%</span></div><div class="mviz-pred-track"><div class="mviz-pred-fill is-${it.tier}" style="width:0%"></div></div>`;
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
    if (theta >= 2.8) {
      theta = 2.8;
      sweepDir = -1;
    } else if (theta <= -1.6) {
      theta = -1.6;
      sweepDir = 1;
    }
    updateDynamic();
    rafId = requestAnimationFrame(stepSweep);
  }

  function setSweeping(next) {
    sweeping = next;
    lastTs = 0;
    syncSweepLabel();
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

  return () => {
    rebuildSvg();
    updateDynamic();
  };
}

/* ---------------------------------------------------------------------------
 * 4. Empirical ±SE Uncertainty & Symmetric Specialist Interactive Explorer
 * ------------------------------------------------------------------------- */
function initSeAndSpecialistViz(getLang) {
  const root = document.getElementById('mvizSeSpec');
  if (!root) return () => {};

  const tierBtns = root.querySelectorAll('[data-se-tier]');
  const seSvgHost = root.querySelector('[data-role="se-svg"]');
  const seStats = root.querySelector('[data-role="se-stats"]');

  const TIERS = {
    full: {
      labelEn: 'Full Active (10/10 anchors)',
      labelZh: '全活跃覆盖（10/10 活跃锚点）',
      pillClass: '',
      mean: 58.0,
      se: 2.68,
      color: '#0f766e',
      noteEn: 'All 10 active anchors observed → highest Fisher information I(θ) → tightest empirical ±SE.',
      noteZh: '全部 10 项活跃锚点均有实测 → 费舍尔信息量 I(θ) 最高 → 经验 ±SE 置信区间最窄。',
    },
    partial: {
      labelEn: 'Partial Active (5/10 anchors)',
      labelZh: '部分活跃（5/10 活跃锚点）',
      pillClass: 'is-partial',
      mean: 58.0,
      se: 3.95,
      color: '#315c96',
      noteEn:
        'Half of active anchors observed + Anchor-First FPC bridges → same unbiased expected score, wider ±SE instead of a missing-as-zero cliff.',
      noteZh:
        '覆盖一半活跃锚点 + 锚点优先 FPC 桥梁等值 → 期望得分无偏不跌崖，仅如实放宽 ±SE 不确定度。',
    },
    bridge: {
      labelEn: 'Historical Bridge (0/10 active)',
      labelZh: '历史桥梁（0/10 活跃锚点）',
      pillClass: 'is-bridge',
      mean: 58.0,
      se: 5.45,
      color: '#b95b1c',
      noteEn:
        'Linked strictly through historical bridges → fairly equated onto the frozen active TCC scale with transparent uncertainty.',
      noteZh: '完全通过历史桥梁链接 → 公平等值到冻结活跃 TCC 量尺，并以更宽的 ±SE 透明展示估计不确定性。',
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

  function renderTierText() {
    const cfg = TIERS[curTier];
    const zh = getLang() === 'zh-CN';
    if (seStats) {
      seStats.innerHTML = `<span class="mviz-se-pill ${cfg.pillClass}">${zh ? cfg.labelZh : cfg.labelEn}</span><span><strong>${cfg.mean.toFixed(1)} ± ${cfg.se.toFixed(2)}</strong></span><div style="width:100%;color:var(--muted);font-size:11.5px;line-height:1.45">${zh ? cfg.noteZh : cfg.noteEn}</div>`;
    }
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
    renderTierText();
    if (!seRaf) seRaf = requestAnimationFrame(animateSe);
  }

  tierBtns.forEach((b) => b.addEventListener('click', () => selectTier(b.dataset.seTier)));
  selectTier('full');

  const specSlider = root.querySelector('[data-role="spec-slider"]');
  const symBar = root.querySelector('.mviz-sym-bar');
  const specOut = root.querySelector('[data-role="spec-out"]');
  const updateSpec = () => {
    if (!specSlider || !symBar || !specOut) return;
    const zh = getLang() === 'zh-CN';
    const obs = Number(specSlider.value);
    const resid = obs - 50;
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
    const verdict = zh
      ? Math.abs(resid) < 3
        ? '接近锚点预期 → 偏移约 0'
        : resid > 0
        ? '超出预期 → 对称提升 θ（单板块专项总权重上限 0.45）'
        : '低于预期 → 对称降低 θ（不存在“只加不减”的偏置）'
      : Math.abs(resid) < 3
      ? 'Matches anchor expectation → ~0 shift'
      : resid > 0
      ? 'Exceeds expectation → raises θ symmetrically (capped at 0.45 weight)'
      : 'Below expectation → lowers θ symmetrically (no bonus-only bias)';
    specOut.innerHTML = zh
      ? `<span>实测 <strong>${obs}%</strong>（预期 50%）</span><span><strong>${sign}${delta.toFixed(2)} 分</strong></span><div style="width:100%;color:var(--muted);font-size:11.5px;line-height:1.45">${verdict}</div>`
      : `<span>Observed <strong>${obs}%</strong> vs expected 50%</span><span><strong>${sign}${delta.toFixed(2)} pts</strong></span><div style="width:100%;color:var(--muted);font-size:11.5px;line-height:1.45">${verdict}</div>`;
  };
  if (specSlider) {
    specSlider.addEventListener('input', updateSpec);
    updateSpec();
  }

  return () => {
    renderTierText();
    updateSpec();
  };
}

/* ---------------------------------------------------------------------------
 * Master Language Switcher + Boot
 * ------------------------------------------------------------------------- */
function boot() {
  const cal = loadCalibration();
  const zhCopy = buildZhCopy(cal);
  const enTitle = document.title;

  // Snapshot original English SSR content so switching ZH <-> EN is 100% lossless
  const mlSnapshots = new Map();
  document.querySelectorAll('[data-ml]').forEach((node) => {
    mlSnapshots.set(node, node.innerHTML);
  });
  const zhAttrSnapshots = new Map();
  document.querySelectorAll('[data-zh]').forEach((node) => {
    zhAttrSnapshots.set(node, node.textContent || '');
  });

  let currentLang = detectInitialLanguage();
  const getLang = () => currentLang;

  const refreshers = [
    initPipelineViz(cal, getLang),
    initFreshnessViz(getLang),
    initIrtTccViz(cal, getLang),
    initSeAndSpecialistViz(getLang),
  ];

  const langBtns = Array.from(document.querySelectorAll('#languageButtons [data-lang]'));

  function applyLanguage(lang, { persist = true } = {}) {
    currentLang = normalizeLang(lang) || DEFAULT_LANGUAGE;
    const isZh = currentLang === 'zh-CN';
    document.documentElement.lang = isZh ? 'zh-CN' : 'en';
    document.title = isZh ? zhCopy.pageTitle : enTitle;

    mlSnapshots.forEach((enHtml, node) => {
      const key = node.dataset.ml;
      if (isZh && key && Object.prototype.hasOwnProperty.call(zhCopy, key)) {
        node.innerHTML = zhCopy[key];
      } else {
        node.innerHTML = enHtml;
      }
    });

    zhAttrSnapshots.forEach((enText, node) => {
      node.textContent = isZh ? node.dataset.zh || enText : enText;
    });

    langBtns.forEach((btn) => {
      const on = btn.dataset.lang === currentLang;
      btn.setAttribute('aria-pressed', String(on));
      btn.classList.toggle('is-active', on);
    });

    for (const fn of refreshers) {
      if (typeof fn === 'function') fn();
    }

    if (persist) {
      try {
        window.localStorage?.setItem(LANGUAGE_STORAGE_KEY, currentLang);
      } catch {
        // ignore storage errors
      }
    }
  }

  langBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyLanguage(btn.dataset.lang, { persist: true });
    });
  });

  applyLanguage(currentLang, { persist: false });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
