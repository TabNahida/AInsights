"""Single-source HTML page renderer and modular CSS bundler for docs/."""

from __future__ import annotations

import hashlib
import html
import json
import math
from pathlib import Path
from typing import Any
from urllib.parse import quote

from ainsights.paths import DOCS_DIR, PROJECT_ROOT
from ainsights.ranking.policy import (
    ACTIVE_POLICY,
    BOARD_ORDER,
    BOARD_POOL_SPECS,
    BOARD_WEIGHTS,
    DISPLAY_NAME,
    FPC_MIN_DIRECT_OVERLAP,
    FRESHNESS_WINDOW_DAYS,
    LOG_A_BOUND,
    N_EFF,
    SCORE_EPS,
    SCORE_EPS_UPPER,
    SCORING_PRIOR_THETA_SD,
    SPECIALIST_BUDGET_PER_BOARD,
)

FRONTEND_CSS_DIR = PROJECT_ROOT / "frontend" / "css"
SITE_ORIGIN = "https://ainsights.tab.homes"
SOURCE_URL = "https://artificialanalysis.ai/evaluations/artificial-analysis-intelligence-index"
REPO_URL = "https://github.com/TabNahida/AInsights"


def _short_hash_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload.replace(b"\r\n", b"\n")).hexdigest()[:12]


def bundle_css(
    css_dir: Path = FRONTEND_CSS_DIR,
    output_css: Path = DOCS_DIR / "styles.css",
) -> str:
    """Concatenate ordered frontend/css/*.css partials into a single docs/styles.css."""

    partials = sorted(css_dir.glob("*.css"))
    if not partials:
        if output_css.exists():
            return _short_hash_bytes(output_css.read_bytes())
        return "000000000000"
    combined = "".join(part.read_text(encoding="utf-8") for part in partials)
    output_css.parent.mkdir(parents=True, exist_ok=True)
    output_css.write_bytes(combined.encode("utf-8"))
    return _short_hash_bytes(combined.encode("utf-8"))


def compute_js_version(js_dir: Path = DOCS_DIR / "js") -> str:
    """Hash all ES modules under docs/js/ to produce one OS-independent cache key."""

    if not js_dir.exists():
        return "000000000000"
    digest = hashlib.sha256()
    paths = sorted(js_dir.rglob("*.js"), key=lambda path: path.relative_to(js_dir).as_posix())
    for path in paths:
        digest.update(path.relative_to(js_dir).as_posix().encode("utf-8"))
        digest.update(b"\0")
        digest.update(path.read_bytes().replace(b"\r\n", b"\n"))
        digest.update(b"\0")
    return digest.hexdigest()[:12]


def compute_manifest_version(data_dir: Path) -> str:
    manifest_path = data_dir / "manifest.json"
    if not manifest_path.exists():
        return "000000000000"
    return _short_hash_bytes(manifest_path.read_bytes())


def _topbar_html() -> str:
    return (
        '    <header class="topbar">\n'
        '      <div class="topbar-inner">\n'
        '        <a class="brand-lockup" href="index.html" aria-label="AInsights Home">\n'
        '          <span class="brand-mark" aria-hidden="true">AI</span>\n'
        '          <span class="brand-text">\n'
        "            <h1>AInsights</h1>\n"
        '            <span class="brand-sub">v2</span>\n'
        "          </span>\n"
        "        </a>\n"
        '        <nav class="segmented-control compact topbar-nav" id="pageButtons" aria-label="页面"></nav>\n'
        '        <div class="topbar-meta">\n'
        '          <div class="segmented-control compact" id="languageButtons" role="group" aria-label="语言"></div>\n'
        '          <a id="sourcesLink" class="source-badge" href="sources.html">全部数据源</a>\n'
        "        </div>\n"
        "      </div>\n"
        "    </header>"
    )


def _footer_html(page_id: str) -> str:
    meta_strip = (
        '      <div class="footer-meta">'
        '<span id="updatedAt">加载中</span>'
        f' · <a id="sourceLink" href="{SOURCE_URL}" target="_blank" rel="noreferrer">数据源</a>'
        "</div>\n"
    )
    if page_id == "providers":
        return (
            '    <footer class="site-footer" id="siteFooter">\n'
            f"{meta_strip}"
            "      <div>数据来源：公开官方定价页、聚合服务目录与列明的估算来源。\n"
            f'      · <a href="{REPO_URL}" target="_blank" rel="noreferrer">TabNahida/AInsights</a></div>\n'
            "    </footer>"
        )
    return (
        '    <footer class="site-footer" id="siteFooter">\n'
        f"{meta_strip}"
        f'      <div>数据来源：<a href="{SOURCE_URL}" target="_blank" rel="noreferrer">Artificial Analysis</a> '
        "活跃基准与历史桥梁评测源。AIndex v2（连续 2PL-IRT）基于这些观测成绩重新计算。\n"
        f'      · <a href="{REPO_URL}" target="_blank" rel="noreferrer">TabNahida/AInsights</a></div>\n'
        "    </footer>"
    )


def _render_app_page(
    *,
    filename: str,
    page_id: str,
    title: str,
    description: str,
    og_description: str,
    keywords: str,
    ld_type: str,
    main_html: str,
    css_version: str,
    js_version: str,
    manifest_version: str,
    include_metric_template: bool = False,
) -> str:
    canonical = f"{SITE_ORIGIN}/" if filename == "index.html" else f"{SITE_ORIGIN}/{filename}"
    ld_json = json.dumps(
        {
            "@context": "https://schema.org",
            "@type": ld_type,
            "name": title,
            "alternateName": ["AInsights Index", "AIndex", "AIndex v2", DISPLAY_NAME],
            "url": canonical,
            "description": description,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    template_block = (
        '\n    <template id="metricTemplate">\n'
        '      <label class="weight-control">\n'
        "        <span></span>\n"
        '        <input type="range" min="0" max="100" step="0.01" />\n'
        "        <output></output>\n"
        "      </label>\n"
        "    </template>\n"
        if include_metric_template
        else "\n"
    )
    return (
        "<!doctype html>\n"
        '<html lang="zh-CN">\n'
        "  <head>\n"
        '    <meta charset="utf-8" />\n'
        '    <meta name="viewport" content="width=device-width, initial-scale=1" />\n'
        f"    <title>{html.escape(title)}</title>\n"
        f'    <meta name="description" content="{html.escape(description)}" />\n'
        f'    <meta name="keywords" content="{html.escape(keywords)}" />\n'
        f'    <meta name="ainsights-manifest" content="./data/manifest.json?v={manifest_version}" />\n'
        f'    <link rel="canonical" href="{canonical}" />\n'
        f'    <meta property="og:title" content="{html.escape(title)}" />\n'
        f'    <meta property="og:description" content="{html.escape(og_description)}" />\n'
        f'    <meta property="og:type" content="website" />\n'
        f'    <meta property="og:url" content="{canonical}" />\n'
        '    <meta name="twitter:card" content="summary" />\n'
        f'    <script type="application/ld+json">{ld_json}</script>\n'
        '    <link rel="icon" href="./favicon.svg" type="image/svg+xml" />\n'
        f'    <link rel="stylesheet" href="./styles.css?v={css_version}" />\n'
        "  </head>\n"
        f'  <body data-page="{page_id}">\n'
        f"{_topbar_html()}\n\n"
        "    <main>\n"
        f"{main_html}\n"
        "    </main>\n\n"
        f"{_footer_html(page_id)}\n"
        f"{template_block}"
        f'    <script type="module" src="./js/main.js?v={js_version}"></script>\n'
        "  </body>\n"
        "</html>\n"
    )


def _home_main_html() -> str:
    return """      <section class="home-view" id="homeView">
        <section class="home-hero" aria-labelledby="homeHeroTitle">
          <div class="home-hero-copy">
            <h2 id="homeHeroTitle" data-i18n="homeHeroTitle">开源与闭源大模型的实证能力基准榜</h2>
            <p id="homeHeroSubtitle" data-i18n="homeHeroSubtitle">基于连续 2PL-IRT、60 天自动时效分层与跨代桥梁等值，按五大能力领域输出 0–100 期望分与实证误差 ±SE。</p>
          </div>
          <div class="home-hero-actions">
            <a class="hero-cta-primary" href="full-rank.html" data-i18n="homeHeroPrimaryCta">浏览完整榜单</a>
            <a class="hero-cta-secondary" href="methodology.html" data-i18n="homeHeroSecondaryCta">查看 2PL-IRT 方法论</a>
          </div>
        </section>

        <section class="home-metrics" id="homeMetrics" aria-label="首页摘要"></section>

        <section class="chart-shell latest-models-shell" aria-labelledby="latestModelsTitle">
          <div class="chart-head">
            <div>
              <h2 id="latestModelsTitle">最新模型</h2>
              <p id="latestModelsSubtitle">按发布日期展示最近进入数据集的去重模型</p>
            </div>
          </div>
          <div class="latest-models" id="latestModels"></div>
        </section>

        <section class="chart-shell" aria-labelledby="top20Title">
          <div class="chart-head">
            <div>
              <h2 id="top20Title">AInsights Index Top</h2>
              <p id="top20Subtitle">固定使用 AInsights Index，按宽度最多展示 30 个去重模型</p>
            </div>
            <a id="viewFullRankingLink" href="full-rank.html">完整排名</a>
          </div>
          <div class="bar-chart" id="top20Chart"></div>
        </section>

        <section class="insight-grid" aria-label="数据分布">
          <section class="chart-shell" aria-labelledby="scoreBandsTitle">
            <div class="chart-head">
              <div>
                <h2 id="scoreBandsTitle">分数带分布</h2>
                <p id="scoreBandsSubtitle">去重模型在 AInsights Index 上的集中区间</p>
              </div>
            </div>
            <div class="score-bands" id="scoreBands"></div>
          </section>

          <section class="chart-shell" aria-labelledby="providerChartTitle">
            <div class="chart-head">
              <div>
                <h2 id="providerChartTitle">机构覆盖</h2>
                <p id="providerChartSubtitle">按可评分去重模型数量和最高分展示</p>
              </div>
            </div>
            <div class="provider-chart" id="providerChart"></div>
          </section>
        </section>

        <section class="chart-shell source-explorer" aria-labelledby="sourceExplorerTitle">
          <div class="chart-head">
            <div>
              <h2 id="sourceExplorerTitle">测评源地图</h2>
              <p id="sourceExplorerSubtitle">AA Core 与已链接的独立 benchmark 扩展来源，并列展示计分角色与协议</p>
            </div>
          </div>
          <div class="source-grid" id="sourceExplorer"></div>
        </section>
      </section>"""


def _ranking_main_html() -> str:
    return """      <section class="ranking-view" id="rankingView">
        <section class="controls" aria-label="排名控制">
          <div class="preset-row" id="presetButtons" role="tablist" aria-label="排名预设"></div>
          <div class="switch-row">
            <div class="segmented-control" id="viewButtons" role="group" aria-label="展示方式"></div>
            <div class="segmented-control" id="sourceFilterButtons" role="group" aria-label="模型来源"></div>
          </div>
          <div class="filter-row">
            <label class="search-label">
              <span id="searchLabel">搜索</span>
              <input id="searchInput" type="search" placeholder="模型或机构" />
            </label>
            <label class="toggle-label">
              <input id="dedupeToggle" type="checkbox" checked />
              <span id="dedupeLabel">去除重复档位</span>
            </label>
          </div>
          <div class="summary-row" id="summaryRow">
            <a href="methodology.html">AInsights Index 计算方式</a>
          </div>
        </section>

        <section class="custom-panel" id="customPanel" hidden>
          <div class="panel-head">
            <h2 id="customTitle">自定义占比</h2>
            <button id="resetWeightsButton" type="button">重置</button>
          </div>
          <div class="weights-grid" id="weightsGrid"></div>
        </section>

        <section class="ranking-shell">
          <div class="histogram-list" id="histogramList"></div>
          <div class="table-wrap" id="tableRanking">
            <table>
              <thead>
                <tr>
                  <th class="rank-col">#</th>
                  <th id="modelHeader">模型</th>
                  <th id="scoreHeader">综合分</th>
                  <th id="twoplRankHeader" class="method-rank-col" hidden>2PL</th>
                  <th id="denseRaschRankHeader" class="method-rank-col" hidden>密集 Rasch</th>
                  <th id="speedHeader">速度</th>
                  <th id="contextHeader">上下文</th>
                  <th id="priceHeader">价格</th>
                  <th id="sourceHeader">来源</th>
                  <th id="coverageHeader">覆盖</th>
                </tr>
              </thead>
              <tbody id="rankingBody"></tbody>
            </table>
          </div>
          <div class="text-ranking" id="textRanking" hidden></div>
        </section>
      </section>"""


def _compare_main_html() -> str:
    return """      <section class="compare-view" id="compareView">
        <section class="chart-shell compare-picker-shell" aria-labelledby="comparePageTitle">
          <div class="chart-head">
            <div>
              <h2 id="comparePageTitle">模型对比</h2>
              <p id="comparePageSubtitle">选择多个模型，横向查看关键数据</p>
            </div>
          </div>
          <div class="compare-picker">
            <div>
              <h2 id="comparePickerTitle">选择模型</h2>
              <div class="compare-search-wrap">
                <label class="search-label compare-search-label">
                  <span id="compareModelSelectLabel">模型</span>
                  <input id="compareModelSelect" type="search" autocomplete="off" aria-controls="compareModelOptions" aria-expanded="false" placeholder="搜索模型或供应商" />
                </label>
                <div class="compare-option-list" id="compareModelOptions" role="listbox" aria-label="可添加模型" hidden></div>
              </div>
            </div>
            <div class="compare-picker-actions">
              <button id="compareAddButton" type="button">添加</button>
              <button id="compareClearButton" type="button">清空</button>
            </div>
          </div>
          <div class="compare-selected-head">
            <h2 id="compareSelectedTitle">已选模型</h2>
          </div>
          <div class="compare-selected" id="compareSelectedModels"></div>
        </section>
        <div class="compare-results" id="compareResults"></div>
      </section>"""


def _providers_main_html() -> str:
    return """      <section class="pricing-provider-view" id="pricingProviderView">
        <div class="pricing-provider-detail" id="pricingProviderDetail"></div>
      </section>"""


def _provider_main_html() -> str:
    return """      <section class="provider-view" id="providerView">
        <div class="provider-detail" id="providerDetail"></div>
      </section>"""


def _model_main_html() -> str:
    return """      <section class="model-view" id="modelView">
        <div class="model-detail" id="modelDetail"></div>
      </section>"""


def _benchmark_main_html() -> str:
    return """      <section class="benchmark-view" id="benchmarkView">
        <div class="benchmark-detail" id="benchmarkDetail"></div>
      </section>"""


def _sources_main_html() -> str:
    return """      <section class="sources-view" id="sourcesView">
        <section class="chart-shell sources-shell" aria-labelledby="sourcesPageTitle">
          <div class="chart-head">
            <div>
              <h2 id="sourcesPageTitle">全部数据源</h2>
              <p id="sourcesPageSubtitle">主数据、公开榜单、官方发布和模型卡来源</p>
            </div>
          </div>
          <div class="source-overview-grid" id="sourceOverview"></div>
        </section>

        <section class="chart-shell source-map-shell" aria-labelledby="sourceMetricMapTitle">
          <div class="chart-head">
            <div>
              <h2 id="sourceMetricMapTitle">数据源与测试项映射</h2>
              <p id="sourceMetricMapSubtitle">每个来源对应的 benchmark、覆盖模型数和分数记录</p>
            </div>
          </div>
          <div class="source-metric-map" id="sourceMetricMap"></div>
        </section>
      </section>"""


def _contribute_main_html() -> str:
    return f"""      <section class="contribute-view" id="contributeView">
        <section class="chart-shell contribute-shell" aria-labelledby="contributePageTitle">
          <div class="chart-head">
            <div>
              <h2 id="contributePageTitle" data-i18n="contributePageTitle">贡献工作台</h2>
              <p id="contributePageSubtitle" data-i18n="contributePageSubtitle">在这里整理新增模型、模型数据或测试项目，生成可提交到 GitHub 的 PR payload。</p>
            </div>
          </div>

          <div class="contribute-layout">
            <form class="contribution-form">
              <label class="contribution-field full">
                <span data-i18n="contributeModeLabel">贡献类型</span>
                <span class="segmented-control contribution-mode" id="contributionModeButtons" role="group" aria-label="贡献类型"></span>
              </label>

              <div class="contribution-field-grid">
                <label class="contribution-field" data-contribution-section="model score">
                  <span data-i18n="contributeModelName">模型名称</span>
                  <input id="contributionModelName" list="contributionModelList" autocomplete="off" />
                  <datalist id="contributionModelList"></datalist>
                </label>
                <label class="contribution-field" data-contribution-section="model score">
                  <span data-i18n="contributeCreator">机构</span>
                  <input id="contributionCreator" autocomplete="organization" />
                </label>
                <label class="contribution-field" data-contribution-section="model">
                  <span data-i18n="contributeReleaseDate">发布日期</span>
                  <input id="contributionReleaseDate" type="date" />
                </label>
                <label class="contribution-field" data-contribution-section="model">
                  <span data-i18n="contributeOpenSource">开放状态</span>
                  <select id="contributionOpenSource">
                    <option value="">Unknown</option>
                    <option value="Proprietary">Proprietary</option>
                    <option value="Open Weights (Permissive License)">Open Weights (Permissive License)</option>
                    <option value="Open Weights (Non-Commercial)">Open Weights (Non-Commercial)</option>
                  </select>
                </label>
                <label class="contribution-field full" data-contribution-section="model">
                  <span data-i18n="contributeModelUrl">模型链接</span>
                  <input id="contributionModelUrl" type="url" inputmode="url" />
                </label>
                <label class="contribution-field" data-contribution-section="score">
                  <span data-i18n="contributeBenchmark">测试项</span>
                  <select id="contributionBenchmark"></select>
                </label>
                <label class="contribution-field" data-contribution-section="score">
                  <span data-i18n="contributeValue">分数</span>
                  <input id="contributionValue" type="number" step="0.01" inputmode="decimal" />
                </label>
                <label class="contribution-field" data-contribution-section="benchmark">
                  <span data-i18n="contributeBenchmarkId">测试项 ID</span>
                  <input id="contributionBenchmarkId" autocomplete="off" />
                </label>
                <label class="contribution-field" data-contribution-section="benchmark">
                  <span data-i18n="contributeBenchmarkName">测试项名称</span>
                  <input id="contributionBenchmarkName" autocomplete="off" />
                </label>
                <label class="contribution-field" data-contribution-section="benchmark">
                  <span data-i18n="contributeBenchmarkCategory">测试项分类</span>
                  <input id="contributionBenchmarkCategory" autocomplete="off" />
                </label>
                <label class="contribution-field" data-contribution-section="benchmark">
                  <span data-i18n="contributeBenchmarkUnit">单位</span>
                  <input id="contributionBenchmarkUnit" autocomplete="off" placeholder="%" />
                </label>
                <label class="contribution-field" data-contribution-section="benchmark">
                  <span data-i18n="contributeBenchmarkIcon">短标签</span>
                  <input id="contributionBenchmarkIcon" autocomplete="off" maxlength="8" />
                </label>
                <label class="contribution-field full">
                  <span data-i18n="contributeSourceUrl">官方来源 URL</span>
                  <input id="contributionSourceUrl" type="url" inputmode="url" />
                </label>
                <label class="contribution-field full">
                  <span data-i18n="contributeSourceLabel">来源名称</span>
                  <input id="contributionSourceLabel" />
                </label>
                <label class="contribution-field full">
                  <span data-i18n="contributeNotes">备注</span>
                  <textarea id="contributionNotes"></textarea>
                </label>
              </div>
            </form>

            <section>
              <div class="chart-head">
                <div>
                  <h2 data-i18n="contributePreviewTitle">PR payload</h2>
                </div>
              </div>
              <pre class="contribution-preview" id="contributionPreview" tabindex="0">填写左侧字段后会生成 payload。</pre>
              <div class="contribution-actions">
                <button id="contributionCopyButton" type="button">复制 payload</button>
                <a id="contributionGithubButton" class="primary" href="#" target="_blank" rel="noreferrer">登录 GitHub 提交 PR</a>
                <a id="contributionGithubDevLink" href="https://github.dev/TabNahida/AInsights" target="_blank" rel="noreferrer">打开 GitHub.dev</a>
                <a id="contributionEditBenchmarksLink" href="{REPO_URL}/edit/main/registry/benchmarks.json" target="_blank" rel="noreferrer">编辑 benchmark 注册表</a>
                <a id="contributionEditCollectorLink" href="{REPO_URL}/edit/main/registry/official_sources.json" target="_blank" rel="noreferrer">编辑官方来源注册表</a>
                <a id="contributionEditCsvLink" href="{REPO_URL}/edit/main/ArtificialAnalysis/artificialanalysis_raw_scores_wide.csv" target="_blank" rel="noreferrer">编辑 AA 模型 CSV</a>
              </div>
            </section>
          </div>
        </section>
      </section>"""


def _load_live_calibration(docs_dir: Path) -> dict[str, Any]:
    for candidate in (docs_dir / "data" / "index.json", docs_dir / "data" / "models.json"):
        if candidate.is_file():
            try:
                payload = json.loads(candidate.read_text(encoding="utf-8"))
                cal = (payload.get("leaderboard") or {}).get("calibration")
                if isinstance(cal, dict) and cal.get("boards"):
                    return cal
            except (OSError, ValueError):
                continue
    return {}


def _render_methodology_html(
    css_version: str,
    js_version: str = "",
    docs_dir: Path = DOCS_DIR,
) -> str:
    """Auto-generate methodology.html from registry/policies/aindex_irt_v2.json and live calibration."""

    boards_meta = ACTIVE_POLICY["boards"]
    calibration = _load_live_calibration(docs_dir)
    cal_boards = calibration.get("boards") or {}

    board_rows = []
    registry_rows = []
    embedded_boards: dict[str, Any] = {}
    tier_labels = {
        "active_anchor": "Active Anchor",
        "active_specialist": "Active Specialist",
        "bridge": "Historical Bridge",
        "frozen_specialist": "Frozen (Isolated)",
    }
    tier_labels_zh = {
        "active_anchor": "活跃锚点",
        "active_specialist": "活跃专项",
        "bridge": "历史桥梁",
        "frozen_specialist": "冻结快照（已隔离）",
    }
    spec_scope_zh = {
        spec.score_key: spec.scope_zh
        for specs in BOARD_POOL_SPECS.values()
        for spec in specs
    }

    for board_id in BOARD_ORDER:
        meta = boards_meta[board_id]
        label_en = str(meta["label"])
        label_zh = str(meta.get("label_zh") or label_en)
        bcal = cal_boards.get(board_id) or {}
        active_anchors = list(bcal.get("active_anchor_keys") or [])
        if not active_anchors:
            active_anchors = [
                spec.score_key for spec in BOARD_POOL_SPECS[board_id] if spec.role == "core_family"
            ][:2]
        active_specs = list(bcal.get("active_specialist_keys") or [])
        bridges = list(bcal.get("bridge_keys") or [])
        board_rows.append(
            "                  <tr>\n"
            f'                    <td data-zh="{html.escape(label_zh)}">{html.escape(label_en)}</td>\n'
            f"                    <td>{BOARD_WEIGHTS[board_id]}%</td>\n"
            f"                    <td>{html.escape(' + '.join(active_anchors))}</td>\n"
            f"                    <td>{html.escape(', '.join(active_specs) if active_specs else '—')}</td>\n"
            f'                    <td data-zh="{len(bridges)} 项桥梁">{len(bridges)} bridge</td>\n'
            "                  </tr>"
        )

        cal_items = bcal.get("items") or [
            {
                "score_key": spec.score_key,
                "family": spec.family,
                "tier": "active_anchor" if spec.role == "core_family" else "active_specialist",
                "title": spec.title,
                "scope": spec.scope,
                "scope_zh": spec.scope_zh,
                "enabled": True,
                "observed_count": None,
                "recent_observed_count": None,
                "discrimination": None,
                "difficulty": None,
            }
            for spec in BOARD_POOL_SPECS[board_id]
        ]
        embedded_items = []
        for item in cal_items:
            key = str(item["score_key"])
            tier = str(item.get("tier") or "")
            title = str(item.get("title") or key)
            scope = str(item.get("scope") or "")
            scope_zh = str(item.get("scope_zh") or spec_scope_zh.get(key) or scope)
            a_val = item.get("discrimination")
            d_val = item.get("difficulty")
            if item.get("enabled") and a_val is not None and d_val is not None:
                embedded_items.append(
                    {
                        "key": key,
                        "label": title,
                        "tier": tier,
                        "enabled": True,
                        "a": round(float(a_val), 4),
                        "d": round(float(d_val), 4),
                    }
                )
            param_text = (
                f"a={float(a_val):.2f}, d={float(d_val):+.2f}"
                if a_val is not None and d_val is not None
                else "isolated"
            )
            param_zh_attr = ' data-zh="已隔离"' if param_text == "isolated" else ""
            href = f"benchmark.html?id={quote(key, safe='')}"
            attr_key = html.escape(key, quote=False).replace('"', "&quot;")
            registry_rows.append(
                f'                  <tr data-benchmark-key="{attr_key}" data-tier="{html.escape(tier)}" data-boards="{html.escape(board_id)}">'
                f'<td data-zh="{html.escape(label_zh)}">{html.escape(label_en)}</td>'
                f'<td><a href="{href}">{html.escape(title)}</a></td>'
                f'<td data-zh="{html.escape(tier_labels_zh.get(tier, tier))}">{html.escape(tier_labels.get(tier, tier))}</td>'
                f'<td><code{param_zh_attr}>{html.escape(param_text)}</code></td>'
                f'<td data-zh="{html.escape(scope_zh)}">{html.escape(scope)}</td></tr>'
            )
        embedded_boards[board_id] = {
            "label": label_en,
            "label_zh": label_zh,
            "weight": BOARD_WEIGHTS[board_id],
            "dispersion": round(float(bcal.get("dispersion", 0.05)), 4),
            "items": embedded_items,
        }

    weights_slash = "/".join(str(BOARD_WEIGHTS[b]) for b in BOARD_ORDER)
    weights_pct = ", ".join(f"{BOARD_WEIGHTS[b]}%" for b in BOARD_ORDER[:-1]) + f", and {BOARD_WEIGHTS[BOARD_ORDER[-1]]}%"
    weights_pct_zh = "、".join(f"{BOARD_WEIGHTS[b]}%" for b in BOARD_ORDER)
    formula_terms = " + ".join(
        f"{BOARD_WEIGHTS[b] / 100:.2f} × {short}"
        for b, short in zip(BOARD_ORDER, ("coding", "agentic", "reasoning", "knowledge", "context"))
    )
    formula_terms_zh = " + ".join(
        f"{BOARD_WEIGHTS[b] / 100:.2f} × {short}"
        for b, short in zip(BOARD_ORDER, ("代码", "智能体", "推理", "知识", "上下文"))
    )
    a_lo = f"{math.exp(-LOG_A_BOUND):.2f}"
    a_hi = f"{math.exp(LOG_A_BOUND):.2f}"
    eps_hi_cap = f"{1.0 - SCORE_EPS_UPPER:.2f}"
    ref_date = str(calibration.get("freshness_reference_date") or "latest model release")
    cutoff_date = str(calibration.get("freshness_cutoff_date") or f"-{FRESHNESS_WINDOW_DAYS}d")
    embedded_cal_json = json.dumps(
        {
            "freshness": {
                "window_days": FRESHNESS_WINDOW_DAYS,
                "reference_date": ref_date,
                "cutoff_date": cutoff_date,
            },
            "params": {
                "a_lo": a_lo,
                "a_hi": a_hi,
                "n_eff": N_EFF,
                "scoring_prior_theta_sd": SCORING_PRIOR_THETA_SD,
                "score_eps": SCORE_EPS,
                "score_eps_upper": SCORE_EPS_UPPER,
                "fpc_min_direct_overlap": FPC_MIN_DIRECT_OVERLAP,
                "specialist_budget": SPECIALIST_BUDGET_PER_BOARD,
                "weights_slash": weights_slash,
                "weights_pct_zh": weights_pct_zh,
                "formula_terms_zh": formula_terms_zh,
            },
            "boards": embedded_boards,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    ).replace("</", "<\\/")
    viz_script_tag = (
        f'    <script type="module" src="./js/methodology-viz.js?v={js_version}"></script>\n'
        if js_version
        else '    <script type="module" src="./js/methodology-viz.js"></script>\n'
    )

    ld_json = json.dumps(
        {
            "@context": "https://schema.org",
            "@type": "WebPage",
            "name": "AInsights Index Methodology - AI Insights Analysis",
            "alternateName": ["AInsights Index", "AIndex", "AIndex v2", DISPLAY_NAME],
            "url": f"{SITE_ORIGIN}/methodology.html",
            "description": f"{DISPLAY_NAME} estimates latent capability across five weighted boards ({weights_slash}) using freshness-aware continuous 2PL-IRT with Anchor-First Fixed-Parameter Equating (FPC), active-anchor TCC 0-100 projection, and empirically calibrated ±SE.",
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )

    return f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>AInsights Index Methodology - AI Insights Analysis</title>
    <meta name="description" content="Learn how AIndex v2 (Freshness-Aware Continuous 2PL-IRT) scores models across five weighted boards ({weights_slash}) with automatic 60-day freshness tiering, Anchor-First FPC cross-era equating, symmetric specialist evidence, and empirical ±SE." />
    <meta name="keywords" content="AInsights Index, AIndex v2, Continuous 2PL-IRT, Anchor-First FPC, TCC, freshness tiering, benchmark equating, LLM leaderboard" />
    <link rel="canonical" href="{SITE_ORIGIN}/methodology.html" />
    <meta property="og:title" content="AInsights Index Methodology - AI Insights Analysis" />
    <meta property="og:description" content="Freshness-aware multi-pillar continuous 2PL-IRT leaderboard with five weighted boards ({weights_slash}), Anchor-First FPC historical equating, symmetric specialist scoring, and ±SE confidence intervals." />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="{SITE_ORIGIN}/methodology.html" />
    <meta name="twitter:card" content="summary" />
    <script type="application/ld+json">{ld_json}</script>
    <link rel="icon" href="./favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="./styles.css?v={css_version}" />
    <style>
      #benchmark-registry {{ scroll-margin-top: 150px; }}
      #benchmark-registry td:nth-child(2) {{ width: 220px; }}
    </style>
  </head>
  <body data-page="methodology">
    <header class="topbar">
      <div class="topbar-inner">
        <a class="brand-lockup" href="index.html" aria-label="AInsights Home">
          <span class="brand-mark" aria-hidden="true">AI</span>
          <span class="brand-text">
            <h1>AInsights</h1>
            <span class="brand-sub">v2</span>
          </span>
        </a>
        <nav class="segmented-control compact topbar-nav methodology-topbar-nav" aria-label="Navigation">
          <a href="index.html" data-ml="navHome">Home</a>
          <a href="full-rank.html" data-ml="navRanking">Full Ranking</a>
          <a href="compare.html" data-ml="navCompare">Compare</a>
          <a href="sources.html" data-ml="navSources">Sources</a>
        </nav>
        <div class="topbar-meta">
          <div class="segmented-control compact" id="languageButtons" role="group" aria-label="Language">
            <button type="button" data-lang="zh-CN" aria-pressed="false">中文</button>
            <button type="button" data-lang="en" aria-pressed="true">EN</button>
          </div>
        </div>
      </div>
    </header>

    <main>
      <section class="methodology-view" id="methodologyView">
        <section class="methodology-hero">
          <p class="eyebrow" data-ml="heroEyebrow">Methodology · AIndex v2 (Continuous 2PL-IRT)</p>
          <h2 data-ml="heroTitle">AInsights Index Methodology</h2>
          <p data-ml="heroDesc">AIndex v2 estimates each model's latent capability independently across five boards ({weights_pct}) using regularized continuous 2PL Item Response Theory (2PL-IRT) with three-stage Anchor-First Fixed-Parameter Equating (FPC). Automatic {FRESHNESS_WINDOW_DAYS}-day freshness tiering selects current Active Anchors and Active Specialists, equates retired Historical Bridges onto the locked active scale without penalizing earlier frontier models or creating missing-as-zero cliffs, projects each board to an intuitive 0–100 expected score on the active anchor suite (TCC), and publishes empirically calibrated ±SE uncertainty.</p>
        </section>

        <section class="methodology-grid">
          <article class="methodology-card methodology-card-wide">
            <h3 data-ml="glanceTitle">Default Ranking at a Glance</h3>
            <div class="mviz-box" id="mvizPipeline">
              <div class="mviz-header">
                <span class="mviz-title" data-ml="pipeHeader">Interactive Pipeline · Click any stage to inspect</span>
                <div class="mviz-controls">
                  <button type="button" class="mviz-btn is-active" data-action="toggle-play" aria-pressed="true">Pause Tour</button>
                </div>
              </div>
              <svg class="mviz-flow-svg" viewBox="0 0 800 16" aria-hidden="true">
                <line class="mviz-flow-track" x1="20" y1="8" x2="780" y2="8" />
                <line class="mviz-flow-dash" x1="20" y1="8" x2="780" y2="8" />
              </svg>
              <div class="mviz-pipeline" role="group" aria-label="AIndex v2 five-stage scoring pipeline"></div>
              <div class="mviz-stage-detail" aria-live="polite"></div>
            </div>
            <ol class="methodology-steps">
              <li data-ml="step1">Retain exact-configuration 0–100 direct benchmark observations and select one fixed representative per <code>variantGroup</code> (by descending <code>variantPriority</code>, then ascending slug) before calibration.</li>
              <li data-ml="step2">Classify every benchmark in each capability pool deterministically using a rolling {FRESHNESS_WINDOW_DAYS}-day window (current reference window: <code>{html.escape(cutoff_date)}</code> to <code>{html.escape(ref_date)}</code>) into <strong>Active Anchors</strong>, <strong>Active Specialists</strong>, <strong>Historical Bridges</strong>, or <strong>Frozen Snapshots</strong> (isolated until refreshed).</li>
              <li data-ml="step3">Fit bounded continuous 2PL-IRT item difficulty (<code>d_j</code>) and discrimination (<code>a_j ∈ [{a_lo}, {a_hi}]</code>) per board via three-stage <strong>Anchor-First Fixed-Parameter Calibration (FPC)</strong>: calibrate and lock Active Anchors first, equate overlapping specialists &amp; bridges (≥ {FPC_MIN_DIRECT_OVERLAP} anchor overlaps) directly onto canonical anchor ability <code>θ</code>, then link sparse deep-legacy bridges while holding earlier stages frozen.</li>
              <li data-ml="step4">Solve each model's exact MAP board ability <code>θ_ib</code> with relaxed scoring prior (<code>σ_score = {SCORING_PRIOR_THETA_SD:g}</code> to avoid frontier shrinkage), upper saturation guard (<code>y ≤ {eps_hi_cap}</code>), strict family deduplication, and symmetric specialist cap ({SPECIALIST_BUDGET_PER_BOARD:.2f}), then project onto the active anchor suite via the Test Characteristic Curve (TCC, 0–100).</li>
              <li data-ml="step5">Combine the five board TCC scores with fixed weights ({weights_slash}) to produce the final 0–100 AIndex v2 score, empirically dispersion-calibrated <code>±SE</code>, and evidence tier (<code>Full Active</code> / <code>Partial Active</code> / <code>Historical Bridge</code>).</li>
            </ol>
          </article>

          <article class="methodology-card methodology-card-wide">
            <h3 data-ml="boardsTitle">Five Capability Boards ({weights_slash})</h3>
            <p data-ml="boardsDesc">Each board aggregates independent benchmarks from its capability domain. Weights remain fixed between refreshes while the active anchor suite evolves automatically as benchmarks refresh or retire.</p>
            <div class="methodology-table-wrap">
              <table class="methodology-weight-table methodology-matrix-table">
                <thead>
                  <tr>
                    <th data-ml="thBoard">Board</th>
                    <th data-ml="thWeight">Weight</th>
                    <th data-ml="thAnchors">Active Anchors (60-day)</th>
                    <th data-ml="thSpecialists">Active Specialists</th>
                    <th data-ml="thBridges">Bridges</th>
                  </tr>
                </thead>
                <tbody>
{chr(10).join(board_rows)}
                </tbody>
              </table>
            </div>
          </article>

          <article class="methodology-card methodology-card-wide">
            <h3 data-ml="freshTitle">Automatic {FRESHNESS_WINDOW_DAYS}-Day Freshness Tiering</h3>
            <p data-ml="freshDesc">Benchmarks saturate and retire every few months. Rather than hardcoding static tests that punish newly released models when older tests stop updating, AIndex v2 evaluates each benchmark's recent coverage relative to the latest model release date in the dataset:</p>
            <ul class="methodology-steps">
              <li data-ml="tierAnchor"><strong>Active Anchor</strong>: Core-family benchmark observed on ≥ 50% of models released in the last {FRESHNESS_WINDOW_DAYS} days (at most one active version per family). Defines the 0–100 TCC reference scale.</li>
              <li data-ml="tierSpec"><strong>Active Specialist</strong>: Targeted independent evaluation with ≥ 5 observations in the last {FRESHNESS_WINDOW_DAYS} days. Contributes <strong>symmetrically</strong> (above expectation raises ability, below expectation lowers ability), capped at a combined weight of {SPECIALIST_BUDGET_PER_BOARD:.2f} per board.</li>
              <li data-ml="tierBridge"><strong>Historical Bridge</strong>: Older or retired core-family benchmark with ≥ 10 total observations. Equated onto the frozen active anchor scale via Anchor-First FPC and activated only on boards missing an active anchor (weight 0 once all active anchors on a board are observed), keeping older and newer models strictly symmetric without downward era bias or missing-as-zero cliffs.</li>
              <li data-ml="tierFrozen"><strong>Frozen Snapshot</strong>: Static snapshots with fewer than 5 observations in the last {FRESHNESS_WINDOW_DAYS} days are automatically isolated from live scoring (remaining visible in the Benchmark Explorer) and re-activate automatically once refreshed.</li>
            </ul>
            <div class="mviz-box" id="mvizFreshness">
              <div class="mviz-header">
                <span class="mviz-title" data-ml="freshVizHeader">Animated 60-Day Sliding Window &amp; Cross-Era Bridge</span>
                <div class="mviz-controls">
                  <button type="button" class="mviz-btn is-active" data-action="toggle-play" aria-pressed="true">Pause Timeline</button>
                </div>
              </div>
              <div class="mviz-svg-wrap"></div>
              <div class="mviz-slider-row">
                <span data-ml="freshTimeline">Timeline</span>
                <input type="range" min="36" max="100" step="1" value="100" aria-label="Scrub freshness timeline" />
                <span class="mviz-theta-readout" style="min-width:auto" data-ml="freshRolling">Rolling 60d</span>
              </div>
              <div class="mviz-legend">
                <span class="mviz-legend-item"><span class="mviz-dot mviz-dot-anchor"></span><span data-ml="legAnchor">Active Anchor</span></span>
                <span class="mviz-legend-item"><span class="mviz-dot mviz-dot-specialist"></span><span data-ml="legSpec">Active Specialist</span></span>
                <span class="mviz-legend-item"><span class="mviz-dot mviz-dot-bridge"></span><span data-ml="legBridge">Historical Bridge</span></span>
                <span class="mviz-legend-item"><span class="mviz-dot mviz-dot-frozen"></span><span data-ml="legFrozen">Frozen (Isolated)</span></span>
              </div>
              <div class="mviz-caption" aria-live="polite"></div>
            </div>
          </article>

          <article class="methodology-card methodology-card-wide">
            <h3 data-ml="irtTitle">Continuous 2PL-IRT Calibration, Anchor-First Equating &amp; TCC 0–100 Score</h3>
            <p data-ml="irtP1">For each observed benchmark fraction <code>y_ij ∈ (0, 1)</code> (clamped to <code>[{SCORE_EPS:g}, {eps_hi_cap}]</code> so saturated 98–99% legacy tests cannot explode in logit space), continuous fractional-logit 2PL-IRT models expected accuracy as:</p>
            <p data-ml="irtP2"><code>p_ij = σ(a_j × (θ_ib − d_j))</code>, with bounded discrimination <code>a_j ∈ [{a_lo}, {a_hi}]</code> and effective precision <code>N_eff = {N_EFF:g}</code>.</p>
            <p data-ml="irtP3"><strong>Three-Stage Anchor-First Fixed-Parameter Calibration (FPC)</strong> prevents hundreds of older unanchored models from warping the active scale or rotating bridge slopes: (1) Active Anchors are fitted alone on anchor-observed representatives and frozen; (2) Active Specialists and overlapping Historical Bridges (≥ {FPC_MIN_DIRECT_OVERLAP} anchor overlaps) are equated directly against canonical anchor ability <code>θ</code> and frozen; (3) deep-legacy bridges with sparse direct overlap are fitted jointly while keeping Stage 1 and Stage 2 frozen. Individual model scoring uses safeguarded 1D Newton-Raphson with relaxed prior <code>σ_score = {SCORING_PRIOR_THETA_SD:g}</code> and strict family deduplication (latest observed version per family).</p>
            <p data-ml="irtP4">Latent ability <code>θ_ib</code> is projected onto the 0–100 scale via the <strong>Test Characteristic Curve (TCC)</strong> over the board's Active Anchor suite <code>R_b</code>:</p>
            <p><code>board_score_ib = (100 / |R_b|) × Σ_(j ∈ R_b) σ(a_j × (θ_ib − d_j))</code></p>
            <p data-ml="irtFormula"><code>AIndex = {formula_terms}</code></p>
            <div class="mviz-box" id="mvizIrtTcc">
              <div class="mviz-header">
                <span class="mviz-title" data-ml="irtVizHeader">Live 2PL-IRT &amp; TCC Simulator (Real Fitted Parameters)</span>
                <div class="mviz-controls">
                  <button type="button" class="mviz-btn" data-action="sweep" aria-pressed="false">Animate θ</button>
                  <button type="button" class="mviz-btn mviz-btn-secondary" data-theta="-0.5" data-ml="presetBridge">2025 Bridge</button>
                  <button type="button" class="mviz-btn mviz-btn-secondary" data-theta="0.8" data-ml="presetMid">Mid-Tier</button>
                  <button type="button" class="mviz-btn mviz-btn-secondary" data-theta="2.0" data-ml="presetFrontier">Frontier</button>
                </div>
              </div>
              <div class="mviz-controls" data-role="board-tabs" role="tablist" aria-label="Select capability board"></div>
              <div class="mviz-irt-layout">
                <div class="mviz-chart-card">
                  <div class="mviz-svg-wrap"></div>
                  <div class="mviz-slider-row">
                    <span data-ml="irtAbilityLabel">Ability θ</span>
                    <input type="range" min="-2.5" max="3.5" step="0.05" value="1.5" aria-label="Adjust latent board ability theta" />
                    <span class="mviz-theta-readout">θ = +1.50</span>
                  </div>
                  <div class="mviz-legend">
                    <span class="mviz-legend-item"><span class="mviz-dot mviz-dot-anchor"></span><span data-ml="legAnchorTcc">Active Anchor &amp; Bold TCC</span></span>
                    <span class="mviz-legend-item"><span class="mviz-dot mviz-dot-specialist"></span><span data-ml="legSpec2">Active Specialist</span></span>
                    <span class="mviz-legend-item"><span class="mviz-dot mviz-dot-bridge"></span><span data-ml="legBridgeDash">Historical Bridge (dashed)</span></span>
                  </div>
                </div>
                <div class="mviz-readout-panel">
                  <div class="mviz-tcc-hero">
                    <span class="mviz-tcc-label" data-ml="tccHeroLabel">Projected Board TCC</span>
                    <span class="mviz-tcc-value">0.0</span>
                  </div>
                  <div class="mviz-pred-list"></div>
                </div>
              </div>
            </div>
          </article>

          <article class="methodology-card methodology-card-wide">
            <h3 data-ml="seTitle">Empirical ±SE Uncertainty &amp; Evidence Tiers</h3>
            <p data-ml="seP1">Every board computes a quasi-binomial empirical dispersion factor <code>φ_b</code> from observed calibration residuals, yielding a truthful latent standard error <code>SE(θ_ib) = sqrt(φ_b / I_unit(θ_ib))</code>. Propagating through the TCC derivative via the delta method produces each board's 0–100 uncertainty <code>SE(board_score_ib)</code>, and combining across the five boards yields the published <code>±SE</code>:</p>
            <p><code>SE(AIndex_i) = sqrt(Σ_b (w_b / 100)² × SE(board_score_ib)²)</code></p>
            <p data-ml="seP2">Eligibility requires at least one enabled benchmark in all five boards and at least five distinct families overall. Each ranked model carries an explicit evidence tier: <strong>Full Active</strong> (all 10 active anchors observed), <strong>Partial Active</strong> (at least one active anchor observed), or <strong>Historical Bridge</strong> (linked solely through historical bridge benchmarks).</p>
            <div class="mviz-box" id="mvizSeSpec">
              <div class="mviz-se-grid">
                <div class="mviz-mini-card">
                  <div class="mviz-header">
                    <span class="mviz-mini-title" data-ml="seMiniTitle">Evidence Coverage → Empirical ±SE</span>
                    <div class="mviz-controls">
                      <button type="button" class="mviz-btn is-active" data-se-tier="full" aria-pressed="true" data-ml="btnTierFull">Full (10/10)</button>
                      <button type="button" class="mviz-btn mviz-btn-secondary" data-se-tier="partial" aria-pressed="false" data-ml="btnTierPartial">Partial (5/10)</button>
                      <button type="button" class="mviz-btn mviz-btn-secondary" data-se-tier="bridge" aria-pressed="false" data-ml="btnTierBridge">Bridge (0/10)</button>
                    </div>
                  </div>
                  <div data-role="se-svg"></div>
                  <div class="mviz-se-stats" data-role="se-stats" aria-live="polite"></div>
                </div>
                <div class="mviz-mini-card">
                  <span class="mviz-mini-title" data-ml="specMiniTitle">Symmetric Active Specialist Effect (Cap 0.45)</span>
                  <div class="mviz-slider-row">
                    <span data-ml="specObserved">Observed</span>
                    <input type="range" data-role="spec-slider" min="5" max="95" step="1" value="65" aria-label="Observed active specialist accuracy" />
                    <span class="mviz-theta-readout" style="min-width:auto" data-ml="specVs50">vs 50%</span>
                  </div>
                  <div class="mviz-sym-meter" aria-hidden="true">
                    <div class="mviz-sym-zero"></div>
                    <div class="mviz-sym-bar"></div>
                  </div>
                  <div class="mviz-sym-labels">
                    <span data-ml="symLow">−1.9 pts (below exp.)</span>
                    <span data-ml="symMid">0 (neutral)</span>
                    <span data-ml="symHigh">+1.9 pts (above exp.)</span>
                  </div>
                  <div class="mviz-se-stats" data-role="spec-out" aria-live="polite"></div>
                </div>
              </div>
            </div>
          </article>

          <article class="methodology-card methodology-card-wide" id="benchmark-registry">
            <h3 data-ml="regTitle">Benchmark Pool &amp; Fitted Parameters</h3>
            <p data-ml="regDesc">Every benchmark in the five capability pools is listed below with its current automatic freshness tier and fitted 2PL-IRT parameters (<code>a</code> = discrimination, <code>d</code> = difficulty).</p>
            <div class="methodology-table-wrap">
              <table class="methodology-weight-table methodology-matrix-table">
                <thead><tr><th data-ml="thRegBoard">Board</th><th data-ml="thRegBench">Benchmark</th><th data-ml="thRegTier">Tier</th><th data-ml="thRegParams">Parameters</th><th data-ml="thRegScope">Scope</th></tr></thead>
                <tbody>
{chr(10).join(registry_rows)}
                </tbody>
              </table>
            </div>
          </article>

          <article class="methodology-card methodology-card-wide">
            <h3 data-ml="dedupTitle">Deduplication, Radar, Sensitivity Audits &amp; Custom Tools</h3>
            <p data-ml="dedupP1">The deduplicated default ranking selects one fixed representative per <code>variantGroup</code> by descending <code>variantPriority</code> and ascending slug. When Full Ranking displays all exact configurations, every effort tier is scored independently using the same frozen deduplicated item parameters.</p>
            <p data-ml="dedupP2">The first five radar axes display the five AIndex v2 board TCC scores directly; the sixth axis displays the selected visual evaluation (default: AA MMMU-Pro) without altering AIndex. Legacy multi-method IRT sensitivity audits remain optional offline tools, and Custom tools on Full Ranking let readers test alternative board weights or per-benchmark recipes without changing published ranks.</p>
          </article>
        </section>
      </section>
    </main>

    <footer class="site-footer" data-ml="footerHtml">
      Source: <a href="{SOURCE_URL}" target="_blank" rel="noreferrer">Artificial Analysis</a> and linked independently controlled public benchmark sources.
      AInsights Index / AIndex v2 recalculates continuous 2PL-IRT scores from observed results and publishes ±SE uncertainty and evidence-tier diagnostics alongside the score order.
    </footer>
    <script id="methodologyCalibrationData" type="application/json">{embedded_cal_json}</script>
{viz_script_tag}  </body>
</html>
"""


def build_site_assets_and_html(
    docs_dir: Path = DOCS_DIR,
    *,
    manifest: dict[str, Any] | None = None,
    css_dir: Path = FRONTEND_CSS_DIR,
) -> list[Path]:
    """Bundle modular CSS and generate all 10 static HTML pages from one shared layout."""

    css_version = bundle_css(css_dir=css_dir, output_css=docs_dir / "styles.css")
    js_version = compute_js_version(docs_dir / "js")
    manifest_version = (
        str(manifest.get("manifestVersion") or "")
        if isinstance(manifest, dict) and manifest.get("manifestVersion")
        else compute_manifest_version(docs_dir / "data")
    )

    page_specs = [
        {
            "filename": "index.html",
            "page_id": "home",
            "title": "AI Insights Analysis",
            "description": "AInsights compares AI models with AInsights Index (AIndex v2 Continuous 2PL-IRT), benchmark rankings, cost, speed, and source-backed evaluation data.",
            "og_description": "Compare AI models with AInsights Index (AIndex v2 Continuous 2PL-IRT), ±SE confidence intervals, benchmark evidence, cost, and speed.",
            "keywords": "AInsights Index, AIndex v2, 2PL-IRT, AI model benchmark, LLM leaderboard, Artificial Analysis",
            "ld_type": "WebSite",
            "main_html": _home_main_html(),
        },
        {
            "filename": "full-rank.html",
            "page_id": "ranking",
            "title": "Full AInsights Index Ranking - AI Insights Analysis",
            "description": "Explore the full AIndex v2 (Continuous 2PL-IRT) ranking across five weighted capability boards (24/24/25/17/10) with automatic 60-day freshness tiering and empirical ±SE.",
            "og_description": "Compare AI models using AIndex v2 (Continuous 2PL-IRT) across five weighted capability boards with ±SE uncertainty, cost, and speed diagnostics.",
            "keywords": "AInsights Index, AIndex v2, 2PL-IRT, AI model benchmark, LLM leaderboard",
            "ld_type": "WebPage",
            "main_html": _ranking_main_html(),
            "include_metric_template": True,
        },
        {
            "filename": "compare.html",
            "page_id": "compare",
            "title": "Compare Models - AI Insights Analysis",
            "description": "Compare AI models side by side with AInsights Index (AIndex v2 Continuous 2PL-IRT), benchmark coverage, cost, speed, and source-backed evaluation data.",
            "og_description": "Compare AI models side by side across capability boards, vision benchmarks, modalities, speed, and pricing.",
            "keywords": "AInsights Index, AIndex v2, AI model comparison, LLM benchmark",
            "ld_type": "WebPage",
            "main_html": _compare_main_html(),
        },
        {
            "filename": "providers.html",
            "page_id": "providers",
            "title": "Token and Coding Providers - AI Insights Analysis",
            "description": "Compare first-party AI APIs, aggregators, Token Plans, and Coding Plans for AIndex-ranked models with source-backed prices and normalized token costs.",
            "og_description": "Compare public AI model offers across providers and plan types with transparent normalization.",
            "keywords": "AI API pricing, Token Plan, Coding Plan, LLM provider comparison, AInsights, AIndex",
            "ld_type": "WebPage",
            "main_html": _providers_main_html(),
        },
        {
            "filename": "provider.html",
            "page_id": "provider",
            "title": "Provider Overview - AI Insights Analysis",
            "description": "Explore AI models by organization with AInsights Index (AIndex v2 Continuous 2PL-IRT), benchmark coverage, cost, speed, and source-backed evaluation data.",
            "og_description": "Browse AI models from each organization ranked by AInsights Index (AIndex v2 Continuous 2PL-IRT).",
            "keywords": "AInsights Index, AIndex v2, AI model provider, LLM leaderboard",
            "ld_type": "WebPage",
            "main_html": _provider_main_html(),
        },
        {
            "filename": "model.html",
            "page_id": "model",
            "title": "Model Detail - AI Insights Analysis",
            "description": "Inspect individual AI model AInsights Index (AIndex v2 Continuous 2PL-IRT) board scores, ±SE uncertainty, radar profile, verified token pricing, and source-backed benchmark evidence.",
            "og_description": "Inspect model capability board breakdown, ±SE uncertainty, verified pricing offers, and benchmark provenance.",
            "keywords": "AInsights Index, AIndex v2, AI model detail, benchmark evidence",
            "ld_type": "WebPage",
            "main_html": _model_main_html(),
        },
        {
            "filename": "benchmark.html",
            "page_id": "benchmark",
            "title": "Benchmark Explorer - AI Insights Analysis",
            "description": "Explore individual AI benchmarks, scoring protocols, and model rankings backing AInsights Index (AIndex v2 Continuous 2PL-IRT).",
            "og_description": "Browse per-benchmark AI model scores, protocols, and AIndex v2 scoring roles.",
            "keywords": "AInsights Index, AIndex v2, AI benchmark explorer, LLM evaluation",
            "ld_type": "WebPage",
            "main_html": _benchmark_main_html(),
        },
        {
            "filename": "sources.html",
            "page_id": "sources",
            "title": "Evaluation Sources - AI Insights Analysis",
            "description": "Audit independent benchmark evaluators and reference sources connected to AInsights Index (AIndex v2 Continuous 2PL-IRT).",
            "og_description": "Browse public evaluation sources, benchmark coverage, and score provenance.",
            "keywords": "AInsights Index, AIndex v2, benchmark sources, AI evaluation provenance",
            "ld_type": "WebPage",
            "main_html": _sources_main_html(),
        },
        {
            "filename": "contribute.html",
            "page_id": "contribute",
            "title": "Contribute - AI Insights Analysis",
            "description": "Contribute corrections or new benchmark sources for AInsights Index (AIndex v2 Continuous 2PL-IRT), AI model rankings, and source-backed evaluation data.",
            "og_description": "Generate structured PR payloads to submit models, scores, or benchmarks to AInsights.",
            "keywords": "AInsights Index, AIndex v2, contribute AI benchmark, open leaderboard",
            "ld_type": "WebPage",
            "main_html": _contribute_main_html(),
        },
    ]

    written: list[Path] = []
    for spec in page_specs:
        target = docs_dir / spec["filename"]
        target.write_bytes(
            _render_app_page(
                css_version=css_version,
                js_version=js_version,
                manifest_version=manifest_version,
                **spec,
            ).encode("utf-8")
        )
        written.append(target)

    methodology_path = docs_dir / "methodology.html"
    methodology_path.write_bytes(
        _render_methodology_html(css_version, js_version=js_version, docs_dir=docs_dir).encode("utf-8")
    )
    written.append(methodology_path)
    return written
