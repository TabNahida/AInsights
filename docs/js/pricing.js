/** AInsights frontend module: pricing.js */

import { tr } from "./i18n.js";
import { HOME_PRICE_LIST_LIMIT, state } from "./state.js";
import { compactNumber, escapeHtml, formatMoney } from "./utils.js";

let pricingCatalogRuntimeCache = null;

export function invalidatePricingIndexes() {
  pricingCatalogRuntimeCache = null;
}

export function providerPricingCatalog() {
  return state.data?.providerPricing || {};
}

export function pricingProviders() {
  return Array.isArray(providerPricingCatalog().providers) ? providerPricingCatalog().providers : [];
}

export function pricingPlans() {
  return Array.isArray(providerPricingCatalog().plans) ? providerPricingCatalog().plans : [];
}

export function pricingSources() {
  return Array.isArray(providerPricingCatalog().sources) ? providerPricingCatalog().sources : [];
}

export function pricingCatalogIndexes() {
  const catalog = providerPricingCatalog();
  if (!pricingCatalogRuntimeCache || pricingCatalogRuntimeCache.catalog !== catalog) {
    pricingCatalogRuntimeCache = {
      catalog,
      providersById: new Map(pricingProviders().map((provider) => [provider.id, provider])),
      plansById: new Map(pricingPlans().map((plan) => [plan.id, plan])),
      sourcesById: new Map(pricingSources().map((source) => [source.id, source])),
      expandedOffers: null,
      normalizedLanguage: "",
      normalizedOffers: null,
      offersByModelSlug: null,
    };
  }
  return pricingCatalogRuntimeCache;
}

export function expandedPricingCatalogOffers() {
  const cache = pricingCatalogIndexes();
  if (cache.expandedOffers) return cache.expandedOffers;
  const offers = Array.isArray(providerPricingCatalog().offers) ? providerPricingCatalog().offers : [];
  cache.expandedOffers = offers.flatMap((offer) => {
    const variants = Array.isArray(offer.planVariants) ? offer.planVariants : [];
    const expanded = variants.map((variant) => {
      const multiplier = firstFinite(variant.rateMultiplier, 1);
      const scaled = (field) => {
        const explicit = firstFinite(variant[field]);
        const base = firstFinite(offer[field]);
        return Number.isFinite(explicit) ? explicit : (Number.isFinite(base) ? base * multiplier : null);
      };
      return {
        ...offer,
        ...variant,
        id: `${offer.id}:${variant.idSuffix || variant.planId}`,
        inputPerMillionTokensUsd: scaled("inputPerMillionTokensUsd"),
        cacheReadPerMillionTokensUsd: scaled("cacheReadPerMillionTokensUsd"),
        outputPerMillionTokensUsd: scaled("outputPerMillionTokensUsd"),
        effectiveUsdPerMillionTokens: scaled("effectiveUsdPerMillionTokens"),
        planVariants: undefined,
      };
    });
    return [{ ...offer, planVariants: undefined }, ...expanded];
  });
  return cache.expandedOffers;
}

export function pricingProviderById(providerId) {
  return pricingCatalogIndexes().providersById.get(providerId) || null;
}

export function pricingPlanById(planId) {
  return pricingCatalogIndexes().plansById.get(planId) || null;
}

export function pricingSourceById(sourceId) {
  return pricingCatalogIndexes().sourcesById.get(sourceId) || null;
}

export function catalogOfferModelSlugs(offer) {
  const direct = offer.modelSlugs || offer.appliesTo?.slugs || [];
  return [...new Set(direct)];
}

export function firstFinite(...values) {
  for (const value of values) {
    const numeric = Number(value);
    if (value !== null && value !== "" && Number.isFinite(numeric)) return numeric;
  }
  return null;
}

export function pricingCurrencyFor(offer = {}, fallback = {}) {
  const plan = pricingPlanById(offer.planId || fallback.planId) || {};
  return String(
    offer.currency
      || fallback.currency
      || plan.currency
      || providerPricingCatalog().currency
      || "USD",
  ).toUpperCase();
}

export function pricingExchangeRate(currency) {
  const normalized = String(currency || "USD").toUpperCase();
  if (normalized === "USD") return { currency: normalized, usdPerUnit: 1 };
  const entry = providerPricingCatalog().exchangeRates?.[normalized] || {};
  return {
    currency: normalized,
    usdPerUnit: firstFinite(entry.usdPerUnit),
    unitsPerUsd: firstFinite(entry.unitsPerUsd),
    asOf: entry.asOf || "",
    sourceId: entry.sourceId || "",
  };
}

export function pricingUsdFromLocal(value, currency) {
  const local = firstFinite(value);
  const rate = pricingExchangeRate(currency).usdPerUnit;
  return Number.isFinite(local) && Number.isFinite(rate) ? local * rate : null;
}

export function catalogOfferLocalRates(offer, fallback = {}) {
  const currency = pricingCurrencyFor(offer, fallback);
  if (currency === "USD") return { input: null, cache: null, output: null };
  const rates = offer.localRates || offer.rates || offer.rate || {};
  return {
    input: firstFinite(offer.inputPerMillionTokensLocal, rates.input),
    cache: firstFinite(
      offer.cacheReadPerMillionTokensLocal,
      offer.cacheHitPerMillionTokensLocal,
      rates.cache,
      rates.cachedInput,
    ),
    output: firstFinite(offer.outputPerMillionTokensLocal, rates.output),
  };
}

export function catalogOfferRates(offer, fallback = {}) {
  const rates = offer.rates || offer.rate || {};
  const currency = pricingCurrencyFor(offer, fallback);
  const genericRatesAreUsd = currency === "USD" || String(rates.currency || "").toUpperCase() === "USD";
  const localRates = catalogOfferLocalRates(offer, fallback);
  const resolved = (usdValue, localValue) => (
    Number.isFinite(usdValue) ? usdValue : pricingUsdFromLocal(localValue, currency)
  );
  const inputUsd = firstFinite(
    offer.inputPerMillionTokensUsd,
    rates.inputPerMillionTokensUsd,
    genericRatesAreUsd ? rates.input : null,
  );
  const cacheUsd = firstFinite(
    offer.cacheReadPerMillionTokensUsd,
    offer.cacheHitPerMillionTokensUsd,
    offer.cachedInputPerMillionTokensUsd,
    rates.cacheHitPerMillionTokensUsd,
    rates.cachedInputPerMillionTokensUsd,
    genericRatesAreUsd ? rates.cachedInput : null,
    genericRatesAreUsd ? rates.cache : null,
  );
  const outputUsd = firstFinite(
    offer.outputPerMillionTokensUsd,
    rates.outputPerMillionTokensUsd,
    genericRatesAreUsd ? rates.output : null,
  );
  return {
    input: resolved(inputUsd, localRates.input),
    cache: resolved(cacheUsd, localRates.cache),
    output: resolved(outputUsd, localRates.output),
  };
}

export function pricingScenarioWeights() {
  const scenario = providerPricingCatalog().workloadScenario || {};
  const weights = scenario.weights || scenario.tokenWeights || {};
  const input = firstFinite(weights.input, weights.newInput, scenario.inputWeight, 0.2);
  const cache = firstFinite(weights.cache, weights.cacheRead, weights.cachedInput, scenario.cacheWeight, 0.7);
  const output = firstFinite(weights.output, scenario.outputWeight, 0.1);
  const total = Math.max((input || 0) + (cache || 0) + (output || 0), 1e-9);
  return { input: input / total, cache: cache / total, output: output / total };
}

export function pricingBlendFromRates(rates) {
  if (!Number.isFinite(rates.input) || !Number.isFinite(rates.output)) return null;
  const weights = pricingScenarioWeights();
  const cache = Number.isFinite(rates.cache) ? rates.cache : rates.input;
  return rates.input * weights.input + cache * weights.cache + rates.output * weights.output;
}

export function catalogPlanType(provider, plan, offer) {
  const raw = plan.type || plan.displayType || plan.billingType || offer.planType || offer.pricingKind || "token";
  const providerType = String(provider.category || provider.type || "").toLowerCase();
  if (String(raw).toLowerCase() === "subscription" && providerType.includes("coding")) return "coding";
  return raw;
}

export function humanizePricingMetadataKey(key) {
  return String(key || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/^./, (character) => character.toUpperCase());
}

export function pricingMetadataLines(value, prefix = "") {
  if (value === null || value === undefined || value === "") return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => pricingMetadataLines(item, prefix));
  }
  if (typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => {
      const label = prefix
        ? `${prefix} · ${humanizePricingMetadataKey(key)}`
        : humanizePricingMetadataKey(key);
      return pricingMetadataLines(item, label);
    });
  }
  const text = typeof value === "boolean" ? (value ? "true" : "false") : String(value);
  return [prefix ? `${prefix}: ${text}` : text];
}

export function pricingQuotaLabel(subject = {}, fallback = {}) {
  const subjectExplicit = subject.quotaLabel
    || subject.quota?.label
    || subject.billing?.quotaLabel;
  if (subjectExplicit) return subjectExplicit;

  const coverageMode = String(subject.coverageMode || fallback.coverageMode || "").toLowerCase();
  if (coverageMode.includes("usage-credits")) return tr("pricingUsageCreditsOnly");
  const weeklyShare = firstFinite(
    subject.includedWeeklyLimitPercent,
    fallback.includedWeeklyLimitPercent,
    Number.isFinite(firstFinite(subject.includedWeeklyLimitShare))
      ? firstFinite(subject.includedWeeklyLimitShare) * 100
      : null,
    Number.isFinite(firstFinite(fallback.includedWeeklyLimitShare))
      ? firstFinite(fallback.includedWeeklyLimitShare) * 100
      : null,
  );
  if (Number.isFinite(weeklyShare) && weeklyShare > 0) {
    return tr("pricingWeeklyLimitShare", { percent: compactNumber(weeklyShare) });
  }

  const fallbackExplicit = fallback.quotaLabel
    || fallback.quota?.label
    || fallback.billing?.quotaLabel;
  if (fallbackExplicit) return fallbackExplicit;

  const parts = [];
  const weeklyCredits = firstFinite(subject.weeklyCredits, fallback.weeklyCredits);
  if (Number.isFinite(weeklyCredits)) {
    parts.push(tr("pricingWeeklyCredits", { credits: compactNumber(weeklyCredits) }));
  }
  const creditCurrency = pricingCurrencyFor(subject, fallback);
  const localCreditCost = firstFinite(
    subject.costPerIncludedCreditLocal,
    fallback.costPerIncludedCreditLocal,
  );
  const usdCreditCost = firstFinite(
    subject.costPerIncludedCreditUsd,
    fallback.costPerIncludedCreditUsd,
  );
  const creditCost = Number.isFinite(localCreditCost) && creditCurrency !== "USD"
    ? formatLocalPrice(localCreditCost, creditCurrency)
    : (Number.isFinite(usdCreditCost) ? formatUnitPrice(usdCreditCost) : "");
  if (creditCost) parts.push(tr("pricingPerIncludedCredit", { price: creditCost }));

  const callsPerFiveHours = firstFinite(
    subject.callsPerFiveHours,
    fallback.callsPerFiveHours,
  );
  const callsPerWeek = firstFinite(subject.callsPerWeek, fallback.callsPerWeek);
  const callsPerMonth = firstFinite(subject.callsPerMonth, fallback.callsPerMonth);
  if (Number.isFinite(callsPerFiveHours)) {
    parts.push(tr("pricingCallsPerFiveHours", { calls: compactNumber(callsPerFiveHours) }));
  }
  if (Number.isFinite(callsPerWeek)) {
    parts.push(tr("pricingCallsPerWeek", { calls: compactNumber(callsPerWeek) }));
  }
  if (Number.isFinite(callsPerMonth)) {
    parts.push(tr("pricingCallsPerMonth", { calls: compactNumber(callsPerMonth) }));
  }

  const offPeakCreditMultiplier = firstFinite(
    subject.offPeakCreditMultiplier,
    fallback.offPeakCreditMultiplier,
  );
  const offPeakLocalTime = subject.offPeakLocalTime || fallback.offPeakLocalTime || "";
  if (Number.isFinite(offPeakCreditMultiplier) && offPeakLocalTime) {
    parts.push(tr("pricingOffPeakCredits", {
      time: offPeakLocalTime,
      multiplier: compactNumber(offPeakCreditMultiplier),
    }));
  }

  return parts.join(" · ")
    || pricingIncludedTokenLabel(
      subject.includedTokensPerMonth || fallback.includedTokensPerMonth,
    );
}

export function catalogOfferPricingOverrideRows(offer) {
  const overrides = offer.pricingOverrides ?? offer.endpoint?.pricingOverrides;
  const rows = Array.isArray(overrides)
    ? overrides
    : (Array.isArray(overrides?.rows) ? overrides.rows : []);
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const minPromptTokens = firstFinite(
      row.minPromptTokens,
      row.thresholdTokens,
      row.minInputTokens,
      row.condition?.minPromptTokens,
    );
    const fallback = { planId: offer.planId, currency: pricingCurrencyFor(offer) };
    const rates = catalogOfferRates(row, fallback);
    const localRates = catalogOfferLocalRates(row, fallback);
    if (!Number.isFinite(minPromptTokens) || !Number.isFinite(rates.input) || !Number.isFinite(rates.output)) return [];
    return [{
      minPromptTokens,
      rates,
      localRates,
      currency: fallback.currency,
      effectivePrice: pricingBlendFromRates(rates),
      localEffectivePrice: pricingBlendFromRates(localRates),
      note: row.note || row.notes || row.thresholdNote || "",
    }];
  });
}

export function catalogOfferOverrideNotes(offer) {
  const explicitNotes = [
    ...pricingMetadataLines(offer.thresholdNotes || offer.endpoint?.thresholdNotes),
    ...pricingMetadataLines(offer.pricingOverrideNotes || offer.endpoint?.pricingOverrideNotes),
  ];
  const overrides = catalogOfferPricingOverrideRows(offer).length
    ? []
    : pricingMetadataLines(offer.pricingOverrides ?? offer.endpoint?.pricingOverrides);
  return [...new Set([...explicitNotes, ...overrides])];
}

export function normalizedCatalogOffer(offer) {
  const provider = pricingProviderById(offer.providerId) || {};
  const plan = pricingPlanById(offer.planId) || {};
  const rates = catalogOfferRates(offer);
  const currency = pricingCurrencyFor(offer);
  const localRates = catalogOfferLocalRates(offer);
  const sourceIds = [
    ...(Array.isArray(offer.sourceIds) ? offer.sourceIds : []),
    ...(Array.isArray(plan.sourceIds) ? plan.sourceIds : []),
  ];
  const source = pricingSourceById(sourceIds[0]) || {};
  const basePlanName = offer.planName || plan.name || tr("pricingObserved");
  const planName = offer.routeLabel ? `${basePlanName} · ${offer.routeLabel}` : basePlanName;
  const endpointSourceUrl = provider.id === "openrouter" && offer.providerModelId
    ? `https://openrouter.ai/api/v1/models/${offer.providerModelId}/endpoints`
    : "";
  const explicitEffectiveUsd = firstFinite(
    offer.effectiveUsdPerMillionTokens,
    offer.effectiveUsdPerMillionIncludedTokens,
    offer.normalizedUsdPerMillionTokens,
    offer.effectivePriceUsdPerMillionTokens,
    offer.effectivePrice?.usdPerMillionTokens,
    (offer.effectivePrices || []).find((row) => row.scenarioId === providerPricingCatalog().displayScenarioId)?.usdPerMillionTokens,
  );
  const explicitEffectiveLocal = firstFinite(
    offer.effectiveLocalPerMillionTokens,
    offer.effectiveLocalPerMillionIncludedTokens,
  );
  const explicitEffective = Number.isFinite(explicitEffectiveUsd)
    ? explicitEffectiveUsd
    : pricingUsdFromLocal(explicitEffectiveLocal, currency);
  const monthlyLocal = currency === "USD" ? null : firstFinite(
    offer.monthlyPriceLocal,
    plan.monthlyPriceLocal,
    plan.billing?.monthlyLocal,
  );
  const annualLocal = currency === "USD" ? null : firstFinite(
    offer.annualPriceLocal,
    offer.annualTotalLocal,
    plan.annualPriceLocal,
    plan.annualTotalLocal,
    plan.billing?.annualLocal,
  );
  const monthlyEquivalentLocal = currency === "USD" ? null : firstFinite(
    offer.annualEquivalentMonthlyLocal,
    offer.quarterlyEquivalentMonthlyLocal,
    plan.annualEquivalentMonthlyLocal,
    plan.quarterlyEquivalentMonthlyLocal,
  );
  const monthlyUsdPublished = firstFinite(
    offer.monthlyUsd,
    plan.monthlyUsd,
    plan.monthlyPriceUsd,
    plan.billing?.monthlyUsd,
    plan.billing?.amount,
  );
  const annualUsdPublished = firstFinite(
    offer.annualUsd,
    offer.annualPriceUsd,
    plan.annualUsd,
    plan.annualPriceUsd,
    plan.billing?.annualUsd,
  );
  const monthlyEquivalentUsdPublished = firstFinite(
    offer.annualEquivalentMonthlyUsd,
    plan.annualEquivalentMonthlyUsd,
  );
  const calculatedEffective = Number.isFinite(explicitEffective)
    ? explicitEffective
    : pricingBlendFromRates(rates);
  const hasCalculatedPrice = Number.isFinite(calculatedEffective);
  const note = [...new Set([
    ...pricingMetadataLines(offer.note || offer.notes),
    ...pricingMetadataLines(offer.calculation),
    ...pricingMetadataLines(plan.note || plan.notes),
  ])].join(" · ");
  const comparable = offer.comparable !== false
    && offer.availability?.status !== "expired"
    && hasCalculatedPrice;
  return {
    id: offer.id,
    providerId: offer.providerId || provider.id || "unknown",
    providerName: provider.name || offer.providerName || tr("unknownCreator"),
    providerType: provider.type || provider.category || "aggregator",
    planId: offer.planId || plan.id || "unknown-plan",
    planName,
    planType: catalogPlanType(provider, plan, offer),
    currency,
    rates,
    localRates,
    effectivePrice: hasCalculatedPrice ? calculatedEffective : null,
    localEffectivePrice: Number.isFinite(explicitEffectiveLocal)
      ? explicitEffectiveLocal
      : pricingBlendFromRates(localRates),
    effectiveUnit: Number.isFinite(firstFinite(
      offer.effectiveUsdPerMillionIncludedTokens,
      offer.effectiveLocalPerMillionIncludedTokens,
    )) ? "included" : "mix",
    comparable,
    estimated: Boolean(
      offer.estimated
      || offer.confidence === "estimated"
      || offer.pricingKind === "estimated"
      || source.kind === "third-party-analysis"
      || offer.evidenceKind === "community-catalog"
      || String(source.kind || "").startsWith("community-catalog")
    ),
    monthlyLocal,
    annualLocal,
    monthlyEquivalentLocal,
    monthlyUsd: Number.isFinite(monthlyUsdPublished)
      ? monthlyUsdPublished
      : pricingUsdFromLocal(monthlyLocal, currency),
    annualUsd: Number.isFinite(annualUsdPublished)
      ? annualUsdPublished
      : pricingUsdFromLocal(annualLocal, currency),
    monthlyEquivalentUsd: Number.isFinite(monthlyEquivalentUsdPublished)
      ? monthlyEquivalentUsdPublished
      : pricingUsdFromLocal(monthlyEquivalentLocal, currency),
    quotaLabel: pricingQuotaLabel(offer, plan),
    status: offer.status ?? offer.endpoint?.status ?? offer.availability?.status ?? null,
    quantization: offer.quantization || offer.endpoint?.quantization || "",
    contextLength: firstFinite(
      offer.contextLength,
      offer.contextWindow,
      offer.endpoint?.contextLength,
      offer.endpoint?.contextWindow,
    ),
    observedAt: offer.observedAt || offer.endpoint?.observedAt || "",
    dynamic: offer.dynamic ?? offer.endpoint?.dynamic ?? false,
    pricingOverrides: offer.pricingOverrides ?? offer.endpoint?.pricingOverrides ?? null,
    thresholdNotes: offer.thresholdNotes ?? offer.endpoint?.thresholdNotes ?? null,
    pricingOverrideNotes: offer.pricingOverrideNotes ?? offer.endpoint?.pricingOverrideNotes ?? null,
    pricingOverrideRows: catalogOfferPricingOverrideRows(offer),
    overrideNotes: catalogOfferOverrideNotes(offer),
    note,
    sourceUrl: offer.sourceUrl || endpointSourceUrl || source.url || plan.sourceUrl || provider.pricingUrl || provider.url || "",
    sourceLabel: source.label || source.title || source.name || offer.sourceLabel || provider.name || tr("pricingSource"),
    modelSlugs: catalogOfferModelSlugs(offer),
  };
}

export function pricingOffersForModel(model) {
  return verifiedPricingOffersForModel(model).filter((offer) => (
    Number.isFinite(offer.effectivePrice)
  ));
}

export function normalizedPricingCatalogOffers() {
  const cache = pricingCatalogIndexes();
  if (cache.normalizedOffers && cache.normalizedLanguage === state.language) {
    return cache.normalizedOffers;
  }
  const normalizedOffers = expandedPricingCatalogOffers().map(normalizedCatalogOffer);
  const offersByModelSlug = new Map();
  normalizedOffers.forEach((offer) => {
    offer.modelSlugs.forEach((modelSlug) => {
      if (!offersByModelSlug.has(modelSlug)) offersByModelSlug.set(modelSlug, []);
      offersByModelSlug.get(modelSlug).push(offer);
    });
  });
  offersByModelSlug.forEach((offers) => offers.sort((a, b) => (
    (Number.isFinite(a.effectivePrice) ? a.effectivePrice : Infinity)
      - (Number.isFinite(b.effectivePrice) ? b.effectivePrice : Infinity)
    || a.providerName.localeCompare(b.providerName)
    || a.planName.localeCompare(b.planName)
  )));
  cache.normalizedLanguage = state.language;
  cache.normalizedOffers = normalizedOffers;
  cache.offersByModelSlug = offersByModelSlug;
  return normalizedOffers;
}

export function verifiedPricingOffersForModel(model) {
  normalizedPricingCatalogOffers();
  if (!model?.slug) return [];
  return pricingCatalogIndexes().offersByModelSlug.get(model.slug) || [];
}

export function catalogOfferSupportsModel(offer, model) {
  if (!model?.slug) return false;
  return catalogOfferModelSlugs(offer).includes(model.slug);
}

export function cheapestPricingOffer(model) {
  const fromCatalog = verifiedPricingOffersForModel(model).find((offer) => (
    offer.comparable && Number.isFinite(offer.effectivePrice)
  ));
  if (fromCatalog) return fromCatalog;
  if (model?.cheapestOffer && Number.isFinite(model.cheapestOffer.effectivePrice)) {
    return { comparable: true, ...model.cheapestOffer };
  }
  return null;
}

export function pricingOfferUnitLabel(offer) {
  return tr(offer?.effectiveUnit === "included" ? "priceIncludedShort" : "priceMixShort");
}

export function priceLeaderboardRows(models, cohortSize) {
  return models.slice(0, cohortSize)
    .map((model) => ({ model, offer: cheapestPricingOffer(model) }))
    .filter((row) => row.offer)
    .sort((a, b) => a.offer.effectivePrice - b.offer.effectivePrice
      || (a.model.rank || Infinity) - (b.model.rank || Infinity)
      || a.model.slug.localeCompare(b.model.slug))
    .slice(0, HOME_PRICE_LIST_LIMIT);
}

export function formatUnitPrice(value) {
  if (!Number.isFinite(value)) return tr("notAvailable");
  const absolute = Math.abs(value);
  const digits = absolute < 0.01 ? 6 : absolute < 1 ? 4 : 2;
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 })}`;
}

export function formatLocalPrice(value, currency) {
  if (!Number.isFinite(value)) return tr("notAvailable");
  const normalized = String(currency || "").toUpperCase();
  const symbol = { CNY: "¥", EUR: "€", GBP: "£", INR: "₹", JPY: "¥", KRW: "₩" }[normalized]
    || `${normalized} `;
  const absolute = Math.abs(value);
  const digits = absolute < 0.01 ? 6 : absolute < 1 ? 4 : absolute < 100 ? 2 : 0;
  return `${symbol}${value.toLocaleString("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  })}`;
}

export function formatBillingPrice(usdValue, localValue, currency) {
  const normalized = String(currency || "USD").toUpperCase();
  if (normalized !== "USD" && Number.isFinite(localValue)) {
    const local = formatLocalPrice(localValue, normalized);
    return Number.isFinite(usdValue) ? `${local} (~${formatUnitPrice(usdValue)})` : local;
  }
  return formatUnitPrice(usdValue);
}

export function pricingLocalUnitLabel(value, currency) {
  const normalized = String(currency || "USD").toUpperCase();
  return normalized !== "USD" && Number.isFinite(value)
    ? `${formatLocalPrice(value, normalized)} / 1M`
    : "";
}

export function formatRateWithLocal(usdValue, localValue, currency) {
  const local = pricingLocalUnitLabel(localValue, currency);
  return `${formatUnitPrice(usdValue)}${local ? ` (${local})` : ""}`;
}

export function pricingIncludedTokenLabel(value) {
  const tokens = Number(value);
  return Number.isFinite(tokens) && tokens > 0
    ? `${compactNumber(tokens)} ${tr("table.tokens")} · ${tr("pricingPerMonth")}`
    : "";
}

export function pricingPlanTypeGroup(value) {
  const type = String(value || "").toLowerCase();
  if (type.includes("coding")) return "coding";
  if (type.includes("subscription") || type.includes("plan") || type.includes("quota")) return "subscription";
  return "token";
}

export function pricingSearchText(value) {
  return String(value || "").trim().toLocaleLowerCase();
}

export function pricingProviderComparisonRows(offers, filter = "all", searches = {}) {
  const providerQuery = pricingSearchText(searches.providerQuery);
  const modelQuery = pricingSearchText(searches.modelQuery);
  const rows = new Map();
  const matchesFilter = (planType) => (
    filter === "all" || pricingPlanTypeGroup(planType) === filter
  );
  const ensure = (providerId, fallback = {}) => {
    if (!rows.has(providerId)) {
      const provider = pricingProviderById(providerId) || fallback;
      rows.set(providerId, {
        provider: {
          id: providerId,
          name: provider.name || fallback.name || tr("unknownCreator"),
          type: provider.type || provider.category || fallback.type || "aggregator",
          regions: provider.regions || [],
          pricingUrl: provider.pricingUrl || provider.url || "",
          note: provider.note || provider.notes || "",
        },
        plans: pricingPlans().filter((plan) => (
          plan.providerId === providerId
          && matchesFilter(catalogPlanType(provider, plan, {}))
        )),
        offers: [],
      });
    }
    return rows.get(providerId);
  };
  pricingProviders().forEach((provider) => ensure(provider.id, provider));
  offers
    .filter((offer) => matchesFilter(offer.planType))
    .forEach((offer) => ensure(offer.providerId, {
      name: offer.providerName,
      type: offer.providerType,
    }).offers.push(offer));

  return [...rows.values()]
    .filter((row) => row.plans.length || row.offers.length)
    .filter((row) => {
      if (!providerQuery) return true;
      return pricingSearchText([
        row.provider.name,
        row.provider.id,
        row.provider.type,
      ].join(" ")).includes(providerQuery);
    })
    .map((row) => {
      const allModelOffers = pricingProviderModelOfferRows(row.offers);
      const modelOffers = modelQuery
        ? allModelOffers.filter((modelOffer) => pricingModelOfferMatchesSearch(modelOffer, modelQuery))
        : allModelOffers;
      const visiblePlanIds = new Set(modelOffers.map(({ offer }) => offer.planId));
      const visibleOffers = modelQuery
        ? row.offers.filter((offer) => visiblePlanIds.has(offer.planId))
        : row.offers;
      const visiblePlans = modelQuery
        ? row.plans.filter((plan) => visiblePlanIds.has(plan.id))
        : row.plans;
      const cheapestModelOffer = modelOffers
        .filter(({ offer }) => (
          offer.comparable
          && Number.isFinite(offer.effectivePrice)
        ))
        .sort((a, b) => (
          a.offer.effectivePrice - b.offer.effectivePrice
          || a.offer.id.localeCompare(b.offer.id)
          || a.modelSlug.localeCompare(b.modelSlug)
        ))[0] || null;
      return {
        ...row,
        plans: visiblePlans,
        offers: visibleOffers,
        modelOffers,
        cheapest: cheapestModelOffer?.offer || null,
        mappedModels: new Set(modelOffers.map((modelOffer) => modelOffer.modelSlug)).size,
      };
    })
    .filter((row) => !modelQuery || row.modelOffers.length)
    .sort((a, b) => (
      (a.cheapest ? 0 : 1) - (b.cheapest ? 0 : 1)
      || (a.cheapest?.effectivePrice ?? Infinity) - (b.cheapest?.effectivePrice ?? Infinity)
      || a.provider.name.localeCompare(b.provider.name)
    ));
}

export function pricingModelOfferMatchesSearch(modelOffer, query) {
  const { model, modelSlug } = modelOffer;
  return pricingSearchText([
    model?.model,
    model?.creator,
    model?.variantGroup,
    modelSlug,
  ].join(" ")).includes(query);
}

export function uniquePlansFromOffers(offers) {
  const seen = new Set();
  return offers.map((offer) => ({
    id: offer.planId,
    name: offer.planName,
    type: offer.planType,
    currency: offer.currency,
    monthlyUsd: offer.monthlyUsd,
    monthlyPriceLocal: offer.monthlyLocal,
    annualPriceUsd: offer.annualUsd,
    annualPriceLocal: offer.annualLocal,
    annualEquivalentMonthlyUsd: offer.monthlyEquivalentUsd,
    annualEquivalentMonthlyLocal: offer.monthlyEquivalentLocal,
    quotaLabel: offer.quotaLabel,
  })).filter((plan) => {
    if (seen.has(plan.id)) return false;
    seen.add(plan.id);
    return true;
  });
}

export function pricingProviderModelOfferRows(offers) {
  const modelBySlug = new Map((state.data?.models || []).map((model) => [model.slug, model]));
  return offers
    .flatMap((offer) => [...new Set(offer.modelSlugs || [])].map((modelSlug) => ({
      offer,
      modelSlug,
      model: modelBySlug.get(modelSlug) || null,
    })))
    .filter(({ offer }) => Number.isFinite(offer.effectivePrice))
    .sort((a, b) => (
      (a.model?.rank ?? Infinity) - (b.model?.rank ?? Infinity)
      || (a.model?.model || a.modelSlug).localeCompare(b.model?.model || b.modelSlug)
      || (Number.isFinite(a.offer.effectivePrice) ? a.offer.effectivePrice : Infinity)
        - (Number.isFinite(b.offer.effectivePrice) ? b.offer.effectivePrice : Infinity)
      || a.offer.planName.localeCompare(b.offer.planName)
      || a.offer.id.localeCompare(b.offer.id)
    ));
}

export function renderPriceCell(pricing = {}) {
  const parts = [
    [tr("table.input"), pricing.inputPerMillionTokensUsd],
    [tr("table.output"), pricing.outputPerMillionTokensUsd],
    [tr("table.cache"), pricing.cacheHitPerMillionTokensUsd],
  ];
  return `
    <div class="price-stack">
      ${parts.map(([label, value]) => `
        <span><strong>${escapeHtml(label)}</strong><b>${escapeHtml(formatMoney(value))}</b><em>${escapeHtml(tr("table.perMillion"))}</em></span>
      `).join("")}
    </div>
  `;
}
