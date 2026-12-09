/** AInsights frontend module: pages/compare.js */

import { ensureModelsDetailLoaded } from "../data-loader.js";
import { tr } from "../i18n.js";
import { renderRadarChart } from "../radar.js";
import { compactValueRank, dedupeByBestVariant, formatModelDisplayScore, metricRank, rankForPreset, rankRows } from "../scoring.js";
import { els, modalitySpecs, state, triggerRender } from "../state.js";
import { benchmarkHref, compareHref, escapeHtml, formatDate, formatMetricValue, formatMoney, formatNumber, formatSpeed, formatTokens, initials, joinMeta, modalitySupportState, modelCost, modelHref, modelRouteId, presetLabel, providerColor, providerHref, rankLabel, renderIcon, renderModalitySupportGrid, renderModelIcon, renderProviderTextLink, renderSourcePill } from "../utils.js";

export function renderComparePage(ranked) {
  if (!els.compareResults) return;
  document.title = `${tr("comparePageTitle")} · ${tr("pageTitle")}`;
  ensureDefaultCompareSelection(ranked);
  const selected = selectedCompareModels(ranked);
  state.compareIds = selected.map(modelRouteId);
  renderComparePicker(ranked);
  renderCompareSelectedModels(selected);

  if (selected.length === 0) {
    els.compareResults.innerHTML = `<section class="detail-empty">${escapeHtml(tr("compareEmpty"))}</section>`;
    return;
  }

  const coreRows = compareCoreRows(selected);
  const benchmarkRows = compareBenchmarkRows(selected);
  els.compareResults.innerHTML = `
    <section class="compare-model-grid" aria-label="${escapeHtml(tr("compareSelectedTitle"))}">
      ${selected.map(renderCompareModelCard).join("")}
    </section>

    <section class="detail-section compare-section compare-radar-section">
      <div class="detail-section-head">
        <h2>${escapeHtml(tr("compareRadarTitle"))}</h2>
        <p>${escapeHtml(tr("compareRadarSubtitle"))}</p>
      </div>
      ${renderRadarChart(selected, { average: false, mode: "compare" })}
    </section>

    <section class="detail-section compare-section">
      <div class="detail-section-head">
        <h2>${escapeHtml(tr("compareCoreTitle"))}</h2>
        <p>${escapeHtml(tr("currentPreset"))}: ${escapeHtml(presetLabel("zhihu-adjusted"))}</p>
      </div>
      ${renderCompareTable(coreRows, selected)}
    </section>

    <section class="detail-section compare-section">
      <div class="detail-section-head">
        <h2>${escapeHtml(tr("compareBenchmarkTitle"))}</h2>
        <p>${escapeHtml(tr("benchmarkPageSubtitle"))}</p>
      </div>
      ${renderCompareTable(benchmarkRows, selected)}
    </section>
  `;
}

export function ensureDefaultCompareSelection(models) {
  const hasModelsParam = new URLSearchParams(location.search).has("models");
  if (state.compareIds.length === 0 && !hasModelsParam && !state.compareTouched) {
    state.compareIds = defaultCompareModels(models).map(modelRouteId);
  }
}

export function defaultCompareModels(models) {
  return rankRows(dedupeByBestVariant(models.filter((model) => Number.isFinite(model.score)))).slice(0, 3);
}

export function selectedCompareModels(models) {
  return normalizeCompareIds(state.compareIds)
    .map((id) => findCompareModel(models, id))
    .filter(Boolean);
}

export function renderComparePicker(models) {
  if (!els.compareModelSelect || !els.compareModelOptions) return;
  const selected = new Set(state.compareIds);
  const query = state.compareQuery || "";
  const isOpen = Boolean(state.comparePickerOpen);
  const available = models.filter((model) => !selected.has(modelRouteId(model)));
  const matches = available
    .filter((model) => compareModelMatches(model, query))
    .slice(0, 9);
  const firstAvailable = matches[0] || null;
  els.compareModelSelect.value = state.compareQuery;
  els.compareModelSelect.setAttribute("aria-expanded", String(isOpen));
  els.compareModelOptions.hidden = !isOpen;
  els.compareModelOptions.innerHTML = matches.length
    ? matches.map(renderCompareOption).join("")
    : `<div class="empty compare-option-empty">${escapeHtml(tr("compareSearchEmpty"))}</div>`;
  if (els.compareAddButton) {
    els.compareAddButton.disabled = !firstAvailable;
    els.compareAddButton.dataset.compareAdd = firstAvailable ? modelRouteId(firstAvailable) : "";
  }
}

export function compareModelMatches(model, query) {
  if (!query) return true;
  return compareOptionLabel(model).toLowerCase().includes(query);
}

export function renderCompareOption(model) {
  const id = modelRouteId(model);
  return `
    <button class="compare-option-card" type="button" data-compare-add="${escapeHtml(id)}" role="option" aria-label="${escapeHtml(`${tr("compareAdd")} ${model.model}`)}">
      ${renderModelIcon(model)}
      <span>
        <strong>${escapeHtml(model.model)}</strong>
        <em>${escapeHtml(model.creator || tr("unknownCreator"))} · ${escapeHtml(rankLabel(model))} · ${escapeHtml(formatModelDisplayScore(model))}</em>
      </span>
      ${renderIcon("plus")}
    </button>
  `;
}

export function renderCompareSelectedModels(models) {
  if (!els.compareSelectedModels) return;
  if (models.length === 0) {
    els.compareSelectedModels.innerHTML = `<div class="empty">${escapeHtml(tr("compareEmpty"))}</div>`;
    return;
  }
  els.compareSelectedModels.innerHTML = models.map((model) => `
    <span class="compare-chip" style="--chip-color: ${providerColor(model)}">
      ${renderModelIcon(model)}
      <span>${escapeHtml(model.model)}</span>
      <button type="button" data-compare-remove="${escapeHtml(modelRouteId(model))}" aria-label="${escapeHtml(`${tr("compareRemove")} ${model.model}`)}">${renderIcon("x")}</button>
    </span>
  `).join("");
}

export function renderCompareModelCard(model) {
  return `
    <article class="compare-model-card" style="--card-color: ${providerColor(model)}">
      <div class="compare-model-head">
        ${renderModelIcon(model)}
        <div>
          <a href="${escapeHtml(modelHref(model, "compare", { compareIds: state.compareIds }))}">${escapeHtml(model.model)}</a>
          <span>${renderProviderTextLink(model.creator, "compare", { compareIds: state.compareIds })}</span>
        </div>
        <button type="button" data-compare-remove="${escapeHtml(modelRouteId(model))}" aria-label="${escapeHtml(`${tr("compareRemove")} ${model.model}`)}">${renderIcon("x")}</button>
      </div>
      <div class="compare-model-facts">
        <span>${renderIcon("trophy")}<b>${escapeHtml(formatModelDisplayScore(model))}</b><em>${escapeHtml(rankLabel(model))}</em></span>
        <span>${renderIcon("gauge")}<b>${escapeHtml(formatSpeed(model.medianOutputSpeed))}</b><em>${escapeHtml(tr("compareRows.speed"))}</em></span>
        <span>${renderIcon("database")}<b>${escapeHtml(formatTokens(model.contextWindowTokens))}</b><em>${escapeHtml(tr("compareRows.context"))}</em></span>
      </div>
    </article>
  `;
}

export function renderCompareTable(rows, models) {
  if (rows.length === 0) return `<div class="empty">${escapeHtml(tr("notAvailable"))}</div>`;
  return `
    <div class="table-wrap compare-table-wrap">
      <table class="compare-table">
        <thead>
          <tr>
            <th>${escapeHtml(tr("compareMetricColumn"))}</th>
            ${models.map((model) => `
              <th>
                <a class="compare-table-model" href="${escapeHtml(modelHref(model, "compare", { compareIds: state.compareIds }))}">
                  ${renderModelIcon(model)}
                  <span>${escapeHtml(model.model)}</span>
                </a>
              </th>
            `).join("")}
          </tr>
        </thead>
        <tbody>
          ${rows.map((row) => `
            <tr>
              <th scope="row">${renderCompareRowLabel(row)}</th>
              ${row.values.map((value) => `<td>${value}</td>`).join("")}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

export function renderCompareRowLabel(row) {
  const icon = row.iconName
    ? renderIcon(row.iconName)
    : `<span class="compare-metric-icon">${escapeHtml(row.iconText || initials(row.label))}</span>`;
  const label = `<span>${icon}${escapeHtml(row.label)}</span>`;
  return row.href ? `<a href="${escapeHtml(row.href)}">${label}</a>` : label;
}

export function compareCoreRows(models) {
  const presetRows = ["aa-intelligence", "aa-coding", "aa-agentic"].map((presetId) => ({
    label: presetLabel(presetId),
    iconName: presetId === "aa-coding" ? "code" : presetId === "aa-agentic" ? "network" : "brain",
    values: models.map((model) => {
      const ranked = rankForPreset(model, presetId);
      return compareValue(ranked ? formatNumber(ranked.score) : tr("notAvailable"), ranked ? `#${ranked.rank}` : "");
    }),
  }));
  return [
    {
      label: tr("compareRows.provider"),
      iconName: "network",
      values: models.map((model) => compareProviderCell(model)),
    },
    {
      label: tr("compareRows.score"),
      iconName: "trophy",
      values: models.map((model) => compareValue(formatModelDisplayScore(model), model.rank ? `#${model.rank}` : "")),
    },
    {
      label: tr("compareRows.source"),
      iconName: "code",
      values: models.map((model) => renderSourcePill(model)),
    },
    {
      label: tr("compareRows.releaseDate"),
      iconName: "calendar",
      values: models.map((model) => compareValue(formatDate(model.releaseDate))),
    },
    {
      label: tr("compareRows.speed"),
      iconName: "gauge",
      values: models.map((model) => compareValue(formatSpeed(model.medianOutputSpeed), compactValueRank(model, (row) => row.medianOutputSpeed, true))),
    },
    {
      label: tr("compareRows.context"),
      iconName: "database",
      values: models.map((model) => compareValue(formatTokens(model.contextWindowTokens), compactValueRank(model, (row) => row.contextWindowTokens, true))),
    },
    {
      label: tr("compareRows.inputModality"),
      iconName: "arrowDown",
      values: models.map((model) => compareModalityValue(model, "input")),
    },
    {
      label: tr("compareRows.outputModality"),
      iconName: "arrowUp",
      values: models.map((model) => compareModalityValue(model, "output")),
    },
    {
      label: tr("compareRows.inputPrice"),
      iconName: "arrowDown",
      values: models.map((model) => compareValue(formatMoney(model.pricing?.inputPerMillionTokensUsd), joinMeta(tr("table.perMillion"), compactValueRank(model, (row) => row.pricing?.inputPerMillionTokensUsd, false)))),
    },
    {
      label: tr("compareRows.outputPrice"),
      iconName: "arrowUp",
      values: models.map((model) => compareValue(formatMoney(model.pricing?.outputPerMillionTokensUsd), joinMeta(tr("table.perMillion"), compactValueRank(model, (row) => row.pricing?.outputPerMillionTokensUsd, false)))),
    },
    {
      label: tr("table.cache"),
      iconName: "database",
      values: models.map((model) => compareValue(formatMoney(model.pricing?.cacheHitPerMillionTokensUsd), joinMeta(tr("table.perMillion"), compactValueRank(model, (row) => row.pricing?.cacheHitPerMillionTokensUsd, false)))),
    },
    {
      label: tr("compareRows.runCost"),
      iconName: "dollar",
      values: models.map((model) => compareValue(formatMoney(modelCost(model)), compactValueRank(model, modelCost, false))),
    },
    {
      label: tr("compareRows.coverage"),
      iconName: "database",
      values: models.map((model) => compareValue(model.coverageLabel || model.coverage || tr("notAvailable"))),
    },
    ...presetRows,
  ];
}

export function compareBenchmarkRows(models) {
  return state.data.metrics
    .filter((metric) => models.some((model) => Number.isFinite(model.scores?.[metric.key])))
    .sort((a, b) => Number(b.defaultWeight || 0) - Number(a.defaultWeight || 0)
      || String(a.category || "").localeCompare(String(b.category || ""))
      || String(a.label || "").localeCompare(String(b.label || "")))
    .map((metric) => ({
      label: metric.label,
      href: benchmarkHref(metric.key),
      iconText: metric.icon || initials(metric.label),
      values: models.map((model) => {
        const value = model.scores?.[metric.key];
        const rank = metricRank(metric.key, model);
        return compareValue(formatMetricValue(value, metric.unit), rank ? `#${rank}` : "");
      }),
    }));
}

export function compareValue(value, meta = "") {
  return `
    <span class="compare-value">
      <strong>${escapeHtml(value || tr("notAvailable"))}</strong>
      ${meta ? `<em>${escapeHtml(meta)}</em>` : ""}
    </span>
  `;
}

export function compareModalityValue(model, kind) {
  const state = modalitySupportState(model, kind);
  return `
    <span class="compare-value compare-modality-value">
      ${renderModalitySupportGrid(model, kind)}
      <em>${escapeHtml(`${state.supportedCount}/${modalitySpecs.length} ${tr("detailRows.supported")}`)}</em>
    </span>
  `;
}

export function compareProviderCell(model) {
  const provider = model.creator || tr("unknownCreator");
  return `
    <a class="compare-provider-link" href="${escapeHtml(providerHref(provider, { page: "compare", compareIds: state.compareIds }))}">
      ${renderModelIcon(model)}
      <span>${escapeHtml(provider)}</span>
    </a>
  `;
}

export function compareOptionLabel(model) {
  return `${model.model} · ${model.creator || tr("unknownCreator")} · ${formatModelDisplayScore(model)}`;
}

export function addCompareModel(modelId) {
  const id = String(modelId || "").trim();
  if (!id || state.compareIds.includes(id)) return;
  state.compareQuery = "";
  state.comparePickerOpen = false;
  updateCompareSelection([...state.compareIds, id]);
}

export function updateCompareSelection(compareIds) {
  state.compareIds = normalizeCompareIds(compareIds);
  state.compareTouched = true;
  if (state.page === "compare") {
    history.replaceState(null, "", compareHref(state.compareIds, { forceModels: true }));
  }
  triggerRender();
  if (state.compareIds.length) {
    ensureModelsDetailLoaded(state.compareIds).then(() => triggerRender());
  }
}

export function normalizeCompareIds(compareIds) {
  const seen = new Set();
  return (compareIds || []).map((id) => String(id || "").trim()).filter((id) => {
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function findCompareModel(models, id) {
  return models.find((model) => modelRouteId(model) === id || model.slug === id || model.modelKey === id) || null;
}
