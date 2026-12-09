/** AInsights frontend module: pages/sources.js */

import { tr } from "../i18n.js";
import { metricGroupCoverageCount, sourceMetricKeys } from "../scoring.js";
import { els, state } from "../state.js";
import { escapeHtml, initials, metricDefinition } from "../utils.js";

export function renderSourceExplorer(target, compact = false) {
  if (!target) return;
  target.innerHTML = sourceCardsHtml(compact);
}

export function sourceCardsHtml(compact = false, model = null, sources = catalogSources()) {
  return sources.map((source) => {
    const relatedMetrics = sourceMetricKeys(source);
    const coverage = currentSourceCoverage(source, model);
    const status = tr(`sourceWeightStatuses.${source.scoreStatus || (relatedMetrics.length ? "mapped" : "reference")}`);
    return `
    <a class="source-card${compact ? " compact" : ""}" href="${escapeHtml(source.url)}" target="_blank" rel="noreferrer">
      <span class="source-card-icon">${escapeHtml(source.icon || initials(source.label))}</span>
      <span class="source-card-kicker">${escapeHtml(source.category || tr("source"))}</span>
      <strong>${escapeHtml(source.label)}</strong>
      <p>${escapeHtml(compact ? source.focus : `${source.focus} ${source.note || ""}`)}</p>
      <em>${escapeHtml(coverage || `${status} · ${source.coverage || ""}`)}</em>
    </a>
  `;
  }).join("");
}

export function currentSourceCoverage(source, model) {
  if (!model) return "";
  const relatedMetrics = sourceMetricKeys(source);
  if (relatedMetrics.length === 0) return source.coverage || "";
  const available = relatedMetrics.filter((key) => Number.isFinite(model.scores?.[key])).length;
  return tr("detailSourceCoverage", { available, total: relatedMetrics.length });
}

export function renderSourcesPage() {
  const sources = catalogSources();
  els.sourceOverview.innerHTML = sources.map(renderSourceOverviewCard).join("");
  els.sourceMetricMap.innerHTML = sources.map(renderSourceMetricMapRow).join("");
}

export function catalogSources() {
  return (state.data.externalSources || []).filter((source) => !isOfficialModelSource(source));
}

export function isOfficialModelSource(source) {
  return /^official\b/i.test(String(source.category || ""))
    || /\bofficial\b/i.test(String(source.label || ""));
}

export function modelSourceCardsHtml(model) {
  const sources = uniqueSources([
    ...modelOfficialSources(model),
    ...catalogSources().filter((source) => sourceCoversModel(source, model)),
  ]);
  if (sources.length === 0) return `<div class="empty">${escapeHtml(tr("notAvailable"))}</div>`;
  return sourceCardsHtml(true, model, sources);
}

export function modelOfficialSources(model) {
  return (state.data.externalSources || [])
    .filter(isOfficialModelSource)
    .filter((source) => sourceCoversModel(source, model));
}

export function sourceCoversModel(source, model) {
  if (!source || !model) return false;
  if ((model.externalBenchmarks || []).some((row) => row.sourceId === source.id)) return true;
  const relatedMetrics = sourceMetricKeys(source);
  if (relatedMetrics.some((key) => Number.isFinite(model.scores?.[key]))) return true;
  const modelKeys = [
    model.modelKey,
    model.model,
    model.slug,
    `${model.model} [R]`,
  ].map(sourceMatchKey).filter(Boolean);
  const aliases = [...(source.modelAliases || []), ...(source.modelKeys || [])].map(sourceMatchKey).filter(Boolean);
  return aliases.some((alias) => modelKeys.includes(alias));
}

export function uniqueSources(sources) {
  const seen = new Set();
  return sources.filter((source) => {
    const id = source.id || source.url || source.label;
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function sourceMatchKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\[r\]/g, "")
    .replace(/with fallback/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function renderSourceOverviewCard(source) {
  const relatedMetrics = sourceMetricKeys(source);
  const modelCoverage = sourceModelCoverageCount(source);
  const resultCount = sourceResultCount(source);
  const status = tr(`sourceWeightStatuses.${source.scoreStatus || (relatedMetrics.length ? "mapped" : "reference")}`);
  return `
    <a class="source-list-card" href="${escapeHtml(source.url)}" target="_blank" rel="noreferrer">
      <span class="source-card-icon">${escapeHtml(source.icon || initials(source.label))}</span>
      <span class="source-card-kicker">${escapeHtml(source.category || tr("source"))}</span>
      <strong>${escapeHtml(source.label)}</strong>
      <p>${escapeHtml(`${source.focus || ""} ${source.note || ""}`.trim())}</p>
      <div class="source-stat-row">
        <span><b>${escapeHtml(String(relatedMetrics.length))}</b>${escapeHtml(tr("sourceStats.metrics"))}</span>
        <span><b>${escapeHtml(String(modelCoverage))}</b>${escapeHtml(tr("sourceStats.models"))}</span>
        <span><b>${escapeHtml(String(resultCount))}</b>${escapeHtml(tr("sourceStats.results"))}</span>
      </div>
      <em>${escapeHtml(status)}</em>
    </a>
  `;
}

export function renderSourceMetricMapRow(source) {
  const relatedMetrics = sourceMetricKeys(source).map((key) => metricDefinition(key)).filter((metric) => metric.key);
  const metricChips = relatedMetrics.length
    ? relatedMetrics.map((metric) => `
        <span class="source-metric-chip">
          ${escapeHtml(metric.label)}
          <b>${escapeHtml(tr("metricCoverage", { count: metricGroupCoverageCount([metric]) }))}</b>
        </span>
      `).join("")
    : `<span class="source-metric-chip is-empty">${escapeHtml(source.coverage || tr("notAvailable"))}</span>`;
  return `
    <article class="source-map-row">
      <div>
        <span class="source-card-icon">${escapeHtml(source.icon || initials(source.label))}</span>
        <strong>${escapeHtml(source.label)}</strong>
        <em>${escapeHtml(source.category || tr("source"))}</em>
      </div>
      <div class="source-metric-chip-list">${metricChips}</div>
    </article>
  `;
}

export function sourceModelCoverageCount(source) {
  const relatedMetrics = sourceMetricKeys(source);
  return (state.data.models || []).filter((model) => (
    relatedMetrics.some((key) => Number.isFinite(model.scores?.[key]))
    || (model.externalBenchmarks || []).some((row) => row.sourceId === source.id)
  )).length;
}

export function sourceResultCount(source) {
  const relatedMetrics = sourceMetricKeys(source);
  const externalRows = (state.data.models || []).reduce((total, model) => (
    total + (model.externalBenchmarks || []).filter((row) => row.sourceId === source.id).length
  ), 0);
  if (externalRows > 0) return externalRows;
  return (state.data.models || []).reduce((total, model) => (
    total + relatedMetrics.filter((key) => Number.isFinite(model.scores?.[key])).length
  ), 0);
}
