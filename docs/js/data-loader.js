/** Sharded JSON data loader and transparent in-memory hydration for state.data. */

import { state, triggerInvalidatePricing } from "./state.js";

const DEFAULT_BUCKET_COUNT = 32;
const inflight = {
  manifest: null,
  benchmarks: null,
  pricing: null,
  buckets: new Map(),
};

export function bucketForSlug(slug, bucketCount = DEFAULT_BUCKET_COUNT) {
  let total = 0;
  const text = String(slug || "");
  for (let i = 0; i < text.length; i += 1) {
    total = (total + text.charCodeAt(i) * (i + 1)) >>> 0;
  }
  return (total % bucketCount).toString(16).padStart(2, "0");
}

function manifestUrl() {
  if (typeof document !== "undefined") {
    const meta = document.querySelector('meta[name="ainsights-manifest"]');
    if (meta?.content) return meta.content;
  }
  return "./data/manifest.json";
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} loading ${url}`);
  return response.json();
}

export async function loadManifest() {
  if (state.manifest) return state.manifest;
  if (!inflight.manifest) {
    inflight.manifest = fetchJson(manifestUrl()).then((manifest) => {
      state.manifest = manifest;
      return manifest;
    });
  }
  return inflight.manifest;
}

export function rehydrateSlimProfile(profile, leaderboard) {
  if (!profile || !leaderboard) return profile;
  const boardWeights = leaderboard.boardWeights || {};
  const coreItems = leaderboard.coreItems || {};
  const extensionItems = leaderboard.extensionItems || {};
  if (!profile.boardWeights) profile.boardWeights = boardWeights;
  if (!profile.coreItems) profile.coreItems = coreItems;
  if (!profile.extensionItems) profile.extensionItems = extensionItems;
  if (!profile.bonusCapRule && leaderboard.bonusCapRule) {
    profile.bonusCapRule = leaderboard.bonusCapRule;
  }
  if (!profile.boardItemPoolSizes) {
    profile.boardItemPoolSizes = Object.fromEntries(
      Object.entries(coreItems).map(([b, items]) => [b, items.length]),
    );
  }
  if (!profile.extensionItemPoolSizes) {
    profile.extensionItemPoolSizes = Object.fromEntries(
      Object.entries(extensionItems).map(([b, items]) => [b, items.length]),
    );
  }
  if (profile.boards) {
    for (const [boardId, board] of Object.entries(profile.boards)) {
      const corePool = (coreItems[boardId] || []).length;
      const extPool = (extensionItems[boardId] || []).length;
      if (board.weight == null && boardWeights[boardId] != null) {
        board.weight = boardWeights[boardId];
      }
      if (board.coreItemPoolSize == null) board.coreItemPoolSize = corePool;
      if (board.extensionItemPoolSize == null) board.extensionItemPoolSize = extPool;
      if (board.itemPoolSize == null) board.itemPoolSize = corePool + extPool;
    }
  }
  return profile;
}

export function rehydrateIndexPayload(indexData) {
  const leaderboard = indexData.leaderboard || {};
  for (const model of indexData.models || []) {
    model.scores = model.scores || {};
    model.externalBenchmarks = model.externalBenchmarks || [];
    if (model.rankingProfile) rehydrateSlimProfile(model.rankingProfile, leaderboard);
    if (model.exactRankingProfile) rehydrateSlimProfile(model.exactRankingProfile, leaderboard);
  }
  return {
    ...indexData,
    metrics: indexData.metrics || [],
    metricBaselines: indexData.metricBaselines || {},
    externalBenchmarks: indexData.externalBenchmarks || [],
    providerPricing: indexData.providerPricing || {
      version: 1,
      asOf: indexData.pricingMeta?.asOf || null,
      currency: indexData.pricingMeta?.currency || "USD",
      workloadScenario: indexData.pricingMeta?.workloadScenario || {},
      exchangeRates: {},
      providers: [],
      plans: [],
      offers: [],
      sources: [],
    },
  };
}

export async function loadIndexData() {
  const manifest = await loadManifest();
  const indexFile = manifest?.files?.index || "index.json";
  const raw = await fetchJson(`./data/${indexFile}`);
  state.data = rehydrateIndexPayload(raw);
  state.loadedShards.index = true;
  return state.data;
}

export async function ensureBenchmarksLoaded() {
  if (state.loadedShards.benchmarks) return state.data;
  if (!inflight.benchmarks) {
    inflight.benchmarks = (async () => {
      const manifest = await loadManifest();
      const file = manifest?.files?.benchmarks || "benchmarks.json";
      const benchData = await fetchJson(`./data/${file}`);
      if (!state.data) await loadIndexData();
      state.data.metrics = benchData.metrics || [];
      state.data.metricBaselines = benchData.metricBaselines || {};
      state.data.externalSources = benchData.externalSources || state.data.externalSources || [];
      state.data.externalBenchmarks = benchData.externalBenchmarks || [];
      const scoresBySlug = benchData.scoresBySlug || {};
      const extBySlug = benchData.externalBenchmarksBySlug || {};
      for (const model of state.data.models || []) {
        const slug = model.slug;
        if (scoresBySlug[slug]) {
          model.scores = { ...model.scores, ...scoresBySlug[slug] };
        }
        if (extBySlug[slug] && !model._bucketHydrated) {
          model.externalBenchmarks = extBySlug[slug];
        }
      }
      state.customMetricGroupsCache = null;
      state.customRawPriorBaselineCache = {};
      state.loadedShards.benchmarks = true;
      return state.data;
    })().finally(() => {
      inflight.benchmarks = null;
    });
  }
  return inflight.benchmarks;
}

export async function ensurePricingLoaded() {
  if (state.loadedShards.pricing) return state.data;
  if (!inflight.pricing) {
    inflight.pricing = (async () => {
      const manifest = await loadManifest();
      const file = manifest?.files?.pricing || "pricing.json";
      const pricingData = await fetchJson(`./data/${file}`);
      if (!state.data) await loadIndexData();
      state.data.providerPricing = pricingData.providerPricing || state.data.providerPricing;
      state.loadedShards.pricing = true;
      triggerInvalidatePricing();
      return state.data;
    })().finally(() => {
      inflight.pricing = null;
    });
  }
  return inflight.pricing;
}

function mergeById(existing = [], incoming = []) {
  const byId = new Map(existing.map((row) => [row.id, row]));
  for (const row of incoming) {
    if (row?.id) byId.set(row.id, row);
  }
  return [...byId.values()];
}

export function mergeBucketPricing(incoming) {
  if (!incoming || state.loadedShards.pricing) return;
  const current = state.data.providerPricing || {};
  state.data.providerPricing = {
    ...current,
    version: incoming.version ?? current.version ?? 1,
    asOf: incoming.asOf || current.asOf || null,
    currency: incoming.currency || current.currency || "USD",
    exchangeRates: { ...(current.exchangeRates || {}), ...(incoming.exchangeRates || {}) },
    rateSemantics: { ...(current.rateSemantics || {}), ...(incoming.rateSemantics || {}) },
    workloadScenario:
      Object.keys(incoming.workloadScenario || {}).length
        ? incoming.workloadScenario
        : current.workloadScenario || {},
    providers: mergeById(current.providers, incoming.providers),
    plans: mergeById(current.plans, incoming.plans),
    offers: mergeById(current.offers, incoming.offers),
    sources: mergeById(current.sources, incoming.sources),
  };
  triggerInvalidatePricing();
}

export async function ensureBucketLoaded(bucketId) {
  if (!bucketId || state.loadedShards.buckets.has(bucketId)) return;
  if (!inflight.buckets.has(bucketId)) {
    const promise = (async () => {
      const manifest = await loadManifest();
      const file = manifest?.files?.buckets?.[bucketId] || `models/${bucketId}.json`;
      const bucketData = await fetchJson(`./data/${file}`);
      if (!state.data) await loadIndexData();
      const detailsBySlug = bucketData.models || {};
      const leaderboard = state.data.leaderboard || {};
      for (const model of state.data.models || []) {
        const detail = detailsBySlug[model.slug];
        if (!detail) continue;
        model.scores = { ...model.scores, ...(detail.scores || {}) };
        model.externalBenchmarks = detail.externalBenchmarks || model.externalBenchmarks || [];
        if (detail.modelDetails) model.modelDetails = detail.modelDetails;
        if (detail.visionBenchmarks) model.visionBenchmarks = detail.visionBenchmarks;
        if (detail.rankingProfile) {
          model.rankingProfile = rehydrateSlimProfile(detail.rankingProfile, leaderboard);
        }
        if (detail.exactRankingProfile) {
          model.exactRankingProfile = rehydrateSlimProfile(detail.exactRankingProfile, leaderboard);
        }
        if (detail.officialModelSourceId) model.officialModelSourceId = detail.officialModelSourceId;
        if (detail.externalModelSourceId) model.externalModelSourceId = detail.externalModelSourceId;
        model._bucketHydrated = true;
      }
      mergeBucketPricing(bucketData.providerPricing);
      state.loadedShards.buckets.add(bucketId);
    })().finally(() => {
      inflight.buckets.delete(bucketId);
    });
    inflight.buckets.set(bucketId, promise);
  }
  return inflight.buckets.get(bucketId);
}

export async function ensureModelDetailLoaded(modelOrSlug) {
  if (!state.data) await loadIndexData();
  const bucketCount = state.manifest?.bucketCount || DEFAULT_BUCKET_COUNT;
  let bucketId = null;
  if (typeof modelOrSlug === "object" && modelOrSlug) {
    bucketId = modelOrSlug.bucket || bucketForSlug(modelOrSlug.slug, bucketCount);
  } else if (modelOrSlug) {
    const target = String(modelOrSlug);
    const match = (state.data.models || []).find(
      (m) => m.slug === target || m.modelKey === target || m.model === target,
    );
    bucketId = match?.bucket || bucketForSlug(match?.slug || target, bucketCount);
  }
  if (bucketId) await ensureBucketLoaded(bucketId);
}

export async function ensureModelsDetailLoaded(modelsOrSlugs = []) {
  if (!state.data) await loadIndexData();
  const bucketCount = state.manifest?.bucketCount || DEFAULT_BUCKET_COUNT;
  const buckets = new Set();
  for (const item of modelsOrSlugs) {
    if (!item) continue;
    if (typeof item === "object") {
      buckets.add(item.bucket || bucketForSlug(item.slug, bucketCount));
    } else {
      const target = String(item);
      const match = (state.data.models || []).find(
        (m) => m.slug === target || m.modelKey === target || m.model === target,
      );
      if (match) buckets.add(match.bucket || bucketForSlug(match.slug, bucketCount));
    }
  }
  await Promise.all([...buckets].map((bucketId) => ensureBucketLoaded(bucketId)));
}
