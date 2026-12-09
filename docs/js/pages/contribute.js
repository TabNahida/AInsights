/** AInsights frontend module: pages/contribute.js */

import { tr } from "../i18n.js";
import { contributionModes, els, state } from "../state.js";
import { escapeHtml, metricDefinition, slugPart } from "../utils.js";

export function bindContributionEvents() {
  if (!els.contributeView) return;
  els.contributeView.addEventListener("input", updateContributionPreview);
  els.contributeView.addEventListener("change", updateContributionPreview);
  els.contributeView.addEventListener("click", async (event) => {
    const modeButton = event.target.closest("[data-contribution-mode]");
    if (modeButton) {
      state.contributionMode = modeButton.dataset.contributionMode;
      renderContributionModeButtons();
      renderContributionFormMode();
      updateContributionPreview();
      return;
    }
    if (event.target.closest("#contributionCopyButton")) {
      event.preventDefault();
      await copyContributionPayload();
    }
  });
}

export function renderContributePage() {
  document.title = `${tr("contributePageTitle")} · ${tr("pageTitle")}`;
  renderContributionModeButtons();
  renderContributionBenchmarkOptions();
  renderContributionModelList();
  renderContributionFormMode();
  updateContributionPreview();
}

export function renderContributionModeButtons() {
  if (!els.contributionModeButtons) return;
  els.contributionModeButtons.innerHTML = "";
  for (const mode of contributionModes) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.contributionMode = mode;
    button.textContent = contributionModeLabel(mode);
    button.setAttribute("aria-pressed", String(state.contributionMode === mode));
    els.contributionModeButtons.append(button);
  }
}

export function contributionModeLabel(mode) {
  if (mode === "model") return tr("contributeModeModel");
  if (mode === "benchmark") return tr("contributeModeBenchmark");
  return tr("contributeModeScore");
}

export function renderContributionFormMode() {
  if (!els.contributeView) return;
  els.contributeView.querySelectorAll("[data-contribution-section]").forEach((element) => {
    const modes = String(element.dataset.contributionSection || "").split(/\s+/).filter(Boolean);
    element.hidden = !modes.includes(state.contributionMode);
  });
}

export function renderContributionBenchmarkOptions() {
  if (!els.contributionBenchmark) return;
  const current = els.contributionBenchmark.value;
  const options = [`<option value="">${escapeHtml(tr("contributeSelectBenchmark"))}</option>`]
    .concat((state.data.metrics || []).map((metric) => (
      `<option value="${escapeHtml(metric.key)}">${escapeHtml(metric.label)}</option>`
    )));
  els.contributionBenchmark.innerHTML = options.join("");
  if (current) els.contributionBenchmark.value = current;
}

export function renderContributionModelList() {
  if (!els.contributionModelList) return;
  els.contributionModelList.innerHTML = (state.data.models || [])
    .map((model) => `<option value="${escapeHtml(model.model)}"></option>`)
    .join("");
}

export function contributionPayload() {
  const modelName = els.contributionModelName?.value.trim() || "";
  const creator = els.contributionCreator?.value.trim() || "";
  const sourceUrl = els.contributionSourceUrl?.value.trim() || "";
  const benchmarkKey = els.contributionBenchmark?.value || "";
  const metric = metricDefinition(benchmarkKey);
  const sourceLabel = els.contributionSourceLabel?.value.trim()
    || defaultContributionSourceLabel(modelName, creator);
  if (state.contributionMode === "benchmark") {
    const benchmarkName = els.contributionBenchmarkName?.value.trim() || "";
    const benchmarkId = els.contributionBenchmarkId?.value.trim() || slugPart(benchmarkName);
    return {
      version: 1,
      type: "benchmark",
      repository: "TabNahida/AInsights",
      benchmark: {
        id: benchmarkId,
        label: benchmarkName,
        category: els.contributionBenchmarkCategory?.value.trim() || "",
        unit: els.contributionBenchmarkUnit?.value.trim() || "%",
        icon: els.contributionBenchmarkIcon?.value.trim() || "",
      },
      source: {
        label: sourceLabel || [benchmarkName, "benchmark source"].filter(Boolean).join(" "),
        url: sourceUrl,
        category: "Benchmark methodology",
        note: els.contributionNotes?.value.trim() || "",
      },
      filesToReview: [
        "benchmarks/collect_benchmark_scores.py",
        "data/benchmarks/benchmark_scores.json",
        "scripts/build_docs_site.py",
      ],
    };
  }
  const payload = {
    version: 1,
    type: state.contributionMode === "model" ? "model" : "model-benchmark-data",
    repository: "TabNahida/AInsights",
    model: {
      name: modelName,
      creator,
      releaseDate: els.contributionReleaseDate?.value || "",
      modelUrl: els.contributionModelUrl?.value.trim() || "",
      openSourceCategorization: els.contributionOpenSource?.value || "",
    },
    source: {
      label: sourceLabel,
      url: sourceUrl,
      category: state.contributionMode === "model" ? "Official model card" : "Official release",
      note: els.contributionNotes?.value.trim() || "",
    },
    filesToReview: state.contributionMode === "model"
      ? ["ArtificialAnalysis/artificialanalysis_raw_scores_wide.csv", "benchmarks/collect_benchmark_scores.py"]
      : ["data/benchmarks/benchmark_scores.json", "benchmarks/collect_benchmark_scores.py"],
  };
  if (state.contributionMode === "score") {
    payload.benchmark = {
      metricKey: benchmarkKey,
      label: metric.label || "",
      value: numericContributionValue(),
      unit: metric.unit || "%",
    };
  }
  return payload;
}

export function defaultContributionSourceLabel(modelName, creator) {
  return [creator, modelName, "official source"].filter(Boolean).join(" ");
}

export function updateContributionPreview() {
  if (!els.contributionPreview) return;
  const payload = contributionPayload();
  const hasRequiredFields = contributionHasRequiredFields(payload);
  els.contributionPreview.textContent = hasRequiredFields
    ? JSON.stringify(payload, null, 2)
    : tr("contributeRequired");
  if (els.contributionGithubButton) {
    els.contributionGithubButton.textContent = tr("contributeGithubPr");
    els.contributionGithubButton.href = hasRequiredFields ? contributionGithubNewFileHref(payload) : "#";
    els.contributionGithubButton.setAttribute("aria-disabled", String(!hasRequiredFields));
  }
  if (els.contributionCopyButton) {
    els.contributionCopyButton.textContent = tr("contributeCopy");
    els.contributionCopyButton.disabled = !hasRequiredFields;
  }
}

export async function copyContributionPayload() {
  const payload = contributionPayload();
  if (!contributionHasRequiredFields(payload)) return;
  const text = JSON.stringify(payload, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    els.contributionCopyButton.textContent = tr("contributeCopied");
  } catch {
    els.contributionPreview.focus();
  }
}

export function contributionGithubNewFileHref(payload) {
  const subject = contributionSubjectName(payload);
  const owner = payload.model?.creator || payload.benchmark?.category || payload.type || "contribution";
  const filename = `contributions/${slugPart(owner)}-${slugPart(subject || "update")}.json`;
  const params = new URLSearchParams({
    filename,
    value: `${JSON.stringify(payload, null, 2)}\n`,
    message: `Add ${subject} contribution payload`,
  });
  return `https://github.com/TabNahida/AInsights/new/main?${params.toString()}`;
}

export function contributionHasRequiredFields(payload) {
  return Boolean(contributionSubjectName(payload) && payload.source?.url);
}

export function contributionSubjectName(payload) {
  return payload.benchmark?.label || payload.model?.name || "";
}

export function numericContributionValue() {
  const raw = Number(els.contributionValue?.value);
  return Number.isFinite(raw) ? raw : null;
}
