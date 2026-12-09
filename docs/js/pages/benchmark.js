/** AInsights frontend module: pages/benchmark.js */

import { tr } from "../i18n.js";
import { customWeightItemLabel, metricGroupCoverageCount, metricGroupId } from "../scoring.js";
import { els, state } from "../state.js";
import { benchmarkHref, clamp, escapeHtml, formatNumber, initials, modelHref, renderCompareEntry, renderModelIcon, renderProviderTextLink } from "../utils.js";

export function renderBenchmarkPage() {
  const metrics = rankedBenchmarkMetrics();
  const selected = findBenchmarkMetric(metrics);
  if (!selected) {
    els.benchmarkDetail.innerHTML = `<section class="detail-empty">${escapeHtml(tr("notAvailable"))}</section>`;
    return;
  }
  state.benchmarkId = selected.key;
  const rows = benchmarkRankingRows(selected);
  document.title = `${selected.label} · ${tr("benchmarkPageTitle")} · ${tr("pageTitle")}`;
  els.benchmarkDetail.innerHTML = `
    <section class="detail-section benchmark-page-hero">
      <div class="detail-section-head">
        <h2>${escapeHtml(tr("benchmarkPageTitle"))}</h2>
        <p>${escapeHtml(tr("benchmarkPageSubtitle"))}</p>
      </div>
      <div class="benchmark-page-grid">
        <section class="benchmark-picker" aria-labelledby="benchmarkPickerTitle">
          <h3 id="benchmarkPickerTitle">${escapeHtml(tr("benchmarkPickerTitle"))}</h3>
          ${renderBenchmarkSearch("benchmarkSearch", "benchmarkSearchLabel", "benchmarkSearchPlaceholder", "benchmarkPickerList")}
          <p class="benchmark-search-count" id="benchmarkSearchCount" role="status"></p>
          <div class="benchmark-picker-list" id="benchmarkPickerList"></div>
        </section>
        <section class="benchmark-ranking-panel">
          <div class="detail-section-head">
            <h2>${escapeHtml(tr("benchmarkRankingTitle", { label: selected.label }))}</h2>
            <p>${escapeHtml(tr("benchmarkRankingSubtitle", { count: rows.length, category: benchmarkRoleLabel(selected) }))}</p>
          </div>
          ${benchmarkPolicySummary(selected)}
          ${renderBenchmarkSearch("modelSearch", "benchmarkModelSearchLabel", "benchmarkModelSearchPlaceholder", "benchmarkRankingList")}
          <p class="benchmark-search-count" id="modelSearchCount" role="status"></p>
          <div class="benchmark-ranking-list" id="benchmarkRankingList"></div>
        </section>
      </div>
    </section>
  `;
  const maxValue = selected.unit === "%" ? 100 : Math.max(...rows.map((row) => row.value), 1);
  const updateResults = (kind) => {
    const params = new URLSearchParams(location.search);
    if (!kind || kind === "benchmarkSearch") {
      const visible = metrics.filter((metric) => benchmarkMatchesSearch(params.get("benchmarkSearch"), [
        metric.label, metric.key, metric.category, metric.aindexRole, benchmarkRoleLabel(metric), benchmarkOriginLabel(metric),
      ]));
      document.getElementById("benchmarkPickerList").innerHTML = visible.length
        ? visible.map((metric) => renderBenchmarkPickerItem(metric, selected)).join("")
        : `<div class="empty">${escapeHtml(tr("benchmarkSearchEmpty"))}</div>`;
      document.getElementById("benchmarkSearchCount").textContent = tr("benchmarkSearchCount", { shown: visible.length, total: metrics.length });
    }
    if (!kind || kind === "modelSearch") {
      const visible = rows.filter((row) => benchmarkMatchesSearch(params.get("modelSearch"), [row.model.model, row.model.creator, row.model.slug]));
      document.getElementById("benchmarkRankingList").innerHTML = visible.length
        ? visible.map((row) => renderBenchmarkRankingRow(row, selected, maxValue)).join("")
        : `<div class="empty">${escapeHtml(tr("benchmarkSearchEmpty"))}</div>`;
      document.getElementById("modelSearchCount").textContent = tr("benchmarkModelSearchCount", { shown: visible.length, total: rows.length });
      els.benchmarkDetail.querySelectorAll("[data-benchmark-key]").forEach((link) => {
        link.href = benchmarkHref(link.dataset.benchmarkKey);
      });
    }
  };
  els.benchmarkDetail.querySelectorAll(".benchmark-search input").forEach((input) => {
    const button = input.parentElement.querySelector("button");
    const update = () => {
      const url = new URL(location.href);
      if (input.value) url.searchParams.set(input.id, input.value);
      else url.searchParams.delete(input.id);
      history.replaceState(null, "", url);
      button.disabled = !input.value;
      updateResults(input.id);
    };
    input.addEventListener("input", update);
    button.addEventListener("click", () => { input.value = ""; update(); input.focus(); });
  });
  updateResults();
}

export function benchmarkMatchesSearch(query, fields) {
  const terms = String(query || "").normalize("NFKC").toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const text = fields.filter(Boolean).join(" ").normalize("NFKC").toLocaleLowerCase();
  return terms.every((term) => text.includes(term));
}

export function renderBenchmarkSearch(id, label, placeholder, controls) {
  const value = new URLSearchParams(location.search).get(id) || "";
  return `<div class="benchmark-search">
    <label for="${id}">${escapeHtml(tr(label))}</label>
    <div class="benchmark-search-field">
      <input id="${id}" type="search" value="${escapeHtml(value)}" placeholder="${escapeHtml(tr(placeholder))}" aria-controls="${controls}" autocomplete="off">
      <button type="button" ${value ? "" : "disabled"} aria-label="${escapeHtml(tr("benchmarkSearchClear"))}">${escapeHtml(tr("benchmarkSearchClear"))}</button>
    </div>
  </div>`;
}

export function benchmarkOriginLabel(metric) {
  return metric.source === "benchmark" ? tr("benchmarkPublicSource") : "Artificial Analysis";
}

export function benchmarkRoleLabel(metric) {
  const key = {
    core: "benchmarkCore",
    extension: "benchmarkExtension",
    excluded: "benchmarkExcluded",
    "custom-only": "benchmarkCustomOnly",
  }[metric?.aindexRole] || "benchmarkCustomOnly";
  return tr(key);
}

export function benchmarkPolicySummary(metric) {
  const zh = state.language === "zh-CN";
  const boards = (metric.aindexBoards || [])
    .map((boardId) => customWeightItemLabel(boardId, "board"))
    .join(" · ");
  const controller = metric.benchmarkController || tr("notAvailable");
  const operator = metric.resultOperator || tr("notAvailable");
  const protocol = metric.resultProtocol || tr("notAvailable");
  const version = metric.versionPin || tr("notAvailable");
  const reason = metric.scoringReason || "";
  return `
    <details class="source-note benchmark-policy-note">
      <summary>${escapeHtml(tr("benchmarkPolicyDetails"))} · ${escapeHtml(benchmarkOriginLabel(metric))}</summary>
      <p>${escapeHtml(zh ? `板块：${boards || "—"}` : `Boards: ${boards || "—"}`)}</p>
      <p>${escapeHtml(zh ? `测试维护方：${controller}` : `Benchmark controller: ${controller}`)}</p>
      <p>${escapeHtml(zh ? `结果执行方 / 协议：${operator} / ${protocol}` : `Result operator / protocol: ${operator} / ${protocol}`)}</p>
      <p>${escapeHtml(zh ? `版本约束：${version}` : `Version pin: ${version}`)}</p>
      ${reason ? `<p>${escapeHtml(reason)}</p>` : ""}
    </details>
  `;
}

export function rankedBenchmarkMetrics() {
  return (state.data.metrics || []).map((metric) => ({
    ...metric,
    coverage: metricGroupCoverageCount([metric]),
  })).filter((metric) => metric.coverage > 0)
    .sort((a, b) => (
      ({ core: 0, extension: 1, excluded: 2, "custom-only": 3 }[a.aindexRole] ?? 4)
      - ({ core: 0, extension: 1, excluded: 2, "custom-only": 3 }[b.aindexRole] ?? 4)
      || b.coverage - a.coverage
      || a.label.localeCompare(b.label)
    ));
}

export function findBenchmarkMetric(metrics) {
  const routeId = state.benchmarkId || new URLSearchParams(location.search).get("id") || "";
  return metrics.find((metric) => metric.key === routeId)
    || metrics.find((metric) => metricGroupId(metric) === routeId)
    || metrics[0]
    || null;
}

export function renderBenchmarkPickerItem(metric, selected) {
  const active = metric.key === selected.key;
  const kind = benchmarkRoleLabel(metric);
  return `
    <a class="benchmark-picker-item${active ? " is-active" : ""}" ${active ? 'aria-current="true"' : ""} data-benchmark-key="${escapeHtml(metric.key)}" href="${escapeHtml(benchmarkHref(metric.key))}">
      <span>${escapeHtml(metric.icon || initials(metric.label))}</span>
      <strong>${escapeHtml(metric.label)}</strong>
      <em>${escapeHtml(benchmarkOriginLabel(metric))} · ${escapeHtml(tr("metricCoverage", { count: metric.coverage }))} · ${escapeHtml(kind)}</em>
    </a>
  `;
}

export function benchmarkRankingRows(metric) {
  const rows = (state.data.models || [])
    .map((model) => {
      const value = model.scores?.[metric.key];
      if (!Number.isFinite(value)) return null;
      const sourceRow = (model.externalBenchmarks || []).find((row) => row.metricKey === metric.key);
      return {
        model,
        value,
        sourceLabel: sourceRow?.sourceLabel || (metric.source === "benchmark" ? tr("source") : "Artificial Analysis"),
        sourceUrl: sourceRow?.sourceUrl || "",
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.value - a.value || a.model.model.localeCompare(b.model.model));
  let previousValue = null;
  let currentRank = 0;
  return rows.map((row, index) => {
    if (previousValue === null || row.value !== previousValue) {
      currentRank = index + 1;
      previousValue = row.value;
    }
    return { ...row, rank: currentRank };
  });
}

export function renderBenchmarkRankingRow(row, metric, maxValue) {
  const valueWidth = clamp((row.value / maxValue) * 100, 0, 100);
  const value = `${formatNumber(row.value)}${metric.unit === "%" ? "%" : ` ${metric.unit || ""}`}`.trim();
  const source = row.sourceUrl
    ? `<a href="${escapeHtml(row.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(row.sourceLabel)}</a>`
    : escapeHtml(row.sourceLabel);
  return `
    <article class="benchmark-ranking-row" data-card-href="${escapeHtml(modelHref(row.model, "benchmarks", { benchmarkId: metric.key }))}" role="link" tabindex="0" aria-label="${escapeHtml(`${tr("modelDetails")} ${row.model.model}`)}" style="--value: ${valueWidth}%">
      <span class="rank-number">#${escapeHtml(row.rank)}</span>
      ${renderModelIcon(row.model)}
      <span class="benchmark-ranking-model">
        <a href="${escapeHtml(modelHref(row.model, "benchmarks", { benchmarkId: metric.key }))}">
          <strong>${escapeHtml(row.model.model)}</strong>
        </a>
        <em>${renderProviderTextLink(row.model.creator, "benchmarks", { benchmarkId: metric.key })} · ${source}</em>
      </span>
      <span class="benchmark-ranking-track"><span></span></span>
      <b>${escapeHtml(value)}</b>
      ${renderCompareEntry(row.model, "benchmarks")}
    </article>
  `;
}
