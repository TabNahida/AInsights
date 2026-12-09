"""Sparse JSON serialization and page-scoped static data sharding for docs/data/."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from .pricing import compute_cheapest_offers_by_slug

BUCKET_COUNT = 32

_SLIM_PROFILE_DROP_KEYS = frozenset(
    {
        "coreItems",
        "extensionItems",
        "boardWeights",
        "bonusCapRule",
        "boardItemPoolSizes",
        "extensionItemPoolSizes",
        "boardItemPoolSizesByMethod",
        "scoreScale",
        "rankingKey",
    }
)
_SLIM_BOARD_DROP_KEYS = frozenset(
    {
        "coreItems",
        "scoredItems",
        "itemPoolSize",
        "coreItemPoolSize",
        "extensionItemPoolSize",
        "weight",
    }
)


def bucket_for_slug(slug: str) -> str:
    """Deterministic 32-way bucket id ('00'..'1f'), mirrored identically in JS."""

    total = 0
    for idx, ch in enumerate(str(slug or ""), start=1):
        total = (total + ord(ch) * idx) & 0xFFFFFFFF
    return format(total % BUCKET_COUNT, "02x")


def short_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def compact_json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def sparse_scores(scores: dict[str, Any] | None) -> dict[str, Any]:
    return {
        key: value
        for key, value in (scores or {}).items()
        if value is not None
    }


def sparse_models_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Return a full-schema payload with null score entries omitted (~94% smaller scores)."""

    slim_models = []
    for model in payload.get("models", []):
        row = dict(model)
        row["scores"] = sparse_scores(model.get("scores"))
        slim_models.append(row)
    return {**payload, "models": slim_models}


def _slim_ranking_profile(profile: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(profile, dict):
        return None
    out: dict[str, Any] = {}
    for key, value in profile.items():
        if key in _SLIM_PROFILE_DROP_KEYS:
            continue
        if key == "boards" and isinstance(value, dict):
            out["boards"] = {
                board_id: {
                    bk: bv
                    for bk, bv in board.items()
                    if bk not in _SLIM_BOARD_DROP_KEYS
                }
                for board_id, board in value.items()
            }
        elif key == "methods" and isinstance(value, dict):
            out["methods"] = {
                method_key: {
                    "auditRank": method.get("auditRank"),
                    "evidenceRank": method.get("evidenceRank"),
                    "score": method.get("score"),
                }
                for method_key, method in value.items()
                if isinstance(method, dict)
            }
        else:
            out[key] = value
    return out


def _index_scores(model: dict[str, Any], key_set: set[str]) -> dict[str, Any]:
    scores = model.get("scores") or {}
    return {
        key: value
        for key in key_set
        if (value := scores.get(key)) is not None
    }


def _subset_pricing_for_slugs(
    provider_pricing: dict[str, Any],
    slugs: set[str],
) -> dict[str, Any]:
    offers = [
        offer
        for offer in provider_pricing.get("offers", [])
        if any(s in slugs for s in (offer.get("modelSlugs") or []))
    ]
    provider_ids = {str(o.get("providerId") or "") for o in offers}
    plan_ids = {str(o.get("planId") or "") for o in offers if o.get("planId")}
    source_ids: set[str] = set()
    for o in offers:
        if o.get("sourceId"):
            source_ids.add(str(o["sourceId"]))
        for sid in o.get("sourceIds") or []:
            if sid:
                source_ids.add(str(sid))
        for variant in o.get("planVariants") or []:
            if isinstance(variant, dict):
                if variant.get("planId"):
                    plan_ids.add(str(variant["planId"]))
                for sid in variant.get("sourceIds") or []:
                    if sid:
                        source_ids.add(str(sid))
    providers = [
        p for p in provider_pricing.get("providers", []) if p.get("id") in provider_ids
    ]
    plans = [p for p in provider_pricing.get("plans", []) if p.get("id") in plan_ids]
    for plan in plans:
        if plan.get("sourceId"):
            source_ids.add(str(plan["sourceId"]))
        for sid in plan.get("sourceIds") or []:
            if sid:
                source_ids.add(str(sid))
    sources = [
        s for s in provider_pricing.get("sources", []) if s.get("id") in source_ids
    ]
    return {
        "version": provider_pricing.get("version", 1),
        "asOf": provider_pricing.get("asOf"),
        "currency": provider_pricing.get("currency", "USD"),
        "exchangeRates": provider_pricing.get("exchangeRates") or {},
        "rateSemantics": provider_pricing.get("rateSemantics") or {},
        "workloadScenario": provider_pricing.get("workloadScenario") or {},
        "providers": providers,
        "plans": plans,
        "offers": offers,
        "sources": sources,
    }


def build_sharded_payloads(payload: dict[str, Any]) -> dict[str, Any]:
    """Split the full site payload into fast, page-scoped static JSON shards."""

    provider_pricing = payload.get("providerPricing") or {}
    cheapest_by_slug = compute_cheapest_offers_by_slug(provider_pricing)
    leaderboard = payload.get("leaderboard") or {}
    core_keys: set[str] = {"MMMU-Pro"}
    for keys in (leaderboard.get("coreItems") or {}).values():
        core_keys.update(keys)

    index_models: list[dict[str, Any]] = []
    buckets_models: dict[str, dict[str, Any]] = {
        format(i, "02x"): {} for i in range(BUCKET_COUNT)
    }
    bucket_slugs: dict[str, set[str]] = {
        format(i, "02x"): set() for i in range(BUCKET_COUNT)
    }

    for model in payload.get("models", []):
        slug = str(model.get("slug") or "")
        bucket = bucket_for_slug(slug)
        non_null_scores = sparse_scores(model.get("scores"))
        index_entry: dict[str, Any] = {
            "modelKey": model.get("modelKey"),
            "model": model.get("model"),
            "variantGroup": model.get("variantGroup"),
            "variantPriority": model.get("variantPriority"),
            "isReasoning": model.get("isReasoning"),
            "slug": slug,
            "creator": model.get("creator"),
            "releaseDate": model.get("releaseDate"),
            "modelUrl": model.get("modelUrl"),
            "contextWindowTokens": model.get("contextWindowTokens"),
            "openSourceCategorization": model.get("openSourceCategorization"),
            "openSourceType": model.get("openSourceType"),
            "modelIcon": model.get("modelIcon"),
            "medianOutputSpeed": model.get("medianOutputSpeed"),
            "aa": sparse_scores(model.get("aa")),
            "aaCostUsd": model.get("aaCostUsd"),
            "pricing": sparse_scores(model.get("pricing")),
            "scores": _index_scores(model, core_keys),
            "scoreCount": len(non_null_scores),
            "bucket": bucket,
        }
        if model.get("inputModalities"):
            index_entry["inputModalities"] = model["inputModalities"]
        if model.get("outputModalities"):
            index_entry["outputModalities"] = model["outputModalities"]
        if model.get("externalOnly"):
            index_entry["externalOnly"] = True
        if model.get("externalModelAliases"):
            index_entry["externalModelAliases"] = model["externalModelAliases"]
        if model.get("visionBenchmarks"):
            index_entry["visionBenchmarks"] = model["visionBenchmarks"]
        if slug in cheapest_by_slug:
            index_entry["cheapestOffer"] = cheapest_by_slug[slug]
        slim_rp = _slim_ranking_profile(model.get("rankingProfile"))
        if slim_rp is not None:
            index_entry["rankingProfile"] = slim_rp
        slim_erp = _slim_ranking_profile(model.get("exactRankingProfile"))
        if slim_erp is not None:
            index_entry["exactRankingProfile"] = slim_erp
        index_models.append(index_entry)

        detail_entry: dict[str, Any] = {
            "slug": slug,
            "scores": non_null_scores,
            "externalBenchmarks": model.get("externalBenchmarks") or [],
        }
        if model.get("modelDetails"):
            detail_entry["modelDetails"] = model["modelDetails"]
        if model.get("visionBenchmarks"):
            detail_entry["visionBenchmarks"] = model["visionBenchmarks"]
        if model.get("rankingProfile"):
            detail_entry["rankingProfile"] = model["rankingProfile"]
        if model.get("exactRankingProfile"):
            detail_entry["exactRankingProfile"] = model["exactRankingProfile"]
        if model.get("officialModelSourceId"):
            detail_entry["officialModelSourceId"] = model["officialModelSourceId"]
        if model.get("externalModelSourceId"):
            detail_entry["externalModelSourceId"] = model["externalModelSourceId"]
        buckets_models[bucket][slug] = detail_entry
        bucket_slugs[bucket].add(slug)

    # Light index payload (Home, Full Ranking, Provider, Contribute)
    index_payload = {
        "version": payload.get("version", 2),
        "generatedAt": payload.get("generatedAt"),
        "source": payload.get("source"),
        "defaultPreset": payload.get("defaultPreset"),
        "defaultDedupe": payload.get("defaultDedupe"),
        "presets": payload.get("presets"),
        "scoreBaselines": payload.get("scoreBaselines"),
        "summary": payload.get("summary"),
        "leaderboard": leaderboard,
        "pricingMeta": {
            "asOf": provider_pricing.get("asOf"),
            "currency": provider_pricing.get("currency", "USD"),
            "workloadScenario": provider_pricing.get("workloadScenario") or {},
            "providerCount": len(provider_pricing.get("providers") or []),
            "offerCount": len(provider_pricing.get("offers") or []),
        },
        "externalSources": [
            {
                key: src[key]
                for key in (
                    "id",
                    "label",
                    "icon",
                    "url",
                    "category",
                    "coverage",
                    "focus",
                    "note",
                    "scoreStatus",
                    "relatedMetrics",
                    "benchmarkIds",
                )
                if key in src
            }
            for src in payload.get("externalSources", [])
            if "official" not in str(src.get("category") or "").lower()
        ],
        "models": index_models,
    }

    # Benchmarks & Custom Lab payload (all sparse score vectors + full metrics/sources metadata)
    scores_by_slug = {
        str(m.get("slug") or ""): sparse_scores(m.get("scores"))
        for m in payload.get("models", [])
    }
    external_benchmarks_by_slug = {
        str(m.get("slug") or ""): [
            {
                key: entry[key]
                for key in (
                    "benchmarkId",
                    "metricKey",
                    "value",
                    "sourceId",
                    "sourceLabel",
                    "sourceUrl",
                    "variantScoped",
                    "modelScoreEligible",
                    "evidenceEligible",
                    "effort",
                    "displayOnly",
                    "sharedFromVariant",
                    "configurationConfidence",
                    "configurationNote",
                    "agentHarness",
                    "harness",
                    "scoreSelection",
                )
                if key in entry and entry[key] not in ("", None)
            }
            for entry in (m.get("externalBenchmarks") or [])
        ]
        for m in payload.get("models", [])
        if m.get("externalBenchmarks")
    }
    benchmarks_payload = {
        "version": payload.get("version", 2),
        "generatedAt": payload.get("generatedAt"),
        "metrics": payload.get("metrics") or [],
        "metricBaselines": payload.get("metricBaselines") or {},
        "externalSources": payload.get("externalSources") or [],
        "externalBenchmarks": payload.get("externalBenchmarks") or [],
        "scoresBySlug": scores_by_slug,
        "externalBenchmarksBySlug": external_benchmarks_by_slug,
    }

    # Full provider pricing payload (loaded only on providers.html)
    pricing_payload = {
        "version": payload.get("version", 2),
        "generatedAt": payload.get("generatedAt"),
        "providerPricing": provider_pricing,
    }

    # Per-bucket model detail payloads (loaded on demand on model.html / compare.html)
    buckets_payloads = {
        bucket_id: {
            "bucket": bucket_id,
            "generatedAt": payload.get("generatedAt"),
            "models": buckets_models[bucket_id],
            "providerPricing": _subset_pricing_for_slugs(
                provider_pricing, bucket_slugs[bucket_id]
            ),
        }
        for bucket_id in sorted(buckets_models)
    }

    return {
        "index": index_payload,
        "benchmarks": benchmarks_payload,
        "pricing": pricing_payload,
        "buckets": buckets_payloads,
    }


def write_sharded_data(payload: dict[str, Any], data_dir: Path) -> dict[str, Any]:
    """Write all sharded JSON files + manifest.json and return the manifest dict."""

    shards = build_sharded_payloads(payload)
    data_dir.mkdir(parents=True, exist_ok=True)
    models_dir = data_dir / "models"
    models_dir.mkdir(parents=True, exist_ok=True)

    index_text = compact_json(shards["index"])
    (data_dir / "index.json").write_text(index_text, encoding="utf-8")
    index_hash = short_hash(index_text)

    benchmarks_text = compact_json(shards["benchmarks"])
    (data_dir / "benchmarks.json").write_text(benchmarks_text, encoding="utf-8")
    benchmarks_hash = short_hash(benchmarks_text)

    pricing_text = compact_json(shards["pricing"])
    (data_dir / "pricing.json").write_text(pricing_text, encoding="utf-8")
    pricing_hash = short_hash(pricing_text)

    # Remove stale 1-char bucket files if bucket count changed
    for stale in models_dir.glob("*.json"):
        if stale.stem not in shards["buckets"]:
            stale.unlink(missing_ok=True)
    bucket_files: dict[str, str] = {}
    for bucket_id, bucket_data in shards["buckets"].items():
        bucket_text = compact_json(bucket_data)
        (models_dir / f"{bucket_id}.json").write_text(bucket_text, encoding="utf-8")
        bucket_files[bucket_id] = f"models/{bucket_id}.json?v={short_hash(bucket_text)}"

    manifest = {
        "version": payload.get("version", 2),
        "generatedAt": payload.get("generatedAt"),
        "bucketCount": BUCKET_COUNT,
        "summary": payload.get("summary") or {},
        "files": {
            "index": f"index.json?v={index_hash}",
            "benchmarks": f"benchmarks.json?v={benchmarks_hash}",
            "pricing": f"pricing.json?v={pricing_hash}",
            "buckets": bucket_files,
        },
    }
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    (data_dir / "manifest.json").write_bytes(manifest_text.encode("utf-8"))
    manifest["manifestVersion"] = short_hash(manifest_text)
    return manifest
