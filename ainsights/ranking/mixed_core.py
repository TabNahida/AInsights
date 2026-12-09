"""Standalone production AIndex Mixed Core 07 scoring engine.

Decoupled from historical Scheme 18 scripts while preserving bit-for-bit
identical Mixed Core 07 eligibility, calibration, scoring, and validation.
"""

from __future__ import annotations

import csv
import json
import math
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any

import numpy as np

from ainsights.paths import ANALYSIS_OUTPUT_DIR
from ainsights.ranking.mixed_core_policy import (
    BOARD_ORDER,
    BOARD_WEIGHTS,
    CANDIDATE_ID,
    CAP_RULE,
    CORE_FIT,
    CORE_ITEMS,
    EXTENSION_AGGREGATOR,
    EXTENSION_ITEMS,
    EXTENSION_POLICIES,
    MAX_MISSING_CORE_EXCLUSIVE,
    METHOD_ID,
    MINIMUM_EXTENSION_OBSERVED,
    POLICY_VERSION,
    canonical_family,
)
from analysis.irt_leaderboard_exploration.evidence_only_ranking_analysis import (
    sanitize_models,
)

DEFAULT_OUTPUT_DIR = ANALYSIS_OUTPUT_DIR
OUTPUT_FILENAMES = {
    "full_rankings": "full_rankings_aindex_mixed_core.csv",
    "top50": "top50_aindex_mixed_core.csv",
    "exact_config_full_rankings": "full_rankings_exact_config_aindex_mixed_core.csv",
    "exact_config_top50": "top50_exact_config_aindex_mixed_core.csv",
    "validation": "aindex_mixed_core_validation_summary.json",
}

SCORE_ALIASES: dict[str, tuple[str, ...]] = {
    "tau2-Bench Telecom": ("tau2-Bench Telecom", "τ²-Bench Telecom"),
    "τ²-Bench Telecom": ("τ²-Bench Telecom", "tau2-Bench Telecom"),
    "tau3-Banking": ("tau3-Banking", "τ³-Banking"),
    "τ³-Banking": ("τ³-Banking", "tau3-Banking"),
}


def finite_number(value: Any) -> float | None:
    if value is None or isinstance(value, bool) or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def score_value(model: Mapping[str, Any], key: str) -> float | None:
    scores = model.get("scores") or {}
    for alias in SCORE_ALIASES.get(key, (key,)):
        value = finite_number(scores.get(alias))
        if value is None:
            continue
        if not 0.0 <= value <= 100.0:
            raise AssertionError(
                f"{alias!r} is outside the direct 0--100 score scale: {value}"
            )
        return value
    return None


def score_matrix(
    models: Sequence[Mapping[str, Any]],
    keys: Iterable[str],
) -> np.ndarray:
    key_list = tuple(keys)
    return np.asarray(
        [[score_value(model, key) for key in key_list] for model in models],
        dtype=float,
    ).reshape(len(models), len(key_list))


def fixed_share_base(raw: Any) -> np.ndarray:
    values = np.asarray(raw, dtype=float)
    if values.ndim != 2 or values.shape[1] not in (1, 2):
        raise AssertionError("Core matrix must have one or two configured items")
    finite = np.isfinite(values)
    if np.any((values[finite] < 0) | (values[finite] > 100)):
        raise AssertionError("Core observations must be on the 0--100 scale")
    return np.where(finite, values, 0.0).sum(axis=1) / values.shape[1]


def _fit_positive_residuals(
    core: np.ndarray,
    extensions: np.ndarray,
    *,
    minimum_observed: int = MINIMUM_EXTENSION_OBSERVED,
) -> tuple[np.ndarray, list[dict[str, Any]]]:
    """Fit anonymous non-negative-slope OLS trends and positive residuals."""

    core_values = np.asarray(core, dtype=float)
    extension_values = np.asarray(extensions, dtype=float)
    if core_values.ndim != 1:
        raise AssertionError("core board score must be one-dimensional")
    if extension_values.ndim != 2 or len(extension_values) != len(core_values):
        raise AssertionError("extension matrix shape does not match core scores")
    if np.any(~np.isfinite(core_values)):
        raise AssertionError("core board scores must be finite")

    residuals = np.full(extension_values.shape, np.nan, dtype=float)
    trends: list[dict[str, Any]] = []
    for column_index in range(extension_values.shape[1]):
        y = extension_values[:, column_index]
        observed = np.isfinite(y)
        observed_count = int(np.sum(observed))
        if observed_count < minimum_observed:
            trends.append(
                {
                    "enabled": False,
                    "observed_count": observed_count,
                    "slope": None,
                    "intercept": None,
                }
            )
            continue
        x_obs = core_values[observed]
        y_obs = y[observed]
        variance = float(np.sum((x_obs - np.mean(x_obs)) ** 2))
        slope = (
            float(np.sum((x_obs - np.mean(x_obs)) * (y_obs - np.mean(y_obs))))
            / variance
            if variance > 1e-12
            else 0.0
        )
        slope = max(0.0, slope)
        intercept = float(np.mean(y_obs) - slope * np.mean(x_obs))
        predicted = np.clip(intercept + slope * core_values[observed], 0.0, 100.0)
        residuals[observed, column_index] = np.maximum(y_obs - predicted, 0.0)
        trends.append(
            {
                "enabled": True,
                "observed_count": observed_count,
                "slope": slope,
                "intercept": intercept,
            }
        )
    return residuals, trends


def _apply_extension_trends(
    core: np.ndarray,
    extensions: np.ndarray,
    trends: Sequence[Mapping[str, Any]],
) -> np.ndarray:
    """Apply frozen deduplicated-population OLS trends without refitting."""

    core_values = np.asarray(core, dtype=float)
    extension_values = np.asarray(extensions, dtype=float)
    if extension_values.ndim != 2 or len(extension_values) != len(core_values):
        raise AssertionError("extension matrix shape does not match core scores")
    if extension_values.shape[1] != len(trends):
        raise AssertionError("extension matrix does not match frozen trends")
    residuals = np.full(extension_values.shape, np.nan, dtype=float)
    for column_index, trend in enumerate(trends):
        if not bool(trend.get("enabled")):
            continue
        slope = finite_number(trend.get("slope"))
        intercept = finite_number(trend.get("intercept"))
        if slope is None or intercept is None or slope < 0.0:
            raise AssertionError("enabled extension trend is invalid")
        y = extension_values[:, column_index]
        observed = np.isfinite(y)
        predicted = np.clip(intercept + slope * core_values[observed], 0.0, 100.0)
        residuals[observed, column_index] = np.maximum(y[observed] - predicted, 0.0)
    return residuals


def derive_cap(
    residuals_by_board: Mapping[str, np.ndarray] | Iterable[np.ndarray],
) -> float:
    """Derive the shared ``mean + sqrt(2) * population SD`` positive cap."""

    arrays = (
        [residuals_by_board[board_id] for board_id in BOARD_ORDER]
        if isinstance(residuals_by_board, Mapping)
        else list(residuals_by_board)
    )
    values: list[float] = []
    for residuals in arrays:
        array = np.asarray(residuals, dtype=float)
        positive = array[np.isfinite(array) & (array > 0.0)]
        values.extend(float(value) for value in positive)
    if not values:
        raise AssertionError("cannot derive bonus cap without positive evidence")
    observed = np.asarray(values, dtype=float)
    return float(np.mean(observed) + math.sqrt(2.0) * np.std(observed, ddof=0))


def extension_bonus(residuals: np.ndarray, cap: float) -> np.ndarray:
    """Combine positive residuals with zero-neutral monotone log-sum-exp."""

    values = np.asarray(residuals, dtype=float)
    if values.ndim != 2:
        raise AssertionError("extension residuals must be two-dimensional")
    if not math.isfinite(cap) or cap < 0.0:
        raise AssertionError("bonus cap must be finite and non-negative")
    bonus = np.zeros(values.shape[0], dtype=float)
    for index, row in enumerate(values):
        observed = row[np.isfinite(row)]
        if not len(observed):
            continue
        positive = np.sort(observed[observed > 0.0])[::-1]
        if not len(positive):
            continue
        raw = math.log1p(float(np.sum(np.expm1(positive))))
        bonus[index] = min(cap, max(0.0, raw))
    if np.any(bonus < -1e-12) or np.any(bonus > cap + 1e-12):
        raise AssertionError("extension bonus left its valid range")
    return bonus


def write_csv(path: Path, rows: Sequence[Mapping[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if not rows:
        path.write_text("", encoding="utf-8")
        return
    fieldnames: list[str] = []
    seen: set[str] = set()
    for row in rows:
        for field in row:
            if field not in seen:
                seen.add(field)
                fieldnames.append(field)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def rank_rows(rows: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Sort solely by unrounded score, using stable IDs only for exact ties."""

    ranked = [dict(row) for row in rows]
    ranked.sort(
        key=lambda row: (
            -float(row["score_full_precision"]),
            str(row.get("slug") or ""),
            str(row.get("model") or ""),
        )
    )
    for rank, row in enumerate(ranked, start=1):
        row["rank"] = rank
    return ranked


def source_models(payload: Mapping[str, Any], raw_rows: Any = None) -> list[dict[str, Any]]:
    """Retain direct exact-config evidence and restore AA's raw observations."""

    models, _ = sanitize_models(payload, exact_config_only=True)
    if raw_rows is not None:
        from ArtificialAnalysis.scrape_artificial_analysis import SCORE_SPECS

        by_slug = {str(row["slug"]): row for row in raw_rows}
        for model in models:
            raw = by_slug.get(str(model.get("slug") or ""))
            if raw is not None:
                for spec in SCORE_SPECS:
                    model["scores"][spec.column] = finite_number(raw.get(spec.column))
    return models


def representatives(models: Sequence[Mapping[str, Any]]) -> list[Mapping[str, Any]]:
    selected: dict[str, Mapping[str, Any]] = {}
    slugs: set[str] = set()
    for model in sorted(
        models,
        key=lambda m: (
            -(finite_number(m.get("variantPriority")) or 0.0),
            str(m.get("slug") or ""),
        ),
    ):
        slug = str(model.get("slug") or "")
        group = str(model.get("variantGroup") or "")
        if not slug or slug in slugs or not group:
            raise AssertionError("source models need unique slugs and nonempty variant groups")
        slugs.add(slug)
        selected.setdefault(group, model)
    return list(selected.values())


def prepare(models: Sequence[Mapping[str, Any]]) -> tuple[list[Mapping[str, Any]], dict[str, Any]]:
    eligible: list[Mapping[str, Any]] = []
    excluded: list[dict[str, Any]] = []
    for model in models:
        absent = {
            board: [key for key in CORE_ITEMS[board] if score_value(model, key) is None]
            for board in BOARD_ORDER
        }
        missing = [key for board in BOARD_ORDER for key in absent[board]]
        empty = [board for board in BOARD_ORDER if len(absent[board]) == len(CORE_ITEMS[board])]
        if empty or len(missing) >= MAX_MISSING_CORE_EXCLUSIVE:
            excluded.append(
                {
                    "slug": model["slug"],
                    "missing_core_items": missing,
                    "missing_core_count": len(missing),
                    "empty_boards": empty,
                    "reason": (["board_missing_all"] if empty else [])
                    + (
                        ["missing_at_least_four"]
                        if len(missing) >= MAX_MISSING_CORE_EXCLUSIVE
                        else []
                    ),
                }
            )
        else:
            eligible.append(model)
    return eligible, {
        "requested_count": len(models),
        "eligible_count": len(eligible),
        "excluded_count": len(excluded),
        "excluded_models": excluded,
    }


def fit_calibration(models: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    if not models:
        raise AssertionError("mixed Core calibration population is empty")
    if len({m["variantGroup"] for m in models}) != len(models):
        raise AssertionError("calibration requires one fixed representative per group")
    eligible, audit = prepare(models)
    if audit["excluded_count"]:
        raise AssertionError("ineligible models cannot fit calibration")
    boards: dict[str, Any] = {}
    residual_arrays: list[np.ndarray] = []
    for board in BOARD_ORDER:
        raw = score_matrix(eligible, CORE_ITEMS[board])
        complete = np.isfinite(raw).all(axis=1)
        ext = score_matrix(eligible, EXTENSION_ITEMS[board])
        residuals, trends = _fit_positive_residuals(
            fixed_share_base(raw)[complete],
            ext[complete],
            minimum_observed=MINIMUM_EXTENSION_OBSERVED,
        )
        residual_arrays.append(residuals)
        boards[board] = {
            "core_items": [
                {"item_id": key, "score_key": key, "canonical_family": canonical_family(key)}
                for key in CORE_ITEMS[board]
            ],
            "extension_items": [
                {
                    "item_id": p.item_id,
                    "score_key": p.score_key,
                    "canonical_family": p.canonical_family,
                    **trend,
                }
                for p, trend in zip(EXTENSION_POLICIES[board], trends, strict=True)
            ],
            "core_item_count": len(CORE_ITEMS[board]),
            "extension_item_count": len(EXTENSION_ITEMS[board]),
            "complete_core_models": int(complete.sum()),
            "weight": BOARD_WEIGHTS[board],
        }
    positives = np.asarray(
        [
            value
            for array in residual_arrays
            for value in array.flat
            if np.isfinite(value) and value > 0
        ],
        dtype=float,
    )
    cap = derive_cap(residual_arrays) if len(positives) else 0.0
    return {
        "method_id": METHOD_ID,
        "candidate_id": CANDIDATE_ID,
        "policy_version": POLICY_VERSION,
        "core_fit": CORE_FIT,
        "extension_aggregator": EXTENSION_AGGREGATOR,
        "extension_pool": "independent_audit",
        "cap_rule": CAP_RULE,
        "bonus_cap_per_board": cap,
        "pooled_positive_residual_count": len(positives),
        "pooled_positive_residual_mean": float(np.mean(positives)) if len(positives) else 0.0,
        "pooled_positive_residual_population_sd": float(np.std(positives)) if len(positives) else 0.0,
        "board_order": list(BOARD_ORDER),
        "board_weights": dict(BOARD_WEIGHTS),
        "population_size": len(models),
        "population_slugs": [m["slug"] for m in models],
        "population_variant_groups": [m["variantGroup"] for m in models],
        "representative_policy": "variantPriority descending then slug, before eligibility",
        "missing_policy": "fixed shares; exclude any board with no Core evidence or at least four missing Core items",
        "fit_apply_policy": "fit complete boards of fixed representatives once; apply unchanged to exact configurations",
        "extension_policy": "fit with at least three representative observations and award only on boards with every configured Core observed; require publication eligibility and an independent controller; exclude Core families, legacy Terminal, all AIME, and selected high-scoring tests",
        "boards": boards,
    }


def score_models(
    models: Sequence[Mapping[str, Any]],
    calibration: Mapping[str, Any],
    *,
    ranking_grain: str = "variant_group",
) -> list[dict[str, Any]]:
    if not models:
        return []
    _, eligibility = prepare(models)
    if eligibility["excluded_count"]:
        raise AssertionError("ineligible model passed to mixed Core scoring")
    if (
        calibration.get("method_id") != METHOD_ID
        or calibration.get("candidate_id") != CANDIDATE_ID
        or calibration.get("board_weights") != BOARD_WEIGHTS
    ):
        raise AssertionError("mixed Core calibration identity or weights differ")
    cap = finite_number(calibration.get("bonus_cap_per_board"))
    if cap is None or cap < 0:
        raise AssertionError("invalid mixed Core bonus cap")
    values: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = {}
    for board in BOARD_ORDER:
        meta = calibration["boards"][board]
        if [i["score_key"] for i in meta["core_items"]] != list(CORE_ITEMS[board]):
            raise AssertionError("mixed Core calibration Core registry differs")
        if [i["score_key"] for i in meta["extension_items"]] != list(EXTENSION_ITEMS[board]):
            raise AssertionError("mixed Core calibration extension registry differs")
        raw = score_matrix(models, CORE_ITEMS[board])
        complete = np.isfinite(raw).all(axis=1)
        base = fixed_share_base(raw)
        ext = score_matrix(models, EXTENSION_ITEMS[board])
        residuals = _apply_extension_trends(base, ext, meta["extension_items"])
        residuals[~complete] = np.nan
        bonus = extension_bonus(residuals, cap)
        values[board] = (raw, base, bonus, np.minimum(100, base + bonus), ext)
    rows: list[dict[str, Any]] = []
    total_available = sum(len(CORE_ITEMS[b]) + len(EXTENSION_ITEMS[b]) for b in BOARD_ORDER)
    for index, model in enumerate(models):
        missing = [
            key
            for b in BOARD_ORDER
            for key in CORE_ITEMS[b]
            if score_value(model, key) is None
        ]
        row: dict[str, Any] = {
            "method": METHOD_ID,
            "candidate_id": CANDIDATE_ID,
            "rank": 0,
            "model": str(model.get("model") or ""),
            "creator": str(model.get("creator") or ""),
            "slug": model["slug"],
            "variant_group": model["variantGroup"],
            "ranking_grain": ranking_grain,
            "missing_core_count": len(missing),
            "missing_core_items": "; ".join(missing),
            "core_tests_total": 8 - len(missing),
            "items_total": 8,
            "evidence_tier": "Core complete" if not missing else "Core partial",
            "score_scale": "0-100 weighted additive five-board points",
            "ranking_key": "unrounded_score_desc_then_slug_model_for_exact_ties",
        }
        points: list[float] = []
        core_points: list[float] = []
        slots = 0
        families: set[str] = set()
        extensions: set[str] = set()
        for board in BOARD_ORDER:
            raw, base, bonus, scores, ext = values[board]
            weight = BOARD_WEIGHTS[board]
            count = int(np.isfinite(raw[index]).sum())
            extension_count = int(np.isfinite(ext[index]).sum())
            score = float(scores[index])
            base_score = float(base[index])
            bonus_score = float(bonus[index])
            point = score * weight / 100
            points.append(point)
            core_points.append(base_score * weight / 100)
            slots += count + extension_count
            row.update(
                {
                    f"{board}_core_score": base_score,
                    f"{board}_extension_bonus": bonus_score,
                    f"{board}_core_tests": count,
                    f"{board}_extension_tests": extension_count,
                    f"{board}_tests": count + extension_count,
                    f"{board}_weight": weight,
                    f"{board}_core_item_pool_size": len(CORE_ITEMS[board]),
                    f"{board}_extension_item_pool_size": len(EXTENSION_ITEMS[board]),
                    f"{board}_score_full_precision": format(score, ".17g"),
                    f"{board}_score": round(score, 6),
                    f"{board}_points_full_precision": format(point, ".17g"),
                    f"{board}_points": round(point, 6),
                }
            )
            for slot, key in enumerate(CORE_ITEMS[board], 1):
                value = score_value(model, key)
                row.update(
                    {
                        f"{board}_item{slot}": key,
                        f"{board}_item{slot}_adjusted": value,
                        f"{board}_item{slot}_observed": value is not None,
                        f"{board}_item{slot}_base_points": (value or 0)
                        * weight
                        / (100 * len(CORE_ITEMS[board])),
                    }
                )
                if value is not None:
                    families.add(canonical_family(key))
            extensions.update(
                canonical_family(key)
                for key in EXTENSION_ITEMS[board]
                if score_value(model, key) is not None
            )
        score = math.fsum(points)
        row.update(
            score_full_precision=format(score, ".17g"),
            score=round(score, 6),
            final_score=round(score, 6),
            core_only_score=math.fsum(core_points),
            points_sum_full_precision=format(score, ".17g"),
            board_test_slots_total=slots,
            board_test_slots_available=total_available,
            unique_benchmark_families=len(families | extensions),
            unique_extension_families=len(extensions),
            evidence_coverage_score=round(100 * slots / total_available, 6),
        )
        rows.append(row)
    return rows


def validate_rankings(
    full_rankings: Sequence[Mapping[str, Any]],
    exact_config_full_rankings: Sequence[Mapping[str, Any]],
    calibration: Mapping[str, Any],
) -> dict[str, Any]:
    def audit(rows: Sequence[Mapping[str, Any]], grain: str) -> dict[str, Any]:
        failures: list[str] = []
        slugs: set[str] = set()
        groups: set[str] = set()
        previous = (-math.inf, "", "")
        max_error = 0.0
        for rank, row in enumerate(rows, 1):
            slug, score = row["slug"], float(row["score_full_precision"])
            order = (-score, slug, row["model"])
            if rank != row["rank"] or order < previous or not math.isfinite(score):
                failures.append(f"{slug}: invalid rank/order/score")
            previous = order
            if slug in slugs or (grain == "variant_group" and row["variant_group"] in groups):
                failures.append(f"{slug}: duplicate ranking identity")
            slugs.add(slug)
            groups.add(row["variant_group"])
            absent = 0
            points: list[float] = []
            for board in BOARD_ORDER:
                values = [
                    row[f"{board}_item{s}_adjusted"]
                    for s in range(1, len(CORE_ITEMS[board]) + 1)
                ]
                observed = sum(v is not None for v in values)
                absent += len(values) - observed
                base = sum(v or 0.0 for v in values) / len(values)
                bonus = row[f"{board}_extension_bonus"]
                expected = min(100, base + bonus) * BOARD_WEIGHTS[board] / 100
                point = float(row[f"{board}_points_full_precision"])
                if not observed or (observed < len(values) and bonus != 0) or abs(expected - point) > 1e-11:
                    failures.append(f"{slug}: invalid {board} evidence/points")
                points.append(point)
            if absent >= MAX_MISSING_CORE_EXCLUSIVE or absent != row["missing_core_count"]:
                failures.append(f"{slug}: invalid missing gate")
            error = abs(math.fsum(points) - score)
            max_error = max(max_error, error)
            if error > 1e-11:
                failures.append(f"{slug}: score identity differs")
        return {
            "ranking_grain": grain,
            "row_count": len(rows),
            "unique_slugs": len(slugs),
            "unique_variant_groups": len(groups),
            "max_final_score_identity_error": max_error,
            "passed": not failures,
            "failures": failures,
        }

    grouped = audit(full_rankings, "variant_group")
    exact = audit(exact_config_full_rankings, "exact_config")
    return {
        "method_id": METHOD_ID,
        "candidate_id": CANDIDATE_ID,
        "calibration_population_size": calibration["population_size"],
        "bonus_cap_per_board": calibration["bonus_cap_per_board"],
        "cap_rule": CAP_RULE,
        "exact_reuses_deduplicated_calibration": True,
        "variant_group": grouped,
        "exact_config": exact,
        "passed": grouped["passed"] and exact["passed"],
    }


def run_aindex_mixed_core_from_payload(
    payload: Mapping[str, Any],
    *,
    raw_rows: Any = None,
    exact_config_models: Sequence[Mapping[str, Any]] | None = None,
    output_dir: Path = DEFAULT_OUTPUT_DIR,
    write_outputs: bool = False,
) -> dict[str, Any]:
    models = source_models(payload, raw_rows)
    grouped, group_eligibility = prepare(representatives(models))
    calibration = fit_calibration(grouped)
    full = rank_rows(score_models(grouped, calibration))
    exact_sources = (
        source_models({"models": exact_config_models}, raw_rows)
        if exact_config_models is not None
        else models
    )
    exact, exact_eligibility = prepare(exact_sources)
    exact_rows = rank_rows(score_models(exact, calibration, ranking_grain="exact_config"))
    validation = validate_rankings(full, exact_rows, calibration)
    validation["core_eligibility"] = {
        "variant_group": group_eligibility,
        "exact_config": exact_eligibility,
    }
    if not validation["passed"]:
        raise AssertionError("mixed Core production validation failed")
    result = {
        "full_rankings": full,
        "top50": full[:50],
        "exact_config_full_rankings": exact_rows,
        "exact_config_top50": exact_rows[:50],
        "calibration": calibration,
        "validation": validation,
    }
    if write_outputs:
        output_dir = Path(output_dir)
        output_dir.mkdir(parents=True, exist_ok=True)
        for key in ("full_rankings", "top50", "exact_config_full_rankings", "exact_config_top50"):
            write_csv(output_dir / OUTPUT_FILENAMES[key], result[key])
        (output_dir / OUTPUT_FILENAMES["validation"]).write_text(
            json.dumps({**validation, "calibration": calibration}, ensure_ascii=False, indent=2)
            + "\n",
            encoding="utf-8",
        )
    return result
