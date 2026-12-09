/** AInsights frontend module: pages/home.js */

import { tr } from "../i18n.js";
import { renderSourceExplorer } from "./sources.js";
import { formatUnitPrice, priceLeaderboardRows, pricingOfferUnitLabel, providerPricingCatalog } from "../pricing.js";
import { formatModelDisplayScore } from "../scoring.js";
import { HOME_PRICE_LIST_LIMIT, SHOW_ESTIMATED_PROVIDER_PRICING, els, state } from "../state.js";
import { bestValueModel, clamp, compactNumber, escapeHtml, formatAxisCost, formatDate, formatMoney, formatNumber, linearTicks, logTicks, median, modelCost, modelHref, pageHref, parsedReleaseTime, providerColor, providerHref, renderCompareEntry, renderIcon, renderModelIcon, renderProviderTextLink, safeScore, scatterLabelPlacements, scatterLabelText, sourceType, sourceTypeLabel } from "../utils.js";

export function renderHome(models, displayModels = models) {
  renderHomeMetrics(models);
  renderLatestModels(displayModels);
  renderTop20Chart(models.slice(0, state.topChartLimit));
  if (SHOW_ESTIMATED_PROVIDER_PRICING) {
    renderPriceLeaderboards(models);
  }
  renderScoreBands(models);
  renderProviderChart(models);
  renderSourceExplorer(els.sourceExplorer);
}

export function renderLatestModels(models) {
  if (!els.latestModels) return;
  const latest = models
    .filter((model) => parsedReleaseTime(model.releaseDate) !== null)
    .sort((a, b) => parsedReleaseTime(b.releaseDate) - parsedReleaseTime(a.releaseDate) || safeScore(b) - safeScore(a))
    .slice(0, 6);
  if (latest.length === 0) {
    els.latestModels.innerHTML = `<div class="empty">${escapeHtml(tr("notAvailable"))}</div>`;
    return;
  }
  els.latestModels.innerHTML = latest.map((model) => `
    <article class="latest-model-card" style="--bar-color: ${providerColor(model)}" data-card-href="${escapeHtml(modelHref(model, "home"))}" role="link" tabindex="0" aria-label="${escapeHtml(`${tr("modelDetails")} ${model.model}`)}">
      <span class="latest-model-top">
        <span class="latest-model-date">${escapeHtml(formatDate(model.releaseDate))}</span>
        <span class="latest-model-compare">${renderCompareEntry(model, "home")}</span>
      </span>
      <span class="latest-model-main">
        ${renderModelIcon(model)}
        <span>
          <strong>${escapeHtml(model.model)}</strong>
          <em>${renderProviderTextLink(model.creator, "home")}</em>
        </span>
      </span>
      <span class="latest-model-meta">
        <span class="latest-model-score">${renderIcon("trophy")}<b>${escapeHtml(formatModelDisplayScore(model))}</b></span>
        <span>${escapeHtml(sourceTypeLabel(sourceType(model)))}</span>
      </span>
    </article>
  `).join("");
}

export function renderHomeMetrics(models) {
  if (!els.homeMetrics || models.length === 0) return;
  const leader = models[0];
  const topOpen = models.find((model) => sourceType(model) === "open");
  const bestValue = bestValueModel(models);
  const stats = [
    {
      label: tr("homeStats.leader"),
      model: leader,
      meta: `${formatModelDisplayScore(leader)} · ${leader.creator || tr("unknownCreator")}`,
    },
    {
      label: tr("homeStats.topOpen"),
      model: topOpen,
      meta: topOpen ? `${formatModelDisplayScore(topOpen)} · ${topOpen.creator || tr("unknownCreator")}` : "—",
    },
    {
      label: tr("homeStats.bestValue"),
      model: bestValue,
      meta: bestValue ? `${formatModelDisplayScore(bestValue)} · ${formatMoney(modelCost(bestValue))} ${tr("homeStats.perRun")}` : "—",
    },
    {
      label: tr("homeStats.modelCount"),
      value: compactNumber(models.length),
      meta: tr("homeStats.byScore"),
    },
  ];
  els.homeMetrics.innerHTML = stats.map(renderHomeMetric).join("");
}

export function renderHomeMetric(stat, index = 0) {
  const featuredClass = index === 0 ? " is-leader" : "";
  if (stat.model) {
    return `
      <article class="home-metric${featuredClass}">
        <span class="home-metric-label">${escapeHtml(stat.label)}</span>
        <a class="home-metric-model" href="${escapeHtml(modelHref(stat.model))}">
          ${renderModelIcon(stat.model)}
          <strong>${escapeHtml(stat.model.model)}</strong>
        </a>
        <span class="home-metric-meta">${escapeHtml(stat.meta)}</span>
      </article>
    `;
  }
  return `
    <article class="home-metric${featuredClass}">
      <span class="home-metric-label">${escapeHtml(stat.label)}</span>
      <strong class="home-metric-number">${escapeHtml(stat.value)}</strong>
      <span class="home-metric-meta">${escapeHtml(stat.meta)}</span>
    </article>
  `;
}

export function renderTop20Chart(models) {
  els.top20Title.textContent = tr("top20Title", { count: models.length });
  els.top20Subtitle.textContent = tr("top20Subtitle");
  if (models.length === 0) {
    els.top20Chart.innerHTML = `<div class="empty">${escapeHtml(tr("empty"))}</div>`;
    return;
  }

  const maxScore = Math.max(...models.map((model) => model.score), 1);
  els.top20Chart.innerHTML = `
    <div class="top-bars" style="--bar-count: ${models.length}">
      ${models.map((model, index) => {
        const width = clamp((model.score / maxScore) * 100, 8, 100);
        const color = providerColor(model, index);
        const rankNum = model.rank || index + 1;
        const podiumClass = rankNum <= 3 ? ` is-podium-${rankNum}` : "";
        const seInline = model.scoreMeta && model.scoreMeta.startsWith("±")
          ? `<small class="top-bar-se">${escapeHtml(model.scoreMeta)}</small>`
          : "";
        return `
          <article class="top-bar-item${podiumClass}" data-card-href="${escapeHtml(modelHref(model, "home"))}" role="link" tabindex="0" title="${escapeHtml(model.model)}" style="--bar-width: ${width}%; --bar-color: ${color}">
            <span class="top-bar-rank">#${rankNum}</span>
            <span class="top-bar-model">
              ${renderModelIcon(model)}
              <span>
                <strong>${escapeHtml(model.model)}</strong>
                <em>${renderProviderTextLink(model.creator, "home")} · ${escapeHtml(sourceTypeLabel(sourceType(model)))}</em>
              </span>
            </span>
            <span class="top-bar-track"><span></span></span>
            <span class="top-bar-value"><b>${formatModelDisplayScore(model)}</b>${seInline}</span>
          </article>
        `;
      }).join("")}
    </div>
  `;
}

export function renderPriceLeaderboards(models) {
  if (!els.costScatter) return;
  const top10 = priceLeaderboardRows(models, 10);
  const top50 = priceLeaderboardRows(models, 50);
  const asOf = providerPricingCatalog().asOf || providerPricingCatalog().updatedAt || state.data.generatedAt;
  els.costScatter.innerHTML = `
    <div class="price-board-grid">
      ${renderPriceLeaderboardColumn("priceTop10Title", "priceTop10Subtitle", top10)}
      ${renderPriceLeaderboardColumn("priceTop50Title", "priceTop50Subtitle", top50)}
    </div>
    <div class="price-board-foot">
      <span>${renderIcon("sliders")}${escapeHtml(tr("pricingMethodNote"))}</span>
      <span>${escapeHtml(tr("pricingAsOf", { date: formatDate(asOf) }))}</span>
      <a href="${escapeHtml(pageHref("providers"))}">${escapeHtml(tr("pricingViewProviders"))}${renderIcon("arrowRight")}</a>
    </div>
  `;
}

export function renderPriceLeaderboardColumn(titleKey, subtitleKey, rows) {
  return `
    <section class="price-board-column">
      <div class="price-board-heading">
        <div>
          <h3>${escapeHtml(tr(titleKey))}</h3>
          <p>${escapeHtml(tr(subtitleKey, { count: HOME_PRICE_LIST_LIMIT }))}</p>
        </div>
        <span>${escapeHtml(tr("priceComparableShort"))}</span>
      </div>
      <div class="price-board-list">
        ${rows.length ? rows.map(renderPriceLeaderboardRow).join("") : `<div class="empty">${escapeHtml(tr("priceListEmpty"))}</div>`}
      </div>
    </section>
  `;
}

export function renderPriceLeaderboardRow({ model, offer }) {
  const estimateLabel = offer.estimated ? ` · ${tr("pricingLabels.estimate")}` : "";
  return `
    <article class="price-board-row">
      <span class="price-board-rank">#${escapeHtml(model.rank)}</span>
      ${renderModelIcon(model)}
      <span class="price-board-model">
        <a href="${escapeHtml(modelHref(model, "home"))}">${escapeHtml(model.model)}</a>
        <em>${escapeHtml(offer.providerName)} · ${escapeHtml(offer.planName)}${escapeHtml(estimateLabel)}</em>
      </span>
      <strong>${escapeHtml(formatUnitPrice(offer.effectivePrice))}<small>${escapeHtml(pricingOfferUnitLabel(offer))}</small></strong>
    </article>
  `;
}

export function renderCostScatter(models) {
  if (models.length < 3) {
    els.costScatter.innerHTML = `<div class="empty">${escapeHtml(tr("noCostData"))}</div>`;
    return;
  }

  const width = 1180;
  const height = 560;
  const margin = { top: 42, right: 220, bottom: 76, left: 210 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const costs = models.map(modelCost);
  const scores = models.map((model) => model.score);
  const minCost = Math.min(...costs);
  const maxCost = Math.max(...costs);
  const xMin = minCost === maxCost ? minCost * 0.8 : minCost * 0.8;
  const xMax = minCost === maxCost ? maxCost * 1.2 + 1 : maxCost * 1.2;
  const logMin = Math.log10(Math.max(xMin, 0.01));
  const logMax = Math.log10(Math.max(xMax, 0.02));
  const yMin = Math.max(0, Math.floor((Math.min(...scores) - 5) / 5) * 5);
  const yMax = Math.min(100, Math.ceil((Math.max(...scores) + 5) / 5) * 5);
  const ySpan = Math.max(yMax - yMin, 1);
  const costThreshold = median(costs);
  const scoreThreshold = median(scores);
  const xFor = (cost) => margin.left + ((Math.log10(Math.max(cost, 0.01)) - logMin) / (logMax - logMin || 1)) * plotWidth;
  const yFor = (score) => margin.top + (1 - ((score - yMin) / ySpan)) * plotHeight;
  const xTicks = logTicks(xMin, xMax);
  const yTicks = linearTicks(yMin, yMax, 5);
  const quadrantX = xFor(costThreshold);
  const quadrantY = yFor(scoreThreshold);
  const points = models.map((model, index) => ({
    model,
    index,
    x: xFor(modelCost(model)),
    y: yFor(model.score),
  }));
  const labelPlacements = scatterLabelPlacements(points, margin, plotWidth, plotHeight, width);
  const providers = [...new Set(models.map((model) => model.creator || tr("unknownCreator")))].slice(0, 10);

  els.costScatter.innerHTML = `
    <div class="scatter-legend">
      <span class="quadrant-key"></span><span>${escapeHtml(tr("attractiveQuadrant"))}</span>
      ${providers.map((provider, index) => `
        <span class="legend-dot" style="--dot-color: ${providerColor({ creator: provider }, index)}"></span><span>${escapeHtml(provider)}</span>
      `).join("")}
    </div>
    <div class="scatter-scroll">
      <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(tr("costScatterTitle"))}">
        <rect class="scatter-plot-bg" x="${margin.left}" y="${margin.top}" width="${plotWidth}" height="${plotHeight}"></rect>
        <rect class="scatter-quadrant" x="${margin.left}" y="${margin.top}" width="${Math.max(0, quadrantX - margin.left)}" height="${Math.max(0, quadrantY - margin.top)}"></rect>
        ${yTicks.map((tick) => {
          const y = yFor(tick);
          return `<line class="scatter-grid" x1="${margin.left}" x2="${width - margin.right}" y1="${y}" y2="${y}"></line><text class="scatter-tick" x="${margin.left - 12}" y="${y + 4}" text-anchor="end">${formatNumber(tick)}</text>`;
        }).join("")}
        ${xTicks.map((tick) => {
          const x = xFor(tick);
          return `<line class="scatter-grid" x1="${x}" x2="${x}" y1="${margin.top}" y2="${height - margin.bottom}"></line><text class="scatter-tick" x="${x}" y="${height - margin.bottom + 24}" text-anchor="middle">${escapeHtml(formatAxisCost(tick))}</text>`;
        }).join("")}
        <line class="scatter-axis" x1="${margin.left}" x2="${width - margin.right}" y1="${height - margin.bottom}" y2="${height - margin.bottom}"></line>
        <line class="scatter-axis" x1="${margin.left}" x2="${margin.left}" y1="${margin.top}" y2="${height - margin.bottom}"></line>
        <text class="scatter-axis-label" x="${margin.left + plotWidth / 2}" y="${height - 18}" text-anchor="middle">${escapeHtml(tr("scatterXAxis"))}</text>
        <text class="scatter-axis-label" transform="translate(22 ${margin.top + plotHeight / 2}) rotate(-90)" text-anchor="middle">${escapeHtml(tr("scatterYAxis"))}</text>
        ${points.map(({ model, index, x, y }) => {
          const placement = labelPlacements.get(model.modelKey);
          return `
            <g class="scatter-point is-labeled">
              ${placement ? `<path class="scatter-leader" d="${placement.path}"></path>` : ""}
              <circle cx="${x}" cy="${y}" r="5.6" fill="${providerColor(model, index)}"></circle>
              <title>${escapeHtml(`${model.model} · ${formatModelDisplayScore(model)} · ${formatMoney(modelCost(model))}`)}</title>
              ${placement ? `<text class="scatter-label" x="${placement.x}" y="${placement.y}" text-anchor="${placement.anchor}">${escapeHtml(scatterLabelText(model.model))}</text>` : ""}
            </g>
          `;
        }).join("")}
      </svg>
    </div>
  `;
}

export function renderScoreBands(models) {
  if (!els.scoreBands) return;
  const bands = [
    { label: "60+", min: 60, max: Infinity },
    { label: "50-60", min: 50, max: 60 },
    { label: "40-50", min: 40, max: 50 },
    { label: "30-40", min: 30, max: 40 },
    { label: "<30", min: -Infinity, max: 30 },
  ].map((band) => ({
    ...band,
    count: models.filter((model) => model.score >= band.min && model.score < band.max).length,
  }));
  const maxCount = Math.max(...bands.map((band) => band.count), 1);
  els.scoreBands.innerHTML = bands.map((band) => `
    <div class="band-row">
      <span>${escapeHtml(band.label)}</span>
      <div class="band-track"><span style="--value: ${(band.count / maxCount) * 100}%"></span></div>
      <strong>${band.count}</strong>
    </div>
  `).join("");
}

export function renderProviderChart(models) {
  if (!els.providerChart) return;
  const grouped = new Map();
  for (const model of models) {
    const provider = model.creator || tr("unknownCreator");
    const item = grouped.get(provider) || { provider, count: 0, bestScore: 0, bestModel: null };
    item.count += 1;
    if (!item.bestModel || model.score > item.bestScore) {
      item.bestScore = model.score;
      item.bestModel = model;
    }
    grouped.set(provider, item);
  }
  const rows = [...grouped.values()]
    .sort((a, b) => b.count - a.count || b.bestScore - a.bestScore)
    .slice(0, 10);
  const maxCount = Math.max(...rows.map((row) => row.count), 1);
  els.providerChart.innerHTML = rows.map((row, index) => `
    <a class="provider-row" href="${escapeHtml(providerHref(row.provider))}" style="--bar-color: ${providerColor({ creator: row.provider }, index)}; --value: ${(row.count / maxCount) * 100}%">
      <span class="provider-row-name">
        ${renderProviderCoverageIcon(row)}
        <span>${escapeHtml(row.provider)}</span>
      </span>
      <span class="provider-row-track"><span></span></span>
      <span class="provider-row-metric" title="${escapeHtml(tr("providerModelCount"))}" aria-label="${escapeHtml(tr("providerModelCount"))}">
        ${renderIcon("database")}
        <strong>${row.count}</strong>
      </span>
      <span class="provider-row-metric" title="${escapeHtml(tr("providerBestScore"))}" aria-label="${escapeHtml(tr("providerBestScore"))}">
        ${renderIcon("trophy")}
        <em>${escapeHtml(formatModelDisplayScore(row.bestModel))}</em>
      </span>
    </a>
  `).join("");
}

export function renderProviderCoverageIcon(row) {
  if (row.bestModel) return renderModelIcon(row.bestModel);
  return renderModelIcon({ creator: row.provider, model: row.provider, modelIcon: { title: row.provider } });
}
