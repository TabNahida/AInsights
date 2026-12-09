/** AInsights frontend module: pages/provider.js */

import { copy, tr } from "../i18n.js";
import { formatModelDisplayScore, modelDisplayScore } from "../scoring.js";
import { els, state } from "../state.js";
import { currentProviderBackSource, escapeHtml, formatDate, formatMoney, formatNumber, formatSpeed, formatTokens, modelCost, modelHref, parsedReleaseTime, providerBackHref, providerColor, providerRouteId, rankLabel, renderIcon, renderModelIcon, sourceType, sourceTypeLabel } from "../utils.js";

export function renderProviderPage(ranked) {
  if (!els.providerDetail) return;
  const providerRows = providerRowsForRoute(ranked);
  if (providerRows.length === 0) {
    document.title = `${tr("providerNotFound")} · ${tr("pageTitle")}`;
    els.providerDetail.innerHTML = `
      <a class="back-link" href="${escapeHtml(providerBackHref())}" data-provider-return>${renderIcon("arrowLeft")}${escapeHtml(tr("back"))}</a>
      <section class="detail-empty">${escapeHtml(tr("providerNotFound"))}</section>
    `;
    return;
  }

  const provider = providerRows[0].creator || tr("unknownCreator");
  const color = providerColor({ creator: provider });
  const rankedProviderRows = providerRows.filter((model) => (
    Number.isFinite(model.rank) && Number.isFinite(modelDisplayScore(model))
  ));
  const best = rankedProviderRows[0] || providerRows[0];
  const averageScore = rankedProviderRows.length
    ? rankedProviderRows.reduce((sum, model) => sum + modelDisplayScore(model), 0) / rankedProviderRows.length
    : null;
  const averageScoreLabel = Number.isFinite(averageScore) ? formatNumber(averageScore) : tr("notAvailable");
  const openCount = providerRows.filter((model) => sourceType(model) === "open").length;
  document.title = `${provider} · ${tr("pageTitle")}`;
  els.providerDetail.innerHTML = `
    <a class="back-link" href="${escapeHtml(providerBackHref())}" data-provider-return>${renderIcon("arrowLeft")}${escapeHtml(tr("back"))}</a>
    <section class="detail-hero provider-hero" style="--detail-color: ${color}">
      <div class="detail-hero-main">
        ${renderModelIcon(best)}
        <div>
          <p>${escapeHtml(tr("providerPageTitle", { provider }))}</p>
          <h2>${escapeHtml(provider)}</h2>
          <div class="model-meta detail-meta">
            <span>${escapeHtml(tr("providerPageSubtitle", { count: providerRows.length, bestScore: formatModelDisplayScore(best) }))}</span>
          </div>
        </div>
      </div>
      <div class="detail-hero-facts">
        <span>${renderIcon("database")}${escapeHtml(tr("providerSummaryModels"))}: ${providerRows.length}</span>
        <span>${renderIcon("trophy")}${escapeHtml(tr("providerSummaryBest"))}: ${escapeHtml(formatModelDisplayScore(best))}</span>
        <span>${renderIcon("gauge")}${escapeHtml(tr("providerSummaryAverage"))}: ${escapeHtml(averageScoreLabel)}</span>
        <span>${renderIcon("code")}${escapeHtml(tr("providerSummaryOpen"))}: ${openCount}</span>
      </div>
    </section>

    <section class="detail-section">
      <div class="detail-section-head">
        <h2>${escapeHtml(tr("providerModelsTitle"))}</h2>
        <p>${escapeHtml(tr("providerModelsSubtitle"))}</p>
      </div>
      <div class="provider-model-list">
        ${providerRows.map(renderProviderModelRow).join("")}
      </div>
    </section>
  `;
}

export function renderProviderModelRow(model) {
  return `
    <a class="provider-model-row" href="${escapeHtml(modelHref(model, "provider", { providerId: providerRouteId(model.creator || tr("unknownCreator")), providerSource: currentProviderBackSource() }))}">
      <span class="rank-number">${escapeHtml(rankLabel(model))}</span>
      ${renderModelIcon(model)}
      <span class="provider-model-copy">
        <strong>${escapeHtml(model.model)}</strong>
        <em>${escapeHtml(formatDate(model.releaseDate))} · ${escapeHtml(sourceTypeLabel(sourceType(model)))}</em>
      </span>
      <span class="provider-model-stat">
        ${renderIcon("trophy")}
        <b>${escapeHtml(formatModelDisplayScore(model))}</b>
      </span>
      <span class="provider-model-stat">
        ${renderIcon("gauge")}
        <b>${escapeHtml(formatSpeed(model.medianOutputSpeed))}</b>
      </span>
      <span class="provider-model-stat">
        ${renderIcon("database")}
        <b>${escapeHtml(formatTokens(model.contextWindowTokens))}</b>
      </span>
      <span class="provider-model-price">${escapeHtml(formatMoney(modelCost(model)))}</span>
    </a>
  `;
}

export function providerRowsForRoute(ranked) {
  const routeId = state.providerId || new URLSearchParams(location.search).get("id") || "";
  return ranked
    .filter((model) => providerRouteId(model.creator || tr("unknownCreator")) === routeId)
    .sort((a, b) => (Number.isFinite(a.rank) ? a.rank : Infinity) - (Number.isFinite(b.rank) ? b.rank : Infinity)
      || (parsedReleaseTime(b.releaseDate) || 0) - (parsedReleaseTime(a.releaseDate) || 0)
      || a.model.localeCompare(b.model));
}
