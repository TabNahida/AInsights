/** AInsights frontend module: scoring.js */

import { tr } from "./i18n.js";
import { customBoardOrder, customManualWeightPresetId, customMethodOrder, els, missingModePresetOrder, missingModePresets, state, triggerRenderResults, triggerRenderWeights } from "./state.js";
import { clamp, formatNumber, formatTrimmed, median, modelRouteId, sameModelIdentity, sourceType } from "./utils.js";

export function hasAuditMethods() {
  const models = state.data?.models || [];
  return models.some((m) => Boolean(m.rankingProfile?.methods?.twopl));
}

export function mergeRankedWithUnscored(ranked, scoredUniverse = ranked, options = {}) {
  return [
    ...ranked,
    ...unrankedCatalogModels(scoredUniverse, {
      ...options,
      representedModels: ranked,
    }),
  ];
}

export function unrankedCatalogModels(scoredUniverse, options = {}) {
  const scoredIds = new Set(scoredUniverse.map(modelRouteId));
  let unranked = state.data.models.filter((model) => !scoredIds.has(modelRouteId(model)));
  if (options.dedupe) {
    const representedGroups = new Set(
      (options.representedModels || []).map((model) => model.variantGroup).filter(Boolean),
    );
    const bestByGroup = new Map();
    for (const model of unranked) {
      if (representedGroups.has(model.variantGroup)) continue;
      const group = model.variantGroup || modelRouteId(model);
      const current = bestByGroup.get(group);
      if (!current || Number(model.variantPriority || 0) > Number(current.variantPriority || 0)) {
        bestByGroup.set(group, model);
      }
    }
    unranked = [...bestByGroup.values()];
  }
  return unranked.map((model) => ({
    ...model,
    score: null,
    displayScore: null,
    rank: null,
    coverage: 0,
    coverageLabel: tr("notAvailable"),
    availableWeight: 0,
    scoreMeta: tr("notAvailable"),
  }));
}

export function scoreModels(
  preset,
  presetId = state.presetId,
  rankingGrain = state.dedupe ? "variant-group" : "exact-config",
) {
  return state.data.models
    .map((sourceModel) => {
      const model = modelForRankingGrain(sourceModel, rankingGrain);
      const result = scoreModel(model, preset, presetId);
      return {
        ...model,
        ...result,
      };
    })
    .filter((model) => Number.isFinite(model.score));
}

export function modelForRankingGrain(model, rankingGrain) {
  if (rankingGrain !== "exact-config") return model;
  return {
    ...model,
    rankingProfile: model?.exactRankingProfile || null,
  };
}

export function scoreModel(model, preset, presetId = state.presetId) {
  if (preset.kind === "precomputed-ranking") {
    return scoreModelForPrecomputedRanking(model);
  }

  if (preset.kind === "aa-column") {
    const score = model.aa[preset.column];
    return {
      score,
      coverage: Number.isFinite(score) ? 1 : 0,
      coverageLabel: Number.isFinite(score) ? "AA" : "—",
      availableWeight: Number.isFinite(score) ? 1 : 0,
      scoreMeta: "AA",
    };
  }

  if (preset.kind === "frontier-groups") {
    return scoreModelForFrontierGroups(model, preset);
  }

  if (preset.kind === "regular-plus-bonus") {
    return scoreModelForRegularPlusBonus(model, preset);
  }

  if (presetId === "custom") {
    return scoreModelForCustomWeights(model);
  }

  const weights = presetId === "custom" ? state.customWeights : preset.weights;
  const entries = [];
  let denominator = 0;
  let availableWeight = 0;
  let coverage = 0;
  const ignoreMissing = Boolean(preset.ignoreMissing);
  const minCoverage = Number(preset.minCoverage || 0);
  const method = preset.calculation || "arithmetic";
  const normalization = preset.normalization || "raw";
  for (const metric of state.data.metrics) {
    const weight = Number(weights[metric.key] || 0);
    const rawValue = model.scores[metric.key];
    if (weight <= 0) continue;
    if (Number.isFinite(rawValue)) {
      const value = scoreValueForMetric(metric.key, rawValue, normalization);
      entries.push({ value, weight });
      denominator += weight;
      availableWeight += weight;
      coverage += 1;
    } else if (!ignoreMissing) {
      entries.push({ value: 0, weight });
      denominator += weight;
    }
  }
  const score = denominator > 0 && coverage >= minCoverage ? customAggregateScore(entries, denominator, method, normalization) : null;
  return {
    score,
    coverage,
    availableWeight,
    scoreMeta: `${formatNumber(availableWeight)}w`,
  };
}

export function scoreModelForPrecomputedRanking(model) {
  const profile = model?.rankingProfile;
  const finalScore = Number(profile?.displayScore);
  const generatedScoreRank = Number(profile?.publicationRank);
  if (
    profile?.displayScore === null
    || profile?.displayScore === undefined
    || profile?.displayScore === ""
    || !Number.isFinite(finalScore)
  ) {
    return {
      score: null,
      displayScore: null,
      coverage: 0,
      coverageLabel: tr("notAvailable"),
      availableWeight: 0,
      scoreMeta: tr("notAvailable"),
    };
  }
  const scoreSe = Number(profile?.scoreSe);
  const evidenceTier = String(profile.evidenceTier || "").trim();
  const tierKey = {
    "Full Active": "evidenceTiers.fullActive",
    "Partial Active": "evidenceTiers.partialActive",
    "Historical Bridge": "evidenceTiers.historicalBridge",
  }[evidenceTier];
  const localizedTier = tierKey ? tr(tierKey) : evidenceTier;

  if (profile?.method === "aindex_irt_v2" || Number.isFinite(scoreSe)) {
    const anchorsObs = Number(profile.activeAnchorsObserved ?? 0);
    const anchorsTot = Number(profile.activeAnchorsTotal ?? 0);
    const scoredTotal = Number(profile.scoredTestsTotal ?? profile.boardTestSlotsTotal ?? 0);
    const anchorSummary = anchorsTot > 0
      ? tr("activeAnchorCount", { observed: anchorsObs, total: anchorsTot })
      : tr("scoredTestCount", { count: scoredTotal });
    return {
      score: finalScore,
      displayScore: finalScore,
      scoreSe: Number.isFinite(scoreSe) ? scoreSe : null,
      evidenceTier,
      scoreBarValue: finalScore,
      scoreRank: Number.isInteger(generatedScoreRank) && generatedScoreRank > 0 ? generatedScoreRank : null,
      isPrecomputedScoreRanking: true,
      coverage: scoredTotal,
      coverageLabel: [localizedTier, anchorSummary].filter(Boolean).join(" · "),
      availableWeight: 100,
      scoreMeta: Number.isFinite(scoreSe)
        ? `±${formatNumber(scoreSe)}`
        : "2PL-IRT",
    };
  }

  const extensionTests = Number(profile.extensionTestsTotal || 0);
  const bonusCap = Number(profile.bonusCap);
  return {
    score: finalScore,
    displayScore: finalScore,
    scoreBarValue: finalScore,
    scoreRank: Number.isInteger(generatedScoreRank) && generatedScoreRank > 0 ? generatedScoreRank : null,
    isPrecomputedScoreRanking: true,
    coverage: extensionTests,
    coverageLabel: [
      localizedTier,
      tr("extensionTestCount", { count: extensionTests }),
    ].filter(Boolean).join(" · "),
    availableWeight: 100,
    scoreMeta: Number.isFinite(bonusCap)
      ? tr("aindexBonusCap", { cap: formatNumber(bonusCap) })
      : "AIndex",
  };
}

export function rankingMethodEvidenceRank(model, methodId) {
  const value = Number(model?.rankingProfile?.methods?.[methodId]?.evidenceRank);
  return Number.isFinite(value) ? value : null;
}

export function scoreModelForRegularPlusBonus(model, preset) {
  const method = preset.calculation || "geometric";
  const normalization = preset.normalization || "relative-best";
  const coverageDiscountExponent = Number(preset.coverageDiscountExponent ?? 0.25);
  const regularWeights = preset.regularWeights || preset.weights || {};
  const regular = scoreModelForWeightedMetrics(
    model,
    regularWeights,
    method,
    normalization,
    coverageDiscountExponent,
    preset.metricTransforms || [],
  );
  if (!Number.isFinite(regular.score)) return regular;

  const bonusWeights = preset.bonusWeights || {};
  const bonusCap = Number(preset.bonusCap || 0);
  const bonusTotalWeight = Object.values(bonusWeights).reduce((sum, value) => {
    const weight = Number(value || 0);
    return weight > 0 ? sum + weight : sum;
  }, 0);
  let bonus = 0;
  let bonusCoverage = 0;
  if (bonusCap > 0 && bonusTotalWeight > 0) {
    Object.entries(bonusWeights).forEach(([key, rawWeight]) => {
      const weight = Number(rawWeight || 0);
      const rawValue = model.scores?.[key];
      if (weight <= 0 || !Number.isFinite(rawValue)) return;
      bonus += bonusCap * weight * scoreValueForMetric(key, rawValue, normalization) / bonusTotalWeight;
      bonusCoverage += 1;
    });
  }

  return {
    score: regular.score + bonus,
    coverage: regular.coverage + bonusCoverage,
    coverageLabel: `${regular.coverageLabel} +${bonusCoverage}`,
    availableWeight: regular.availableWeight,
    scoreMeta: `${regular.scoreMeta} · +${formatTrimmed(bonus, 2)}`,
  };
}

export function scoreModelForWeightedMetrics(
  model,
  weights,
  method,
  normalization,
  coverageDiscountExponent,
  metricTransforms = [],
) {
  const entries = [];
  let denominator = 0;
  let availableWeight = 0;
  let totalWeight = 0;
  let coverage = 0;
  Object.entries(weights || {}).forEach(([key, rawWeight]) => {
    const weight = Number(rawWeight || 0);
    if (weight <= 0) return;
    totalWeight += weight;
    const rawValue = model.scores?.[key];
    if (!Number.isFinite(rawValue)) return;
    entries.push({ value: transformedScoreValueForMetric(key, rawValue, normalization, metricTransforms), weight });
    denominator += weight;
    availableWeight += weight;
    coverage += 1;
  });
  let score = denominator > 0
    ? customAggregateScore(entries, denominator, method, normalization)
    : null;
  if (Number.isFinite(score) && totalWeight > 0) {
    score *= (availableWeight / totalWeight) ** coverageDiscountExponent;
  }
  return {
    score,
    coverage,
    coverageLabel: `${coverage}/${Object.values(weights || {}).filter((weight) => Number(weight || 0) > 0).length}`,
    availableWeight,
    scoreMeta: `${formatNumber(availableWeight)}w`,
  };
}

export function transformedScoreValueForMetric(key, rawValue, normalization, metricTransforms = []) {
  let value = scoreValueForMetric(key, rawValue, normalization);
  for (const transform of metricTransforms || []) {
    if (!(transform.metrics || []).includes(key)) continue;
    if (transform.type === "log1p") {
      const factor = Number(transform.factor || 0);
      if (factor > 0) value = Math.log1p(factor * Math.max(value, 0)) / Math.log1p(factor);
    }
  }
  return value;
}

export function scoreModelForFrontierGroups(model, preset) {
  const method = preset.calculation || "geometric";
  const normalization = preset.normalization || "relative-best";
  const missingPolicy = preset.missingPolicy || "coverage-discount";
  const groupMetricCoverageDiscountExponent = Number(preset.groupMetricCoverageDiscountExponent || 0);
  const singleMetricCoverageDiscountExponent = Number(
    preset.singleMetricCoverageDiscountExponent ?? groupMetricCoverageDiscountExponent,
  );
  const groups = Array.isArray(preset.groups) ? preset.groups : [];
  const entries = [];
  let denominator = 0;
  let availableWeight = 0;
  let totalWeight = 0;
  let coverage = 0;

  for (const group of groups) {
    const weight = Number(group.weight || preset.groupWeights?.[group.id] || 0);
    if (weight <= 0) continue;
    totalWeight += weight;
    const value = frontierGroupValue(
      model,
      group.metrics || [],
      method,
      normalization,
      groupMetricCoverageDiscountExponent,
      singleMetricCoverageDiscountExponent,
    );
    if (Number.isFinite(value)) {
      entries.push({ value, weight });
      denominator += weight;
      availableWeight += weight;
      coverage += 1;
    } else if (missingPolicy === "zero") {
      entries.push({ value: 0, weight });
      denominator += weight;
    } else if (missingPolicy === "weak-prior") {
      entries.push({ value: Number(preset.weakPriorRatio || 0.35), weight });
      denominator += weight;
    }
  }

  let score = denominator > 0 && coverage > 0
    ? customAggregateScore(entries, denominator, method, normalization)
    : null;
  if (Number.isFinite(score) && normalization === "relative-best" && Number.isFinite(Number(preset.displayScale))) {
    const defaultScale = aaIntelligenceScoreBaseline();
    if (defaultScale > 0) score *= Number(preset.displayScale) / defaultScale;
  }
  if (Number.isFinite(score) && missingPolicy === "coverage-discount") {
    const coverageRatio = totalWeight > 0 ? availableWeight / totalWeight : 0;
    score *= coverageRatio ** Number(preset.coverageDiscountExponent ?? 0.25);
  }
  return {
    score,
    coverage,
    coverageLabel: `${coverage}/${groups.length}`,
    availableWeight,
    scoreMeta: `${formatNumber(availableWeight)}w`,
  };
}

export function frontierGroupValue(
  model,
  metricKeys,
  method = "geometric",
  normalization = "relative-best",
  coverageDiscountExponent = 0,
  singleMetricCoverageDiscountExponent = coverageDiscountExponent,
) {
  const metricItems = frontierGroupMetricItems(metricKeys);
  const totalMetricWeight = metricItems.reduce((sum, metric) => sum + metric.weight, 0);
  let availableMetricWeight = 0;
  const entries = [];
  for (const metric of metricItems) {
    const value = scoreValueForMetric(metric.key, model.scores?.[metric.key], normalization);
    if (!Number.isFinite(value)) continue;
    entries.push({ value, weight: metric.weight });
    availableMetricWeight += metric.weight;
  }
  if (!entries.length) return null;
  let score = aggregateScoreEntries(entries, availableMetricWeight, method);
  const discountExponent = entries.length === 1
    ? singleMetricCoverageDiscountExponent
    : coverageDiscountExponent;
  if (Number.isFinite(score) && discountExponent > 0 && totalMetricWeight > 0) {
    score *= (availableMetricWeight / totalMetricWeight) ** discountExponent;
  }
  return score;
}

export function frontierGroupMetricItems(metricKeys) {
  return (metricKeys || [])
    .map((item) => {
      if (item && typeof item === "object") {
        return { key: String(item.key || ""), weight: Number(item.weight || 0) };
      }
      return { key: String(item || ""), weight: 1 };
    })
    .filter((item) => item.key && item.weight > 0);
}

export function scoreModelForCustomWeights(model) {
  if (state.customToolMode === "method-rank") return scoreModelForCustomMethodRanks(model);
  if (state.customToolMode === "board-score") return scoreModelForCustomBoards(model);
  return scoreModelForBenchmarkWeights(model);
}

export function scoreModelForCustomMethodRanks(model) {
  const entries = customMethodOrder
    .map((methodId) => ({
      value: rankingMethodEvidenceRank(model, methodId),
      weight: Math.max(Number(state.customMethodWeights[methodId] || 0), 0),
    }))
    .filter((entry) => Number.isFinite(entry.value) && entry.weight > 0);
  const denominator = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let rankMean = null;
  if (entries.length && denominator > 0) {
    if (state.customMethodAggregator === "median") {
      rankMean = weightedMedianValue(entries);
    } else if (state.customMethodAggregator === "worst") {
      rankMean = Math.max(...entries.map((entry) => entry.value));
    } else {
      rankMean = entries.reduce((sum, entry) => sum + entry.value * entry.weight, 0) / denominator;
    }
  }
  const populationSize = rankingPopulationSize();
  const rankPercentile = Number.isFinite(rankMean)
    ? 100 * (populationSize - rankMean) / Math.max(populationSize - 1, 1)
    : null;
  return {
    score: Number.isFinite(rankPercentile) ? clamp(rankPercentile, 0, 100) : null,
    displayScore: rankMean,
    scoreBarValue: rankPercentile,
    customMethodRanking: true,
    customRankMax: entries.length ? Math.max(...entries.map((entry) => entry.value)) : null,
    customRankMin: entries.length ? Math.min(...entries.map((entry) => entry.value)) : null,
    coverage: entries.length,
    coverageLabel: `${entries.length}/${customMethodOrder.length}`,
    availableWeight: denominator,
    scoreMeta: tr(`customMethodAggregators.${state.customMethodAggregator}`),
  };
}

export function scoreModelForCustomBoards(model) {
  const entries = customBoardOrder
    .map((boardId) => ({
      value: Number(model?.rankingProfile?.boards?.[boardId]?.score),
      weight: Math.max(Number(state.customBoardWeights[boardId] || 0), 0),
    }))
    .filter((entry) => Number.isFinite(entry.value) && entry.weight > 0);
  const denominator = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let score = null;
  if (entries.length && denominator > 0) {
    if (state.customBoardAggregator === "geometric") {
      score = Math.exp(entries.reduce((sum, entry) => (
        sum + Math.log(Math.max(entry.value, 0) + 1) * entry.weight
      ), 0) / denominator) - 1;
    } else if (state.customBoardAggregator === "weakest") {
      score = Math.min(...entries.map((entry) => entry.value));
    } else {
      score = entries.reduce((sum, entry) => sum + entry.value * entry.weight, 0) / denominator;
    }
  }
  return {
    score,
    displayScore: score,
    scoreBarValue: score,
    coverage: entries.length,
    coverageLabel: `${entries.length}/${customBoardOrder.length}`,
    availableWeight: denominator,
    scoreMeta: tr(`customBoardAggregators.${state.customBoardAggregator}`),
  };
}

export function weightedMedianValue(entries) {
  const sorted = [...entries].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((sum, entry) => sum + entry.weight, 0);
  let cumulative = 0;
  for (let index = 0; index < sorted.length; index += 1) {
    const entry = sorted[index];
    cumulative += entry.weight;
    if (cumulative === total / 2 && sorted[index + 1]) {
      return (entry.value + sorted[index + 1].value) / 2;
    }
    if (cumulative >= total / 2) return entry.value;
  }
  return sorted.at(-1)?.value ?? null;
}

export function rankingPopulationSize() {
  const configured = Number(
    state.dedupe
      ? state.data?.leaderboard?.populationSize
      : state.data?.leaderboard?.exactPopulationSize,
  );
  if (Number.isFinite(configured) && configured > 1) return configured;
  const profileKey = state.dedupe ? "rankingProfile" : "exactRankingProfile";
  const count = (state.data?.models || []).filter((model) => model[profileKey]).length;
  return Math.max(count, 2);
}

export function scoreModelForBenchmarkWeights(model) {
  const availableEntries = [];
  const entries = [];
  let denominator = 0;
  let availableWeight = 0;
  let missingWeight = 0;
  let coverage = 0;
  let selected = 0;
  let selectedWeight = 0;

  for (const group of customMetricGroups()) {
    const weight = Number(state.customWeights[group.id] || 0);
    if (weight <= 0) continue;
    selected += 1;
    selectedWeight += weight;
    const value = customMetricGroupValue(model, group, state.customNormalizationMethod);
    if (Number.isFinite(value)) {
      availableEntries.push({ value, weight });
      entries.push({ value, weight });
      denominator += weight;
      availableWeight += weight;
      coverage += 1;
    } else {
      entries.push({ value: 0, weight });
      missingWeight += weight;
    }
  }

  const coverageRatio = selected > 0 ? (coverage / selected) * 100 : 0;
  const minCoverage = clamp(Number(state.customMinCoveragePct || 0), 0, 100);
  const availableScore = denominator > 0 && selected > 0 && coverageRatio >= minCoverage
    ? customAggregateScore(availableEntries, denominator, state.customCalculationMethod, state.customNormalizationMethod)
    : null;
  let score = availableScore;
  const penaltyRatio = clamp(Number(state.customPenaltyMax || 0), 0, 100) / 100;
  const zeroScore = customAggregateScore(entries, selectedWeight, state.customCalculationMethod, state.customNormalizationMethod);
  const weightCoverageRatio = selectedWeight > 0 ? availableWeight / selectedWeight : 0;
  const coverageExponent = Math.max(Number(state.customCoverageDiscountExponent || 0), 0);
  if (state.customMissingBaseMode === "weakPrior" && selectedWeight > 0 && coverageRatio >= minCoverage) {
    const priorRatio = clamp(Number(state.customWeakPriorRatio || 35), 0, 100) / 100;
    const priorEntries = [];
    for (const group of customMetricGroups()) {
      const weight = Number(state.customWeights[group.id] || 0);
      if (weight <= 0) continue;
      const value = customMetricGroupValue(model, group, state.customNormalizationMethod);
      const priorValue = customMetricGroupPriorValue(group, state.customNormalizationMethod, priorRatio);
      priorEntries.push({ value: Number.isFinite(value) ? value : priorValue, weight });
    }
    score = customAggregateScore(priorEntries, selectedWeight, state.customCalculationMethod, state.customNormalizationMethod);
  }
  if (Number.isFinite(score) && coverageExponent > 0) {
    score *= weightCoverageRatio ** coverageExponent;
  }
  if (Number.isFinite(score) && penaltyRatio > 0 && selectedWeight > 0) {
    score += (zeroScore - score) * penaltyRatio;
  }
  if (!Number.isFinite(score) && penaltyRatio >= 1 && coverageRatio >= minCoverage && Number.isFinite(zeroScore)) score = zeroScore;
  return {
    score,
    coverage,
    coverageLabel: `${coverage}/${selected} · ${formatTrimmed(coverageRatio, 0)}%`,
    availableWeight,
    scoreMeta: `${formatNumber(availableWeight)}w · ${formatTrimmed(coverageRatio, 0)}%`,
  };
}

export function customAggregateScore(entries, denominator, method = "arithmetic", normalization = "raw") {
  if (!Number.isFinite(denominator) || denominator <= 0 || !entries.length) return null;
  const score = aggregateScoreEntries(entries, denominator, method);
  return scaleAggregateScore(score, normalization);
}

export function aggregateScoreEntries(entries, denominator, method = "arithmetic") {
  if (!Number.isFinite(denominator) || denominator <= 0 || !entries.length) return null;
  let score;
  if (method === "geometric") {
    const weightedLogScore = entries.reduce((sum, entry) => {
      const value = Math.max(Number(entry.value) || 0, 0);
      return sum + Math.log(value + 1) * Number(entry.weight || 0);
    }, 0);
    score = Math.exp(weightedLogScore / denominator) - 1;
  } else {
    const weightedScore = entries.reduce((sum, entry) => (
      sum + (Number(entry.value) || 0) * Number(entry.weight || 0)
    ), 0);
    score = weightedScore / denominator;
  }
  return score;
}

export function scoreValueForMetric(metricKey, rawValue, normalization = "raw") {
  if (!Number.isFinite(rawValue)) return null;
  if (normalization !== "relative-best") return rawValue;
  const baseline = metricBaseline(metricKey);
  if (!Number.isFinite(baseline) || baseline <= 0) return 0;
  return Math.max(rawValue, 0) / baseline;
}

export function metricBaseline(metricKey) {
  const payloadBaseline = Number(state.data.metricBaselines?.[metricKey]);
  if (Number.isFinite(payloadBaseline)) return payloadBaseline;
  const values = (state.data.models || [])
    .map((model) => Number(model.scores?.[metricKey]))
    .filter(Number.isFinite);
  return values.length ? Math.max(...values) : null;
}

export function scaleAggregateScore(score, normalization = "raw") {
  if (!Number.isFinite(score)) return null;
  if (normalization !== "relative-best") return score;
  return score * aaIntelligenceScoreBaseline();
}

export function aaIntelligenceScoreBaseline() {
  const payloadBaseline = Number(state.data.scoreBaselines?.aaIntelligenceMax);
  if (Number.isFinite(payloadBaseline)) return payloadBaseline;
  const values = (state.data.models || [])
    .map((model) => Number(model.aa?.["aa-intelligence"]))
    .filter(Number.isFinite);
  return values.length ? Math.max(...values) : 100;
}

export function matchesQuery(model) {
  if (!state.query) return true;
  const aliases = Array.isArray(model.externalModelAliases)
    ? model.externalModelAliases.join(" ")
    : "";
  const haystack = `${model.model} ${model.modelKey || ""} ${model.creator} ${model.slug} ${aliases}`.toLowerCase();
  return haystack.includes(state.query);
}

export function matchesSourceFilter(model) {
  if (state.sourceFilter === "all") return true;
  return sourceType(model) === state.sourceFilter;
}

export function dedupeByBestVariant(models) {
  const best = new Map();
  for (const model of models) {
    const current = best.get(model.variantGroup);
    if (!current || isPreferredVariant(model, current)) {
      best.set(model.variantGroup, model);
    }
  }
  return [...best.values()];
}

export function isPreferredVariant(candidate, current) {
  const candidatePriority = Number(candidate.variantPriority || 0);
  const currentPriority = Number(current.variantPriority || 0);
  if (candidatePriority !== currentPriority) {
    return candidatePriority > currentPriority;
  }
  return candidate.score > current.score;
}

export function modelDisplayScore(model) {
  return Number.isFinite(model?.displayScore) ? model.displayScore : model?.score;
}

export function formatModelDisplayScore(model) {
  const value = modelDisplayScore(model);
  if (!Number.isFinite(value)) return tr("notAvailable");
  return model?.isPrecomputedScoreRanking && Number.isFinite(value)
    ? value.toFixed(3)
    : formatNumber(value);
}

export function modelScoreBarValue(model) {
  const value = Number.isFinite(model?.scoreBarValue) ? model.scoreBarValue : model?.score;
  return clamp(Number(value) || 0, 0, 100);
}

export function rankRows(models) {
  const sorted = [...models].sort(compareRankingRows);
  if (
    sorted.length
    && sorted.every((model) => (
      model.isPrecomputedScoreRanking
      && Number.isInteger(model.scoreRank)
      && model.scoreRank > 0
    ))
  ) {
    return sorted.map((model) => ({
      ...model,
      rank: model.scoreRank,
    }));
  }
  let previousScore = null;
  let currentRank = 0;
  return sorted.map((model, index) => {
    if (previousScore === null || model.score !== previousScore) {
      currentRank = index + 1;
      previousScore = model.score;
    }
    return {
      ...model,
      rank: currentRank,
    };
  });
}

export function compareRankingRows(a, b) {
  const scoreDifference = b.score - a.score;
  if (scoreDifference) return scoreDifference;
  if (
    a.isPrecomputedScoreRanking
    && b.isPrecomputedScoreRanking
    && Number.isInteger(a.scoreRank)
    && Number.isInteger(b.scoreRank)
  ) {
    const generatedRankDifference = a.scoreRank - b.scoreRank;
    if (generatedRankDifference) return generatedRankDifference;
  }
  if (a.customMethodRanking && b.customMethodRanking) {
    const worstDifference = Number(a.customRankMax) - Number(b.customRankMax);
    if (worstDifference) return worstDifference;
    const bestDifference = Number(a.customRankMin) - Number(b.customRankMin);
    if (bestDifference) return bestDifference;
  }
  return String(a.modelKey || a.slug || a.model).localeCompare(String(b.modelKey || b.slug || b.model));
}

export function defaultCoreBoardWeights() {
  const selected = state.data?.leaderboard?.boardWeights || {
    coding: 24,
    "agentic-tool-work": 24,
    "hard-reasoning": 25,
    "knowledge-science": 17,
    "instruction-context": 10,
  };
  return Object.fromEntries(customBoardOrder.map((boardId) => [boardId, Number(selected[boardId])]));
}

export function resetCustomConfiguration() {
  state.customToolMode = "method-rank";
  state.customMethodWeights = { rasch: 25, sparseRasch: 25, twopl: 25, denseRasch: 25 };
  state.customMethodAggregator = "mean";
  state.customBoardWeights = defaultCoreBoardWeights();
  state.customBoardAggregator = "arithmetic";
  state.customWeightPresetId = "benchmark-lab";
  state.customCalculationMethod = "geometric";
  state.customNormalizationMethod = "relative-best";
  state.customWeights = customWeightsForPreset(state.customWeightPresetId);
  applyMissingModePreset("coverage025");
}

export function applyMissingModePreset(mode) {
  const preset = missingModePresets[mode] || missingModePresets.coverage025;
  state.customMissingMode = mode;
  state.customMissingBaseMode = mode;
  state.customPenaltyMax = preset.penalty;
  state.customMinCoveragePct = preset.minCoverage;
  state.customCoverageDiscountExponent = preset.coverageDiscountExponent;
  state.customWeakPriorRatio = preset.weakPriorRatio;
}

export function syncMissingModePreset() {
  state.customMissingMode = matchingMissingModePreset() || "manual";
}

export function matchingMissingModePreset() {
  return missingModePresetOrder.find((mode) => {
    const preset = missingModePresets[mode];
    return mode === state.customMissingBaseMode
      && Number(preset.penalty) === Number(state.customPenaltyMax)
      && Number(preset.minCoverage) === Number(state.customMinCoveragePct)
      && Number(preset.coverageDiscountExponent || 0) === Number(state.customCoverageDiscountExponent || 0)
      && Number(preset.weakPriorRatio || 0) === Number(state.customWeakPriorRatio || 0);
  });
}

export function customWeightsForPreset(presetId) {
  const weights = Object.fromEntries(customMetricGroups().map((group) => [group.id, 0]));
  const preset = customWeightPresetDefinition(presetId);
  if (preset?.weights) {
    for (const group of customMetricGroups()) {
      weights[group.id] = Math.max(...group.metrics.map((metric) => Number(preset.weights[metric.key] || 0)), 0);
    }
    return weights;
  }

  const groups = customMetricGroups().filter((group) => customWeightPresetMatchesGroup(presetId, group));
  const weight = groups.length > 0 ? 100 / groups.length : 0;
  for (const group of groups) weights[group.id] = weight;
  return weights;
}

export function customWeightPresetMetricCount(presetId) {
  return Object.values(customWeightsForPreset(presetId)).filter((weight) => weight > 0).length;
}

export function customWeightPresetMatchesGroup(presetId, group) {
  const haystack = group.metrics
    .map((metric) => `${metric.key} ${metric.label} ${metric.category || ""}`)
    .join(" ")
    .toLowerCase();
  if (presetId === "aa-intelligence") {
    return group.metrics.some((metric) => !String(metric.key).startsWith("benchmark:"));
  }
  if (presetId === "aa-coding") {
    return /\b(coding|code|swe|scicode|livecodebench|terminal|repository|software)\b/.test(haystack);
  }
  if (presetId === "aa-agentic") {
    return /\b(agent|agentic|tool|computer|workflow|browse|search|gdpval|terminal|tau|apex|itbench|mcp|osworld|bfcl|finance)\b/.test(haystack);
  }
  return false;
}

export function sourceMetricKeys(source) {
  const knownMetrics = new Set(state.data.metrics.map((metric) => metric.key));
  return (source.relatedMetrics || []).filter((key) => knownMetrics.has(key));
}

export function customWeightPresetDefinition(presetId) {
  if (presetId === "benchmark-lab") return state.data.presets.custom;
  if (presetId === customManualWeightPresetId) return null;
  return state.data.presets[presetId];
}

export function customToolTranslationId(mode) {
  return {
    "method-rank": "methodRank",
    "board-score": "boardScore",
    "benchmark-lab": "benchmarkLab",
  }[mode] || "methodRank";
}

export function customWeightItemLabel(id, kind) {
  if (kind === "method") return tr(`customMethodNames.${id}`);
  const key = {
    coding: "coding",
    "agentic-tool-work": "agenticToolWork",
    "hard-reasoning": "hardReasoning",
    "knowledge-science": "knowledgeScience",
    "instruction-context": "instructionContext",
  }[id];
  return tr(`customBoardNames.${key}`);
}

export function customBoardEvidenceMeta(boardId) {
  const size = Number(state.data?.leaderboard?.boardItemPoolSizes?.[boardId]);
  return Number.isFinite(size) ? `${size} items` : "IRT";
}

export function customMissingModeLabel() {
  if (state.customMissingMode === "manual") {
    return `${tr("manualCustomStrategy")} · ${tr(`missingModes.${state.customMissingBaseMode}`)}`;
  }
  return tr(`missingModes.${state.customMissingMode}`);
}

export function customMetricGroups() {
  if (state.customMetricGroupsCache) return state.customMetricGroupsCache;
  const groups = new Map();
  for (const metric of state.data.metrics || []) {
    const id = metricGroupId(metric);
    if (!groups.has(id)) {
      groups.set(id, {
        id,
        label: metric.label,
        metrics: [],
        defaultWeight: 0,
      });
    }
    const group = groups.get(id);
    group.metrics.push(metric);
    group.defaultWeight = Math.max(group.defaultWeight, Number(metric.defaultWeight || 0));
  }
  state.customMetricGroupsCache = [...groups.values()].map((group) => ({
    ...group,
    coverage: metricGroupCoverageCount(group.metrics),
  }));
  return state.customMetricGroupsCache;
}

export function metricGroupId(metric) {
  return String(metric.label || metric.key || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function metricGroupCoverageCount(metrics) {
  return (state.data.models || []).filter((model) => (
    metrics.some((metric) => Number.isFinite(model.scores?.[metric.key]))
  )).length;
}

export function customMetricGroupValue(model, group, normalization = "raw") {
  const canonicalWeights = state.data.presets.custom?.weights || {};
  const canonicalMetrics = group.metrics.filter((metric) => Number(canonicalWeights[metric.key] || 0) > 0);
  const metrics = canonicalMetrics.length ? canonicalMetrics : group.metrics;
  const values = metrics
    .map((metric) => scoreValueForMetric(metric.key, model.scores?.[metric.key], normalization))
    .filter(Number.isFinite);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function customMetricGroupPriorValue(group, normalization, priorRatio) {
  if (normalization === "relative-best") return priorRatio;
  const cacheKey = group.id;
  let baseline = Number(state.customRawPriorBaselineCache[cacheKey]);
  if (!Number.isFinite(baseline)) {
    const values = (state.data.models || [])
      .map((model) => customMetricGroupValue(model, group, "raw"))
      .filter(Number.isFinite);
    baseline = values.length ? Math.max(...values, 0) : 0;
    state.customRawPriorBaselineCache[cacheKey] = baseline;
  }
  return baseline * priorRatio;
}

export function handleCustomAction(action) {
  if (action === "export") {
    exportCustomConfiguration();
    return;
  }
  const weights = activeCustomWeights();
  if (action === "equalize") {
    const keys = Object.keys(weights);
    const value = keys.length ? 100 / keys.length : 0;
    keys.forEach((key) => { weights[key] = value; });
  } else if (action === "normalize") {
    const total = Object.values(weights).reduce((sum, value) => sum + Math.max(Number(value || 0), 0), 0);
    if (total > 0) Object.keys(weights).forEach((key) => { weights[key] = Math.max(Number(weights[key] || 0), 0) * 100 / total; });
  } else if (action === "clear") {
    Object.keys(weights).forEach((key) => { weights[key] = 0; });
  } else if (action === "restore") {
    restoreActiveCustomDefaults();
  }
  if (state.customToolMode === "benchmark-lab" && action !== "restore") state.customWeightPresetId = customManualWeightPresetId;
  triggerRenderWeights();
  triggerRenderResults(state.data.presets.custom);
  els.weightsGrid.querySelector(`[data-custom-action="${action}"]`)?.focus();
}

export function activeCustomWeights() {
  if (state.customToolMode === "method-rank") return state.customMethodWeights;
  if (state.customToolMode === "board-score") return state.customBoardWeights;
  return state.customWeights;
}

export function restoreActiveCustomDefaults() {
  if (state.customToolMode === "method-rank") {
    state.customMethodWeights = { rasch: 25, sparseRasch: 25, twopl: 25, denseRasch: 25 };
    state.customMethodAggregator = "mean";
  } else if (state.customToolMode === "board-score") {
    state.customBoardWeights = defaultCoreBoardWeights();
    state.customBoardAggregator = "arithmetic";
  } else {
    state.customWeightPresetId = "benchmark-lab";
    state.customWeights = customWeightsForPreset(state.customWeightPresetId);
    state.customCalculationMethod = "geometric";
    state.customNormalizationMethod = "relative-best";
    applyMissingModePreset("coverage025");
  }
}

export function exportCustomConfiguration() {
  const payload = {
    version: 1,
    toolMode: state.customToolMode,
    methodRank: { aggregator: state.customMethodAggregator, weights: state.customMethodWeights },
    boardScore: { aggregator: state.customBoardAggregator, weights: state.customBoardWeights },
    benchmarkLab: {
      weightPreset: state.customWeightPresetId,
      calculation: state.customCalculationMethod,
      normalization: state.customNormalizationMethod,
      missingMode: state.customMissingMode,
      missingBaseMode: state.customMissingBaseMode,
      penaltyMax: state.customPenaltyMax,
      coverageDiscountExponent: state.customCoverageDiscountExponent,
      weakPriorRatio: state.customWeakPriorRatio,
      minCoveragePct: state.customMinCoveragePct,
      weights: state.customWeights,
    },
  };
  const json = `${JSON.stringify(payload, null, 2)}\n`;
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(json).catch(() => {});
  const blob = new Blob([json], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = `ainsights-custom-${state.customToolMode}.json`;
  link.click();
  URL.revokeObjectURL(href);
  const status = els.weightsGrid.querySelector("[data-custom-export-status]");
  if (status) status.textContent = tr("customActions.exported");
}

export function rankForPreset(model, presetId) {
  const preset = state.data.presets[presetId];
  if (!preset) return null;
  const ranked = rankRows(scoreModels(preset, presetId));
  return ranked.find((row) => sameModelIdentity(row, model)) || null;
}

export function metricRank(metricKey, model) {
  const rows = state.data.models
    .map((candidate) => ({ candidate, value: candidate.scores?.[metricKey] }))
    .filter((row) => Number.isFinite(row.value))
    .sort((a, b) => b.value - a.value || a.candidate.model.localeCompare(b.candidate.model));
  let previousValue = null;
  let currentRank = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (previousValue === null || row.value !== previousValue) {
      currentRank = index + 1;
      previousValue = row.value;
    }
    if (sameModelIdentity(row.candidate, model)) return currentRank;
  }
  return null;
}

export function scoreRankMeta(model) {
  if (!model.rank) return tr("notAvailable");
  const preset = state.data.presets[state.presetId];
  const total = preset ? scoreModels(preset).length : 0;
  return total ? `#${model.rank}/${total}` : `#${model.rank}`;
}

export function valueRankMeta(model, accessor, descending, directionKey) {
  const rank = valueRank(model, accessor, { descending });
  if (!rank) return tr("notAvailable");
  return `#${rank.rank}/${rank.total} · ${tr(`detailRows.${directionKey}`)}`;
}

export function valueRank(model, accessor, options = {}) {
  const target = accessor(model);
  if (!Number.isFinite(target)) return null;
  const descending = options.descending !== false;
  const rows = state.data.models
    .map((candidate) => ({ candidate, value: accessor(candidate) }))
    .filter((row) => Number.isFinite(row.value))
    .sort((a, b) => (descending ? b.value - a.value : a.value - b.value) || a.candidate.model.localeCompare(b.candidate.model));
  return rankFromRows(rows, model);
}

export function rankFromRows(rows, model) {
  let previousValue = null;
  let currentRank = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (previousValue === null || row.value !== previousValue) {
      currentRank = index + 1;
      previousValue = row.value;
    }
    if (sameModelIdentity(row.candidate, model)) {
      return { rank: currentRank, total: rows.length };
    }
  }
  return null;
}

export function compactValueRank(model, accessor, descending) {
  const rank = valueRank(model, accessor, { descending });
  return rank ? `#${rank.rank}/${rank.total}` : "";
}
