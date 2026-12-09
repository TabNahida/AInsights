"""Provider pricing catalogue loader, supplement merger, and summary calculator."""

from __future__ import annotations

import copy
import json
import math
from pathlib import Path
from typing import Any

from .constants import NON_WORD_RE


def load_provider_pricing(path: Path | None) -> dict[str, Any]:
    """Load the separately maintained provider/plan pricing catalogue."""

    if path is None or not path.exists():
        return {
            "version": 1,
            "asOf": None,
            "currency": "USD",
            "workloadScenario": {},
            "providers": [],
            "plans": [],
            "offers": [],
            "sources": [],
        }
    catalogue = json.loads(path.read_text(encoding="utf-8"))
    supplement_names = list(catalogue.pop("supplements", []))
    for supplement_name in supplement_names:
        supplement_path = (path.parent / str(supplement_name)).resolve()
        if supplement_path.parent != path.parent.resolve():
            raise ValueError(
                f"Provider pricing supplement must stay in {path.parent}: "
                f"{supplement_name}"
            )
        if not supplement_path.exists():
            raise FileNotFoundError(
                f"Provider pricing supplement does not exist: {supplement_path}"
            )
        supplement = json.loads(supplement_path.read_text(encoding="utf-8"))
        catalogue = merge_provider_pricing_catalogue(catalogue, supplement)
    return split_provider_pricing_offers_by_model(catalogue)


def split_provider_pricing_offers_by_model(
    catalogue: dict[str, Any],
) -> dict[str, Any]:
    """Normalize every pricing offer to the one-offer/one-model grain."""

    normalized = dict(catalogue)
    offers: list[dict[str, Any]] = []
    offer_ids: set[str] = set()
    for offer in catalogue.get("offers", []):
        model_slugs = list(dict.fromkeys(offer.get("modelSlugs", [])))
        rows = model_slugs or [None]
        for index, model_slug in enumerate(rows):
            row = copy.deepcopy(offer)
            if model_slug is not None:
                row["modelSlugs"] = [model_slug]
            if index:
                safe_slug = NON_WORD_RE.sub(
                    "-", str(model_slug or "").lower()
                ).strip("-")
                if not safe_slug:
                    raise ValueError(
                        f"Cannot derive a pricing offer id from model slug: {model_slug!r}"
                    )
                row["id"] = f"{offer['id']}-{safe_slug}"
            row_id = row.get("id")
            if not row_id:
                raise ValueError("Every provider pricing offer must have an id")
            if row_id in offer_ids:
                raise ValueError(
                    f"Duplicate provider pricing offer id after model split: {row_id}"
                )
            offer_ids.add(row_id)
            offers.append(row)
    normalized["offers"] = offers
    return normalized


def publish_provider_pricing_for_models(
    catalogue: dict[str, Any],
    models: list[dict[str, Any]],
) -> dict[str, Any]:
    """Keep researched prices while publishing only offers with a model page."""

    model_slugs = {str(model.get("slug") or "") for model in models}
    return {
        **catalogue,
        "offers": [
            offer
            for offer in catalogue.get("offers", [])
            if len(offer.get("modelSlugs", [])) == 1
            and offer["modelSlugs"][0] in model_slugs
        ],
    }


def merge_provider_pricing_catalogue(
    catalogue: dict[str, Any],
    supplement: dict[str, Any],
) -> dict[str, Any]:
    """Merge a dated provider-pricing supplement by stable row IDs."""

    merged = dict(catalogue)
    removals = supplement.get("remove", {})
    replace_providers = set(supplement.get("replaceProviders", []))
    incoming_provider_ids = {
        row.get("id") for row in supplement.get("providers", [])
    }
    if not replace_providers <= incoming_provider_ids:
        missing = sorted(replace_providers - incoming_provider_ids)
        raise ValueError(
            "replaceProviders entries require a replacement provider row: "
            f"{missing}"
        )
    keyed_sections = ("providers", "plans", "offers", "sources")
    for section in keyed_sections:
        remove_ids = set(removals.get(section, []))
        incoming = list(supplement.get(section, []))
        incoming_ids = [row.get("id") for row in incoming]
        if any(not row_id for row_id in incoming_ids):
            raise ValueError(f"Every {section} supplement row must have an id")
        if len(incoming_ids) != len(set(incoming_ids)):
            raise ValueError(f"Duplicate {section} ids in provider pricing supplement")

        replacement_by_id = {row["id"]: row for row in incoming}
        rows: list[dict[str, Any]] = []
        seen: set[str] = set()
        for row in merged.get(section, []):
            row_id = row.get("id")
            if row_id in remove_ids:
                continue
            if section in {"plans", "offers"} and row.get("providerId") in replace_providers:
                continue
            rows.append(replacement_by_id.get(row_id, row))
            seen.add(row_id)
        rows.extend(row for row in incoming if row["id"] not in seen)
        merged[section] = rows

    supplement_as_of = supplement.get("asOf") or supplement.get("checkedAt")
    if supplement_as_of:
        merged["asOf"] = max(str(merged.get("asOf") or ""), str(supplement_as_of))
    if supplement.get("exchangeRates"):
        merged["exchangeRates"] = {
            **merged.get("exchangeRates", {}),
            **supplement["exchangeRates"],
        }
    for key in supplement.get("removeMetadata", []):
        merged.pop(key, None)
    for key, value in supplement.get("metadata", {}).items():
        merged[key] = value
    return merged


def _finite(value: Any) -> float | None:
    if value is None or isinstance(value, bool) or value == "":
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _first_finite(*values: Any) -> float | None:
    for value in values:
        num = _finite(value)
        if num is not None:
            return num
    return None


def _usd_from_local(value: float | None, currency: str, exchange_rates: dict[str, Any]) -> float | None:
    if value is None:
        return None
    curr = str(currency or "USD").upper()
    if curr == "USD":
        return value
    entry = exchange_rates.get(curr)
    if isinstance(entry, dict):
        usd_per_unit = _finite(entry.get("usdPerUnit"))
        if usd_per_unit is not None:
            return value * usd_per_unit
        units_per_usd = _finite(entry.get("unitsPerUsd"))
        if units_per_usd and units_per_usd > 0:
            return value / units_per_usd
    return None


def _expanded_offers(offers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    expanded: list[dict[str, Any]] = []
    for offer in offers:
        variants = offer.get("planVariants")
        if not isinstance(variants, list) or not variants:
            expanded.append(offer)
            continue
        for variant in variants:
            if not isinstance(variant, dict):
                continue
            mult = _first_finite(variant.get("rateMultiplier"), 1.0) or 1.0
            merged = {**offer, **variant}
            merged["id"] = variant.get("id") or f"{offer.get('id')}-{variant.get('planId') or 'variant'}"
            for field in (
                "inputPerMillionTokensUsd",
                "cacheReadPerMillionTokensUsd",
                "cacheHitPerMillionTokensUsd",
                "outputPerMillionTokensUsd",
                "inputPerMillionTokensLocal",
                "cacheReadPerMillionTokensLocal",
                "cacheHitPerMillionTokensLocal",
                "outputPerMillionTokensLocal",
                "effectiveUsdPerMillionTokens",
                "effectiveUsdPerMillionIncludedTokens",
                "effectiveLocalPerMillionTokens",
                "effectiveLocalPerMillionIncludedTokens",
            ):
                if field not in variant and _finite(offer.get(field)) is not None:
                    merged[field] = float(offer[field]) * mult
            expanded.append(merged)
    return expanded


def compute_cheapest_offers_by_slug(catalogue: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Precompute the verified cheapest comparable offer summary per model slug."""

    scenario = catalogue.get("workloadScenario") or {}
    weights = scenario.get("weights") or scenario.get("tokenWeights") or {}
    w_in = _first_finite(weights.get("input"), weights.get("newInput"), scenario.get("inputWeight"), 0.2) or 0.2
    w_cache = _first_finite(weights.get("cache"), weights.get("cacheRead"), weights.get("cachedInput"), scenario.get("cacheWeight"), 0.7) or 0.7
    w_out = _first_finite(weights.get("output"), scenario.get("outputWeight"), 0.1) or 0.1
    w_total = max(w_in + w_cache + w_out, 1e-9)
    w_in, w_cache, w_out = w_in / w_total, w_cache / w_total, w_out / w_total

    exchange_rates = catalogue.get("exchangeRates") or {}
    default_currency = str(catalogue.get("currency") or "USD").upper()
    display_scenario_id = catalogue.get("displayScenarioId")
    providers_by_id = {
        str(p.get("id") or ""): p for p in catalogue.get("providers", []) if p.get("id")
    }
    plans_by_id = {
        str(p.get("id") or ""): p for p in catalogue.get("plans", []) if p.get("id")
    }
    sources_by_id = {
        str(s.get("id") or ""): s for s in catalogue.get("sources", []) if s.get("id")
    }

    best: dict[str, dict[str, Any]] = {}
    for offer in _expanded_offers(catalogue.get("offers", [])):
        if offer.get("comparable") is False:
            continue
        if (offer.get("availability") or {}).get("status") == "expired":
            continue
        slugs = offer.get("modelSlugs") or []
        if len(slugs) != 1:
            continue
        slug = str(slugs[0] or "")
        if not slug:
            continue
        provider = providers_by_id.get(str(offer.get("providerId") or ""), {})
        plan = plans_by_id.get(str(offer.get("planId") or ""), {})
        source_ids = [
            *(offer.get("sourceIds") or []),
            *(plan.get("sourceIds") or []),
        ]
        if offer.get("sourceId"):
            source_ids.insert(0, offer["sourceId"])
        source = sources_by_id.get(str(source_ids[0]), {}) if source_ids else {}
        currency = str(offer.get("currency") or plan.get("currency") or default_currency).upper()

        scenario_price = None
        if display_scenario_id and isinstance(offer.get("effectivePrices"), list):
            for row in offer["effectivePrices"]:
                if isinstance(row, dict) and row.get("scenarioId") == display_scenario_id:
                    scenario_price = _finite(row.get("usdPerMillionTokens"))
                    break

        explicit_usd = _first_finite(
            offer.get("effectiveUsdPerMillionTokens"),
            offer.get("effectiveUsdPerMillionIncludedTokens"),
            offer.get("normalizedUsdPerMillionTokens"),
            offer.get("effectivePriceUsdPerMillionTokens"),
            (offer.get("effectivePrice") or {}).get("usdPerMillionTokens")
            if isinstance(offer.get("effectivePrice"), dict)
            else None,
            scenario_price,
        )
        explicit_local = _first_finite(
            offer.get("effectiveLocalPerMillionTokens"),
            offer.get("effectiveLocalPerMillionIncludedTokens"),
        )
        explicit_effective = (
            explicit_usd
            if explicit_usd is not None
            else _usd_from_local(explicit_local, currency, exchange_rates)
        )

        rates = offer.get("rates") or offer.get("rate") or {}
        local_rates = offer.get("localRates") or rates
        generic_usd = currency == "USD" or str(rates.get("currency") or "").upper() == "USD"
        in_usd = _first_finite(
            offer.get("inputPerMillionTokensUsd"),
            rates.get("inputPerMillionTokensUsd"),
            rates.get("input") if generic_usd else None,
        )
        if in_usd is None and currency != "USD":
            in_usd = _usd_from_local(
                _first_finite(offer.get("inputPerMillionTokensLocal"), local_rates.get("input")),
                currency,
                exchange_rates,
            )
        out_usd = _first_finite(
            offer.get("outputPerMillionTokensUsd"),
            rates.get("outputPerMillionTokensUsd"),
            rates.get("output") if generic_usd else None,
        )
        if out_usd is None and currency != "USD":
            out_usd = _usd_from_local(
                _first_finite(offer.get("outputPerMillionTokensLocal"), local_rates.get("output")),
                currency,
                exchange_rates,
            )
        cache_usd = _first_finite(
            offer.get("cacheReadPerMillionTokensUsd"),
            offer.get("cacheHitPerMillionTokensUsd"),
            offer.get("cachedInputPerMillionTokensUsd"),
            rates.get("cacheHitPerMillionTokensUsd"),
            rates.get("cachedInputPerMillionTokensUsd"),
            rates.get("cachedInput") if generic_usd else None,
            rates.get("cache") if generic_usd else None,
        )
        if cache_usd is None and currency != "USD":
            cache_usd = _usd_from_local(
                _first_finite(
                    offer.get("cacheReadPerMillionTokensLocal"),
                    offer.get("cacheHitPerMillionTokensLocal"),
                    local_rates.get("cache"),
                    local_rates.get("cachedInput"),
                ),
                currency,
                exchange_rates,
            )

        effective: float | None = explicit_effective
        if effective is None and in_usd is not None and out_usd is not None:
            effective_cache = cache_usd if cache_usd is not None else in_usd
            effective = in_usd * w_in + effective_cache * w_cache + out_usd * w_out
        if effective is None or effective < 0:
            continue

        unit = (
            "included"
            if _first_finite(
                offer.get("effectiveUsdPerMillionIncludedTokens"),
                offer.get("effectiveLocalPerMillionIncludedTokens"),
            )
            is not None
            else "mix"
        )
        base_plan_name = offer.get("planName") or plan.get("name") or offer.get("label") or ""
        route_label = offer.get("routeLabel") or ""
        plan_name = f"{base_plan_name} · {route_label}" if route_label else base_plan_name
        endpoint_url = (
            f"https://openrouter.ai/api/v1/models/{offer['providerModelId']}/endpoints"
            if provider.get("id") == "openrouter" and offer.get("providerModelId")
            else ""
        )
        source_url = (
            offer.get("sourceUrl")
            or endpoint_url
            or source.get("url")
            or plan.get("sourceUrl")
            or provider.get("pricingUrl")
            or provider.get("url")
            or provider.get("website")
            or ""
        )
        estimated = bool(
            offer.get("estimated")
            or offer.get("confidence") == "estimated"
            or offer.get("pricingKind") == "estimated"
            or source.get("kind") == "third-party-analysis"
            or offer.get("evidenceKind") == "community-catalog"
            or str(source.get("kind") or "").startswith("community-catalog")
        )
        provider_name = provider.get("name") or offer.get("providerName") or offer.get("providerId") or ""
        candidate = {
            "offerId": offer.get("id") or "",
            "providerId": offer.get("providerId") or provider.get("id") or "",
            "providerName": provider_name,
            "planName": plan_name,
            "planType": offer.get("planType") or plan.get("planType") or provider.get("planType") or "token",
            "effectivePrice": round(effective, 8),
            "effectiveUnit": unit,
            "estimated": estimated,
            "currency": currency,
            "sourceUrl": source_url,
        }
        current = best.get(slug)
        if current is None or (
            candidate["effectivePrice"],
            candidate["providerName"],
            candidate["planName"],
        ) < (
            current["effectivePrice"],
            current["providerName"],
            current["planName"],
        ):
            best[slug] = candidate
    return best
