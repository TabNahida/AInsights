/** AInsights frontend module: pages/model.js */

import { copy, tr } from "../i18n.js";
import { benchmarkRoleLabel } from "./benchmark.js";
import { scoreHeaderKeyForPreset } from "./ranking.js";
import { modelSourceCardsHtml } from "./sources.js";
import { formatBillingPrice, formatRateWithLocal, formatUnitPrice, pricingLocalUnitLabel, pricingOfferUnitLabel, pricingOffersForModel, pricingPlanTypeGroup, providerPricingCatalog } from "../pricing.js";
import { renderRadarBasisNotes, renderRadarChart } from "../radar.js";
import { customWeightItemLabel, formatModelDisplayScore, metricRank, rankForPreset, scoreRankMeta, valueRankMeta } from "../scoring.js";
import { SHOW_ESTIMATED_PROVIDER_PRICING, customBoardOrder, els, modalitySpecs, state } from "../state.js";
import { benchmarkHref, clamp, compactNumber, currentModelBackSource, escapeHtml, findModelByRoute, formatDate, formatMoney, formatNumber, formatSpeed, formatTokens, formatWeight, initials, metricDefinition, modalitySupportState, modelBackHref, modelCompareHref, modelCost, modelHref, pageHref, presetLabel, providerColor, providerHref, renderIcon, renderModalitySupportGrid, renderModelIcon, renderSourcePill, sameModelIdentity, sourceType, sourceTypeLabel } from "../utils.js";

export function renderModelDetail(ranked, preset) {
  const model = findModelByRoute(ranked);
  if (!model) {
    document.title = `${tr("modelNotFound")} · ${tr("pageTitle")}`;
    els.modelDetail.innerHTML = `
      <div class="detail-nav">
        <a class="back-link" href="${escapeHtml(modelBackHref())}" data-history-back>${renderIcon("arrowLeft")}${escapeHtml(tr("back"))}</a>
      </div>
      <section class="detail-empty">${escapeHtml(tr("modelNotFound"))}</section>
    `;
    return;
  }

  document.title = `${model.model} · ${tr("pageTitle")}`;
  const color = providerColor(model);
  const siblingRows = ranked.filter((row) => row.variantGroup === model.variantGroup);
  const referenceRows = benchmarkProfileRows(model, { reference: true });
  const nonReferenceRows = benchmarkProfileRows(model, { reference: false });
  const referenceOnlyRows = benchmarkEvidenceRows(model)
    .filter((row) => row.modelScoreEligible === false);
  const providerName = model.creator || tr("unknownCreator");

  els.modelDetail.innerHTML = `
    <div class="detail-nav">
      <a class="back-link" href="${escapeHtml(modelBackHref())}" data-history-back>${renderIcon("arrowLeft")}${escapeHtml(tr("back"))}</a>
      <a class="back-link detail-compare-link" href="${escapeHtml(modelCompareHref(model))}" aria-label="${escapeHtml(`${tr("compareEntry")} ${model.model}`)}">
        <span>${escapeHtml(tr("compareEntry"))}</span>
        ${renderIcon("arrowRight")}
      </a>
    </div>
    <section class="detail-hero" style="--detail-color: ${color}">
      <div class="detail-hero-main">
        ${renderModelIcon(model)}
        <div>
          <p><a class="detail-provider-link" href="${escapeHtml(providerHref(providerName, currentModelBackSource()))}">${renderIcon("network")}${escapeHtml(providerName)}</a></p>
          <h2>${escapeHtml(model.model)}</h2>
          <div class="model-meta detail-meta">
            ${model.isReasoning ? `<span class="pill">${escapeHtml(tr("reasoning"))}</span>` : ""}
            ${renderSourcePill(model)}
            <span>${escapeHtml(tr("releaseDate"))}: ${escapeHtml(formatDate(model.releaseDate))}</span>
          </div>
        </div>
      </div>
      <div class="detail-hero-facts">${renderDetailHeroFacts(model)}</div>
    </section>

    <section class="detail-section">
      <div class="detail-section-head">
        <h2>${escapeHtml(tr("detailRankTitle"))}</h2>
        <p>${escapeHtml(tr("detailRadarSubtitle"))}</p>
      </div>
      ${renderRadarChart([model], { average: true, mode: "detail" })}
      ${renderCoreScoreBreakdown(model)}
    </section>

    <section class="detail-grid">
      <section class="detail-section">
        <div class="detail-section-head">
          <h2>${escapeHtml(tr("detailCostTitle"))}</h2>
          <p>${escapeHtml(tr("currentPreset"))}: ${escapeHtml(presetLabel(state.presetId))}</p>
        </div>
        ${renderDetailPanel(model)}
      </section>

      <section class="detail-section">
        <div class="detail-section-head">
          <h2>${escapeHtml(tr("detailVariantsTitle"))}</h2>
        </div>
        <div class="variant-list">${renderSiblingVariants(siblingRows, model)}</div>
      </section>
    </section>

    ${SHOW_ESTIMATED_PROVIDER_PRICING ? renderModelPricingSection(model) : ""}

    <section class="detail-section">
      <div class="detail-section-head">
        <h2>${escapeHtml(tr("detailBenchmarkTitle"))}</h2>
        <p>${escapeHtml(tr("detailBenchmarkSubtitle"))}</p>
      </div>
      <div class="benchmark-profile">
        ${referenceRows.length ? referenceRows.map(renderBenchmarkRow).join("") : `<div class="empty">${escapeHtml(tr("noBenchmarks"))}</div>`}
      </div>
    </section>

    ${referenceOnlyRows.length ? `
      <section class="detail-section">
        <div class="detail-section-head">
          <h2>${escapeHtml(tr("detailReferenceOnlyTitle"))}</h2>
          <p>${escapeHtml(tr("detailReferenceOnlySubtitle"))}</p>
        </div>
        <div class="benchmark-evidence-list">
          ${referenceOnlyRows.map(renderBenchmarkEvidenceRow).join("")}
        </div>
      </section>
    ` : ""}

    <section class="detail-section">
      <div class="detail-section-head">
        <h2>${escapeHtml(tr("detailExternalTitle"))}</h2>
        <p>${escapeHtml(tr("detailExternalSubtitle"))}</p>
      </div>
      <div class="benchmark-profile non-reference-profile">
        ${nonReferenceRows.length ? nonReferenceRows.map(renderBenchmarkRow).join("") : `<div class="empty">${escapeHtml(tr("notAvailable"))}</div>`}
      </div>
    </section>

    <section class="detail-section">
      <div class="detail-section-head">
        <h2>${escapeHtml(tr("detailSourcesTitle"))}</h2>
      </div>
      <div class="source-grid compact">${modelSourceCardsHtml(model)}</div>
      ${renderRadarBasisNotes()}
    </section>
  `;
}

export function renderModelPricingSection(model) {
  const offers = pricingOffersForModel(model);
  const asOf = providerPricingCatalog().asOf || providerPricingCatalog().updatedAt || state.data.generatedAt;
  return `
    <section class="detail-section model-pricing-section">
      <div class="detail-section-head pricing-section-head">
        <div>
          <h2>${escapeHtml(tr("pricingSectionTitle"))}</h2>
          <p>${escapeHtml(tr("pricingSectionSubtitle"))}</p>
        </div>
        <span class="pricing-as-of">${escapeHtml(tr("pricingAsOf", { date: formatDate(asOf) }))}</span>
      </div>
      <div class="pricing-offer-scroll" tabindex="0" aria-label="${escapeHtml(tr("pricingSectionTitle"))}">
        ${offers.length ? offers.map(renderModelPricingOffer).join("") : `<div class="empty">${escapeHtml(tr("pricingNoOffers"))}</div>`}
      </div>
      <div class="pricing-method-strip">
        ${renderIcon("sliders")}
        <span>${escapeHtml(tr("pricingMethodNote"))}</span>
        <a href="${escapeHtml(pageHref("providers"))}">${escapeHtml(tr("pricingViewProviders"))}${renderIcon("arrowRight")}</a>
      </div>
    </section>
  `;
}

export function renderModelPricingOffer(offer) {
  const type = pricingPlanTypeGroup(offer.planType);
  const planLabel = tr(`pricingPlanTypes.${type}`);
  const meta = [];
  if (Number.isFinite(offer.monthlyUsd) || Number.isFinite(offer.monthlyLocal)) {
    meta.push(`${tr("pricingLabels.monthly")} ${formatBillingPrice(offer.monthlyUsd, offer.monthlyLocal, offer.currency)}`);
  }
  if (Number.isFinite(offer.annualUsd) || Number.isFinite(offer.annualLocal)) {
    meta.push(`${formatBillingPrice(offer.annualUsd, offer.annualLocal, offer.currency)} ${tr("pricingPerYear")}`);
  }
  if (Number.isFinite(offer.monthlyEquivalentUsd) || Number.isFinite(offer.monthlyEquivalentLocal)) {
    meta.push(`${tr("pricingMonthlyEquivalent")} ${formatBillingPrice(offer.monthlyEquivalentUsd, offer.monthlyEquivalentLocal, offer.currency)}`);
  }
  if (offer.quotaLabel) meta.push(offer.quotaLabel);
  if (offer.estimated) meta.push(tr("pricingLabels.estimate"));
  if (!offer.comparable && Number.isFinite(offer.effectivePrice)) {
    meta.push(tr("pricingLabels.displayOnly"));
  }
  if (Number.isFinite(offer.contextLength)) {
    meta.push(`${tr("pricingLabels.context")} ${compactNumber(offer.contextLength)} ${tr("table.tokens")}`);
  }
  if (offer.status === 0 || String(offer.status).toLowerCase() === "active") {
    meta.push(tr("pricingLabels.activeEndpoint"));
  } else if (offer.status !== null && offer.status !== undefined && offer.status !== "") {
    meta.push(`${tr("pricingLabels.endpointStatus")} ${offer.status}`);
  }
  if (offer.dynamic) meta.push(tr("pricingLabels.dynamicEndpoint"));
  if (offer.quantization) meta.push(`${tr("pricingLabels.quantization")} ${String(offer.quantization).toUpperCase()}`);
  if (offer.observedAt) meta.push(`${tr("pricingLabels.observed")} ${formatDate(offer.observedAt)}`);
  const source = offer.sourceUrl
    ? `<a href="${escapeHtml(offer.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(offer.sourceLabel)}${renderIcon("arrowUpRight")}</a>`
    : `<span>${escapeHtml(offer.sourceLabel || tr("pricingSource"))}</span>`;
  return `
    <article class="pricing-offer-card${offer.comparable ? "" : " is-unpriced"}">
      <div class="pricing-offer-main">
        <span class="pricing-provider-mark">${escapeHtml(initials(offer.providerName))}</span>
        <span>
          <strong>${escapeHtml(offer.providerName)}</strong>
          <em>${escapeHtml(offer.planName)}</em>
        </span>
        <span class="pricing-plan-pill is-${escapeHtml(type)}">${escapeHtml(planLabel)}</span>
      </div>
      <div class="pricing-rate-grid">
        ${renderAvailablePricingRate(tr("pricingLabels.input"), offer.rates.input, false, offer.localRates.input, offer.currency)}
        ${renderAvailablePricingRate(tr("pricingLabels.cache"), offer.rates.cache, false, offer.localRates.cache, offer.currency)}
        ${renderAvailablePricingRate(tr("pricingLabels.output"), offer.rates.output, false, offer.localRates.output, offer.currency)}
        ${renderAvailablePricingRate(pricingOfferUnitLabel(offer), offer.effectivePrice, true, offer.localEffectivePrice, offer.currency)}
      </div>
      <div class="pricing-offer-meta">
        <span>${escapeHtml(meta.join(" · ") || pricingOfferUnitLabel(offer))}</span>
        ${source}
      </div>
      ${offer.note ? `<p class="pricing-offer-note">${escapeHtml(offer.note)}</p>` : ""}
      ${(offer.pricingOverrideRows || []).map(renderPricingOverrideRow).join("")}
      ${offer.overrideNotes?.length ? `<p class="pricing-offer-note is-override"><strong>${escapeHtml(tr("pricingLabels.pricingOverride"))}:</strong> ${escapeHtml(offer.overrideNotes.join(" · "))}</p>` : ""}
    </article>
  `;
}

export function renderPricingOverrideRow(override) {
  const threshold = tr("pricingLabels.promptThreshold", {
    tokens: `${compactNumber(override.minPromptTokens)} ${tr("table.tokens")}`,
  });
  const rates = [
    [tr("pricingLabels.input"), override.rates.input, override.localRates?.input],
    [tr("pricingLabels.cache"), override.rates.cache, override.localRates?.cache],
    [tr("pricingLabels.output"), override.rates.output, override.localRates?.output],
    [tr("pricingLabels.effective"), override.effectivePrice, override.localEffectivePrice],
  ].filter(([, value, localValue]) => Number.isFinite(value) || Number.isFinite(localValue))
    .map(([label, value, localValue]) => `${label} ${formatRateWithLocal(value, localValue, override.currency)}`);
  return `<p class="pricing-offer-note is-override"><strong>${escapeHtml(threshold)}:</strong> ${escapeHtml(rates.join(" · "))}${override.note ? ` · ${escapeHtml(override.note)}` : ""}</p>`;
}

export function renderAvailablePricingRate(label, value, effective = false, localValue = null, currency = "USD") {
  if (!Number.isFinite(value) && !Number.isFinite(localValue)) return "";
  return renderPricingRate(label, value, effective, localValue, currency);
}

export function renderPricingRate(label, value, effective = false, localValue = null, currency = "USD") {
  const local = pricingLocalUnitLabel(localValue, currency);
  return `
    <span class="pricing-rate${effective ? " is-effective" : ""}">
      <em>${escapeHtml(label)}</em>
      <strong>${escapeHtml(formatUnitPrice(value))}</strong>
      <small>${escapeHtml(`${tr("table.perMillion")}${local ? ` · ${local}` : ""}`)}</small>
    </span>
  `;
}

export function renderRankCards(model) {
  const ids = ["zhihu-adjusted", "aa-intelligence", "aa-coding", "aa-agentic"];
  const iconByPreset = {
    "zhihu-adjusted": "trophy",
    "aa-intelligence": "brain",
    "aa-coding": "code",
    "aa-agentic": "network",
    custom: "sliders",
  };
  if (state.presetId === "custom") ids.push("custom");
  return ids.map((id) => {
    const ranked = rankForPreset(model, id);
    const score = ranked ? formatModelDisplayScore(ranked) : tr("notAvailable");
    const rank = ranked ? `#${ranked.rank}` : tr("notAvailable");
    return `
      <article class="rank-card">
        ${renderIcon(iconByPreset[id] || "trophy")}
        <span>${escapeHtml(presetLabel(id))}</span>
        <strong>${escapeHtml(score)}</strong>
        <em>${escapeHtml(rank)}</em>
      </article>
    `;
  }).join("");
}

export function renderCoreScoreBreakdown(model) {
  const profile = model?.rankingProfile;
  if (!profile?.boards) return "";
  const zh = state.language === "zh-CN";
  const isIrtV2 = profile.method === "aindex_irt_v2" || Number.isFinite(Number(profile.scoreSe));
  if (isIrtV2) {
    const tierMap = {
      "Full Active": tr("evidenceTiers.fullActive"),
      "Partial Active": tr("evidenceTiers.partialActive"),
      "Historical Bridge": tr("evidenceTiers.historicalBridge"),
    };
    const tierLabel = tierMap[profile.evidenceTier] || profile.evidenceTier || "";
    const rows = customBoardOrder.map((boardId) => {
      const board = profile.boards[boardId];
      if (!board) return "";
      const anchorObs = board.anchorTests ?? board.coreTests ?? 0;
      const anchorPool = board.anchorPool ?? board.coreItemPoolSize ?? 0;
      const specCount = Number(board.specialistTests || 0);
      const bridgeCount = Number(board.bridgeTests || 0);
      const extraLabel = [
        specCount > 0 ? (zh ? `${specCount} 专项` : `${specCount} spec`) : "",
        bridgeCount > 0 ? (zh ? `${bridgeCount} 桥梁` : `${bridgeCount} bridge`) : "",
      ].filter(Boolean).join(" · ") || "—";
      const seText = Number.isFinite(Number(board.scoreSe)) ? `±${formatNumber(board.scoreSe)}` : "—";
      return `<tr>
        <td>${escapeHtml(customWeightItemLabel(boardId, "board"))}</td>
        <td>${escapeHtml(formatNumber(board.score))}</td>
        <td>${escapeHtml(seText)}</td>
        <td>${escapeHtml(`${anchorObs}/${anchorPool}`)}</td>
        <td>${escapeHtml(extraLabel)}</td>
        <td>${escapeHtml(formatWeight(board.weight))}%</td>
        <td>${escapeHtml(formatNumber(board.points))}</td>
      </tr>`;
    }).join("");
    const totalSe = Number.isFinite(Number(profile.scoreSe)) ? ` ± ${formatNumber(profile.scoreSe)}` : "";
    return `<div class="methodology-table-wrap">
      <table class="methodology-weight-table methodology-matrix-table">
        <caption>${escapeHtml(zh ? "AIndex v2 分数构成 · 连续 2PL-IRT" : "AIndex v2 score breakdown · Continuous 2PL-IRT")}${tierLabel ? ` · ${escapeHtml(tierLabel)}` : ""}</caption>
        <thead><tr>${(zh
          ? ["领域", "领域期望分", "标准误 ±SE", "活跃锚点", "专项 / 桥梁", "权重", "总分贡献"]
          : ["Board", "Board score", "±SE", "Active anchors", "Spec / Bridge", "Weight", "Points"]
        ).map((label) => `<th>${escapeHtml(label)}</th>`).join("")}</tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><th colspan="6">AIndex v2</th><td>${escapeHtml(`${formatNumber(profile.displayScore)}${totalSe}`)}</td></tr></tfoot>
      </table>
      <p>${escapeHtml(zh
        ? "各领域由连续 2PL-IRT 估计潜在能力后，通过 TCC 映射到当前 60 天活跃锚点期望得分（0–100），并给出准二项实证标准误 ±SE；活跃专项与历史桥梁均对称等值计入，不因缺测而补零。"
        : "Each board estimates latent ability via bounded continuous 2PL-IRT, projects it onto the 60-day active-anchor expected score (0–100 TCC), and reports quasi-binomial empirical ±SE. Active specialists and historical bridges contribute symmetrically without missing-as-zero cliffs.")}</p>
    </div>`;
  }

  const rows = customBoardOrder.map((boardId) => {
    const board = profile.boards[boardId];
    if (!board) return "";
    return `<tr>
      <td>${escapeHtml(customWeightItemLabel(boardId, "board"))}</td>
      <td>${escapeHtml(formatNumber(board.coreScore))}</td>
      <td>${escapeHtml(`${board.coreTests}/${board.coreItemPoolSize}`)}</td>
      <td>+${escapeHtml(formatNumber(board.extensionBonus))}</td>
      <td>${escapeHtml(formatNumber(board.score))}</td>
      <td>${escapeHtml(formatWeight(board.weight))}%</td>
      <td>${escapeHtml(formatNumber(board.points))}</td>
    </tr>`;
  }).join("");
  return `<div class="methodology-table-wrap">
    <table class="methodology-weight-table methodology-matrix-table">
      <caption>${escapeHtml(zh ? "AIndex 分数构成" : "AIndex score breakdown")}</caption>
      <thead><tr>${(zh
        ? ["领域", "Core 基础分", "Core 覆盖", "扩展加分", "领域分", "权重", "总分贡献"]
        : ["Board", "Core base", "Core coverage", "Bonus", "Board score", "Weight", "Points"]
      ).map((label) => `<th>${escapeHtml(label)}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th colspan="6">AIndex</th><td>${escapeHtml(formatNumber(profile.displayScore))}</td></tr></tfoot>
    </table>
  </div>`;
}

export function renderDetailPanel(model) {
  return `
    <div class="detail-panel">
      <div class="stat-grid detail-stat-grid">
        ${renderDetailStat(tr(scoreHeaderKeyForPreset(state.data.presets[state.presetId])), formatModelDisplayScore(model), scoreRankMeta(model), "trophy")}
        ${renderDetailStat(tr("headers.speed"), formatSpeed(model.medianOutputSpeed), valueRankMeta(model, (row) => row.medianOutputSpeed, true, "higherBetter"), "gauge")}
        ${renderDetailStat("AA run", formatMoney(modelCost(model)), valueRankMeta(model, modelCost, false, "lowerBetter"), "dollar")}
        ${renderDetailStat(tr("headers.context"), formatTokens(model.contextWindowTokens), valueRankMeta(model, (row) => row.contextWindowTokens, true, "higherBetter"), "database")}
        ${renderDetailModalityStat(tr("detailRows.inputTypes"), model, "input", "arrowDown")}
        ${renderDetailModalityStat(tr("detailRows.outputTypes"), model, "output", "arrowUp")}
        ${renderDetailStat(tr("table.input"), formatMoney(model.pricing?.inputPerMillionTokensUsd), valueRankMeta(model, (row) => row.pricing?.inputPerMillionTokensUsd, false, "lowerBetter"), "arrowDown")}
        ${renderDetailStat(tr("table.output"), formatMoney(model.pricing?.outputPerMillionTokensUsd), valueRankMeta(model, (row) => row.pricing?.outputPerMillionTokensUsd, false, "lowerBetter"), "arrowUp")}
        ${renderDetailStat(tr("table.cache"), formatMoney(model.pricing?.cacheHitPerMillionTokensUsd), valueRankMeta(model, (row) => row.pricing?.cacheHitPerMillionTokensUsd, false, "lowerBetter"), "database")}
      </div>
    </div>
  `;
}

export function renderDetailModalityStat(label, model, kind, icon = "database") {
  const state = modalitySupportState(model, kind);
  const meta = `${state.supportedCount}/${modalitySpecs.length} ${tr("detailRows.supported")}`;
  return `
    <article class="detail-stat detail-modality-card">
      ${renderIcon(icon)}
      <span>${escapeHtml(label)}</span>
      ${renderModalitySupportGrid(model, kind)}
      <em>${escapeHtml(meta)}</em>
    </article>
  `;
}

export function renderDetailHeroFacts(model) {
  const scoreSe = Number(model?.rankingProfile?.scoreSe);
  const seSuffix = state.presetId === "zhihu-adjusted" && Number.isFinite(scoreSe)
    ? ` ± ${formatNumber(scoreSe)}`
    : "";
  const facts = [
    ["calendar", `${tr("releaseDate")}: ${formatDate(model.releaseDate)}`],
    ["database", sourceTypeLabel(sourceType(model))],
    ["gauge", `${formatModelDisplayScore(model)}${seSuffix} ${tr(scoreHeaderKeyForPreset(state.data.presets[state.presetId]))}`],
  ];
  return facts.map(([icon, label]) => `<span>${renderIcon(icon)}${escapeHtml(label)}</span>`).join("");
}

export function renderDetailStat(label, value, meta, icon = "trophy") {
  return `
    <article class="detail-stat">
      ${renderIcon(icon)}
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value || tr("notAvailable"))}</strong>
      <em>${escapeHtml(meta || "")}</em>
    </article>
  `;
}

export function renderSiblingVariants(rows, currentModel) {
  if (rows.length <= 1) return `<div class="empty">${escapeHtml(tr("notAvailable"))}</div>`;
  return rows.map((row) => `
    <a class="variant-row${sameModelIdentity(row, currentModel) ? " is-current" : ""}" href="${escapeHtml(modelHref(row, currentModelBackSource()))}">
      <span>${Number.isFinite(row.rank) ? `#${row.rank}` : escapeHtml(tr("notAvailable"))}</span>
      <strong>${escapeHtml(row.model)}</strong>
      <em>${escapeHtml(formatModelDisplayScore(row))}</em>
    </a>
  `).join("");
}

export function benchmarkProfileRows(model, { reference = true } = {}) {
  return state.data.metrics
    .map((metric) => {
      const value = model.scores?.[metric.key];
      const externalRow = (model.externalBenchmarks || []).find((row) => row.metricKey === metric.key);
      return {
        key: metric.key,
        label: metric.label,
        value,
        role: metric.aindexRole || "custom-only",
        rank: metricRank(metric.key, model),
        metric,
        sourceLabel: externalRow?.sourceLabel || (metric.source === "benchmark" ? tr("source") : "Artificial Analysis"),
        sourceUrl: externalRow?.sourceUrl || "",
        unit: externalRow?.unit || metric.unit || "%",
      };
    })
    .filter((row) => ["core", "extension"].includes(row.role) === reference)
    .filter((row) => Number.isFinite(row.value))
    .sort((a, b) => ({ core: 0, extension: 1 }[a.role] ?? 2) - ({ core: 0, extension: 1 }[b.role] ?? 2)
      || String(a.metric.category || "").localeCompare(String(b.metric.category || "")) || a.label.localeCompare(b.label));
}

export function renderBenchmarkRow(row) {
  const valueWidth = clamp(row.value, 0, 100);
  const value = `${formatNumber(row.value)}${row.unit === "%" ? "%" : ` ${row.unit || ""}`}`.trim();
  const meta = `#${row.rank || tr("notAvailable")} · ${benchmarkRoleLabel(row.metric)} · ${row.sourceLabel}`;
  const label = `<strong>${escapeHtml(row.label)}</strong>`;
  const labelHtml = row.key
    ? `<a href="${escapeHtml(benchmarkHref(row.key))}">${label}</a>`
    : label;
  return `
    <div class="benchmark-row">
      <div>
        ${labelHtml}
        <span>${escapeHtml(meta)}</span>
      </div>
      <div class="benchmark-track"><span style="--value: ${valueWidth}%"></span></div>
      <em>${escapeHtml(value)}</em>
    </div>
  `;
}

export function benchmarkEvidenceRows(model) {
  return [...(model.externalBenchmarks || [])].sort((a, b) => {
    const metricA = metricDefinition(a.metricKey);
    const metricB = metricDefinition(b.metricKey);
    return String(metricA.category || "").localeCompare(String(metricB.category || ""))
      || String(a.label || "").localeCompare(String(b.label || ""));
  });
}

export function renderBenchmarkEvidenceRow(row) {
  const metric = metricDefinition(row.metricKey);
  const icon = metric.icon || initials(row.label);
  const valueWidth = clamp(row.value, 0, 100);
  const value = `${formatNumber(row.value)}${row.unit === "%" ? "%" : ` ${row.unit || ""}`}`.trim();
  const source = row.sourceLabel || tr("source");
  const href = row.sourceUrl || "#";
  return `
    <a class="benchmark-evidence-row" href="${escapeHtml(href)}" target="_blank" rel="noreferrer">
      <span class="benchmark-evidence-icon">${escapeHtml(icon)}</span>
      <span class="benchmark-evidence-copy">
        <strong>${escapeHtml(row.label)}</strong>
        <em>${escapeHtml(metric.category || source)} · ${escapeHtml(source)}${row.modelScoreEligible === false ? ` · ${escapeHtml(tr("benchmarkReferenceOnly"))}` : ""}</em>
      </span>
      <span class="benchmark-evidence-track"><span style="--value: ${valueWidth}%"></span></span>
      <b>${escapeHtml(value)}</b>
    </a>
  `;
}
