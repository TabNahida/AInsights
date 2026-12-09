"""Model catalog assembly: AA CSV, external models, official metadata, and benchmarks."""

from __future__ import annotations

import csv
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable
from urllib.parse import urlparse

from ArtificialAnalysis.scrape_artificial_analysis import SCORE_SPECS
from ainsights.paths import (
    DEFAULT_EXTERNAL_BENCHMARKS_JSON,
    DEFAULT_PROVIDER_PRICING_JSON,
)
from benchmarks.vision_evidence import attach_vision_evidence

from .constants import (
    AA_PRESET_COLUMNS,
    AINDEX_METRIC_FALLBACKS,
    DEFAULT_AINDEX_WEIGHTS,
    EXTERNAL_SOURCES,
    FALLBACK_STRENGTH_SUFFIX_RE,
    LOCAL_LOGO_DIR,
    MODALITY_SPECS,
    MODEL_DETAIL_OVERRIDES,
    MODEL_SUFFIX_RE,
    NON_WORD_RE,
    OFFICIAL_ORGANIZATION_CREATORS,
    PROVIDER_ICON_LABELS,
    PROVIDER_LOGO_SLUGS,
    SLUG_SUFFIX_RE,
    SOURCE_URL,
    STRENGTH_SUFFIX_RE,
    VARIANT_PRIORITY_BY_SUFFIX,
    build_presets,
    external_metric_key,
    metric_payload,
)
from .pricing import load_provider_pricing
from .scoring_presets import aa_score_baseline, metric_baselines, number_or_none


def read_csv_rows(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8-sig") as handle:
        return list(csv.DictReader(handle))


def load_external_benchmarks(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {"version": 1, "sources": [], "benchmarks": [], "results": []}
    return json.loads(path.read_text(encoding="utf-8"))


def build_site_payload(
    rows: Iterable[dict[str, Any]],
    external_benchmark_data: dict[str, Any] | None = None,
    provider_pricing_data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    source_rows = list(rows)
    external_benchmark_data = external_benchmark_data or load_external_benchmarks(
        DEFAULT_EXTERNAL_BENCHMARKS_JSON
    )
    if provider_pricing_data is None:
        provider_pricing_data = load_provider_pricing(DEFAULT_PROVIDER_PRICING_JSON)
    external_benchmarks = external_benchmark_data.get("benchmarks", [])
    metric_keys = [spec.column for spec in SCORE_SPECS] + [
        external_metric_key(benchmark["id"]) for benchmark in external_benchmarks
    ]
    models = [model_payload(row, metric_keys) for row in source_rows]
    add_external_models_if_missing(models, external_benchmark_data, metric_keys)
    enrich_models_from_official_metadata(models, external_benchmark_data)
    attach_external_benchmark_scores(models, external_benchmark_data)
    attach_vision_evidence(models)
    apply_metric_fallbacks(models, AINDEX_METRIC_FALLBACKS)
    baselines = metric_baselines(models, metric_keys)
    aa_intelligence_max = aa_score_baseline(models, "aa-intelligence")

    return {
        "version": 2,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": {
            "label": "Artificial Analysis + independent benchmark pool",
            "url": SOURCE_URL,
            "methodologyUrl": "methodology.html",
            "methodologyNote": (
                "AIndex v2 uses freshness-aware multi-pillar continuous 2PL-IRT with "
                "automatic 60-day active-anchor selection, symmetric capped specialist "
                "evidence, and cross-era historical bridge linking. Board weights are "
                "24%, 24%, 25%, 17%, 10%. Latent pillar ability maps to an intuitive "
                "0-100 expected score on the active anchor suite with empirically "
                "calibrated ±SE uncertainty intervals."
            ),
        },
        "defaultPreset": "zhihu-adjusted",
        "defaultDedupe": True,
        "metrics": [
            metric_payload(
                key,
                key,
                default_weight=DEFAULT_AINDEX_WEIGHTS.get(key, 0),
            )
            for key in [spec.column for spec in SCORE_SPECS]
        ]
        + [
            metric_payload(
                external_metric_key(benchmark["id"]),
                benchmark.get("label") or benchmark["id"],
                default_weight=DEFAULT_AINDEX_WEIGHTS.get(
                    external_metric_key(benchmark["id"]),
                    0,
                ),
                source="benchmark",
                category=benchmark.get("category") or "Benchmark",
                unit=benchmark.get("unit") or "%",
                icon=benchmark.get("icon") or "",
            )
            for benchmark in external_benchmarks
        ],
        "presets": build_presets(),
        "metricBaselines": baselines,
        "scoreBaselines": {
            "aaIntelligenceMax": aa_intelligence_max,
        },
        "externalSources": external_sources_payload(external_benchmark_data),
        "externalBenchmarks": external_benchmarks,
        "providerPricing": provider_pricing_data,
        "models": models,
        "summary": {
            "modelRows": len(models),
            "variantGroups": len({model["variantGroup"] for model in models}),
            "sourceTypes": source_type_counts(models),
        },
    }


def variant_group(model: str, slug: str = "") -> str:
    base = FALLBACK_STRENGTH_SUFFIX_RE.sub(" (with fallback)", model or "")
    base = STRENGTH_SUFFIX_RE.sub("", base).strip()
    if not base and slug:
        base = SLUG_SUFFIX_RE.sub("", slug).replace("-", " ")
    normalized = NON_WORD_RE.sub(" ", base.lower()).strip()
    return normalized or (slug or model or "").lower()


def variant_priority(model: str, slug: str = "") -> int:
    suffix = variant_suffix(model, slug)
    if suffix is None:
        return VARIANT_PRIORITY_BY_SUFFIX["default"]
    return VARIANT_PRIORITY_BY_SUFFIX.get(suffix, VARIANT_PRIORITY_BY_SUFFIX["default"])


def external_sources_payload(external_benchmark_data: dict[str, Any]) -> list[dict[str, Any]]:
    sources = [dict(source) for source in EXTERNAL_SOURCES]
    benchmarks = {
        benchmark["id"]: benchmark
        for benchmark in external_benchmark_data.get("benchmarks", [])
        if benchmark.get("id")
    }
    results_by_source: dict[str, list[dict[str, Any]]] = {}
    for result in external_benchmark_data.get("results", []):
        source_id = result.get("sourceId")
        if source_id:
            results_by_source.setdefault(source_id, []).append(result)

    for source in external_benchmark_data.get("sources", []):
        source_id = source.get("id")
        if not source_id:
            continue
        results = results_by_source.get(source_id, [])
        benchmark_ids = sorted(
            {result.get("benchmarkId") for result in results if result.get("benchmarkId")}
        )
        related_metrics = [external_metric_key(benchmark_id) for benchmark_id in benchmark_ids]
        benchmark_labels = [
            benchmarks[benchmark_id].get("label", benchmark_id)
            for benchmark_id in benchmark_ids
            if benchmark_id in benchmarks
        ]
        focus = ", ".join(benchmark_labels[:6])
        if len(benchmark_labels) > 6:
            focus += f", +{len(benchmark_labels) - 6}"
        model_aliases = [str(alias) for alias in source.get("modelAliases", []) if alias]
        model_keys = [str(key) for key in source.get("modelKeys", []) if key]
        coverage = f"{len(results)} model-benchmark scores"
        if not results:
            coverage = source.get("coverage") or (
                f"{len(model_aliases) + len(model_keys)} model references"
                if model_aliases or model_keys
                else "0 model-benchmark scores"
            )
        sources.append(
            {
                "id": source_id,
                "label": source.get("label") or source_id,
                "icon": initials(source.get("label") or source_id),
                "url": source.get("url") or "",
                "category": source.get("category") or "Benchmark",
                "coverage": coverage,
                "focus": focus or source.get("note") or "Benchmark evaluation reference.",
                "note": source.get("note") or source.get("collectionStatus") or "",
                "scoreStatus": "benchmark"
                if related_metrics
                else source.get("scoreStatus") or "reference",
                "defaultWeight": 0,
                "relatedMetrics": related_metrics,
                "benchmarkIds": benchmark_ids,
                "modelAliases": model_aliases,
                "modelKeys": model_keys,
            }
        )
    return sources


def add_external_models_if_missing(
    models: list[dict[str, Any]],
    external_benchmark_data: dict[str, Any],
    metric_keys: list[str],
) -> None:
    results_by_source: dict[str, list[dict[str, Any]]] = {}
    for result in external_benchmark_data.get("results", []):
        source_id = str(result.get("sourceId") or "")
        if source_id:
            results_by_source.setdefault(source_id, []).append(result)

    for source in external_benchmark_data.get("sources", []):
        if not _source_can_add_external_model(source):
            continue
        source_id = str(source.get("id") or "")
        if not source_id:
            continue
        owned_results = [
            result
            for result in results_by_source.get(source_id, [])
            if _usable_external_model_result(result)
            and _result_belongs_to_source_model(result, source)
        ]
        if not owned_results:
            continue

        exact_aliases = _external_model_exact_aliases(source)
        lookup_aliases = exact_aliases or _external_source_model_aliases(source)
        if not lookup_aliases or find_external_benchmark_model(models, lookup_aliases):
            continue

        model = _external_model_payload(source, metric_keys)
        if model is not None:
            models.append(model)


def enrich_models_from_official_metadata(
    models: list[dict[str, Any]],
    external_benchmark_data: dict[str, Any],
) -> None:
    for source in external_benchmark_data.get("sources", []):
        metadata = source.get("modelMetadata")
        if not isinstance(metadata, dict) or not metadata:
            continue
        aliases = _external_model_exact_aliases(source)
        model = find_external_benchmark_model(models, aliases)
        if model is None:
            continue

        model_url = str(metadata.get("modelUrl") or source.get("url") or "").strip()
        if model_url:
            model["modelUrl"] = model_url

        context_tokens = number_or_none(metadata.get("contextWindowTokens"))
        if context_tokens is not None:
            model["contextWindowTokens"] = context_tokens

        category = _external_open_source_category(metadata, source)
        if category:
            model["openSourceCategorization"] = category
            model["openSourceType"] = open_source_type(category)

        if not model.get("releaseDate"):
            release_date = str(
                metadata.get("releaseDate") or source.get("createdAt") or ""
            ).strip()
            model["releaseDate"] = release_date.split("T", 1)[0]

        details = dict(model.get("modelDetails") or {})
        details.update(dict(metadata.get("modelDetails") or {}))
        modality_details = dict(details.get("modalities") or {})
        for metadata_key, payload_key, direction in (
            ("inputModalities", "inputModalities", "input"),
            ("outputModalities", "outputModalities", "output"),
        ):
            values = metadata.get(metadata_key)
            if not isinstance(values, list):
                continue
            flags = modality_flags_from_list(values)
            model[payload_key] = modality_labels(flags, [])
            modality_details[direction] = flags
        if modality_details:
            details["modalities"] = modality_details
        if details:
            model["modelDetails"] = details

        model["externalModelAliases"] = _dedupe_strings(
            [
                *(model.get("externalModelAliases") or []),
                *_external_source_model_aliases(source),
            ]
        )
        model["officialModelSourceId"] = str(source.get("id") or "")


def _source_can_add_external_model(source: dict[str, Any]) -> bool:
    if bool_or_none(source.get("addModelIfMissing")) is True:
        return True
    if bool_or_none(source.get("autoDiscovered")) is not True:
        return False
    if "official" not in str(source.get("category") or "").lower():
        return False
    metadata = source.get("modelMetadata") or {}
    return bool(
        source.get("modelId")
        or source.get("organization")
        or source.get("vendor")
        or metadata.get("creator")
    )


def _usable_external_model_result(result: dict[str, Any]) -> bool:
    return (
        result.get("modelScoreEligible") is not False
        and bool(result.get("benchmarkId"))
        and number_or_none(result.get("value")) is not None
    )


def _result_belongs_to_source_model(
    result: dict[str, Any],
    source: dict[str, Any],
) -> bool:
    source_keys = {
        key
        for alias in _external_source_model_aliases(source)
        if (key := match_key(alias))
    }
    result_keys = {
        key
        for alias in [result.get("model"), *(result.get("modelAliases") or [])]
        if (key := match_key(alias))
    }
    return bool(source_keys & result_keys)


def _external_model_exact_aliases(source: dict[str, Any]) -> list[str]:
    metadata = source.get("modelMetadata") or {}
    exact = _dedupe_strings(
        [
            metadata.get("slug"),
            metadata.get("modelKey"),
            metadata.get("model"),
        ]
    )
    if exact:
        return exact
    return _dedupe_strings(
        [metadata.get("displayName"), *(metadata.get("aliases") or [])]
    )


def _external_source_model_aliases(source: dict[str, Any]) -> list[str]:
    metadata = source.get("modelMetadata") or {}
    return _dedupe_strings(
        [
            *_external_model_exact_aliases(source),
            metadata.get("displayName"),
            *(metadata.get("aliases") or []),
            *(source.get("modelKeys") or []),
            source.get("modelId"),
            *(source.get("modelAliases") or []),
        ]
    )


def _dedupe_strings(values: Iterable[Any]) -> list[str]:
    output: list[str] = []
    seen: set[str] = set()
    for value in values:
        text = str(value or "").strip()
        key = match_key(text)
        if not text or not key or key in seen:
            continue
        seen.add(key)
        output.append(text)
    return output


def _external_model_payload(
    source: dict[str, Any],
    metric_keys: list[str],
) -> dict[str, Any] | None:
    metadata = dict(source.get("modelMetadata") or {})
    aliases = _external_source_model_aliases(source)
    model = str(
        metadata.get("model")
        or metadata.get("displayName")
        or next(iter(source.get("modelAliases") or []), "")
        or str(source.get("modelId") or "").rsplit("/", 1)[-1]
    ).strip()
    if not model:
        return None
    slug = str(metadata.get("slug") or "").strip() or re.sub(
        r"-+",
        "-",
        re.sub(r"[^a-z0-9]+", "-", model.lower()),
    ).strip("-")
    if not slug:
        return None

    organization = str(
        metadata.get("creator")
        or source.get("organization")
        or source.get("vendor")
        or ""
    ).strip()
    creator = OFFICIAL_ORGANIZATION_CREATORS.get(organization.lower(), organization)
    release_date = str(
        metadata.get("releaseDate") or source.get("createdAt") or ""
    ).strip()
    if "T" in release_date:
        release_date = release_date.split("T", 1)[0]
    is_reasoning = bool_or_none(metadata.get("isReasoning"))
    if is_reasoning is None:
        effort = str(source.get("effort") or "").strip().lower()
        is_reasoning = bool(
            effort
            and effort not in {"none", "off", "non-reasoning", "non-thinking"}
        ) or str(metadata.get("modelKey") or "").rstrip().endswith("[R]")

    row = {
        "model_key": metadata.get("modelKey") or model,
        "model": model,
        "is_reasoning": "true" if is_reasoning else "false",
        "slug": slug,
        "creator": creator,
        "release_date": release_date,
        "model_url": metadata.get("modelUrl") or source.get("url") or "",
        "context_window_tokens": metadata.get("contextWindowTokens"),
        "open_source_categorization": _external_open_source_category(metadata, source),
        "creator_logo_small_url": metadata.get("creatorLogoSmallUrl") or "",
        "creator_color": metadata.get("creatorColor") or "",
    }
    payload = model_payload(row, metric_keys)
    payload["externalOnly"] = True
    payload["externalModelSourceId"] = str(source.get("id") or "")
    payload["externalModelAliases"] = aliases

    details = dict(payload.get("modelDetails") or {})
    details.update(dict(metadata.get("modelDetails") or {}))
    input_modalities = metadata.get("inputModalities")
    output_modalities = metadata.get("outputModalities")
    if isinstance(input_modalities, list) or isinstance(output_modalities, list):
        modality_details = dict(details.get("modalities") or {})
        if isinstance(input_modalities, list):
            input_flags = modality_flags_from_list(input_modalities)
            payload["inputModalities"] = modality_labels(input_flags, [])
            modality_details["input"] = input_flags
        if isinstance(output_modalities, list):
            output_flags = modality_flags_from_list(output_modalities)
            payload["outputModalities"] = modality_labels(output_flags, [])
            modality_details["output"] = output_flags
        details["modalities"] = modality_details
    if details:
        payload["modelDetails"] = details
    return payload


def _external_open_source_category(
    metadata: dict[str, Any],
    source: dict[str, Any],
) -> str:
    explicit = str(metadata.get("openSourceCategorization") or "").strip()
    if explicit:
        return explicit
    tags = [str(tag).lower() for tag in (source.get("tags") or [])]
    permissive_licenses = {"apache-2.0", "bsd-2-clause", "bsd-3-clause", "mit"}
    for tag in tags:
        if not tag.startswith("license:"):
            continue
        return (
            "permissive"
            if tag.partition(":")[2] in permissive_licenses
            else "open-weights"
        )
    return ""


def attach_external_benchmark_scores(
    models: list[dict[str, Any]],
    external_benchmark_data: dict[str, Any],
) -> None:
    for model in models:
        model["externalBenchmarks"] = []

    sources_by_id = {
        str(source.get("id") or ""): source
        for source in external_benchmark_data.get("sources", [])
        if source.get("id")
    }
    _attach_external_benchmark_scores_impl(models, external_benchmark_data, sources_by_id)


def _attach_external_benchmark_scores_impl(
    models: list[dict[str, Any]],
    external_benchmark_data: dict[str, Any],
    sources_by_id: dict[str, dict[str, Any]],
) -> None:
    selected: dict[
        tuple[int, str],
        tuple[tuple[int, int, int, int], dict[str, Any], float],
    ] = {}
    reference_selected: dict[
        tuple[int, str, str],
        tuple[tuple[int, int, int, int], dict[str, Any], float],
    ] = {}
    model_by_identity = {id(model): model for model in models}

    for ordinal, result in enumerate(external_benchmark_data.get("results", [])):
        value = number_or_none(result.get("value"))
        benchmark_id = result.get("benchmarkId")
        if value is None or not benchmark_id:
            continue
        source = sources_by_id.get(str(result.get("sourceId") or ""), {})
        result_aliases = result.get("modelAliases") or [result.get("model")]
        if _result_belongs_to_source_model(result, source):
            result_aliases = [
                *_external_model_exact_aliases(source),
                *result_aliases,
            ]
        model = find_external_benchmark_model(models, result_aliases)
        if model is None:
            continue
        key = external_metric_key(str(benchmark_id))
        priority = external_result_priority(result, source, ordinal)
        if result.get("modelScoreEligible") is False:
            if bool_or_none(source.get("displayReferenceScores")) is not True:
                continue
            reference_key = (id(model), key, str(result.get("sourceId") or ""))
            current = reference_selected.get(reference_key)
            if current is None or priority > current[0]:
                reference_selected[reference_key] = (priority, result, value)
            continue
        selection_key = (id(model), key)
        current = selected.get(selection_key)
        if current is None or priority > current[0]:
            selected[selection_key] = (priority, result, value)

    attached = [
        (model_identity, key, priority, result, value, True)
        for (model_identity, key), (priority, result, value) in selected.items()
    ]
    attached.extend(
        (model_identity, key, priority, result, value, False)
        for (model_identity, key, _source_id), (priority, result, value)
        in reference_selected.items()
    )
    for model_identity, key, _, result, value, score_eligible in sorted(
        attached, key=lambda entry: entry[2][-1]
    ):
        model = model_by_identity[model_identity]
        benchmark_id = result.get("benchmarkId")
        source = sources_by_id.get(str(result.get("sourceId") or ""), {})
        raw_variant_scoped = (
            result.get("variantScoped")
            if "variantScoped" in result
            else source.get("variantScoped")
        )
        if score_eligible:
            model["scores"][key] = value
        entry = {
            "benchmarkId": benchmark_id,
            "metricKey": key,
            "label": result.get("benchmarkLabel") or benchmark_id,
            "value": value,
            "unit": result.get("unit") or "%",
            "sourceId": result.get("sourceId") or "",
            "sourceLabel": result.get("sourceLabel") or source.get("label") or "",
            "sourceUrl": result.get("sourceUrl") or source.get("url") or "",
            "variantScoped": bool_or_none(raw_variant_scoped) is True,
            "modelScoreEligible": score_eligible,
            "evidenceEligible": result.get("evidenceEligible") is not False,
            "effort": result.get("effort") or source.get("effort") or "",
            "systemScore": bool(result.get("systemScore")),
            "configurationNote": result.get("configurationNote") or "",
            "configurationConfidence": (
                result.get("configurationConfidence")
                or source.get("configurationConfidence")
                or ""
            ),
        }
        if not score_eligible:
            entry["displayOnly"] = True
        for metadata_key in (
            "derived",
            "estimated",
            "fitted",
            "imputed",
            "interpolated",
            "method",
            "provenance",
            "scoreOrigin",
            "scoreType",
            "valueOrigin",
            "valueType",
            "scoreSelection",
            "configurationConfidence",
            "agentHarness",
            "harness",
            "harnessVariant",
            "composite",
            "compositeModelResult",
            "fallbackConfigured",
            "fallbackObserved",
            "fallbackRate",
            "productEvidenceEligible",
            "pureModelEligible",
        ):
            if metadata_key in result:
                entry[metadata_key] = result[metadata_key]
        model["externalBenchmarks"].append(entry)
    share_external_benchmarks_with_variants(models)


def external_result_priority(
    result: dict[str, Any],
    source: dict[str, Any],
    ordinal: int,
) -> tuple[int, int, int, int]:
    result_aliases = {
        key
        for alias in [result.get("model"), *(result.get("modelAliases") or [])]
        if (key := match_key(alias))
    }
    source_aliases = {
        key
        for alias in [
            *(source.get("modelAliases") or []),
            *(source.get("modelKeys") or []),
        ]
        if (key := match_key(alias))
    }
    first_party = int(bool(result_aliases & source_aliases))
    explicit_priority = int(
        number_or_none(result.get("sourcePriority"))
        or number_or_none(source.get("sourcePriority"))
        or 0
    )
    official = int("official" in str(source.get("category") or "").lower())
    return first_party, explicit_priority, official, ordinal


def apply_metric_fallbacks(
    models: list[dict[str, Any]],
    fallback_specs: Iterable[dict[str, Any]],
) -> None:
    for spec in fallback_specs:
        if str(spec.get("type") or "").strip().lower() != "linear-fit":
            continue
        source_key = str(spec.get("source") or "").strip()
        target_key = str(spec.get("target") or "").strip()
        if not source_key or not target_key:
            continue
        pairs = [
            (source_value, target_value)
            for model in models
            if (source_value := number_or_none(model.get("scores", {}).get(source_key))) is not None
            and (target_value := number_or_none(model.get("scores", {}).get(target_key))) is not None
        ]
        minimum_pairs = int(number_or_none(spec.get("minimumPairs")) or 2)
        if len(pairs) < minimum_pairs:
            continue
        mean_source = sum(source_value for source_value, _ in pairs) / len(pairs)
        mean_target = sum(target_value for _, target_value in pairs) / len(pairs)
        variance = sum((source_value - mean_source) ** 2 for source_value, _ in pairs)
        if variance <= 0:
            continue
        covariance = sum(
            (source_value - mean_source) * (target_value - mean_target)
            for source_value, target_value in pairs
        )
        slope = covariance / variance
        intercept = mean_target - slope * mean_source
        lower_bound = number_or_none(spec.get("min"))
        upper_bound = number_or_none(spec.get("max"))
        for model in models:
            if model.get("externalOnly"):
                continue
            scores = model.get("scores", {})
            if number_or_none(scores.get(target_key)) is not None:
                continue
            source_value = number_or_none(scores.get(source_key))
            if source_value is None:
                continue
            fallback_value = intercept + slope * source_value
            if lower_bound is not None:
                fallback_value = max(lower_bound, fallback_value)
            if upper_bound is not None:
                fallback_value = min(upper_bound, fallback_value)
            scores[target_key] = round(fallback_value, 4)


def share_external_benchmarks_with_variants(models: list[dict[str, Any]]) -> None:
    groups: dict[str, list[dict[str, Any]]] = {}
    for model in models:
        variant_key = str(model.get("variantGroup") or "")
        if variant_key:
            groups.setdefault(variant_key, []).append(model)

    for siblings in groups.values():
        benchmark_entries: dict[str, dict[str, Any]] = {}
        benchmark_scores: dict[str, float] = {}
        for sibling in siblings:
            for entry in sibling.get("externalBenchmarks", []):
                if entry.get("variantScoped") or entry.get("modelScoreEligible") is False:
                    continue
                key = str(entry.get("metricKey") or "")
                value = number_or_none(entry.get("value"))
                if key and value is not None and key not in benchmark_scores:
                    benchmark_scores[key] = value
                    benchmark_entries[key] = entry

        if not benchmark_scores:
            continue

        for sibling in siblings:
            existing_entries = {
                str(entry.get("metricKey") or "")
                for entry in sibling.get("externalBenchmarks", [])
            }
            for key, value in benchmark_scores.items():
                if number_or_none(sibling.get("scores", {}).get(key)) is None:
                    sibling["scores"][key] = value
                if key in existing_entries:
                    continue
                entry = dict(benchmark_entries[key])
                entry["sharedFromVariant"] = True
                sibling["externalBenchmarks"].append(entry)
                existing_entries.add(key)


def find_external_benchmark_model(
    models: list[dict[str, Any]],
    aliases: Iterable[Any],
) -> dict[str, Any] | None:
    normalized_aliases = [key for alias in aliases if (key := match_key(alias))]
    by_model_key: dict[str, dict[str, Any]] = {}
    by_model: dict[str, dict[str, Any]] = {}
    by_slug: dict[str, dict[str, Any]] = {}
    for model in models:
        for value, index in (
            (model.get("modelKey"), by_model_key),
            (model.get("model"), by_model),
            (model.get("slug"), by_slug),
        ):
            key = match_key(value)
            if key and key not in index:
                index[key] = model

    for key in normalized_aliases:
        for index in (by_model_key, by_model, by_slug):
            if key in index:
                return index[key]
    return None


def model_payload(row: dict[str, Any], metric_keys: list[str]) -> dict[str, Any]:
    model = str(row.get("model") or "")
    slug = str(row.get("slug") or "")
    creator = str(row.get("creator") or "")
    open_source_categorization = str(row.get("open_source_categorization") or "")
    scores = {key: number_or_none(row.get(key)) for key in metric_keys}
    aa_scores = {
        key: number_or_none(row.get(column)) for key, column in AA_PRESET_COLUMNS.items()
    }
    pricing = pricing_payload(row)
    detail_payload = model_detail_payload(row)

    payload = {
        "modelKey": row.get("model_key") or model,
        "model": model,
        "variantGroup": variant_group(model, slug),
        "variantPriority": variant_priority(model, slug),
        "isReasoning": str(row.get("is_reasoning") or "").lower() == "true",
        "slug": slug,
        "creator": creator,
        "releaseDate": row.get("release_date") or "",
        "modelUrl": row.get("model_url") or "",
        "contextWindowTokens": number_or_none(row.get("context_window_tokens")),
        "openSourceCategorization": open_source_categorization,
        "openSourceType": open_source_type(open_source_categorization),
        "modelIcon": model_icon(creator, model, row),
        "medianOutputSpeed": number_or_none(row.get("median_output_speed")),
        "aa": aa_scores,
        "aaCostUsd": pricing["aaIndexCostUsd"],
        "pricing": pricing,
        "scores": scores,
        "externalBenchmarks": [],
    }
    if detail_payload:
        payload.update(detail_payload)
    return payload


def model_detail_payload(row: dict[str, Any]) -> dict[str, Any]:
    slug = str(row.get("slug") or "").strip()
    model = str(row.get("model") or "").strip()
    model_key = str(row.get("model_key") or "").strip()
    override = (
        MODEL_DETAIL_OVERRIDES.get(slug)
        or MODEL_DETAIL_OVERRIDES.get(model)
        or MODEL_DETAIL_OVERRIDES.get(model_key)
        or {}
    )
    input_flags = modality_flags_from_row(row, "input")
    output_flags = modality_flags_from_row(row, "output")
    if input_flags is None and override.get("inputModalities"):
        input_flags = modality_flags_from_list(override.get("inputModalities") or [])
    if output_flags is None and override.get("outputModalities"):
        output_flags = modality_flags_from_list(override.get("outputModalities") or [])

    if not override and input_flags is None and output_flags is None:
        return {}
    details = dict(override.get("modelDetails") or {})
    if input_flags is not None or output_flags is not None:
        details["modalities"] = {
            "input": input_flags or {},
            "output": output_flags or {},
        }
    return {
        "inputModalities": modality_labels(
            input_flags, override.get("inputModalities") or ["Text"]
        ),
        "outputModalities": modality_labels(
            output_flags, override.get("outputModalities") or ["Text"]
        ),
        "modelDetails": details,
    }


def modality_flags_from_row(row: dict[str, Any], direction: str) -> dict[str, bool] | None:
    values: dict[str, bool] = {}
    saw_value = False
    for key, _label, _icon in MODALITY_SPECS:
        raw = row.get(f"{direction}_modality_{key}")
        parsed = bool_or_none(raw)
        if parsed is None:
            continue
        values[key] = parsed
        saw_value = True
    return values if saw_value else None


def modality_flags_from_list(values: Iterable[Any]) -> dict[str, bool]:
    normalized = {match_key(value) for value in values}
    flags: dict[str, bool] = {}
    for key, label, icon in MODALITY_SPECS:
        aliases = {key, match_key(label), match_key(icon)}
        if key == "speech":
            aliases.update({"audio", "sound", "voice"})
        flags[key] = bool(normalized & aliases)
    return flags


def modality_labels(flags: dict[str, bool] | None, fallback: Iterable[Any]) -> list[str]:
    if flags is None:
        return [str(value) for value in fallback if value]
    return [label for key, label, _icon in MODALITY_SPECS if flags.get(key)]


def pricing_payload(row: dict[str, Any]) -> dict[str, float | None]:
    return {
        "inputPerMillionTokensUsd": number_or_none(row.get("Input Price Per 1M Tokens (USD)")),
        "outputPerMillionTokensUsd": number_or_none(row.get("Output Price Per 1M Tokens (USD)")),
        "cacheHitPerMillionTokensUsd": number_or_none(
            row.get("Cache Hit Price Per 1M Tokens (USD)")
        ),
        "aaIndexCostUsd": number_or_none(row.get("AA Intelligence Index Cost (USD)")),
        "aaIndexInputCostUsd": number_or_none(row.get("AA Intelligence Index Input Cost (USD)")),
        "aaIndexOutputCostUsd": number_or_none(
            row.get("AA Intelligence Index Output Cost (USD)")
        ),
        "aaIndexReasoningCostUsd": number_or_none(
            row.get("AA Intelligence Index Reasoning Cost (USD)")
        ),
        "aaIndexAnswerCostUsd": number_or_none(
            row.get("AA Intelligence Index Answer Cost (USD)")
        ),
    }


def open_source_type(category: str) -> str:
    normalized = category.strip().lower()
    if not normalized:
        return "unknown"
    if normalized in {"permissive", "commercial-license"} or "open" in normalized:
        return "open"
    if "proprietary" in normalized or "closed" in normalized:
        return "closed"
    return "unknown"


def model_icon(creator: str, model: str = "", row: dict[str, Any] | None = None) -> dict[str, str]:
    title = creator.strip() or model.strip() or "Unknown"
    label = PROVIDER_ICON_LABELS.get(title) or initials(title)
    logo_filename = _logo_filename_from_row(row or {})
    slug = provider_logo_slug(title)
    icon = {
        "label": label,
        "fallbackLabel": label,
        "title": title,
        "src": f"{LOCAL_LOGO_DIR}/{logo_filename or f'{slug}_small.svg'}",
    }
    color = str((row or {}).get("creator_color") or "").strip()
    if color:
        icon["color"] = color
    return icon


def provider_logo_slug(creator: str) -> str:
    return (
        PROVIDER_LOGO_SLUGS.get(creator.strip())
        or re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", creator.strip().lower())).strip("-")
        or "unknown"
    )


def initials(value: str) -> str:
    tokens = re.findall(r"[A-Za-z0-9]+", value)
    if not tokens:
        return "AI"
    if len(tokens) == 1:
        return tokens[0][:3].upper()
    return "".join(token[0].upper() for token in tokens[:3])


def _logo_filename_from_row(row: dict[str, Any]) -> str:
    for key in ("creator_logo_small_url", "creator_logo_url"):
        value = str(row.get(key) or "").strip()
        if not value:
            continue
        filename = Path(urlparse(value).path).name
        if filename and "." in filename:
            return filename
    return ""


def match_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(value or "").lower()).strip()


def source_type_counts(models: list[dict[str, Any]]) -> dict[str, int]:
    counts = {"open": 0, "closed": 0, "unknown": 0}
    for model in models:
        source_type = str(model.get("openSourceType") or "unknown")
        counts[source_type if source_type in counts else "unknown"] += 1
    return counts


def bool_or_none(value: Any) -> bool | None:
    if isinstance(value, bool):
        return value
    text = str(value or "").strip().lower()
    if text in {"true", "1", "yes", "y"}:
        return True
    if text in {"false", "0", "no", "n"}:
        return False
    return None


def variant_suffix(model: str, slug: str) -> str | None:
    match = MODEL_SUFFIX_RE.search(model or "")
    if match:
        return normalize_variant_suffix(match.group(1))

    normalized_slug = (slug or "").lower()
    for suffix in sorted(VARIANT_PRIORITY_BY_SUFFIX, key=len, reverse=True):
        slug_suffix = suffix.replace(" ", "-")
        if normalized_slug.endswith(f"-{slug_suffix}"):
            return suffix
    return None


def normalize_variant_suffix(value: str) -> str:
    value = re.sub(r"\s+with fallback$", "", value, flags=re.IGNORECASE)
    normalized = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    if normalized in {"x-high", "extra-high", "extra-high-reasoning"}:
        return "xhigh"
    if normalized == "non-reasoning" or normalized.startswith("non-reasoning-"):
        return "non-reasoning"
    return normalized
