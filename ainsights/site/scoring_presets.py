"""Weighted-metric, frontier-group, and baseline helpers for custom/preset scoring."""

from __future__ import annotations

import math
from typing import Any, Iterable

from .constants import AINDEX_BONUS_CAP


def number_or_none(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def score_model_for_preset(
    model: dict[str, Any],
    preset: dict[str, Any],
    metrics: list[dict[str, Any]],
    metric_baselines: dict[str, Any] | None = None,
    display_scale: float | None = None,
) -> dict[str, float | int | None]:
    preset_display_scale = number_or_none(preset.get("displayScale"))
    effective_display_scale = (
        preset_display_scale if preset_display_scale is not None else display_scale
    )
    if preset["kind"] == "aa-column":
        score = number_or_none(model.get("aa", {}).get(preset["column"]))
        return {
            "score": score,
            "coverage": 1 if score is not None else 0,
            "availableWeight": 1 if score is not None else 0,
        }

    if preset["kind"] == "precomputed-ranking":
        profile = model.get("rankingProfile") or {}
        score = number_or_none(profile.get("displayScore"))
        return {
            "score": score,
            "coverage": int(profile.get("boardTestSlotsTotal") or 0),
            "availableWeight": 0,
            "rank": int(profile["publicationRank"])
            if profile.get("publicationRank") is not None
            else None,
        }

    if preset["kind"] == "frontier-groups":
        return frontier_group_score(
            model,
            preset.get("groups", []),
            method=str(preset.get("calculation") or "geometric"),
            normalization=str(preset.get("normalization") or "relative-best"),
            missing_policy=str(preset.get("missingPolicy") or "coverage-discount"),
            coverage_discount_exponent=float(preset.get("coverageDiscountExponent") or 0),
            group_metric_coverage_discount_exponent=float(
                preset.get("groupMetricCoverageDiscountExponent") or 0
            ),
            single_metric_coverage_discount_exponent=float(
                preset.get("singleMetricCoverageDiscountExponent")
                if preset.get("singleMetricCoverageDiscountExponent") is not None
                else preset.get("groupMetricCoverageDiscountExponent") or 0
            ),
            weak_prior_ratio=float(preset.get("weakPriorRatio") or 0.35),
            metric_baselines=metric_baselines,
            display_scale=effective_display_scale,
        )

    if preset["kind"] == "regular-plus-bonus":
        return regular_plus_bonus_score(
            model,
            preset.get("regularWeights", {}),
            preset.get("bonusWeights", {}),
            bonus_cap=float(preset.get("bonusCap") or 0),
            method=str(preset.get("calculation") or "geometric"),
            normalization=str(preset.get("normalization") or "relative-best"),
            coverage_discount_exponent=float(preset.get("coverageDiscountExponent") or 0),
            metric_baselines=metric_baselines,
            display_scale=effective_display_scale,
            metric_transforms=preset.get("metricTransforms", []),
        )

    return weighted_metric_score(
        model,
        preset.get("weights", {}),
        bool(preset.get("ignoreMissing")),
        int(preset.get("minCoverage") or 0),
        method=str(preset.get("calculation") or "arithmetic"),
        normalization=str(preset.get("normalization") or "raw"),
        metric_baselines=metric_baselines,
        display_scale=effective_display_scale,
        missing_policy=preset.get("missingPolicy"),
        coverage_discount_exponent=float(preset.get("coverageDiscountExponent") or 0),
        weak_prior_ratio=float(preset.get("weakPriorRatio") or 0.35),
    )


def regular_plus_bonus_score(
    model: dict[str, Any],
    regular_weights: dict[str, Any],
    bonus_weights: dict[str, Any],
    bonus_cap: float = AINDEX_BONUS_CAP,
    method: str = "geometric",
    normalization: str = "relative-best",
    coverage_discount_exponent: float = 0.25,
    metric_baselines: dict[str, Any] | None = None,
    display_scale: float | None = None,
    metric_transforms: Iterable[dict[str, Any]] | None = None,
    metric_fallbacks: dict[str, Any] | None = None,
) -> dict[str, float | int | None]:
    regular = weighted_metric_score(
        model,
        regular_weights,
        True,
        method=method,
        normalization=normalization,
        metric_baselines=metric_baselines,
        display_scale=display_scale,
        missing_policy="coverage-discount",
        coverage_discount_exponent=coverage_discount_exponent,
        metric_transforms=metric_transforms,
        metric_fallbacks=metric_fallbacks,
    )
    base_score = regular["score"]
    if base_score is None:
        return {
            "score": None,
            "coverage": regular["coverage"],
            "availableWeight": regular["availableWeight"],
        }

    bonus_total_weight = sum(
        number_or_none(weight) or 0.0
        for weight in bonus_weights.values()
        if (number_or_none(weight) or 0.0) > 0
    )
    bonus_points = 0.0
    bonus_coverage = 0
    if bonus_cap > 0 and bonus_total_weight > 0:
        for key, raw_weight in bonus_weights.items():
            weight = number_or_none(raw_weight) or 0.0
            if weight <= 0:
                continue
            value = score_metric_value(model, key, metric_fallbacks)
            if value is None:
                continue
            bonus_points += (
                bonus_cap
                * weight
                * normalized_metric_value(key, value, normalization, metric_baselines)
                / bonus_total_weight
            )
            bonus_coverage += 1

    return {
        "score": base_score + bonus_points,
        "coverage": int(regular["coverage"] or 0) + bonus_coverage,
        "availableWeight": regular["availableWeight"],
    }


def frontier_group_score(
    model: dict[str, Any],
    groups: Iterable[dict[str, Any]],
    method: str = "geometric",
    normalization: str = "relative-best",
    missing_policy: str = "coverage-discount",
    coverage_discount_exponent: float = 0.25,
    group_metric_coverage_discount_exponent: float = 0.0,
    single_metric_coverage_discount_exponent: float | None = None,
    weak_prior_ratio: float = 0.35,
    metric_baselines: dict[str, Any] | None = None,
    display_scale: float | None = None,
) -> dict[str, float | int | None]:
    entries: list[tuple[float, float]] = []
    denominator = 0.0
    available_weight = 0.0
    total_weight = 0.0
    coverage = 0

    for group in groups:
        weight = number_or_none(group.get("weight")) or 0.0
        if weight <= 0:
            continue
        total_weight += weight
        group_value = frontier_group_value(
            model,
            group.get("metrics", []),
            method=method,
            normalization=normalization,
            coverage_discount_exponent=group_metric_coverage_discount_exponent,
            single_metric_coverage_discount_exponent=single_metric_coverage_discount_exponent,
            metric_baselines=metric_baselines,
        )
        if group_value is None:
            if missing_policy == "zero":
                entries.append((0.0, weight))
                denominator += weight
            elif missing_policy == "weak-prior":
                entries.append((weak_prior_ratio, weight))
                denominator += weight
            continue
        entries.append((group_value, weight))
        denominator += weight
        available_weight += weight
        coverage += 1

    if denominator <= 0 or coverage <= 0:
        score = None
    else:
        score = aggregate_weighted_values(entries, denominator, method)
        if score is not None and normalization == "relative-best":
            score *= 100.0 if display_scale is None else display_scale
        if score is not None and missing_policy == "coverage-discount":
            coverage_ratio = available_weight / total_weight if total_weight > 0 else 0.0
            score *= coverage_ratio**coverage_discount_exponent

    return {
        "score": score,
        "coverage": coverage,
        "availableWeight": available_weight,
    }


def frontier_group_value(
    model: dict[str, Any],
    metric_keys: Iterable[Any],
    method: str = "geometric",
    normalization: str = "relative-best",
    coverage_discount_exponent: float = 0.0,
    single_metric_coverage_discount_exponent: float | None = None,
    metric_baselines: dict[str, Any] | None = None,
) -> float | None:
    entries: list[tuple[float, float]] = []
    metrics = frontier_group_metric_items(metric_keys)
    total_weight = sum(weight for _, weight in metrics if weight > 0)
    available_weight = 0.0
    metric_count = 0
    for key, weight in metrics:
        if weight <= 0:
            continue
        value = number_or_none(model.get("scores", {}).get(key))
        if value is None:
            continue
        entries.append(
            (normalized_metric_value(key, value, normalization, metric_baselines), weight)
        )
        available_weight += weight
        metric_count += 1
    if not entries:
        return None
    value = aggregate_weighted_values(entries, available_weight, method)
    discount_exponent = (
        single_metric_coverage_discount_exponent
        if metric_count == 1 and single_metric_coverage_discount_exponent is not None
        else coverage_discount_exponent
    )
    if value is not None and discount_exponent > 0 and total_weight > 0:
        value *= (available_weight / total_weight) ** discount_exponent
    return value


def frontier_group_metric_items(metric_keys: Iterable[Any]) -> list[tuple[str, float]]:
    items: list[tuple[str, float]] = []
    for raw_item in metric_keys:
        if isinstance(raw_item, dict):
            key = str(raw_item.get("key") or "").strip()
            weight = number_or_none(raw_item.get("weight")) or 0.0
        else:
            key = str(raw_item).strip()
            weight = 1.0
        if key and weight > 0:
            items.append((key, weight))
    return items


def aggregate_weighted_values(
    entries: Iterable[tuple[float, float]],
    denominator: float,
    method: str = "arithmetic",
) -> float | None:
    values = list(entries)
    if denominator <= 0 or not values:
        return None
    if method == "geometric":
        return (
            math.exp(
                sum(math.log(max(value, 0.0) + 1) * weight for value, weight in values)
                / denominator
            )
            - 1
        )
    return sum(value * weight for value, weight in values) / denominator


def weighted_metric_score(
    model: dict[str, Any],
    weights: dict[str, Any],
    ignore_missing: bool,
    min_coverage: int = 0,
    method: str = "arithmetic",
    normalization: str = "raw",
    metric_baselines: dict[str, Any] | None = None,
    display_scale: float | None = None,
    missing_policy: Any = None,
    coverage_discount_exponent: float = 0.0,
    weak_prior_ratio: float = 0.35,
    metric_transforms: Iterable[dict[str, Any]] | None = None,
    metric_fallbacks: dict[str, Any] | None = None,
) -> dict[str, float | int | None]:
    entries: list[tuple[float, float]] = []
    denominator = 0.0
    available_weight = 0.0
    total_weight = 0.0
    coverage = 0
    policy = str(missing_policy or "").strip()

    for key, raw_weight in weights.items():
        weight = number_or_none(raw_weight) or 0.0
        if weight <= 0:
            continue
        total_weight += weight
        value = score_metric_value(model, key, metric_fallbacks)
        if value is None:
            if policy == "weak-prior":
                entries.append((weak_prior_ratio, weight))
                denominator += weight
            elif policy == "zero" or (not policy and not ignore_missing):
                entries.append((0.0, weight))
                denominator += weight
            continue
        score_val = transformed_metric_value(
            key, value, normalization, metric_baselines, metric_transforms
        )
        entries.append((score_val, weight))
        denominator += weight
        available_weight += weight
        coverage += 1
    if denominator <= 0 or coverage < min_coverage:
        score = None
    else:
        score = aggregate_weighted_values(entries, denominator, method)
    if score is not None and normalization == "relative-best":
        score *= 100.0 if display_scale is None else display_scale
    if score is not None and policy == "coverage-discount":
        coverage_ratio = available_weight / total_weight if total_weight > 0 else 0.0
        score *= coverage_ratio**coverage_discount_exponent

    return {
        "score": score,
        "coverage": coverage,
        "availableWeight": available_weight,
    }


def score_metric_value(
    model: dict[str, Any],
    key: str,
    metric_fallbacks: dict[str, Any] | None = None,
) -> float | None:
    value = number_or_none(model.get("scores", {}).get(key))
    if value is not None:
        return value
    if not metric_fallbacks:
        return None
    return number_or_none(metric_fallbacks.get(key))


def transformed_metric_value(
    key: str,
    value: float,
    normalization: str = "raw",
    metric_baselines: dict[str, Any] | None = None,
    metric_transforms: Iterable[dict[str, Any]] | None = None,
) -> float:
    score = normalized_metric_value(key, value, normalization, metric_baselines)
    for transform in metric_transforms or []:
        metrics = transform.get("metrics") or []
        if key not in metrics:
            continue
        transform_type = str(transform.get("type") or "").strip().lower()
        if transform_type == "log1p":
            factor = number_or_none(transform.get("factor")) or 0.0
            if factor > 0:
                return math.log1p(factor * max(score, 0.0)) / math.log1p(factor)
    return score


def metric_baselines(
    models: list[dict[str, Any]], metric_keys: Iterable[str]
) -> dict[str, float]:
    baselines: dict[str, float] = {}
    for key in metric_keys:
        values = [
            value
            for model in models
            if (value := number_or_none(model.get("scores", {}).get(key))) is not None
        ]
        if values:
            baselines[key] = max(values)
    return baselines


def aa_score_baseline(models: list[dict[str, Any]], aa_key: str) -> float:
    values = [
        value
        for model in models
        if (value := number_or_none(model.get("aa", {}).get(aa_key))) is not None
    ]
    return max(values) if values else 100.0


def normalized_metric_value(
    key: str,
    value: float,
    normalization: str = "raw",
    metric_baselines: dict[str, Any] | None = None,
) -> float:
    if normalization != "relative-best":
        return value
    baseline = number_or_none((metric_baselines or {}).get(key))
    if baseline is None or baseline <= 0:
        return 0.0
    return max(value, 0.0) / baseline
