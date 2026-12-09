/** AInsights frontend module: pages/providers.js */

import { copy, lookup, tr } from "../i18n.js";
import { firstFinite, formatBillingPrice, formatUnitPrice, normalizedPricingCatalogOffers, pricingCurrencyFor, pricingLocalUnitLabel, pricingOfferUnitLabel, pricingPlanTypeGroup, pricingProviderComparisonRows, pricingQuotaLabel, pricingUsdFromLocal, providerPricingCatalog, uniquePlansFromOffers } from "../pricing.js";
import { DEFAULT_LANGUAGE, els, state } from "../state.js";
import { compactNumber, escapeHtml, formatDate, initials, renderIcon } from "../utils.js";

export function renderPricingProvidersPage(ranked) {
  if (!els.pricingProviderDetail) return;
  document.title = `${tr("pricingProvidersTitle")} · ${tr("pageTitle")}`;
  const catalog = providerPricingCatalog();
  const offers = normalizedPricingCatalogOffers();
  const filter = state.pricingProviderFilter;
  const providerQuery = state.pricingProviderQuery || "";
  const modelQuery = state.pricingModelQuery || "";
  const visibleProviders = pricingProviderComparisonRows(offers, filter, {
    providerQuery,
    modelQuery,
  });
  const visibleModelOffers = visibleProviders.flatMap((row) => row.modelOffers);
  const mappedModels = new Set(visibleModelOffers.map((row) => row.modelSlug));
  const comparableCount = visibleModelOffers.filter(({ offer }) => (
    offer.comparable && Number.isFinite(offer.effectivePrice)
  )).length;
  const planCount = new Set(visibleProviders.flatMap((row) => [
    ...row.plans.map((plan) => plan.id),
    ...row.offers.map((offer) => offer.planId),
  ])).size;
  const asOf = catalog.asOf || catalog.updatedAt || state.data.generatedAt;

  els.pricingProviderDetail.innerHTML = `
    <section class="pricing-provider-hero">
      <div>
        <p class="eyebrow">AInsights Providers</p>
        <h2>${escapeHtml(tr("pricingProvidersTitle"))}</h2>
        <p>${escapeHtml(tr("pricingProvidersSubtitle"))}</p>
      </div>
      <span>${escapeHtml(tr("pricingAsOf", { date: formatDate(asOf) }))}</span>
    </section>

    <section class="pricing-provider-stats" aria-label="${escapeHtml(tr("pricingProvidersTitle"))}">
      ${renderPricingProviderStat("network", tr("pricingProvidersStats.providers"), visibleProviders.length)}
      ${renderPricingProviderStat("database", tr("pricingProvidersStats.plans"), planCount)}
      ${renderPricingProviderStat("dollar", tr("pricingProvidersStats.comparable"), comparableCount)}
      ${renderPricingProviderStat("code", tr("pricingProvidersStats.models"), mappedModels.size)}
    </section>

    <section class="pricing-provider-controls">
      <div class="pricing-provider-control-row">
        <div class="segmented-control" role="group" aria-label="${escapeHtml(tr("pricingProvidersTitle"))}">
          ${["all", "token", "subscription", "coding"].map((type) => `
            <button type="button" data-pricing-provider-filter="${escapeHtml(type)}" aria-pressed="${type === filter}">${escapeHtml(tr(`pricingPlanTypes.${type}`))}</button>
          `).join("")}
        </div>
        <div class="pricing-provider-searches">
          ${renderPricingProviderSearch(
            "provider",
            tr("pricingProviderSearchLabel"),
            tr("pricingProviderSearchPlaceholder"),
            providerQuery,
          )}
          ${renderPricingProviderSearch(
            "model",
            tr("pricingModelSearchLabel"),
            tr("pricingModelSearchPlaceholder"),
            modelQuery,
          )}
        </div>
      </div>
      <p>${escapeHtml(tr("pricingMethodNote"))}</p>
    </section>

    <section class="pricing-provider-grid">
      ${visibleProviders.length
        ? visibleProviders.map(renderPricingProviderCard).join("")
        : `<p class="pricing-provider-search-empty">${escapeHtml(tr("pricingProviderSearchEmpty"))}</p>`}
    </section>
  `;

  els.pricingProviderDetail.querySelectorAll("[data-pricing-provider-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      state.pricingProviderFilter = button.dataset.pricingProviderFilter || "all";
      renderPricingProvidersPage(ranked);
    });
  });
  els.pricingProviderDetail.querySelectorAll("[data-pricing-provider-search]").forEach((input) => {
    input.addEventListener("input", () => {
      const kind = input.dataset.pricingProviderSearch;
      const key = kind === "model" ? "pricingModelQuery" : "pricingProviderQuery";
      const selectionStart = input.selectionStart;
      const selectionEnd = input.selectionEnd;
      state[key] = input.value;
      renderPricingProvidersPage(ranked);
      const nextInput = els.pricingProviderDetail.querySelector(`[data-pricing-provider-search="${kind}"]`);
      nextInput?.focus({ preventScroll: true });
      if (nextInput && Number.isInteger(selectionStart) && Number.isInteger(selectionEnd)) {
        nextInput.setSelectionRange(selectionStart, selectionEnd);
      }
    });
  });
}

export function renderPricingProviderSearch(kind, label, placeholder, value) {
  return `
    <label class="pricing-provider-search">
      <span>${escapeHtml(label)}</span>
      <input
        type="search"
        value="${escapeHtml(value)}"
        placeholder="${escapeHtml(placeholder)}"
        data-pricing-provider-search="${escapeHtml(kind)}"
        autocomplete="off"
      />
    </label>
  `;
}

export function renderPricingProviderStat(icon, label, value) {
  return `
    <article>
      ${renderIcon(icon)}
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(compactNumber(value))}</strong>
    </article>
  `;
}

export function renderPricingProviderCard(row) {
  const { provider, plans, offers, modelOffers, cheapest, mappedModels } = row;
  const typeLabel = lookup(copy[state.language]?.pricingProviderTypes || {}, provider.type)
    || lookup(copy[DEFAULT_LANGUAGE]?.pricingProviderTypes || {}, provider.type)
    || provider.type;
  const planRows = plans.length ? plans : uniquePlansFromOffers(offers);
  const sourceUrl = provider.pricingUrl || offers.find((offer) => offer.sourceUrl)?.sourceUrl || "";
  const cheapestMeta = cheapest
    ? `${pricingOfferUnitLabel(cheapest)}${cheapest.estimated ? ` · ${tr("pricingLabels.estimate")}` : ""}`
    : "";
  return `
    <article class="pricing-provider-card">
      <header>
        <span class="pricing-provider-mark">${escapeHtml(initials(provider.name))}</span>
        <span>
          <h3>${escapeHtml(provider.name)}</h3>
          <em>${escapeHtml(typeLabel)}</em>
        </span>
        ${sourceUrl ? `<a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noreferrer" aria-label="${escapeHtml(`${provider.name} ${tr("pricingSource")}`)}">${renderIcon("arrowUpRight")}</a>` : ""}
      </header>
      <div class="pricing-provider-summary">
        <span><em>${escapeHtml(tr("pricingLabels.models"))}</em><strong>${escapeHtml(compactNumber(mappedModels))}</strong></span>
        <span><em>${escapeHtml(tr("priceComparableShort"))}</em><strong>${escapeHtml(cheapest ? formatUnitPrice(cheapest.effectivePrice) : "—")}</strong>${cheapestMeta ? `<small>${escapeHtml(cheapestMeta)}</small>` : ""}</span>
        <span><em>${escapeHtml(tr("pricingLabels.offers"))}</em><strong>${escapeHtml(compactNumber(modelOffers.length))}</strong></span>
      </div>
      <div class="pricing-provider-plans">
        ${planRows.map(renderPricingPlanChip).join("")}
      </div>
      <div class="pricing-provider-offers">
        <h4>${escapeHtml(tr("pricingProviderOffers"))}</h4>
        <div class="pricing-provider-offer-list" tabindex="0" aria-label="${escapeHtml(`${provider.name} ${tr("pricingProviderOffers")}`)}">
          ${modelOffers.length ? modelOffers.map(renderPricingProviderOfferRow).join("") : `<p>${escapeHtml(tr("pricingProviderNoOffers"))}</p>`}
        </div>
      </div>
      ${provider.note ? `<p class="pricing-provider-note">${escapeHtml(provider.note)}</p>` : ""}
    </article>
  `;
}

export function renderPricingPlanChip(plan) {
  const currency = pricingCurrencyFor({}, { currency: plan.currency });
  const monthlyLocal = currency === "USD" ? null : firstFinite(plan.monthlyPriceLocal, plan.billing?.monthlyLocal);
  const annualLocal = currency === "USD" ? null : firstFinite(plan.annualPriceLocal, plan.annualTotalLocal, plan.billing?.annualLocal);
  const monthlyEquivalentLocal = currency === "USD" ? null : firstFinite(
    plan.annualEquivalentMonthlyLocal,
    plan.quarterlyEquivalentMonthlyLocal,
  );
  const monthlyPublished = firstFinite(plan.monthlyUsd, plan.monthlyPriceUsd, plan.billing?.monthlyUsd, plan.billing?.amount);
  const annualPublished = firstFinite(plan.annualUsd, plan.annualPriceUsd, plan.billing?.annualUsd);
  const monthlyEquivalentPublished = firstFinite(plan.annualEquivalentMonthlyUsd);
  const monthly = Number.isFinite(monthlyPublished) ? monthlyPublished : pricingUsdFromLocal(monthlyLocal, currency);
  const annual = Number.isFinite(annualPublished) ? annualPublished : pricingUsdFromLocal(annualLocal, currency);
  const monthlyEquivalent = Number.isFinite(monthlyEquivalentPublished)
    ? monthlyEquivalentPublished
    : pricingUsdFromLocal(monthlyEquivalentLocal, currency);
  const meta = [
    Number.isFinite(monthly) || Number.isFinite(monthlyLocal)
      ? `${formatBillingPrice(monthly, monthlyLocal, currency)} ${tr("pricingPerMonth")}` : "",
    Number.isFinite(annual) || Number.isFinite(annualLocal)
      ? `${formatBillingPrice(annual, annualLocal, currency)} ${tr("pricingPerYear")}` : "",
    Number.isFinite(monthlyEquivalent) || Number.isFinite(monthlyEquivalentLocal)
      ? `${tr("pricingMonthlyEquivalent")} ${formatBillingPrice(monthlyEquivalent, monthlyEquivalentLocal, currency)}` : "",
    pricingQuotaLabel(plan),
  ].filter(Boolean).join(" · ");
  return `
    <span class="pricing-plan-chip">
      <strong>${escapeHtml(plan.name || plan.id)}</strong>
      <em>${escapeHtml(meta || tr(`pricingPlanTypes.${pricingPlanTypeGroup(plan.type || plan.billingType)}`))}</em>
    </span>
  `;
}

export function renderPricingProviderOfferRow(modelOffer) {
  const { offer, modelSlug, model } = modelOffer;
  const modelLabel = model?.model || modelSlug || tr("notAvailable");
  const priceUnit = pricingOfferUnitLabel(offer);
  const localUnit = pricingLocalUnitLabel(offer.localEffectivePrice, offer.currency);
  const estimate = offer.estimated ? ` · ${tr("pricingLabels.estimate")}` : "";
  const displayOnly = !offer.comparable && Number.isFinite(offer.effectivePrice)
    ? ` · ${tr("pricingLabels.displayOnly")}`
    : "";
  const entitlement = offer.quotaLabel ? ` · ${offer.quotaLabel}` : "";
  const offerMeta = `${offer.planName}${estimate}${displayOnly}${entitlement}`;
  return `
    <span class="pricing-provider-offer-row">
      <span><strong>${escapeHtml(modelLabel)}</strong><em title="${escapeHtml(offerMeta)}">${escapeHtml(offerMeta)}</em></span>
      <b>${escapeHtml(formatUnitPrice(offer.effectivePrice))}<small>${escapeHtml(`${priceUnit}${localUnit ? ` · ${localUnit}` : ""}`)}</small></b>
    </span>
  `;
}
