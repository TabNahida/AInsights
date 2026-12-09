/** AInsights frontend module: utils.js */

import { tr } from "./i18n.js";
import { normalizeCompareIds } from "./pages/compare.js";
import { els, fallbackColors, modalitySpecs, providerColors, sourceFilterOrder, state, viewOrder } from "./state.js";

export function getInitialRoute() {
  const pageHint = document.body?.dataset.page || "";
  const params = new URLSearchParams(location.search);
  const filename = location.pathname.split("/").pop() || "index.html";
  const hash = location.hash.replace(/^#/, "");
  if (hash.startsWith("model/")) {
    return { page: "model", modelId: decodeRoutePart(hash.slice("model/".length)), benchmarkId: null, providerId: null };
  }
  if (hash.startsWith("provider/")) {
    return { page: "provider", modelId: null, benchmarkId: null, providerId: decodeRoutePart(hash.slice("provider/".length)) };
  }
  if (pageHint === "model" || filename === "model.html") {
    return { page: "model", modelId: params.get("id") || null, benchmarkId: null, providerId: null };
  }
  if (pageHint === "ranking" || filename === "full-rank.html") {
    return { page: "ranking", modelId: null, benchmarkId: null, providerId: null };
  }
  if (pageHint === "benchmark" || filename === "benchmark.html") {
    return { page: "benchmarks", modelId: null, benchmarkId: params.get("id") || null, providerId: null };
  }
  if (pageHint === "sources" || filename === "sources.html") {
    return { page: "sources", modelId: null, benchmarkId: null, providerId: null };
  }
  if (pageHint === "providers" || filename === "providers.html") {
    return { page: "providers", modelId: null, benchmarkId: null, providerId: null };
  }
  if (pageHint === "contribute" || filename === "contribute.html") {
    return { page: "contribute", modelId: null, benchmarkId: null, providerId: null };
  }
  if (pageHint === "methodology" || filename === "methodology.html") {
    return { page: "methodology", modelId: null, benchmarkId: null, providerId: null };
  }
  if (pageHint === "provider" || filename === "provider.html") {
    return { page: "provider", modelId: null, benchmarkId: null, providerId: params.get("id") || null };
  }
  if (pageHint === "compare" || filename === "compare.html") {
    return { page: "compare", modelId: null, benchmarkId: null, providerId: null, compareIds: compareIdsFromParams(params) };
  }
  return { page: hash === "ranking" ? "ranking" : "home", modelId: null, benchmarkId: null, providerId: null };
}

export function pageHref(page) {
  if (page === "ranking") return "full-rank.html";
  if (page === "benchmarks") return "benchmark.html";
  if (page === "sources") return "sources.html";
  if (page === "providers") return "providers.html";
  if (page === "contribute") return "contribute.html";
  if (page === "methodology") return "methodology.html";
  if (page === "model") return "model.html";
  if (page === "provider") return "provider.html";
  if (page === "compare") return "compare.html";
  return "index.html";
}

export function compareIdsFromParams(params) {
  return String(params.get("models") || "")
    .split(",")
    .map((value) => decodeRoutePart(value).trim())
    .filter(Boolean);
}

export function decodeRoutePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function initials(value) {
  const tokens = String(value || "").match(/[a-z0-9]+/gi) || [];
  if (tokens.length === 0) return "AI";
  if (tokens.length === 1) return tokens[0].slice(0, 3).toUpperCase();
  return tokens.slice(0, 3).map((token) => token[0].toUpperCase()).join("");
}

export function formatNumber(value) {
  return Number.isFinite(value) ? value.toFixed(1) : "—";
}

export function safeScore(model) {
  return Number.isFinite(model?.score) ? model.score : -Infinity;
}

export function formatSpeed(value) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  return `${compactNumber(value)} ${tr("table.tokensPerSecond")}`;
}

export function formatTokens(value) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  return `${compactNumber(value)} ${tr("table.tokens")}`;
}

export function formatMoney(value) {
  if (!Number.isFinite(value)) return "—";
  const digits = Math.abs(value) < 1 ? 4 : 2;
  return `$${value.toLocaleString("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  })}`;
}

export function compactNumber(value) {
  return new Intl.NumberFormat(state.language, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatAxisCost(value) {
  if (value >= 1000) return `${formatTrimmed(value / 1000)}k`;
  if (value >= 1) return formatTrimmed(value);
  return formatTrimmed(value, 2);
}

export function formatTrimmed(value, digits = 1) {
  const text = Number(value).toFixed(digits);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

export function formatWeight(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0";
  return number.toFixed(2).replace(/\.?0+$/, "");
}

export function formatDateTime(value) {
  if (!value) return tr("unknownTime");
  return new Intl.DateTimeFormat(state.language, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function formatDate(value) {
  if (!value) return tr("notAvailable");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(state.language, {
    dateStyle: "medium",
  }).format(date);
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function computeTopChartLimit(width) {
  if (!Number.isFinite(width) || width <= 0) return 20;
  if (width >= 1180) return 30;
  if (width >= 980) return 24;
  if (width >= 720) return 20;
  if (width >= 520) return 16;
  return 12;
}

export function modelCost(model) {
  const pricingCost = model.pricing?.aaIndexCostUsd;
  return Number.isFinite(pricingCost) ? pricingCost : model.aaCostUsd;
}

export function bestValueModel(models) {
  const costModels = models.filter((model) => Number.isFinite(modelCost(model)) && modelCost(model) > 0);
  if (costModels.length === 0) return null;
  const scoreThreshold = median(costModels.map((model) => model.score));
  const costThreshold = median(costModels.map(modelCost));
  const candidates = costModels.filter((model) => model.score >= scoreThreshold && modelCost(model) <= costThreshold);
  return (candidates.length ? candidates : costModels)
    .sort((a, b) => b.score - a.score || modelCost(a) - modelCost(b))[0];
}

export function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function linearTicks(min, max, count) {
  if (max <= min) return [min];
  const step = (max - min) / Math.max(count - 1, 1);
  return Array.from({ length: count }, (_, index) => min + step * index);
}

export function logTicks(min, max) {
  const bases = [1, 2, 3, 5, 7];
  const ticks = [];
  const minPower = Math.floor(Math.log10(Math.max(min, 0.01)));
  const maxPower = Math.ceil(Math.log10(Math.max(max, 0.02)));
  for (let power = minPower; power <= maxPower; power += 1) {
    for (const base of bases) {
      const value = base * 10 ** power;
      if (value >= min && value <= max) ticks.push(value);
    }
  }
  return ticks.slice(0, 12);
}

export function providerColor(model, index = 0) {
  return providerColors[model.creator] || fallbackColors[index % fallbackColors.length];
}

export function scatterLabelText(label) {
  const value = String(label || "");
  return value.length > 34 ? `${value.slice(0, 31)}...` : value;
}

export function scatterLabelPlacements(points, margin, plotWidth, plotHeight, width) {
  const splitX = margin.left + plotWidth * 0.52;
  const sides = {
    left: [],
    right: [],
  };
  for (const point of points) {
    sides[point.x >= splitX ? "right" : "left"].push(point);
  }

  const placements = new Map();
  layoutScatterLabelSide(sides.left, "left", placements, margin, plotWidth, plotHeight, width);
  layoutScatterLabelSide(sides.right, "right", placements, margin, plotWidth, plotHeight, width);
  return placements;
}

export function layoutScatterLabelSide(points, side, placements, margin, plotWidth, plotHeight, width) {
  if (points.length === 0) return;
  const minY = margin.top + 14;
  const maxY = margin.top + plotHeight - 10;
  const gap = 17;
  const sorted = [...points].sort((a, b) => a.y - b.y || b.model.score - a.model.score);
  const labelYs = sorted.map((point) => clamp(point.y, minY, maxY));

  for (let index = 1; index < labelYs.length; index += 1) {
    labelYs[index] = Math.max(labelYs[index], labelYs[index - 1] + gap);
  }
  const overflow = labelYs[labelYs.length - 1] - maxY;
  if (overflow > 0) {
    for (let index = 0; index < labelYs.length; index += 1) labelYs[index] -= overflow;
  }
  for (let index = labelYs.length - 2; index >= 0; index -= 1) {
    labelYs[index] = Math.min(labelYs[index], labelYs[index + 1] - gap);
  }

  const plotRight = margin.left + plotWidth;
  for (let index = 0; index < sorted.length; index += 1) {
    const point = sorted[index];
    const labelY = clamp(labelYs[index], minY, maxY);
    const labelX = side === "right" ? plotRight + 34 : margin.left - 34;
    const anchor = side === "right" ? "start" : "end";
    const elbowX = side === "right" ? plotRight + 12 : margin.left - 12;
    const endX = side === "right" ? labelX - 8 : labelX + 8;
    placements.set(point.model.modelKey, {
      anchor,
      x: clamp(labelX, 18, width - 18),
      y: labelY + 4,
      path: `M${point.x.toFixed(1)},${point.y.toFixed(1)} L${elbowX.toFixed(1)},${labelY.toFixed(1)} L${endX.toFixed(1)},${labelY.toFixed(1)}`,
    });
  }
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function metricDefinition(metricKey) {
  return state.data.metrics.find((metric) => metric.key === metricKey) || {};
}

export function renderIcon(name) {
  const paths = {
    arrowLeft: '<path d="M19 12H5"></path><path d="m12 19-7-7 7-7"></path>',
    arrowRight: '<path d="M5 12h14"></path><path d="m12 5 7 7-7 7"></path>',
    arrowDown: '<path d="M12 5v14"></path><path d="m19 12-7 7-7-7"></path>',
    arrowUp: '<path d="M12 19V5"></path><path d="m5 12 7-7 7 7"></path>',
    arrowUpRight: '<path d="M7 17 17 7"></path><path d="M7 7h10v10"></path>',
    audio: '<path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle>',
    brain: '<path d="M8 13a4 4 0 0 1-2-7.5A4 4 0 0 1 13 4a4 4 0 0 1 7 2.5A4 4 0 0 1 18 14"></path><path d="M8 13v3a4 4 0 0 0 4 4h1"></path><path d="M16 13v7"></path>',
    calendar: '<path d="M8 2v4"></path><path d="M16 2v4"></path><rect x="3" y="4" width="18" height="18" rx="2"></rect><path d="M3 10h18"></path>',
    code: '<path d="m16 18 6-6-6-6"></path><path d="m8 6-6 6 6 6"></path>',
    database: '<ellipse cx="12" cy="5" rx="8" ry="3"></ellipse><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"></path><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"></path>',
    dollar: '<path d="M12 2v20"></path><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7H14a3.5 3.5 0 0 1 0 7H6"></path>',
    gauge: '<path d="M12 14l4-4"></path><path d="M3.3 18a10 10 0 1 1 17.4 0"></path>',
    image: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><circle cx="8.5" cy="10.5" r="1.5"></circle><path d="m21 15-5-5L5 19"></path>',
    network: '<rect x="16" y="16" width="6" height="6" rx="1"></rect><rect x="2" y="16" width="6" height="6" rx="1"></rect><rect x="9" y="2" width="6" height="6" rx="1"></rect><path d="M12 8v4"></path><path d="M6 16l6-4 6 4"></path>',
    plus: '<path d="M5 12h14"></path><path d="M12 5v14"></path>',
    sliders: '<path d="M4 21v-7"></path><path d="M4 10V3"></path><path d="M12 21v-9"></path><path d="M12 8V3"></path><path d="M20 21v-5"></path><path d="M20 12V3"></path><path d="M2 14h4"></path><path d="M10 8h4"></path><path d="M18 16h4"></path>',
    text: '<path d="M4 7h16"></path><path d="M4 12h10"></path><path d="M4 17h14"></path>',
    trophy: '<path d="M8 21h8"></path><path d="M12 17v4"></path><path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"></path><path d="M5 6H3a3 3 0 0 0 3 3h1"></path><path d="M19 6h2a3 3 0 0 1-3 3h-1"></path>',
    video: '<rect x="3" y="6" width="13" height="12" rx="2"></rect><path d="m16 10 5-3v10l-5-3"></path>',
    x: '<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>',
  };
  return `<span class="ui-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths[name] || paths.trophy}</svg></span>`;
}

export function renderModelIcon(model) {
  const icon = model.modelIcon || {};
  const label = icon.fallbackLabel || icon.label || initials(model.creator || model.model);
  const title = icon.title || model.creator || model.model;
  const src = typeof icon.src === "string" && !/^https?:\/\//i.test(icon.src)
    ? icon.src
    : "";
  const colorStyle = icon.color ? ` style="--provider-color: ${escapeHtml(icon.color)}"` : "";
  const image = src
    ? `<img src="${escapeHtml(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" style="opacity:0" onload="this.style.opacity=1;this.nextElementSibling.hidden=true" onerror="this.hidden=true;this.nextElementSibling.hidden=false" />`
    : "";
  return `<span class="provider-icon" role="img" aria-label="${escapeHtml(title)}"${colorStyle}>${image}<span class="icon-fallback">${escapeHtml(label)}</span></span>`;
}

export function renderSourcePill(model) {
  const type = sourceType(model);
  const detail = model.openSourceCategorization || sourceTypeLabel(type);
  return `<span class="pill source-pill" data-source-type="${escapeHtml(type)}" title="${escapeHtml(detail)}">${escapeHtml(sourceTypeLabel(type))}</span>`;
}

export function renderLoadError(error) {
  const message = tr("loadFailed", { message: error.message });
  if (els.rankingBody) els.rankingBody.innerHTML = `<tr><td class="empty" colspan="10">${escapeHtml(message)}</td></tr>`;
  if (els.histogramList) els.histogramList.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.textRanking) els.textRanking.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.top20Chart) els.top20Chart.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.latestModels) els.latestModels.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.costScatter) els.costScatter.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.scoreBands) els.scoreBands.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.providerChart) els.providerChart.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.sourceExplorer) els.sourceExplorer.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.modelDetail) els.modelDetail.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.providerDetail) els.providerDetail.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
  if (els.compareResults) els.compareResults.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
}

export function presetLabel(id) {
  return tr(`presets.${id}.label`) || state.data.presets[id]?.label || id;
}

export function presetDescription(id, preset) {
  return tr(`presets.${id}.description`) || preset.description || "";
}

export function sourceType(model) {
  const type = model.openSourceType || "unknown";
  return ["open", "closed", "unknown"].includes(type) ? type : "unknown";
}

export function sourceTypeLabel(type) {
  return tr(`sourceTypes.${type}`);
}

export function modelHref(model, source = state.page, context = {}) {
  const params = new URLSearchParams({ id: modelRouteId(model) });
  const sourceObject = typeof source === "object" ? source : { page: source };
  const sourcePage = context.page || sourceObject.page || "";
  const providerId = context.providerId || sourceObject.providerId || (sourcePage === "provider" ? state.providerId : "");
  const benchmarkId = context.benchmarkId || sourceObject.benchmarkId || (sourcePage === "benchmarks" ? state.benchmarkId : "");
  const compareIds = normalizeCompareIds(context.compareIds || sourceObject.compareIds || (sourcePage === "compare" ? state.compareIds : []));
  const providerSource = context.providerSource || sourceObject.providerSource || null;
  if (sourcePage && sourcePage !== "model") params.set("from", sourcePage);
  if (providerId) params.set("provider", providerId);
  if (benchmarkId) params.set("benchmark", benchmarkId);
  if (compareIds.length) params.set("models", compareIds.join(","));
  if (sourcePage === "ranking") appendRankingParams(params, rankingContextForSource(sourceObject, context));
  if (providerSource?.page) {
    params.set("providerFrom", providerSource.page);
    if (providerSource.benchmarkId) params.set("providerBenchmark", providerSource.benchmarkId);
    if (providerSource.compareIds?.length) params.set("providerModels", normalizeCompareIds(providerSource.compareIds).join(","));
  }
  return `model.html?${params.toString()}`;
}

export function modelCompareHref(model) {
  const modelId = modelRouteId(model);
  const source = currentModelBackSource();
  const ids = source.page === "compare"
    ? normalizeCompareIds([...source.compareIds, modelId])
    : [modelId];
  return compareHref(ids, { forceModels: true });
}

export function benchmarkHref(metricKey) {
  const params = new URLSearchParams({ id: metricKey });
  const current = new URLSearchParams(location.search);
  for (const key of ["benchmarkSearch", "modelSearch"]) {
    if (current.get(key)) params.set(key, current.get(key));
  }
  return `benchmark.html?${params}`;
}

export function providerHref(provider, source = state.page, context = {}) {
  const params = new URLSearchParams({ id: providerRouteId(provider) });
  const sourceObject = typeof source === "object" ? source : { page: source };
  const inheritedSource = sourceObject.page === "provider" && sourceObject.providerSource?.page
    ? sourceObject.providerSource
    : sourceObject;
  const sourcePage = context.page || inheritedSource.page || "";
  const benchmarkId = context.benchmarkId || inheritedSource.benchmarkId || (sourcePage === "benchmarks" ? state.benchmarkId : "");
  const compareIds = normalizeCompareIds(context.compareIds || inheritedSource.compareIds || (sourcePage === "compare" ? state.compareIds : []));
  if (sourcePage && sourcePage !== "provider" && sourcePage !== "model") params.set("from", sourcePage);
  if (benchmarkId) params.set("benchmark", benchmarkId);
  if (compareIds.length) params.set("models", compareIds.join(","));
  if (sourcePage === "ranking") appendRankingParams(params, rankingContextForSource(inheritedSource, context));
  return `provider.html?${params.toString()}`;
}

export function modelRouteId(model) {
  return String(model.slug || model.modelKey || model.model || "").trim();
}

export function providerRouteId(provider) {
  return String(provider || tr("unknownCreator"))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "unknown";
}

export function currentModelBackSource() {
  const params = new URLSearchParams(location.search);
  return {
    page: params.get("from") || "",
    providerId: params.get("provider") || "",
    benchmarkId: params.get("benchmark") || "",
    compareIds: compareIdsFromParams(params),
    ...rankingContextFromParams(params),
    providerSource: {
      page: params.get("providerFrom") || "",
      benchmarkId: params.get("providerBenchmark") || "",
      compareIds: normalizeCompareIds(String(params.get("providerModels") || "").split(",")),
    },
  };
}

export function modelBackHref() {
  const source = currentModelBackSource();
  if (source.page === "home") return pageHref("home");
  if (source.page === "ranking") return rankingHref(source);
  if (source.page === "sources") return pageHref("sources");
  if (source.page === "compare") return compareHref(source.compareIds);
  if (source.page === "provider") return source.providerId ? providerHref(source.providerId, source.providerSource) : pageHref("home");
  if (source.page === "benchmarks") return source.benchmarkId ? benchmarkHref(source.benchmarkId) : pageHref("benchmarks");
  return previousSameSiteHref() || pageHref("ranking");
}

export function compareHref(compareIds = state.compareIds, { forceModels = false } = {}) {
  const ids = normalizeCompareIds(compareIds);
  const params = new URLSearchParams();
  if (ids.length || forceModels) params.set("models", ids.join(","));
  const query = params.toString();
  return query ? `compare.html?${query}` : pageHref("compare");
}

export function currentRankingContext() {
  return {
    presetId: state.presetId,
    viewMode: state.viewMode,
    query: state.query,
    sourceFilter: state.sourceFilter,
    dedupe: state.dedupe,
  };
}

export function rankingContextFromParams(params) {
  return {
    presetId: params.get("preset") || "",
    viewMode: params.get("view") || "",
    query: params.get("q") || "",
    sourceFilter: params.get("source") || "",
    dedupe: params.get("dedupe") ?? "",
  };
}

export function rankingContextForSource(source = {}, context = {}) {
  return {
    presetId: context.presetId || source.presetId || state.presetId,
    viewMode: context.viewMode || source.viewMode || state.viewMode,
    query: context.query ?? source.query ?? state.query,
    sourceFilter: context.sourceFilter || source.sourceFilter || state.sourceFilter,
    dedupe: context.dedupe ?? source.dedupe ?? state.dedupe,
  };
}

export function appendRankingParams(params, context = {}) {
  const presetId = state.data?.presets?.[context.presetId] ? context.presetId : state.presetId;
  const viewMode = viewOrder.includes(context.viewMode) ? context.viewMode : state.viewMode;
  const query = String(context.query || "").trim().toLowerCase();
  const sourceFilter = sourceFilterOrder.includes(context.sourceFilter) ? context.sourceFilter : state.sourceFilter;
  const dedupe = parseDedupeParam(context.dedupe, state.dedupe);
  params.set("preset", presetId);
  params.set("view", viewMode);
  if (query) params.set("q", query);
  params.set("source", sourceFilter);
  params.set("dedupe", dedupe ? "1" : "0");
}

export function rankingHref(context = {}) {
  const params = new URLSearchParams();
  appendRankingParams(params, context);
  return `full-rank.html?${params.toString()}`;
}

export function currentProviderBackSource() {
  const params = new URLSearchParams(location.search);
  return {
    page: params.get("from") || "home",
    benchmarkId: params.get("benchmark") || "",
    compareIds: compareIdsFromParams(params),
    ...rankingContextFromParams(params),
  };
}

export function providerBackHref() {
  const source = currentProviderBackSource();
  if (source.page === "ranking") return rankingHref(source);
  if (source.page === "sources") return pageHref("sources");
  if (source.page === "benchmarks") return source.benchmarkId ? benchmarkHref(source.benchmarkId) : pageHref("benchmarks");
  if (source.page === "compare") return compareHref(source.compareIds);
  return pageHref("home");
}

export function previousSameSiteHref() {
  if (!sameSiteReferrer()) return "";
  const referrer = new URL(document.referrer);
  return `${referrer.pathname.split("/").pop() || "index.html"}${referrer.search}${referrer.hash}`;
}

export function sameSiteReferrer() {
  if (!document.referrer) return false;
  try {
    const referrer = new URL(document.referrer);
    const current = new URL(location.href);
    return referrer.origin === current.origin && referrer.href !== current.href;
  } catch {
    return false;
  }
}

export function parsedReleaseTime(value) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

export function parseDedupeParam(value, fallback = true) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (["0", "false", "no"].includes(normalized)) return false;
  if (["1", "true", "yes"].includes(normalized)) return true;
  return fallback;
}

export function syncRankingUrl() {
  if (state.page !== "ranking" || !window.history?.replaceState) return;
  const nextHref = rankingHref(currentRankingContext());
  const currentHref = `${location.pathname.split("/").pop() || "full-rank.html"}${location.search}`;
  if (nextHref !== currentHref) history.replaceState(null, "", nextHref);
}

export function listLabel(values) {
  const list = Array.isArray(values) ? values : [values];
  const cleaned = list.map((value) => String(value || "").trim()).filter(Boolean);
  return cleaned.length ? cleaned.join(" / ") : tr("notAvailable");
}

export function formatSvgNumber(value) {
  return Number(value).toFixed(2).replace(/\.?0+$/, "");
}

export function formatMetricValue(value, unit = "%") {
  if (!Number.isFinite(value)) return tr("notAvailable");
  const suffix = unit === "%" ? "%" : unit ? ` ${unit}` : "";
  return `${formatNumber(value)}${suffix}`;
}

export function joinMeta(...parts) {
  return parts.filter(Boolean).join(" · ");
}

export function normalizeList(values) {
  const list = Array.isArray(values) ? values : [values];
  return list.map((value) => String(value || "").trim()).filter(Boolean);
}

export function modalitySupportState(model, kind) {
  const details = model.modelDetails || {};
  const rawFlags = details.modalities?.[kind] || {};
  const source = kind === "output"
    ? (model.outputModalities || details.outputModalities)
    : (model.inputModalities || details.inputModalities);
  const list = normalizeList(source || ["Text"]);
  const listFlags = modalityFlagsFromList(list);
  const flags = {};
  for (const spec of modalitySpecs) {
    const raw = rawFlags[spec.key];
    flags[spec.key] = typeof raw === "boolean" ? raw : Boolean(listFlags[spec.key]);
  }
  return {
    flags,
    supportedCount: modalitySpecs.filter((spec) => flags[spec.key]).length,
  };
}

export function modalityFlagsFromList(values) {
  const flags = {};
  for (const value of normalizeList(values)) {
    const key = modalityKeyFromLabel(value);
    if (key) flags[key] = true;
  }
  return flags;
}

export function modalityKeyFromLabel(value) {
  const text = String(value || "").toLowerCase();
  if (text.includes("image") || text.includes("vision") || text.includes("图片") || text.includes("图像")) return "image";
  if (text.includes("video") || text.includes("视频")) return "video";
  if (text.includes("audio") || text.includes("speech") || text.includes("sound") || text.includes("voice") || text.includes("语音") || text.includes("音频")) return "speech";
  if (text.includes("text") || text.includes("文本") || text.includes("文字")) return "text";
  return "";
}

export function renderModalitySupportGrid(model, kind) {
  const state = modalitySupportState(model, kind);
  return `
    <div class="modality-support-grid" role="list" aria-label="${escapeHtml(kind === "input" ? tr("detailRows.inputTypes") : tr("detailRows.outputTypes"))}">
      ${modalitySpecs.map((spec) => {
        const supported = Boolean(state.flags[spec.key]);
        return `
          <span class="modality-support-icon${supported ? " is-supported" : ""}" role="listitem" title="${escapeHtml(spec.label)}" aria-label="${escapeHtml(`${spec.label}: ${supported ? tr("detailRows.supported") : tr("notAvailable")}`)}">
            ${renderIcon(spec.icon)}
          </span>
        `;
      }).join("")}
    </div>
  `;
}

export function renderProviderTextLink(provider, source = state.page, context = {}) {
  const providerName = provider || tr("unknownCreator");
  return `<a class="provider-text-link" href="${escapeHtml(providerHref(providerName, source, context))}">${escapeHtml(providerName)}</a>`;
}

export function renderCompareEntry(model) {
  const href = compareHref([modelRouteId(model)]);
  return `
    <a class="compare-entry-link" href="${escapeHtml(href)}" aria-label="${escapeHtml(`${tr("compareEntry")} ${model.model}`)}">
      ${renderIcon("sliders")}
      <span>${escapeHtml(tr("compareEntry"))}</span>
    </a>
  `;
}

export function rankLabel(model) {
  return Number.isFinite(model?.rank) ? `#${model.rank}` : tr("unranked");
}

export function sameModelIdentity(a, b) {
  return modelRouteId(a) === modelRouteId(b) || (a.modelKey && a.modelKey === b.modelKey);
}

export function findModelByRoute(models) {
  const routeId = state.modelId || "";
  return models.find((model) => modelRouteId(model) === routeId || model.slug === routeId || model.modelKey === routeId) || null;
}

export function slugPart(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "update";
}
