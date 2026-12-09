/** AInsights modular application entry point with page-scoped lazy shard loading. */

import {
  ensureBenchmarksLoaded,
  ensureModelDetailLoaded,
  ensureModelsDetailLoaded,
  ensurePricingLoaded,
  loadIndexData,
} from "./data-loader.js";
import { getInitialLanguage, saveLanguage, tr } from "./i18n.js";
import { renderBenchmarkPage } from "./pages/benchmark.js";
import {
  addCompareModel,
  defaultCompareModels,
  renderComparePage,
  updateCompareSelection,
} from "./pages/compare.js";
import { bindContributionEvents, renderContributePage } from "./pages/contribute.js";
import { renderHome } from "./pages/home.js";
import { renderModelDetail } from "./pages/model.js";
import { renderProviderPage } from "./pages/provider.js";
import { renderPricingProvidersPage } from "./pages/providers.js";
import {
  renderRankings,
  renderSummary,
  renderWeights,
  scoreHeaderKeyForPreset,
} from "./pages/ranking.js";
import { catalogSources, renderSourcesPage } from "./pages/sources.js";
import { invalidatePricingIndexes } from "./pricing.js";
import {
  customWeightsForPreset,
  dedupeByBestVariant,
  hasAuditMethods,
  matchesQuery,
  matchesSourceFilter,
  mergeRankedWithUnscored,
  rankRows,
  resetCustomConfiguration,
  scoreModels,
  unrankedCatalogModels,
} from "./scoring.js";
import {
  els,
  initDomRefs,
  pageOrder,
  presetOrder,
  registerAppHooks,
  sourceFilterOrder,
  state,
  viewOrder,
} from "./state.js";
import {
  computeTopChartLimit,
  escapeHtml,
  formatDateTime,
  getInitialRoute,
  modelRouteId,
  pageHref,
  parseDedupeParam,
  presetLabel,
  renderIcon,
  renderLoadError,
  sameSiteReferrer,
  syncRankingUrl,
} from "./utils.js";

function redirectLegacyHashRoute() {
  const hash = location.hash.replace(/^#/, "");
  if (hash.startsWith("model/")) {
    const id = hash.slice("model/".length);
    location.replace(`model.html?id=${encodeURIComponent(id)}`);
    return true;
  }
  if (hash.startsWith("provider/")) {
    const id = hash.slice("provider/".length);
    location.replace(`provider.html?id=${encodeURIComponent(id)}`);
    return true;
  }
  if (hash === "ranking" && (document.body?.dataset.page || "") === "home") {
    location.replace("full-rank.html");
    return true;
  }
  return false;
}

function applyRankingStateFromUrl(params = new URLSearchParams(location.search)) {
  const presetId = params.get("preset");
  if (presetId && state.data?.presets?.[presetId]) state.presetId = presetId;
  const viewMode = params.get("view");
  if (viewOrder.includes(viewMode)) state.viewMode = viewMode;
  const sourceFilter = params.get("source");
  if (sourceFilterOrder.includes(sourceFilter)) state.sourceFilter = sourceFilter;
  if (params.has("q")) state.query = String(params.get("q") || "").trim().toLowerCase();
  if (params.has("dedupe")) state.dedupe = parseDedupeParam(params.get("dedupe"), state.dedupe);
  if (els.searchInput) els.searchInput.value = state.query;
  if (els.dedupeToggle) els.dedupeToggle.checked = state.dedupe;
}

function renderPageButtons() {
  if (!els.pageButtons) return;
  els.pageButtons.innerHTML = "";
  for (const id of pageOrder) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.page = id;
    button.textContent = tr(`pages.${id}`);
    button.setAttribute("aria-pressed", String(id === state.page));
    button.addEventListener("click", () => {
      window.location.href = pageHref(id);
    });
    els.pageButtons.appendChild(button);
  }
}

function renderLanguageButtons() {
  if (!els.languageButtons) return;
  els.languageButtons.innerHTML = "";
  for (const [id, label] of [["zh-CN", "中文"], ["en", "EN"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-pressed", String(id === state.language));
    button.addEventListener("click", () => {
      if (state.language === id) return;
      state.language = id;
      saveLanguage(id);
      renderStaticControls();
      render();
    });
    els.languageButtons.appendChild(button);
  }
}

function renderPresetButtons() {
  if (!els.presetButtons) return;
  els.presetButtons.innerHTML = "";
  for (const id of presetOrder) {
    const preset = state.data.presets[id];
    if (!preset) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.role = "tab";
    button.dataset.preset = id;
    button.textContent = presetLabel(id);
    button.setAttribute("aria-selected", String(id === state.presetId));
    button.addEventListener("click", () => {
      state.presetId = id;
      syncRankingUrl();
      render();
    });
    els.presetButtons.appendChild(button);
  }
}

function renderViewButtons() {
  if (!els.viewButtons) return;
  els.viewButtons.innerHTML = "";
  for (const id of viewOrder) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.view = id;
    button.textContent = tr(`views.${id}`);
    button.setAttribute("aria-pressed", String(id === state.viewMode));
    button.addEventListener("click", () => {
      state.viewMode = id;
      syncRankingUrl();
      render();
    });
    els.viewButtons.appendChild(button);
  }
}

function renderSourceFilterButtons() {
  if (!els.sourceFilterButtons) return;
  els.sourceFilterButtons.innerHTML = "";
  for (const id of sourceFilterOrder) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.sourceFilter = id;
    button.textContent = tr(`sourceFilters.${id}`);
    button.setAttribute("aria-pressed", String(id === state.sourceFilter));
    button.addEventListener("click", () => {
      state.sourceFilter = id;
      syncRankingUrl();
      render();
    });
    els.sourceFilterButtons.appendChild(button);
  }
}

export function renderStaticControls() {
  document.documentElement.lang = state.language;
  document.title = tr("pageTitle");
  if (els.updatedAt) {
    els.updatedAt.textContent = tr("updatedAt", { date: formatDateTime(state.data.generatedAt) });
  }
  if (els.sourceLink) {
    els.sourceLink.textContent = tr("source");
    els.sourceLink.href = state.data.source.url;
  }
  if (els.sourcesLink) {
    els.sourcesLink.textContent = tr("sourcesBadge", { count: catalogSources().length });
    els.sourcesLink.href = pageHref("sources");
  }
  if (els.searchLabel) els.searchLabel.textContent = tr("search");
  if (els.searchInput) els.searchInput.placeholder = tr("searchPlaceholder");
  if (els.dedupeLabel) els.dedupeLabel.textContent = tr("dedupe");
  if (els.customTitle) els.customTitle.textContent = tr("customTitle");
  if (els.resetWeightsButton) els.resetWeightsButton.textContent = tr("customResetAll");
  if (els.latestModelsTitle) els.latestModelsTitle.textContent = tr("latestModelsTitle");
  if (els.latestModelsSubtitle) els.latestModelsSubtitle.textContent = tr("latestModelsSubtitle");
  if (els.comparePageTitle) els.comparePageTitle.textContent = tr("comparePageTitle");
  if (els.comparePageSubtitle) els.comparePageSubtitle.textContent = tr("comparePageSubtitle");
  if (els.comparePickerTitle) els.comparePickerTitle.textContent = tr("comparePickerTitle");
  if (els.compareModelSelectLabel) els.compareModelSelectLabel.textContent = tr("compareModelSelectLabel");
  if (els.compareModelSelect) {
    els.compareModelSelect.placeholder = tr("compareSearchPlaceholder");
    els.compareModelSelect.setAttribute("aria-label", tr("compareSearchPlaceholder"));
  }
  if (els.compareAddButton) {
    els.compareAddButton.innerHTML = `${renderIcon("plus")}${escapeHtml(tr("compareAdd"))}`;
  }
  if (els.compareClearButton) {
    els.compareClearButton.innerHTML = `${renderIcon("x")}${escapeHtml(tr("compareClear"))}`;
  }
  if (els.compareSelectedTitle) els.compareSelectedTitle.textContent = tr("compareSelectedTitle");
  if (els.top20Title) els.top20Title.textContent = tr("top20Title", { count: state.topChartLimit });
  if (els.top20Subtitle) els.top20Subtitle.textContent = tr("top20Subtitle");
  if (els.viewFullRankingLink) {
    els.viewFullRankingLink.textContent = tr("fullRanking");
    els.viewFullRankingLink.href = pageHref("ranking");
  }
  if (els.costScatterTitle) els.costScatterTitle.textContent = tr("costScatterTitle");
  if (els.costScatterSubtitle) els.costScatterSubtitle.textContent = tr("costScatterSubtitle");
  if (els.scoreBandsTitle) els.scoreBandsTitle.textContent = tr("scoreBandsTitle");
  if (els.scoreBandsSubtitle) els.scoreBandsSubtitle.textContent = tr("scoreBandsSubtitle");
  if (els.providerChartTitle) els.providerChartTitle.textContent = tr("providerChartTitle");
  if (els.providerChartSubtitle) els.providerChartSubtitle.textContent = tr("providerChartSubtitle");
  if (els.sourceExplorerTitle) els.sourceExplorerTitle.textContent = tr("sourceExplorerTitle");
  if (els.sourceExplorerSubtitle) els.sourceExplorerSubtitle.textContent = tr("sourceExplorerSubtitle");
  if (els.sourcesPageTitle) els.sourcesPageTitle.textContent = tr("sourcesPageTitle");
  if (els.sourcesPageSubtitle) els.sourcesPageSubtitle.textContent = tr("sourcesPageSubtitle");
  if (els.sourceMetricMapTitle) els.sourceMetricMapTitle.textContent = tr("sourceMetricMapTitle");
  if (els.sourceMetricMapSubtitle) els.sourceMetricMapSubtitle.textContent = tr("sourceMetricMapSubtitle");
  if (els.contributionGithubDevLink) els.contributionGithubDevLink.textContent = tr("contributeGithubDev");
  if (els.contributionEditBenchmarksLink) els.contributionEditBenchmarksLink.textContent = tr("contributeEditBenchmarks");
  if (els.contributionEditCollectorLink) els.contributionEditCollectorLink.textContent = tr("contributeEditCollector");
  if (els.contributionEditCsvLink) els.contributionEditCsvLink.textContent = tr("contributeEditAaCsv");
  document.querySelectorAll("[data-i18n]").forEach((node) => {
    node.textContent = tr(node.dataset.i18n);
  });
  if (els.modelHeader) els.modelHeader.textContent = tr("headers.model");
  if (els.scoreHeader) els.scoreHeader.textContent = tr("headers.score");
  const showAudit = hasAuditMethods();
  if (els.twoplRankHeader) {
    els.twoplRankHeader.hidden = !showAudit;
    els.twoplRankHeader.textContent = tr("headers.twoplRank");
    els.twoplRankHeader.title = tr("customMethodWeightsSubtitle");
  }
  if (els.denseRaschRankHeader) {
    els.denseRaschRankHeader.hidden = !showAudit;
    els.denseRaschRankHeader.textContent = tr("headers.denseRaschRank");
    els.denseRaschRankHeader.title = tr("customMethodWeightsSubtitle");
  }
  if (els.speedHeader) els.speedHeader.textContent = tr("headers.speed");
  if (els.contextHeader) els.contextHeader.textContent = tr("headers.context");
  if (els.priceHeader) els.priceHeader.textContent = tr("headers.price");
  if (els.sourceHeader) els.sourceHeader.textContent = tr("headers.source");
  if (els.coverageHeader) els.coverageHeader.textContent = tr("headers.coverage");
  if (els.languageButtons) els.languageButtons.setAttribute("aria-label", tr("languageLabel"));
  if (els.siteFooter) {
    els.siteFooter.innerHTML =
      state.page === "providers"
        ? `${escapeHtml(tr("pricingFooter"))} · <a href="https://github.com/TabNahida/AInsights" target="_blank" rel="noreferrer">${escapeHtml(tr("repository"))}: TabNahida/AInsights</a>`
        : `${escapeHtml(tr("footerPrefix"))}<a href="${escapeHtml(state.data.source.url)}" target="_blank" rel="noreferrer">${escapeHtml(state.data.source.label || "AA Core + benchmark extensions")}</a> · <a href="${escapeHtml(pageHref("sources"))}">${escapeHtml(tr("sourcesBadge", { count: catalogSources().length }))}</a>${escapeHtml(tr("footerSuffix"))} · <a href="https://github.com/TabNahida/AInsights" target="_blank" rel="noreferrer">${escapeHtml(tr("repository"))}: TabNahida/AInsights</a>`;
  }

  renderPageButtons();
  renderLanguageButtons();
  renderPresetButtons();
  renderViewButtons();
  renderSourceFilterButtons();
}

export function renderResults(preset) {
  const scored = scoreModels(preset);
  const homePreset = state.data.presets["zhihu-adjusted"];
  const homeScored = scoreModels(homePreset, "zhihu-adjusted", "variant-group");
  const homeRanked = rankRows(dedupeByBestVariant(homeScored));
  const compareRanked = rankRows(homeScored);
  const filtered = scored.filter(matchesQuery).filter(matchesSourceFilter);
  const rankingUniverse = state.dedupe ? dedupeByBestVariant(scored) : scored;
  const ranked = rankRows(rankingUniverse).filter(matchesQuery).filter(matchesSourceFilter);
  const unrankedMatches = state.query
    ? unrankedCatalogModels(scored, {
      dedupe: state.dedupe,
      representedModels: rankingUniverse,
    }).filter(matchesQuery).filter(matchesSourceFilter)
    : [];
  const allRanked = rankRows(scored);
  const homeDisplayModels = mergeRankedWithUnscored(homeRanked, homeScored, { dedupe: true });
  const compareDisplayModels = mergeRankedWithUnscored(compareRanked, homeScored);
  const allDisplayModels = mergeRankedWithUnscored(allRanked, scored);

  if (els.homeView && !els.homeView.hidden) renderHome(homeRanked, homeDisplayModels);
  if (els.rankingView && !els.rankingView.hidden) {
    if (els.scoreHeader) els.scoreHeader.textContent = tr(scoreHeaderKeyForPreset(preset));
    renderSummary(filtered.length, ranked.length, scored.length, preset, unrankedMatches.length);
    renderRankings([...ranked, ...unrankedMatches]);
  }
  if (els.modelView && !els.modelView.hidden) renderModelDetail(allDisplayModels, preset);
  if (els.benchmarkView && !els.benchmarkView.hidden) renderBenchmarkPage();
  if (els.providerView && !els.providerView.hidden) renderProviderPage(homeDisplayModels);
  if (els.pricingProviderView && !els.pricingProviderView.hidden) {
    renderPricingProvidersPage(homeRanked);
  }
  if (els.compareView && !els.compareView.hidden) renderComparePage(compareDisplayModels);
}

export function render() {
  const preset = state.data.presets[state.presetId];
  document.querySelectorAll("#pageButtons button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.page === state.page));
  });
  document.querySelectorAll("#presetButtons button").forEach((button) => {
    button.setAttribute("aria-selected", String(button.dataset.preset === state.presetId));
  });
  document.querySelectorAll("#viewButtons button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.view === state.viewMode));
  });
  document.querySelectorAll("#sourceFilterButtons button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.sourceFilter === state.sourceFilter));
  });
  if (els.customPanel) {
    els.customPanel.hidden = state.presetId !== "custom";
    if (!els.customPanel.hidden) renderWeights();
  }

  if (els.sourcesView && !els.sourcesView.hidden) {
    renderSourcesPage();
    return;
  }
  if (els.contributeView && !els.contributeView.hidden) {
    renderContributePage();
    return;
  }

  renderResults(preset);
}

function bindControlEvents() {
  if (els.searchInput) {
    els.searchInput.addEventListener("input", (event) => {
      state.query = event.target.value.trim().toLowerCase();
      syncRankingUrl();
      render();
    });
  }
  if (els.dedupeToggle) {
    els.dedupeToggle.addEventListener("change", (event) => {
      state.dedupe = event.target.checked;
      syncRankingUrl();
      render();
    });
  }
  if (els.resetWeightsButton) {
    els.resetWeightsButton.addEventListener("click", () => {
      resetCustomConfiguration();
      state.presetId = "custom";
      syncRankingUrl();
      render();
    });
  }
  document.addEventListener("click", (event) => {
    const backLink = event.target.closest("[data-history-back]");
    if (!backLink || !sameSiteReferrer()) return;
    event.preventDefault();
    history.back();
  });
  if (els.compareModelSelect) {
    els.compareModelSelect.addEventListener("input", (event) => {
      state.compareQuery = event.target.value.trim().toLowerCase();
      state.comparePickerOpen = true;
      render();
      requestAnimationFrame(() => els.compareModelSelect?.focus());
    });
    els.compareModelSelect.addEventListener("focus", () => {
      state.comparePickerOpen = true;
      render();
      requestAnimationFrame(() => els.compareModelSelect?.focus());
    });
    els.compareModelSelect.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      state.comparePickerOpen = false;
      render();
      requestAnimationFrame(() => els.compareModelSelect?.focus());
    });
  }
  if (els.compareAddButton) {
    els.compareAddButton.addEventListener("click", (event) => {
      event.stopPropagation();
      addCompareModel(els.compareAddButton.dataset.compareAdd);
    });
  }
  if (els.compareClearButton) {
    els.compareClearButton.addEventListener("click", () => {
      updateCompareSelection([]);
    });
  }
  bindContributionEvents();
  document.addEventListener("change", (event) => {
    if (!event.target.matches("[data-vision-benchmark]")) return;
    state.radarVisionBenchmark = event.target.value;
    render();
    document.querySelector("[data-vision-benchmark]")?.focus({ preventScroll: true });
  });
  document.addEventListener("click", (event) => {
    const visionButton = event.target.closest("[data-vision-select]");
    if (visionButton) {
      state.radarVisionBenchmark = visionButton.dataset.visionSelect;
      render();
      document.querySelector("[data-vision-benchmark]")?.focus({ preventScroll: true });
      return;
    }
    const addButton = event.target.closest("[data-compare-add]");
    if (!addButton) return;
    event.preventDefault();
    addCompareModel(addButton.dataset.compareAdd);
  });
  document.addEventListener("click", (event) => {
    const removeButton = event.target.closest("[data-compare-remove]");
    if (!removeButton) return;
    updateCompareSelection(
      state.compareIds.filter((id) => id !== removeButton.dataset.compareRemove),
    );
  });
  document.addEventListener("click", (event) => {
    const card = event.target.closest("[data-card-href]");
    if (!card || event.target.closest("a, button, input, select, textarea, label")) return;
    window.location.href = card.dataset.cardHref;
  });
  document.addEventListener("keydown", (event) => {
    const card = event.target.closest("[data-card-href]");
    if (!card || !["Enter", " "].includes(event.key)) return;
    if (event.target.closest("a, button, input, select, textarea, label")) return;
    event.preventDefault();
    window.location.href = card.dataset.cardHref;
  });
  document.addEventListener("click", (event) => {
    if (!state.comparePickerOpen || event.target.closest(".compare-search-wrap")) return;
    state.comparePickerOpen = false;
    render();
  });
}

function setupTopChartResizeObserver() {
  if (!els.top20Chart) return;
  const updateLimit = () => {
    const width = els.top20Chart.clientWidth || 0;
    const nextLimit = computeTopChartLimit(width);
    if (nextLimit !== state.topChartLimit) {
      state.topChartLimit = nextLimit;
      if (els.top20Title) {
        els.top20Title.textContent = tr("top20Title", { count: state.topChartLimit });
      }
      renderResults(state.data.presets[state.presetId]);
    }
  };
  if (window.ResizeObserver) {
    const observer = new ResizeObserver(updateLimit);
    observer.observe(els.top20Chart);
  }
  window.addEventListener("resize", updateLimit);
  requestAnimationFrame(updateLimit);
}

async function loadPageShards() {
  await loadIndexData();
  if (state.page === "providers") {
    await ensurePricingLoaded();
  } else if (state.page === "benchmarks" || state.page === "sources" || state.page === "contribute") {
    await ensureBenchmarksLoaded();
  } else if (state.page === "model") {
    await Promise.all([
      ensureBenchmarksLoaded(),
      ensureModelDetailLoaded(state.modelId),
    ]);
  } else if (state.page === "compare") {
    await ensureBenchmarksLoaded();
    const homeScored = scoreModels(state.data.presets["zhihu-adjusted"], "zhihu-adjusted", "variant-group");
    const initialIds = state.compareIds.length
      ? state.compareIds
      : defaultCompareModels(rankRows(homeScored)).map(modelRouteId);
    await ensureModelsDetailLoaded(initialIds);
  }
}

async function init() {
  if (redirectLegacyHashRoute()) return;
  initDomRefs();
  state.language = getInitialLanguage();
  const route = getInitialRoute();
  state.page = route.page;
  state.modelId = route.modelId;
  state.benchmarkId = route.benchmarkId;
  state.providerId = route.providerId;
  state.compareIds = route.compareIds || [];

  registerAppHooks({
    render,
    renderResults,
    renderWeights,
    renderStaticControls,
    invalidatePricing: invalidatePricingIndexes,
  });

  try {
    await loadPageShards();
    state.presetId = state.data.defaultPreset;
    state.dedupe = Boolean(state.data.defaultDedupe);
    if (!hasAuditMethods() && state.customToolMode === "method-rank") {
      state.customToolMode = "board-score";
    }
    state.customWeights = customWeightsForPreset(state.customWeightPresetId);
    applyRankingStateFromUrl();
    if (els.dedupeToggle) els.dedupeToggle.checked = state.dedupe;
    bindControlEvents();
    renderStaticControls();
    setupTopChartResizeObserver();
    render();
  } catch (error) {
    renderLoadError(error);
  }
}

init();
