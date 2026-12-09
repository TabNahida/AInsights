/** Central client state, static configuration constants, and page-safe DOM bindings. */

export const LANGUAGE_STORAGE_KEY = "ainsights-language";
export const DEFAULT_LANGUAGE = "zh-CN";

export const presetOrder = ["zhihu-adjusted", "aa-intelligence", "aa-coding", "aa-agentic", "custom"];
export const customToolModeOrder = ["board-score", "benchmark-lab", "method-rank"];
export const customManualWeightPresetId = "manual";
export const customMethodOrder = ["rasch", "sparseRasch", "twopl", "denseRasch"];
export const customBoardOrder = [
  "coding",
  "agentic-tool-work",
  "hard-reasoning",
  "knowledge-science",
  "instruction-context",
];
export const customMethodAggregatorOrder = ["mean", "median", "worst"];
export const customBoardAggregatorOrder = ["arithmetic", "geometric", "weakest"];
export const customWeightPresetOrder = ["benchmark-lab", "aa-intelligence", "aa-coding", "aa-agentic"];
export const customCalculationMethodOrder = ["geometric", "arithmetic"];
export const customNormalizationMethodOrder = ["relative-best", "raw"];
export const missingModePresetOrder = [
  "available",
  "coverage025",
  "coverageSqrt",
  "weakPrior",
  "penalty",
  "zero",
  "complete",
];
export const missingModePresets = {
  available: { penalty: 0, minCoverage: 0, coverageDiscountExponent: 0, weakPriorRatio: 35 },
  coverage025: { penalty: 0, minCoverage: 0, coverageDiscountExponent: 0.25, weakPriorRatio: 35 },
  coverageSqrt: { penalty: 0, minCoverage: 0, coverageDiscountExponent: 0.5, weakPriorRatio: 35 },
  weakPrior: { penalty: 0, minCoverage: 0, coverageDiscountExponent: 0, weakPriorRatio: 35 },
  penalty: { penalty: 10, minCoverage: 0, coverageDiscountExponent: 0, weakPriorRatio: 35 },
  zero: { penalty: 100, minCoverage: 0, coverageDiscountExponent: 0, weakPriorRatio: 35 },
  complete: { penalty: 0, minCoverage: 100, coverageDiscountExponent: 0, weakPriorRatio: 35 },
};
export const metricCoverageFilterOptions = [0, 10, 25, 50, 100, 250];
export const methodologyPageHref = "methodology.html";
export const SHOW_ESTIMATED_PROVIDER_PRICING = false;
export const pageOrder = ["home", "ranking", "compare", "benchmarks", "sources", "contribute"];
export const viewOrder = ["histogram", "table", "text"];
export const sourceFilterOrder = ["all", "open", "closed", "unknown"];
export const contributionModes = ["score", "model", "benchmark"];

export const providerColors = {
  Alibaba: "#ff6d00",
  Amazon: "#ff9900",
  Anthropic: "#c87557",
  DeepSeek: "#2948d8",
  Google: "#34a853",
  Kimi: "#0b84f3",
  Meta: "#1683e5",
  MiniMax: "#e93569",
  Mistral: "#ff7900",
  NVIDIA: "#86b936",
  OpenAI: "#1e1e1e",
  xAI: "#7167d8",
  Xiaomi: "#ff6900",
  "Z AI": "#4b5563",
};
export const fallbackColors = ["#0f766e", "#315c96", "#b45309", "#7c3aed", "#be123c", "#047857"];
export const modalitySpecs = [
  { key: "text", label: "Text", icon: "text" },
  { key: "image", label: "Image", icon: "image" },
  { key: "speech", label: "Audio", icon: "audio" },
  { key: "video", label: "Video", icon: "video" },
];

export const HOME_PRICE_LIST_LIMIT = 6;

export const state = {
  data: null,
  manifest: null,
  loadedShards: {
    index: false,
    benchmarks: false,
    pricing: false,
    buckets: new Set(),
  },
  presetId: null,
  dedupe: true,
  query: "",
  customToolMode: "board-score",
  customMethodWeights: {
    rasch: 25,
    sparseRasch: 25,
    twopl: 25,
    denseRasch: 25,
  },
  customMethodAggregator: "mean",
  customBoardWeights: {
    coding: 24,
    "agentic-tool-work": 24,
    "hard-reasoning": 25,
    "knowledge-science": 17,
    "instruction-context": 10,
  },
  customBoardAggregator: "arithmetic",
  customWeights: {},
  customWeightPresetId: "benchmark-lab",
  customCalculationMethod: "geometric",
  customNormalizationMethod: "relative-best",
  customMissingMode: "coverage025",
  customMissingBaseMode: "coverage025",
  customPenaltyMax: 0,
  customMinCoveragePct: 0,
  customCoverageDiscountExponent: 0.25,
  customWeakPriorRatio: 35,
  customMinMetricCoverage: 0,
  customMetricGroupsCache: null,
  customRawPriorBaselineCache: {},
  language: DEFAULT_LANGUAGE,
  page: "home",
  modelId: null,
  benchmarkId: null,
  providerId: null,
  compareIds: [],
  compareQuery: "",
  radarVisionBenchmark: "",
  compareTouched: false,
  comparePickerOpen: false,
  contributionMode: "score",
  pricingProviderFilter: "all",
  pricingProviderQuery: "",
  pricingModelQuery: "",
  benchmarkSearch: "",
  benchmarkModelSearch: "",
  viewMode: "histogram",
  sourceFilter: "all",
  topChartLimit: 20,
};

export const els = {};

const DOM_IDS = [
  "updatedAt",
  "sourceLink",
  "sourcesLink",
  "pageButtons",
  "homeView",
  "rankingView",
  "sourcesView",
  "methodologyView",
  "methodologyDetail",
  "contributeView",
  "contributionModeButtons",
  "contributionModelName",
  "contributionCreator",
  "contributionReleaseDate",
  "contributionModelUrl",
  "contributionOpenSource",
  "contributionBenchmark",
  "contributionBenchmarkId",
  "contributionBenchmarkName",
  "contributionBenchmarkCategory",
  "contributionBenchmarkUnit",
  "contributionBenchmarkIcon",
  "contributionValue",
  "contributionSourceUrl",
  "contributionSourceLabel",
  "contributionNotes",
  "contributionPreview",
  "contributionCopyButton",
  "contributionGithubButton",
  "contributionGithubDevLink",
  "contributionEditBenchmarksLink",
  "contributionEditCollectorLink",
  "contributionEditCsvLink",
  "contributionModelList",
  "providerView",
  "providerDetail",
  "pricingProviderView",
  "pricingProviderDetail",
  "compareView",
  "comparePageTitle",
  "comparePageSubtitle",
  "comparePickerTitle",
  "compareModelSelectLabel",
  "compareModelSelect",
  "compareModelOptions",
  "compareAddButton",
  "compareClearButton",
  "compareSelectedTitle",
  "compareSelectedModels",
  "compareResults",
  "modelView",
  "modelDetail",
  "benchmarkView",
  "benchmarkDetail",
  "languageButtons",
  "presetButtons",
  "viewButtons",
  "sourceFilterButtons",
  "searchLabel",
  "searchInput",
  "dedupeToggle",
  "dedupeLabel",
  "summaryRow",
  "customPanel",
  "customTitle",
  "weightsGrid",
  "homeMetrics",
  "latestModelsTitle",
  "latestModelsSubtitle",
  "latestModels",
  "top20Title",
  "top20Subtitle",
  "viewFullRankingLink",
  "costScatterTitle",
  "costScatterSubtitle",
  "top20Chart",
  "costScatter",
  "scoreBandsTitle",
  "scoreBandsSubtitle",
  "scoreBands",
  "providerChartTitle",
  "providerChartSubtitle",
  "providerChart",
  "sourceExplorerTitle",
  "sourceExplorerSubtitle",
  "sourceExplorer",
  "sourcesPageTitle",
  "sourcesPageSubtitle",
  "sourceOverview",
  "sourceMetricMapTitle",
  "sourceMetricMapSubtitle",
  "sourceMetricMap",
  "histogramList",
  "tableRanking",
  "rankingBody",
  "textRanking",
  "resetWeightsButton",
  "modelHeader",
  "scoreHeader",
  "twoplRankHeader",
  "denseRaschRankHeader",
  "speedHeader",
  "contextHeader",
  "priceHeader",
  "sourceHeader",
  "coverageHeader",
  "siteFooter",
  "metricTemplate",
];

export function initDomRefs() {
  if (typeof document === "undefined") return els;
  for (const id of DOM_IDS) {
    els[id] = document.querySelector(`#${id}`);
  }
  return els;
}

const hooks = {
  render: () => {},
  renderResults: () => {},
  renderWeights: () => {},
  renderStaticControls: () => {},
  invalidatePricing: () => {},
};

export function registerAppHooks(overrides) {
  Object.assign(hooks, overrides);
}

export function triggerRender() {
  hooks.render();
}

export function triggerRenderResults(preset) {
  hooks.renderResults(preset);
}

export function triggerRenderWeights() {
  hooks.renderWeights();
}

export function triggerRenderStaticControls() {
  hooks.renderStaticControls();
}

export function triggerInvalidatePricing() {
  hooks.invalidatePricing();
}
