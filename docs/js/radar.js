/** AInsights frontend module: radar.js */

import { tr } from "./i18n.js";
import { modelForRankingGrain, rankFromRows } from "./scoring.js";
import { state } from "./state.js";
import { clamp, escapeHtml, formatNumber, formatSvgNumber, providerColor, rankLabel, scatterLabelText } from "./utils.js";

export function renderRadarChart(models, options = {}) {
  const visionOptions = radarVisionOptions(models.filter(Boolean));
  const vision = visionOptions.find((item) => item.id === state.radarVisionBenchmark) || visionOptions[0];
  const axes = radarAxes();
  if (vision.id !== "aa") {
    axes[5] = { ...axes[5], metricKey: null, visionBenchmark: vision.id, visionLabel: vision.label,
      visionComparisonGroup: radarVisionComparisonGroup(models.filter(Boolean), vision.id) };
  }
  const visionControls = `<div class="vision-controls">
    <label for="radarVisionBenchmark">${escapeHtml(tr("visionSelector"))}</label>
    <select id="radarVisionBenchmark" data-vision-benchmark>${visionOptions.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === vision.id ? "selected" : ""}>${escapeHtml(item.label)} · ${item.count}/${models.filter(Boolean).length}</option>`).join("")}</select>
    <p>${escapeHtml(tr("visionEvidenceHint"))}</p>
  </div>${renderVisionAvailability(models.filter(Boolean), vision.id)}`;
  const evidence = renderVisionEvidence(models.filter(Boolean));
  const visibleModels = models
    .filter(Boolean)
    .filter((model) => radarHasData(model, axes));
  if (visibleModels.length === 0) return `${visionControls}<div class="empty">${escapeHtml(tr("radarNoData"))}</div>${evidence}`;

  const detailModel = options.mode === "detail" ? visibleModels[0] : null;
  const layout = radarChartLayout(options.mode, visibleModels.length);
  const { center, radius, labelRadius } = layout;
  const rings = [20, 40, 60, 80, 100];
  const averageValues = axes.map((axis) => radarAxisAverage(axis));
  const showAverage = Boolean(options.average && options.mode !== "compare")
    && averageValues.every(Number.isFinite);
  const averagePoints = showAverage ? radarPolygonPoints(averageValues, center, radius) : "";
  const series = visibleModels.slice(0, 8).map((model, index) => ({
    model,
    color: providerColor(model, index),
    values: axes.map((axis) => radarAxisValue(model, axis)),
  }));

  return `
    ${visionControls}
    <div class="radar-card ${options.mode === "compare" ? "compare-radar-card" : ""}">
      <div class="radar-legend">
        ${series.map((item) => `
          <span><i style="--legend-color: ${escapeHtml(item.color)}"></i>${escapeHtml(item.model.model)}</span>
        `).join("")}
        ${showAverage ? `<span><i class="average-key"></i>${escapeHtml(axes[5].visionComparisonGroup ? tr("radarCohortAverage", { count: radarVisionCohortValues(axes[5]).length }) : tr("radarAverage"))}</span>` : ""}
      </div>
      <div class="radar-plot-wrap">
        <svg class="radar-plot" viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-label="${escapeHtml(tr("compareRadarTitle"))}">
          <g class="radar-grid">
            ${rings.map((ring) => `<polygon points="${escapeHtml(radarPolygonPoints(axes.map(() => ring), center, radius))}"></polygon>`).join("")}
            ${axes.map((axis, index) => {
              const end = radarPoint(index, 100, axes.length, center, radius);
              return `<line x1="${center.x}" y1="${center.y}" x2="${formatSvgNumber(end.x)}" y2="${formatSvgNumber(end.y)}"></line>`;
            }).join("")}
          </g>
          ${showAverage && averagePoints ? `<polygon class="radar-area radar-average-area" points="${escapeHtml(averagePoints)}"></polygon>` : ""}
          ${series.map((item, index) => `
            ${item.values.every(Number.isFinite) ? `<polygon class="radar-area radar-series-area" style="--series-color: ${escapeHtml(item.color)}; --series-index: ${index}" points="${escapeHtml(radarPolygonPoints(item.values, center, radius))}"></polygon>` : ""}
            <path class="radar-series-line" style="--series-color: ${escapeHtml(item.color)}" d="${radarLinePath(item.values, center, radius)}"></path>
            ${item.values.map((value, axisIndex) => {
              if (!Number.isFinite(value)) return "";
              const point = radarPoint(axisIndex, value, axes.length, center, radius);
              return `<circle class="radar-point" style="--series-color: ${escapeHtml(item.color)}" cx="${formatSvgNumber(point.x)}" cy="${formatSvgNumber(point.y)}" r="3.8"></circle>`;
            }).join("")}
          `).join("")}
          ${showAverage ? `<path class="radar-average-line" d="${radarLinePath(averageValues, center, radius)}"></path>` : ""}
          <g class="radar-labels">
            ${axes.map((axis, index) => renderRadarAxisLabel(axis, index, axes.length, layout, detailModel, series, options.mode)).join("")}
          </g>
        </svg>
      </div>
      <div class="radar-foot">
        <span>${escapeHtml(tr("radarDataSource"))}</span>
        <b>${escapeHtml(tr("radarSourceText"))}</b>
      </div>
    </div>
    ${evidence}
  `;
}

export function radarVisionOptions(models) {
  const options = [{ id: "aa", label: tr("visionAA"), count: models.filter((model) => Number.isFinite(model.scores?.["MMMU-Pro"])).length }];
  const ids = new Map();
  for (const model of models) {
    for (const row of model.visionBenchmarks || []) {
      if (row.exactConfiguration && Number.isFinite(row.value)) ids.set(row.benchmarkId, row.label);
    }
  }
  for (const [id, label] of ids) options.push({
    id, label: `${label} · ${tr("visionOfficial")}`,
    count: models.filter((model) => (model.visionBenchmarks || []).some((row) => row.benchmarkId === id && row.exactConfiguration && Number.isFinite(row.value))).length,
  });
  return options.sort((a, b) => b.count - a.count || (a.id === "aa" ? -1 : b.id === "aa" ? 1 : 0));
}

export function modelVisionResults(model) {
  const results = [];
  if (Number.isFinite(model.scores?.["MMMU-Pro"])) {
    results.push({ id: "aa", label: tr("visionAA"), value: model.scores["MMMU-Pro"] });
  }
  for (const row of model.visionBenchmarks || []) {
    if (!row.exactConfiguration || !Number.isFinite(row.value) || results.some((item) => item.id === row.benchmarkId)) continue;
    results.push({ id: row.benchmarkId, label: `${row.label} · ${tr("visionOfficial")}`, value: row.value });
  }
  return results;
}

export function renderVisionAvailability(models, selectedId) {
  const missing = models.map((model) => ({ model, results: modelVisionResults(model) }))
    .filter(({ results }) => !results.some((row) => row.id === selectedId));
  if (!missing.length) return "";
  return `<ul class="vision-availability">${missing.map(({ model, results }) => `<li>
    <strong>${escapeHtml(model.model)}</strong>
    <p>${escapeHtml(tr("visionMissingSelected"))}</p>
    ${results.length ? `<div class="vision-alternatives">${results.map((row) => `<button type="button" data-vision-select="${escapeHtml(row.id)}">${escapeHtml(tr("visionShowResult", { test: row.label, score: formatNumber(row.value) }))}</button>`).join("")}</div>`
      : `<p>${escapeHtml(tr(model.visionBenchmarks?.length ? "visionReferenceOnly" : model.inputModalities?.includes("Image") ? "visionNoEvidence" : "visionNoImage"))}</p>`}
  </li>`).join("")}</ul>`;
}

export function renderVisionEvidence(models) {
  return `<details class="vision-evidence" ${models.some((model) => !Number.isFinite(model.scores?.["MMMU-Pro"])) ? "open" : ""}>
    <summary>${escapeHtml(tr("visionEvidenceTitle"))}</summary>
    ${models.map((model) => {
      const rows = model.visionBenchmarks || [];
      const aa = Number.isFinite(model.scores?.["MMMU-Pro"]);
      return `<section><h4>${escapeHtml(model.model)}</h4>
        ${aa ? `<p class="vision-evidence-aa">${escapeHtml(tr("visionAA"))} <b>${formatNumber(model.scores["MMMU-Pro"])}%</b> · <a href="${escapeHtml(model.modelUrl || "https://artificialanalysis.ai/evaluations/mmmu-pro")}" target="_blank" rel="noreferrer">Artificial Analysis</a></p>` : ""}
        ${rows.length ? `<ul>${rows.map((row) => `<li>
          <div><strong>${escapeHtml(row.label)} · ${formatNumber(row.value)}%</strong><span class="vision-scope ${row.exactConfiguration ? "is-exact" : ""}">${escapeHtml(tr(row.exactConfiguration ? "visionExact" : "visionReference"))}</span></div>
          <p>${escapeHtml(row.configuration)}</p>
          <a href="${escapeHtml(row.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(row.sourceLabel)}</a>
        </li>`).join("")}</ul>` : aa ? "" : `<p>${escapeHtml(tr(model.inputModalities?.includes("Image") ? "visionNoEvidence" : "visionNoImage"))}</p>`}
      </section>`;
    }).join("")}
  </details>`;
}

export function radarChartLayout(mode, seriesCount = 1) {
  const isCompare = mode === "compare";
  const scoreRows = Math.min(Math.max(seriesCount, 1), 8);
  const width = isCompare ? 980 : 920;
  const height = isCompare ? Math.max(720, 600 + scoreRows * 22) : 690;
  return {
    width,
    height,
    center: { x: width / 2, y: isCompare ? Math.round(height * 0.46) : 322 },
    radius: isCompare ? 158 : 162,
    labelRadius: isCompare ? 286 : 278,
  };
}

export function renderRadarAxisLabel(axis, index, count, layout, detailModel, series, mode) {
  const { center, labelRadius } = layout;
  const point = radarPoint(index, 100, count, center, labelRadius);
  const box = radarAxisLabelBox(point, layout, mode, series.length);
  const value = detailModel ? radarAxisValue(detailModel, axis) : null;
  const coverage = detailModel ? radarAxisCoverage(detailModel, axis) : null;
  const rank = detailModel ? radarAxisRank(axis, detailModel) : null;
  const average = radarAxisAverage(axis);
  const rankLabel = rank ? `#${rank.rank}` : "";
  const content = mode === "compare"
    ? renderRadarCompareAxisLabel(axis, series)
    : renderRadarDetailAxisLabel(axis, value, average, rankLabel, coverage);
  return `
    <foreignObject x="${formatSvgNumber(box.x)}" y="${formatSvgNumber(box.y)}" width="${formatSvgNumber(box.width)}" height="${formatSvgNumber(box.height)}">
      <div xmlns="http://www.w3.org/1999/xhtml" class="radar-axis-label ${box.anchorClass}">
        ${content}
      </div>
    </foreignObject>
  `;
}

export function radarAxisLabelBox(point, layout, mode, seriesCount) {
  const isCompare = mode === "compare";
  const width = isCompare ? 244 : 236;
  const height = isCompare ? Math.min(196, 50 + Math.min(Math.max(seriesCount, 1), 8) * 20) : 82;
  const side = point.x < layout.center.x - 32 ? "left" : point.x > layout.center.x + 32 ? "right" : "center";
  let x = point.x - width / 2;
  let y = point.y - height / 2;
  if (side === "left") x = point.x - width - 10;
  if (side === "right") x = point.x + 10;
  if (point.y < layout.center.y - layout.labelRadius * 0.62) y = point.y - height - 4;
  if (point.y > layout.center.y + layout.labelRadius * 0.62) y = point.y + 4;
  return {
    x: clamp(x, 8, layout.width - width - 8),
    y: clamp(y, 8, layout.height - height - 8),
    width,
    height,
    anchorClass: side === "left" ? "is-left" : side === "right" ? "is-right" : "is-center",
  };
}

export function renderRadarDetailAxisLabel(axis, value, average, rankLabel, coverage) {
  const coverageLabel = radarCoverageLabel(coverage);
  const cohortLabel = axis.visionBenchmark && Number.isFinite(average)
    ? ` · ${tr("visionCohortMean", { score: formatNumber(average), count: radarVisionCohortValues(axis).length })}` : "";
  return `
    <strong><b>${escapeHtml(formatNumber(value))}</b> ${escapeHtml(axis.label)}</strong>
    <em>${axis.visionBenchmark ? escapeHtml(axis.visionLabel + cohortLabel) : `${escapeHtml(tr("radarMeanLabel"))} ${escapeHtml(formatNumber(average))}${rankLabel ? ` · ${escapeHtml(rankLabel)}` : ""}${coverageLabel ? ` · ${escapeHtml(coverageLabel)}` : ""}`}</em>
  `;
}

export function renderRadarCompareAxisLabel(axis, series) {
  const rows = series
    .map((item) => ({
      model: item.model,
      color: item.color,
      value: radarAxisValue(item.model, axis),
      coverage: radarAxisCoverage(item.model, axis),
    }))
    .sort((a, b) => {
      const aFinite = Number.isFinite(a.value);
      const bFinite = Number.isFinite(b.value);
      if (aFinite !== bFinite) return bFinite - aFinite;
      return (b.value - a.value) || a.model.model.localeCompare(b.model.model);
    });
  return `
    <strong>${escapeHtml(axis.label)}</strong>
    <span class="radar-axis-score-list">
      ${rows.map((row) => `
        <span class="radar-axis-score" style="--score-color: ${escapeHtml(row.color)}">
          <i></i>
          <b>${escapeHtml(formatNumber(row.value))}</b>
          <span>${escapeHtml(scatterLabelText(row.model.model))}${radarCoverageLabel(row.coverage) ? ` · ${escapeHtml(radarCoverageLabel(row.coverage))}` : ""}</span>
        </span>
      `).join("")}
    </span>
  `;
}

export function radarAxes() {
  return [
    {
      id: "coding",
      boardId: "coding",
      label: tr("radarAxes.coding"),
      note: tr("radarAxisNotes.coding"),
    },
    {
      id: "agentic-tool-work",
      boardId: "agentic-tool-work",
      label: tr("radarAxes.agenticToolWork"),
      note: tr("radarAxisNotes.agenticToolWork"),
    },
    {
      id: "hard-reasoning",
      boardId: "hard-reasoning",
      label: tr("radarAxes.hardReasoning"),
      note: tr("radarAxisNotes.hardReasoning"),
    },
    {
      id: "knowledge-science",
      boardId: "knowledge-science",
      label: tr("radarAxes.knowledgeScience"),
      note: tr("radarAxisNotes.knowledgeScience"),
    },
    {
      id: "instruction-context",
      boardId: "instruction-context",
      label: tr("radarAxes.instructionContext"),
      note: tr("radarAxisNotes.instructionContext"),
    },
    {
      id: "visual-understanding",
      metricKey: "MMMU-Pro",
      label: tr("radarAxes.visualUnderstanding"),
      note: tr("radarAxisNotes.visualUnderstanding"),
    },
  ];
}

export function renderRadarBasisNotes() {
  const axes = radarAxes();
  return `
    <div class="radar-basis">
      <div class="radar-basis-head">
        <strong>${escapeHtml(tr("radarBasisTitle"))}</strong>
        <span>${escapeHtml(tr("radarBasisSubtitle"))}</span>
      </div>
      <div class="radar-basis-grid">
        ${axes.map((axis) => `
          <article>
            <strong>${escapeHtml(axis.label)}</strong>
            <span>${escapeHtml(axis.note)}</span>
          </article>
        `).join("")}
      </div>
    </div>
  `;
}

export function radarBoardProfile(model, boardId) {
  const board = model?.rankingProfile?.boards?.[boardId];
  return board && typeof board === "object" ? board : null;
}

export function radarAxisValue(model, axis) {
  const rawValue = axis.visionBenchmark
    ? (model?.visionBenchmarks || []).find((row) => row.benchmarkId === axis.visionBenchmark && row.exactConfiguration)?.value
    : axis.metricKey
    ? model?.scores?.[axis.metricKey]
    : radarBoardProfile(model, axis.boardId)?.score;
  if (rawValue === null || rawValue === undefined || rawValue === "") return null;
  const value = Number(rawValue);
  return Number.isFinite(value) ? clamp(value, 0, 100) : null;
}

export function radarAxisCoverage(model, axis) {
  if (!axis.boardId) return null;
  const board = radarBoardProfile(model, axis.boardId);
  const coreAvailable = Number(board?.coreTests);
  const coreTotal = Number(board?.coreItemPoolSize);
  const extensionAvailable = Number(board?.extensionTests);
  const extensionTotal = Number(board?.extensionItemPoolSize);
  if (!Number.isFinite(coreAvailable) || !Number.isFinite(extensionAvailable)) return null;
  const available = coreAvailable + extensionAvailable;
  const total = Number.isFinite(coreTotal) && Number.isFinite(extensionTotal)
    ? coreTotal + extensionTotal
    : null;
  return {
    available,
    total,
    coreAvailable,
    coreTotal: Number.isFinite(coreTotal) ? coreTotal : null,
    extensionAvailable,
    extensionTotal: Number.isFinite(extensionTotal) ? extensionTotal : null,
  };
}

export function radarCoverageLabel(coverage) {
  if (!coverage || !Number.isFinite(coverage.available)) return "";
  if (
    Number.isFinite(coverage.coreTotal)
    && Number.isFinite(coverage.extensionAvailable)
    && Number.isFinite(coverage.extensionTotal)
    && coverage.extensionTotal > 0
  ) return tr("radarDualCoverage", coverage);
  if (!Number.isFinite(coverage.total)) return tr("radarTestCount", coverage);
  return tr("radarCoverage", coverage);
}

export function radarHasData(model, axes = radarAxes()) {
  return axes.some((axis) => Number.isFinite(radarAxisValue(model, axis)));
}

export function radarProfilePopulation(axes = radarAxes()) {
  return (state.data?.models || [])
    .map((model) => modelForRankingGrain(
      model,
      state.dedupe ? "variant-group" : "exact-config",
    ))
    .filter((model) => model?.rankingProfile && radarHasData(model, axes));
}

export function radarVisionComparisonGroup(models, benchmarkId) {
  const rows = models.map((model) => (model.visionBenchmarks || [])
    .find((row) => row.benchmarkId === benchmarkId && row.exactConfiguration && Number.isFinite(row.value)))
    .filter(Boolean);
  if (!rows.length || rows.some((row) => !row.comparisonGroup)) return null;
  const groups = new Set(rows.map((row) => row.comparisonGroup));
  return groups.size === 1 ? rows[0].comparisonGroup : null;
}

export function radarVisionCohortValues(axis) {
  if (!axis.visionBenchmark || !axis.visionComparisonGroup) return [];
  const values = new Map();
  for (const model of state.data?.models || []) {
    const row = (model.visionBenchmarks || []).find((item) => item.benchmarkId === axis.visionBenchmark
      && item.comparisonGroup === axis.visionComparisonGroup && item.exactConfiguration && Number.isFinite(item.value));
    if (row) values.set(model.slug || model.modelKey || model.model, row.value);
  }
  return [...values.values()];
}

export function radarAxisAverage(axis) {
  if (axis.visionBenchmark) {
    const values = radarVisionCohortValues(axis);
    return values.length >= 2 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  }
  const axes = radarAxes();
  const values = radarProfilePopulation(axes)
    .map((model) => radarAxisValue(model, axis))
    .filter(Number.isFinite);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function radarAxisRank(axis, model) {
  if (axis.visionBenchmark) return null;
  const target = radarAxisValue(model, axis);
  if (!Number.isFinite(target)) return null;
  const rows = radarProfilePopulation(radarAxes())
    .map((candidate) => ({ candidate, value: radarAxisValue(candidate, axis) }))
    .filter((row) => Number.isFinite(row.value))
    .sort((a, b) => b.value - a.value || a.candidate.model.localeCompare(b.candidate.model));
  return rankFromRows(rows, model);
}

// Draw only observed neighboring axes, leaving gaps for unavailable scores.

export function radarLinePath(values, center, radius) {
  return values.map((value, index) => {
    const next = (index + 1) % values.length;
    if (!Number.isFinite(value) || !Number.isFinite(values[next])) return "";
    const a = radarPoint(index, value, values.length, center, radius);
    const b = radarPoint(next, values[next], values.length, center, radius);
    return `M${formatSvgNumber(a.x)},${formatSvgNumber(a.y)} L${formatSvgNumber(b.x)},${formatSvgNumber(b.y)}`;
  }).join(" ");
}

export function radarPolygonPoints(values, center, radius) {
  if (!Array.isArray(values) || values.length === 0 || values.some((value) => !Number.isFinite(value))) return "";
  return values.map((value, index) => {
    const point = radarPoint(index, value, values.length, center, radius);
    return `${formatSvgNumber(point.x)},${formatSvgNumber(point.y)}`;
  }).join(" ");
}

export function radarPoint(index, value, count, center, radius) {
  const normalized = clamp(Number(value) || 0, 0, 100) / 100;
  const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
  return {
    x: center.x + Math.cos(angle) * radius * normalized,
    y: center.y + Math.sin(angle) * radius * normalized,
  };
}
