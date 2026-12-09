/** AInsights frontend module: pages/ranking.js */

import { ensureBenchmarksLoaded } from "../data-loader.js";
import { tr } from "../i18n.js";
import { renderPriceCell } from "../pricing.js";
import { applyMissingModePreset, customBoardEvidenceMeta, customMetricGroups, customMissingModeLabel, customToolTranslationId, customWeightItemLabel, customWeightPresetMetricCount, customWeightsForPreset, formatModelDisplayScore, handleCustomAction, hasAuditMethods, modelScoreBarValue, rankingMethodEvidenceRank, syncMissingModePreset } from "../scoring.js";
import { customBoardAggregatorOrder, customBoardOrder, customCalculationMethodOrder, customManualWeightPresetId, customMethodAggregatorOrder, customMethodOrder, customNormalizationMethodOrder, customToolModeOrder, customWeightPresetOrder, els, methodologyPageHref, metricCoverageFilterOptions, missingModePresetOrder, state, triggerRenderResults } from "../state.js";
import { benchmarkHref, clamp, escapeHtml, formatSpeed, formatTokens, formatTrimmed, formatWeight, modelHref, presetLabel, rankLabel, renderCompareEntry, renderModelIcon, renderProviderTextLink, renderSourcePill, sourceType, sourceTypeLabel } from "../utils.js";

export function scoreHeaderKeyForPreset(preset) {
  if (state.presetId === "custom" && state.customToolMode === "method-rank") return "headers.rankMean";
  return "headers.score";
}

export function methodRankTitle(evidenceRank) {
  return Number.isFinite(evidenceRank) ? `${tr("evidenceRankLabel")} #${evidenceRank}` : tr("notAvailable");
}

export function renderSummary(filteredCount, visibleCount, scoredCount, preset, unrankedCount = 0) {
  const removed = filteredCount - visibleCount;
  const dedupeLabel = state.dedupe
    ? `${escapeHtml(tr("removedPrefix"))} <strong>${removed}</strong> ${escapeHtml(tr("removedSuffix"))}`
    : escapeHtml(tr("allTiers"));
  els.summaryRow.innerHTML = `
    <span><strong>${visibleCount}</strong> ${escapeHtml(tr("rankingItems"))}</span>
    <span><strong>${scoredCount}</strong> ${escapeHtml(tr("scorableModels"))}</span>
    ${unrankedCount > 0 ? `<span><strong>${unrankedCount}</strong> ${escapeHtml(tr("unrankedSearchResults"))}</span>` : ""}
    <span>${dedupeLabel}</span>
    <span>${escapeHtml(tr("sourceFilter"))}: <strong>${escapeHtml(tr(`sourceFilters.${state.sourceFilter}`))}</strong></span>
    <a href="${escapeHtml(methodologyPageHref)}">${escapeHtml(tr("methodologyLink"))}</a>
  `;
}

function visibleCustomToolModes() {
  return hasAuditMethods()
    ? customToolModeOrder
    : customToolModeOrder.filter((mode) => mode !== "method-rank");
}

export function renderWeights() {
  const modes = visibleCustomToolModes();
  if (!modes.includes(state.customToolMode)) {
    state.customToolMode = modes[0];
  }
  els.weightsGrid.innerHTML = `
    <section class="weight-group custom-tool-selector">
      <div class="weight-group-head custom-tool-head">
        <div>
          <h3>${escapeHtml(tr("customToolTitle"))}</h3>
          <p>${escapeHtml(tr("customToolSubtitle"))}</p>
        </div>
      </div>
      <div class="custom-tool-tabs" role="tablist" aria-label="${escapeHtml(tr("customToolTitle"))}">
        ${modes.map((mode) => `
          <button type="button" role="tab" id="custom-tab-${mode}" data-custom-tool-mode="${mode}" aria-controls="custom-mode-panel" tabindex="${mode === state.customToolMode ? 0 : -1}" aria-selected="${mode === state.customToolMode}">
            <strong>${escapeHtml(tr(`customToolModes.${customToolTranslationId(mode)}`))}</strong>
            <span>${escapeHtml(tr(`customToolDescriptions.${customToolTranslationId(mode)}`))}</span>
          </button>
        `).join("")}
      </div>
      <div class="custom-action-toolbar" role="group" aria-label="${escapeHtml(tr("customWeightActions"))}">
        <span class="custom-action-label">${escapeHtml(tr("customWeightActions"))}</span>
        ${["equalize", "normalize", "clear", "restore", "export"].map((action) => `
          <button type="button" data-custom-action="${action}">${escapeHtml(tr(`customActions.${action}`))}</button>
        `).join("")}
        <span class="custom-export-status" data-custom-export-status aria-live="polite"></span>
      </div>
      <p class="custom-live-hint">${escapeHtml(tr("customLiveHint"))}</p>
    </section>
    <div class="custom-mode-body" id="custom-mode-panel" role="tabpanel" aria-labelledby="custom-tab-${state.customToolMode}" data-custom-mode-body></div>
  `;
  bindCustomToolChrome();
  const body = els.weightsGrid.querySelector("[data-custom-mode-body]");
  if (state.customToolMode === "method-rank") {
    renderSimpleCustomWeights(body, {
      ids: customMethodOrder,
      weights: state.customMethodWeights,
      weightKind: "method",
      title: tr("customMethodWeightsTitle"),
      subtitle: tr("customMethodWeightsSubtitle"),
      aggregators: customMethodAggregatorOrder,
      selectedAggregator: state.customMethodAggregator,
    });
    return;
  }
  if (state.customToolMode === "board-score") {
    renderSimpleCustomWeights(body, {
      ids: customBoardOrder,
      weights: state.customBoardWeights,
      weightKind: "board",
      title: tr("customBoardWeightsTitle"),
      subtitle: tr("customBoardWeightsSubtitle"),
      aggregators: customBoardAggregatorOrder,
      selectedAggregator: state.customBoardAggregator,
    });
    return;
  }
  if (!state.loadedShards?.benchmarks) {
    body.innerHTML = `<div class="empty">${escapeHtml(tr("loading"))}...</div>`;
    ensureBenchmarksLoaded().then(() => {
      if (!Object.keys(state.customWeights || {}).length) {
        state.customWeights = customWeightsForPreset(state.customWeightPresetId);
      }
      renderWeights();
      triggerRenderResults(state.data.presets.custom);
    });
    return;
  }
  renderBenchmarkWeightLab(body);
}

export function bindCustomToolChrome() {
  const modes = visibleCustomToolModes();
  els.weightsGrid.querySelectorAll("[data-custom-tool-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      state.customToolMode = button.dataset.customToolMode;
      renderWeights();
      triggerRenderResults(state.data.presets.custom);
      els.weightsGrid.querySelector(`[data-custom-tool-mode="${state.customToolMode}"]`)?.focus();
    });
    button.addEventListener("keydown", (event) => {
      const index = modes.indexOf(button.dataset.customToolMode);
      const next = { ArrowRight: (index + 1) % modes.length, ArrowLeft: (index + modes.length - 1) % modes.length, Home: 0, End: modes.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      els.weightsGrid.querySelector(`[data-custom-tool-mode="${modes[next]}"]`)?.click();
    });
  });
  els.weightsGrid.querySelectorAll("[data-custom-action]").forEach((button) => {
    button.addEventListener("click", () => handleCustomAction(button.dataset.customAction));
  });
}

export function renderSimpleCustomWeights(target, options) {
  const total = Object.values(options.weights).reduce((sum, value) => sum + Math.max(Number(value || 0), 0), 0);
  const isMethod = options.weightKind === "method";
  target.innerHTML = `
    <section class="weight-group simple-custom-weight-group">
      <div class="weight-group-head">
        <div>
          <h3>${escapeHtml(options.title)}</h3>
          <p>${escapeHtml(options.subtitle)}</p>
        </div>
        <p class="custom-weight-total" data-custom-weight-total>${escapeHtml(tr("customWeightSum", { total: formatWeight(total) }))}</p>
      </div>
      <div class="custom-aggregator-row">
        <span class="control-label">${escapeHtml(tr("customAggregatorTitle"))}</span>
        <div class="segmented-control custom-aggregator-controls" style="--option-count: ${options.aggregators.length}">
          ${options.aggregators.map((aggregator) => `
            <button type="button" data-custom-aggregator="${aggregator}" aria-pressed="${aggregator === options.selectedAggregator}">
              ${escapeHtml(tr(`${isMethod ? "customMethodAggregators" : "customBoardAggregators"}.${aggregator}`))}
            </button>
          `).join("")}
        </div>
      </div>
      <div class="custom-simple-weight-grid">
        ${options.ids.map((id) => `
          <div class="custom-simple-weight">
            <span>
              <strong>${escapeHtml(customWeightItemLabel(id, options.weightKind))}</strong>
              <em>${escapeHtml(isMethod ? tr("evidenceRankLabel") : customBoardEvidenceMeta(id))}</em>
            </span>
            <input type="range" min="0" max="100" step="0.1" value="${escapeHtml(options.weights[id] || 0)}" data-simple-weight="${escapeHtml(id)}" aria-label="${escapeHtml(customWeightItemLabel(id, options.weightKind))}" />
            <input type="number" min="0" max="100" step="0.1" value="${escapeHtml(formatWeight(options.weights[id] || 0))}" data-weight-number="${escapeHtml(id)}" aria-label="${escapeHtml(tr("customPreciseWeight", { name: customWeightItemLabel(id, options.weightKind) }))}" />
          </div>
        `).join("")}
      </div>
    </section>
  `;
  target.querySelectorAll("[data-custom-aggregator]").forEach((button) => {
    button.addEventListener("click", () => {
      if (isMethod) state.customMethodAggregator = button.dataset.customAggregator;
      else state.customBoardAggregator = button.dataset.customAggregator;
      renderWeights();
      triggerRenderResults(state.data.presets.custom);
    });
  });
  target.querySelectorAll("[data-simple-weight]").forEach((input) => {
    input.addEventListener("input", (event) => {
      const weights = isMethod ? state.customMethodWeights : state.customBoardWeights;
      weights[event.target.dataset.simpleWeight] = Number(event.target.value);
      event.target.closest(".custom-simple-weight").querySelector("[data-weight-number]").value = formatWeight(event.target.value);
      updateSimpleCustomWeightTotal(target, weights);
    });
    input.addEventListener("change", () => triggerRenderResults(state.data.presets.custom));
  });
  target.querySelectorAll("[data-weight-number]").forEach((input) => {
    const updateWeight = () => {
      const weights = isMethod ? state.customMethodWeights : state.customBoardWeights;
      const value = clamp(Number(input.value) || 0, 0, 100);
      weights[input.dataset.weightNumber] = value;
      input.closest(".custom-simple-weight").querySelector("[data-simple-weight]").value = value;
      updateSimpleCustomWeightTotal(target, weights);
      triggerRenderResults(state.data.presets.custom);
    };
    input.addEventListener("input", updateWeight);
    input.addEventListener("change", updateWeight);
    input.addEventListener("blur", () => {
      input.value = formatWeight(clamp(Number(input.value) || 0, 0, 100));
    });
  });
}

export function updateSimpleCustomWeightTotal(target, weights) {
  const total = Object.values(weights).reduce((sum, value) => sum + Math.max(Number(value || 0), 0), 0);
  const output = target.querySelector("[data-custom-weight-total]");
  if (output) output.textContent = tr("customWeightSum", { total: formatWeight(total) });
}

export function renderBenchmarkWeightLab(target) {
  target.innerHTML = `
    <section class="weight-group custom-weight-preset-group">
      <div class="weight-group-head">
        <h3>${escapeHtml(tr("customWeightPresetTitle"))}</h3>
        <p>${escapeHtml(tr("customWeightPresetSubtitle"))}</p>
      </div>
      <div class="custom-weight-preset-controls" data-custom-weight-presets></div>
    </section>
    <section class="weight-group missing-mode-group">
      <div class="weight-group-head">
        <h3>${escapeHtml(tr("missingModeTitle"))}</h3>
        <p>${escapeHtml(tr("missingModeSubtitle"))}</p>
      </div>
      <div class="missing-mode-controls" data-missing-mode-controls></div>
    </section>
    <section class="weight-group">
      <div class="weight-group-head metric-weight-head">
        <div>
          <h3>${escapeHtml(tr("metricWeightsTitle"))}</h3>
          <p>${escapeHtml(tr("metricWeightsSubtitle"))}</p>
        </div>
        <label class="metric-coverage-filter">
          <span>${escapeHtml(tr("metricCoverageFilterLabel"))}</span>
          <select data-coverage-filter>
            ${metricCoverageFilterOptions.map((count) => `
              <option value="${count}" ${count === state.customMinMetricCoverage ? "selected" : ""}>
                ${escapeHtml(count === 0 ? tr("metricCoverageFilterAll") : tr("metricCoverageFilterOption", { count }))}
              </option>
            `).join("")}
          </select>
        </label>
      </div>
      <div class="metric-filter-summary" data-coverage-filter-summary></div>
      <div class="metric-weight-controls" data-weight-controls="metrics"></div>
    </section>
  `;
  renderCustomWeightPresetControls(target.querySelector("[data-custom-weight-presets]"));
  renderMissingModeControls(target.querySelector("[data-missing-mode-controls]"));
  const metricTarget = target.querySelector('[data-weight-controls="metrics"]');
  const coverageSelect = target.querySelector("[data-coverage-filter]");
  const groups = customMetricGroups()
    .sort((a, b) => (
      b.coverage - a.coverage
      || Number(b.defaultWeight || 0) - Number(a.defaultWeight || 0)
      || a.label.localeCompare(b.label)
    ));
  const visibleGroups = groups.filter((group) => group.coverage >= state.customMinMetricCoverage);
  const hiddenCount = groups.length - visibleGroups.length;
  const summary = target.querySelector("[data-coverage-filter-summary]");
  if (summary) {
    summary.textContent = tr("metricCoverageFilterSummary", {
      hidden: hiddenCount,
      visible: visibleGroups.length,
      total: groups.length,
    });
  }
  if (coverageSelect) {
    coverageSelect.addEventListener("change", (event) => {
      state.customMinMetricCoverage = Number(event.target.value);
      renderWeights();
    });
  }
  if (visibleGroups.length === 0) {
    metricTarget.innerHTML = `<div class="empty metric-filter-empty">${escapeHtml(tr("metricCoverageFilterEmpty"))}</div>`;
    return;
  }
  for (const group of visibleGroups) {
    const fragment = els.metricTemplate.content.cloneNode(true);
    const labelText = fragment.querySelector("span");
    const input = fragment.querySelector("input");
    const output = fragment.querySelector("output");
    labelText.className = "metric-weight-label";
    labelText.innerHTML = `
      <a class="metric-weight-link" href="${escapeHtml(benchmarkHref(group.metrics[0].key))}">
        <strong>${escapeHtml(group.label)}</strong>
      </a>
      <em>${escapeHtml(tr("metricGroupMeta", { count: group.coverage, metrics: group.metrics.length }))}</em>
    `;
    input.dataset.metricGroup = group.id;
    input.value = state.customWeights[group.id] ?? group.defaultWeight;
    output.value = formatWeight(input.value);
    input.addEventListener("input", (event) => {
      state.customWeights[event.target.dataset.metricGroup] = Number(event.target.value);
      state.customWeightPresetId = customManualWeightPresetId;
      updateCustomWeightPresetSelection();
      output.value = formatWeight(event.target.value);
    });
    input.addEventListener("change", () => {
      triggerRenderResults(state.data.presets.custom);
    });
    metricTarget.append(fragment);
  }
}

export function renderCustomWeightPresetControls(target) {
  target.innerHTML = customWeightPresetOrder.map((id) => `
    <button class="weight-preset-button" type="button" data-custom-weight-preset="${escapeHtml(id)}" aria-pressed="${id === state.customWeightPresetId}">
      <strong>${escapeHtml(presetLabel(id))}</strong>
      <em>${escapeHtml(tr("customWeightPresetMeta", { count: customWeightPresetMetricCount(id) }))}</em>
    </button>
  `).join("");
  target.querySelectorAll("[data-custom-weight-preset]").forEach((button) => {
    button.addEventListener("click", () => {
      state.customWeightPresetId = button.dataset.customWeightPreset;
      state.customWeights = customWeightsForPreset(state.customWeightPresetId);
      renderWeights();
      triggerRenderResults(state.data.presets.custom);
    });
  });
}

export function updateCustomWeightPresetSelection() {
  document.querySelectorAll("[data-custom-weight-preset]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.customWeightPreset === state.customWeightPresetId));
  });
}

export function renderMissingModeControls(target) {
  target.innerHTML = `
    <div class="custom-config-grid">
      <div class="custom-setting-block">
        <span class="control-label">${escapeHtml(tr("normalizationMethodTitle"))}</span>
        <div class="segmented-control normalization-method-controls" data-normalization-method-controls style="--option-count: ${customNormalizationMethodOrder.length}">
          ${customNormalizationMethodOrder.map((method) => `
            <button type="button" data-normalization-method="${escapeHtml(method)}" aria-pressed="${method === state.customNormalizationMethod}">
              ${escapeHtml(tr(`normalizationMethods.${method}`))}
            </button>
          `).join("")}
        </div>
        <p>${escapeHtml(tr("normalizationMethodHint"))}</p>
      </div>
      <div class="custom-setting-block">
        <span class="control-label">${escapeHtml(tr("calculationMethodTitle"))}</span>
        <div class="segmented-control calculation-method-controls" data-calculation-method-controls style="--option-count: ${customCalculationMethodOrder.length}">
          ${customCalculationMethodOrder.map((method) => `
            <button type="button" data-calculation-method="${escapeHtml(method)}" aria-pressed="${method === state.customCalculationMethod}">
              ${escapeHtml(tr(`meanMethods.${method}`))}
            </button>
          `).join("")}
        </div>
        <p>${escapeHtml(tr("calculationMethodHint"))}</p>
      </div>
      <div class="custom-setting-block">
        <span class="control-label">${escapeHtml(tr("missingPresetTitle"))}</span>
        <div class="segmented-control" data-missing-preset style="--option-count: ${missingModePresetOrder.length}">
          ${missingModePresetOrder.map((mode) => `
            <button type="button" data-missing-mode="${escapeHtml(mode)}" aria-pressed="${mode === state.customMissingMode}">
              ${escapeHtml(tr(`missingModes.${mode}`))}
            </button>
          `).join("")}
        </div>
        <p class="custom-strategy-status">
          ${escapeHtml(tr("currentCustomStrategy"))}: <strong data-custom-strategy-label>${escapeHtml(customMissingModeLabel())}</strong>
        </p>
      </div>
      <label class="range-setting">
        <span class="range-setting-head">
          <span>${escapeHtml(tr("penaltyLabel"))}</span>
          <output>${escapeHtml(formatWeight(state.customPenaltyMax))}</output>
        </span>
        <input type="range" min="0" max="100" step="0.5" value="${escapeHtml(state.customPenaltyMax)}" data-custom-penalty />
        <em>${escapeHtml(tr("penaltyHint"))}</em>
      </label>
      <label class="range-setting">
        <span class="range-setting-head">
          <span>${escapeHtml(tr("minCoverageLabel"))}</span>
          <output>${escapeHtml(formatTrimmed(state.customMinCoveragePct, 0))}%</output>
        </span>
        <input type="range" min="0" max="100" step="5" value="${escapeHtml(state.customMinCoveragePct)}" data-custom-min-coverage />
        <em>${escapeHtml(tr("minCoverageHint"))}</em>
      </label>
    </div>
  `;
  target.querySelectorAll("[data-normalization-method]").forEach((button) => {
    button.addEventListener("click", () => {
      state.customNormalizationMethod = button.dataset.normalizationMethod;
      updateNormalizationMethodSelection(target);
      triggerRenderResults(state.data.presets.custom);
    });
  });
  target.querySelectorAll("[data-calculation-method]").forEach((button) => {
    button.addEventListener("click", () => {
      state.customCalculationMethod = button.dataset.calculationMethod;
      updateCalculationMethodSelection(target);
      triggerRenderResults(state.data.presets.custom);
    });
  });
  target.querySelectorAll("[data-missing-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      applyMissingModePreset(button.dataset.missingMode);
      renderWeights();
      triggerRenderResults(state.data.presets.custom);
    });
  });
  const penaltyInput = target.querySelector("[data-custom-penalty]");
  penaltyInput.addEventListener("input", (event) => {
    state.customPenaltyMax = Number(event.target.value);
    syncMissingModePreset();
    event.target.closest(".range-setting").querySelector("output").textContent = formatWeight(state.customPenaltyMax);
    updateMissingModeSelection(target);
  });
  penaltyInput.addEventListener("change", () => {
    triggerRenderResults(state.data.presets.custom);
  });
  const coverageInput = target.querySelector("[data-custom-min-coverage]");
  coverageInput.addEventListener("input", (event) => {
    state.customMinCoveragePct = Number(event.target.value);
    syncMissingModePreset();
    event.target.closest(".range-setting").querySelector("output").textContent = `${formatTrimmed(state.customMinCoveragePct, 0)}%`;
    updateMissingModeSelection(target);
  });
  coverageInput.addEventListener("change", () => {
    triggerRenderResults(state.data.presets.custom);
  });
}

export function updateNormalizationMethodSelection(target) {
  target.querySelectorAll("[data-normalization-method]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.normalizationMethod === state.customNormalizationMethod));
  });
}

export function updateCalculationMethodSelection(target) {
  target.querySelectorAll("[data-calculation-method]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.calculationMethod === state.customCalculationMethod));
  });
}

export function updateMissingModeSelection(target) {
  target.querySelectorAll("[data-missing-mode]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.missingMode === state.customMissingMode));
  });
  const label = target.querySelector("[data-custom-strategy-label]");
  if (label) label.textContent = customMissingModeLabel();
}

export function renderRankings(models) {
  const viewMode = state.viewMode;
  els.histogramList.hidden = viewMode !== "histogram";
  els.tableRanking.hidden = viewMode !== "table";
  els.textRanking.hidden = viewMode !== "text";

  if (viewMode === "histogram") renderHistogram(models);
  if (viewMode === "table") renderTable(models);
  if (viewMode === "text") renderTextRanking(models);
}

export function renderHistogram(models) {
  if (models.length === 0) {
    els.histogramList.innerHTML = `<div class="empty">${escapeHtml(tr("empty"))}</div>`;
    return;
  }
  els.histogramList.innerHTML = models.map(renderHistogramRow).join("");
}

export function renderHistogramRow(model) {
  const scoreWidth = modelScoreBarValue(model);
  const podiumClass = model.rank >= 1 && model.rank <= 3 ? ` is-podium-${model.rank}` : "";
  return `
    <div class="histogram-row${podiumClass}" data-card-href="${escapeHtml(modelHref(model, "ranking"))}" role="link" tabindex="0" aria-label="${escapeHtml(`${tr("modelDetails")} ${model.model}`)}">
      <div class="histogram-rank">${escapeHtml(rankLabel(model))}</div>
      <div class="histogram-model">
        ${renderModelIcon(model)}
        <div class="histogram-label">
          <a href="${escapeHtml(modelHref(model))}">${escapeHtml(model.model)}</a>
          <span>${renderProviderTextLink(model.creator, "ranking")} · ${escapeHtml(sourceTypeLabel(sourceType(model)))}</span>
        </div>
      </div>
      <div class="histogram-track" aria-label="${escapeHtml(tr(scoreHeaderKeyForPreset(state.data.presets[state.presetId])))} ${escapeHtml(formatModelDisplayScore(model))}">
        <span class="histogram-fill" style="--value: ${scoreWidth}%"></span>
      </div>
      <div class="histogram-score">${escapeHtml(formatModelDisplayScore(model))}${model.scoreMeta && model.scoreMeta.startsWith("±") ? `<small class="muted"> ${escapeHtml(model.scoreMeta)}</small>` : ""}</div>
      ${renderCompareEntry(model, "ranking")}
    </div>
  `;
}

export function renderTable(models) {
  const showAudit = hasAuditMethods();
  if (els.twoplRankHeader) els.twoplRankHeader.hidden = !showAudit;
  if (els.denseRaschRankHeader) els.denseRaschRankHeader.hidden = !showAudit;
  if (models.length === 0) {
    els.rankingBody.innerHTML = `<tr><td class="empty" colspan="${showAudit ? 10 : 8}">${escapeHtml(tr("empty"))}</td></tr>`;
    return;
  }
  els.rankingBody.innerHTML = models.map((model) => renderRow(model, showAudit)).join("");
}

export function renderRow(model, showAudit = hasAuditMethods()) {
  const scoreWidth = modelScoreBarValue(model);
  const reason = model.isReasoning ? `<span class="pill">${escapeHtml(tr("reasoning"))}</span>` : "";
  const podiumClass = model.rank >= 1 && model.rank <= 3 ? ` class="is-podium-${model.rank}"` : "";
  return `
    <tr${podiumClass} data-card-href="${escapeHtml(modelHref(model, "ranking"))}" tabindex="0" aria-label="${escapeHtml(`${tr("modelDetails")} ${model.model}`)}">
      <td class="rank-col">${escapeHtml(rankLabel(model))}</td>
      <td>
        <div class="model-main">
          <div class="model-heading">
            ${renderModelIcon(model)}
            <a class="model-name" href="${escapeHtml(modelHref(model))}">${escapeHtml(model.model)}</a>
          </div>
          <div class="model-meta">
            ${renderProviderTextLink(model.creator, "ranking")}
            ${reason}
            ${renderCompareEntry(model, "ranking")}
          </div>
        </div>
      </td>
      <td class="score-cell">
        <div class="score-value"><span>${escapeHtml(formatModelDisplayScore(model))}</span><span class="muted">${escapeHtml(model.scoreMeta || "")}</span></div>
        <div class="score-bar" style="--value: ${scoreWidth}%"><span></span></div>
      </td>
      ${showAudit ? renderMethodRankCell(model, "twopl") : ""}
      ${showAudit ? renderMethodRankCell(model, "denseRasch") : ""}
      <td>${escapeHtml(formatSpeed(model.medianOutputSpeed))}</td>
      <td>${escapeHtml(formatTokens(model.contextWindowTokens))}</td>
      <td>${renderPriceCell(model.pricing)}</td>
      <td>${renderSourcePill(model)}</td>
      <td>${escapeHtml(model.coverageLabel || model.coverage)}</td>
    </tr>
  `;
}

export function renderMethodRankCell(model, methodId) {
  const evidenceRank = rankingMethodEvidenceRank(model, methodId);
  if (!Number.isFinite(evidenceRank)) return `<td class="method-rank-col">—</td>`;
  return `
    <td class="method-rank-col" title="${escapeHtml(methodRankTitle(evidenceRank))}">
      #${evidenceRank}
    </td>
  `;
}

export function renderTextRanking(models) {
  if (models.length === 0) {
    els.textRanking.innerHTML = `<div class="empty">${escapeHtml(tr("empty"))}</div>`;
    return;
  }
  els.textRanking.innerHTML = models.map((model) => {
    const source = sourceTypeLabel(sourceType(model));
    const creator = model.creator || tr("unknownCreator");
    return `
      <div class="text-ranking-row" data-card-href="${escapeHtml(modelHref(model, "ranking"))}" role="link" tabindex="0" aria-label="${escapeHtml(`${tr("modelDetails")} ${model.model}`)}">
        <span>${escapeHtml(rankLabel(model))}</span>
        <a class="text-model" href="${escapeHtml(modelHref(model))}">${escapeHtml(model.model)}</a>
        ${renderProviderTextLink(creator, "ranking")}
        <strong>${escapeHtml(formatModelDisplayScore(model))}</strong>
        <span class="text-source">${escapeHtml(source)}</span>
        ${renderCompareEntry(model, "ranking")}
      </div>
    `;
  }).join("");
}
