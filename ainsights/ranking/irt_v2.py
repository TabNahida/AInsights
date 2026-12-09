"""Standalone production AIndex v2 (Freshness-Aware Continuous 2PL-IRT) engine.

Key mathematical properties:
  1. Automatic 60-day freshness tiering relative to the dataset's latest model
     releaseDate: high-coverage current benchmarks become Active Anchors,
     actively updated targeted evaluations become Active Specialists, retired
     core-family versions become Historical Bridges, and unrefreshed static
     snapshots are automatically isolated until refreshed.
  2. Strict family deduplication: multiple versions in the same benchmark
     family (e.g. Terminal-Bench v4.1 / v4.0 / v2.1 / Hard) calibrate cross-era
     difficulty links via overlapping models without double-counting families.
  3. Bounded regularized continuous fractional-logit 2PL-IRT fitted once per
     capability board on deduplicated representatives and frozen before scoring
     all exact configurations.
  4. Test Characteristic Curve (TCC) projection maps each board's latent ability
     to an intuitive 0-100 expected average score on the Active Anchor suite,
     paired with empirically dispersion-calibrated Fisher standard errors (±SE).
  5. Symmetric evidence incorporation: active specialist scores above expectation
     raise ability and scores below expectation lower ability equally, under a
     strict per-board specialist weight cap.
"""

from __future__ import annotations

import csv
import json
import math
from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit, logit

from ainsights.paths import ANALYSIS_OUTPUT_DIR
from ainsights.ranking.policy import (
    ACTIVE_ANCHOR_MIN_RATIO,
    ACTIVE_SPECIALIST_MIN_RECENT,
    BOARD_LABELS,
    BOARD_LABELS_ZH,
    BOARD_ORDER,
    BOARD_POOL_SPECS,
    BOARD_WEIGHTS,
    BRIDGE_MIN_TOTAL,
    BRIDGE_WEIGHT_WHEN_ANCHORS_COMPLETE,
    BRIDGE_WEIGHT_WHEN_ANCHORS_INCOMPLETE,
    CALIBRATION_TIER_WEIGHTS,
    CANDIDATE_ID,
    DISPLAY_NAME,
    DISPLAY_NAME_ZH,
    FRESHNESS_WINDOW_DAYS,
    LCB_LAMBDA,
    LOG_A_BOUND,
    METHOD_ID,
    MIN_BOARDS_OBSERVED,
    MIN_FAMILIES_OBSERVED,
    MIN_ITEM_OBSERVATIONS,
    MODEL_FAMILY,
    N_EFF,
    POLICY_VERSION,
    PRIOR_D_SD,
    PRIOR_LOG_A_SD,
    PRIOR_THETA_SD,
    SCORE_EPS,
    SCORE_PROJECTION,
    SPECIALIST_BUDGET_PER_BOARD,
    SPECIALIST_MAX_PER_ITEM,
    PoolItemSpec,
    canonical_family,
)
from analysis.irt_leaderboard_exploration.evidence_only_ranking_analysis import (
    sanitize_models,
)

DEFAULT_OUTPUT_DIR = ANALYSIS_OUTPUT_DIR
OUTPUT_FILENAMES = {
    "full_rankings": "full_rankings_aindex_irt_v2.csv",
    "top50": "top50_aindex_irt_v2.csv",
    "exact_config_full_rankings": "full_rankings_exact_config_aindex_irt_v2.csv",
    "exact_config_top50": "top50_exact_config_aindex_irt_v2.csv",
    "validation": "aindex_irt_v2_validation_summary.json",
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
    """Select one fixed exact-config representative per variantGroup before fitting."""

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


def _parse_iso_date(raw: Any) -> date | None:
    text = str(raw or "").strip()[:10]
    if len(text) != 10:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def freshness_window_bounds(
    models: Sequence[Mapping[str, Any]],
    window_days: int = FRESHNESS_WINDOW_DAYS,
) -> tuple[str | None, str | None, np.ndarray]:
    """Compute the deterministic recent-model window relative to max releaseDate."""

    parsed = [_parse_iso_date(m.get("releaseDate")) for m in models]
    valid_dates = [d for d in parsed if d is not None]
    if not valid_dates:
        return None, None, np.ones(len(models), dtype=bool)
    max_date = max(valid_dates)
    cutoff_date = max_date - timedelta(days=window_days)
    recent_mask = np.array(
        [d is not None and d >= cutoff_date for d in parsed],
        dtype=bool,
    )
    return max_date.isoformat(), cutoff_date.isoformat(), recent_mask


def board_matrix(
    models: Sequence[Mapping[str, Any]],
    specs: Sequence[PoolItemSpec],
) -> np.ndarray:
    mat = np.full((len(models), len(specs)), np.nan, dtype=float)
    for i, model in enumerate(models):
        for j, spec in enumerate(specs):
            val = score_value(model, spec.score_key)
            if val is not None:
                mat[i, j] = val / 100.0
    return mat


def classify_board_items(
    models: Sequence[Mapping[str, Any]],
    board: str,
    recent_mask: np.ndarray,
) -> tuple[np.ndarray, list[dict[str, Any]]]:
    """Classify each pool item in a board into active_anchor / active_specialist / bridge / frozen_specialist."""

    specs = BOARD_POOL_SPECS[board]
    mat = board_matrix(models, specs)
    n_recent = max(int(recent_mask.sum()), 1)

    items: list[dict[str, Any]] = []
    anchor_families: set[str] = set()
    for j, spec in enumerate(specs):
        obs_all = int(np.isfinite(mat[:, j]).sum())
        obs_rec = int(np.isfinite(mat[recent_mask, j]).sum())
        rec_ratio = obs_rec / n_recent
        if (
            spec.role == "core_family"
            and rec_ratio >= ACTIVE_ANCHOR_MIN_RATIO
            and obs_all >= MIN_ITEM_OBSERVATIONS
            and spec.family not in anchor_families
        ):
            tier = "active_anchor"
            anchor_families.add(spec.family)
        elif (
            spec.role == "specialist"
            and obs_rec >= ACTIVE_SPECIALIST_MIN_RECENT
            and obs_all >= MIN_ITEM_OBSERVATIONS
        ):
            tier = "active_specialist"
        elif spec.role == "core_family" and obs_all >= BRIDGE_MIN_TOTAL:
            tier = "bridge"
        else:
            tier = "frozen_specialist"
        items.append(
            {
                "col": j,
                "score_key": spec.score_key,
                "family": spec.family,
                "role": spec.role,
                "tier": tier,
                "title": spec.title,
                "scope": spec.scope,
                "n_all": obs_all,
                "n_recent": obs_rec,
                "recent_ratio": round(rec_ratio, 4),
            }
        )

    # Guarantee at least one active_anchor fallback on tiny synthetic datasets
    if not any(it["tier"] == "active_anchor" for it in items):
        core_candidates = [
            it for it in items if it["role"] == "core_family" and it["n_all"] >= MIN_ITEM_OBSERVATIONS
        ]
        if not core_candidates:
            core_candidates = [it for it in items if it["n_all"] > 0]
        seen_fams: set[str] = set()
        for it in sorted(core_candidates, key=lambda x: (-x["n_recent"], -x["n_all"], x["col"])):
            if it["family"] not in seen_fams:
                it["tier"] = "active_anchor"
                seen_fams.add(it["family"])
                if len(seen_fams) >= 2:
                    break

    return mat, items


def compute_board_weights(
    mat: np.ndarray,
    items: Sequence[Mapping[str, Any]],
    *,
    for_calibration: bool,
) -> np.ndarray:
    """Compute per-(model, item) observation weights with family deduplication."""

    n, k = mat.shape
    weights = np.zeros((n, k), dtype=float)
    fam_cols: dict[str, list[int]] = defaultdict(list)
    for idx, it in enumerate(items):
        fam_cols[str(it["family"])].append(idx)

    active_anchor_cols = [
        idx for idx, it in enumerate(items) if it["tier"] == "active_anchor"
    ]

    for i in range(n):
        if for_calibration:
            for cols in fam_cols.values():
                usable = [
                    c
                    for c in cols
                    if np.isfinite(mat[i, c]) and items[c]["tier"] != "frozen_specialist"
                ]
                if not usable:
                    continue
                budget = max(
                    CALIBRATION_TIER_WEIGHTS.get(str(items[c]["tier"]), 0.0)
                    for c in usable
                )
                if budget <= 0.0:
                    continue
                share = budget / len(usable)
                for c in usable:
                    weights[i, c] = share
            continue

        anchor_obs = sum(1 for c in active_anchor_cols if np.isfinite(mat[i, c]))
        has_all_anchors = (
            anchor_obs == len(active_anchor_cols) and len(active_anchor_cols) > 0
        )
        spec_obs: list[int] = []
        for cols in fam_cols.values():
            obs = [c for c in cols if np.isfinite(mat[i, c])]
            if not obs:
                continue
            # Specs are ordered newest/preferred first -> highest-priority observed version scores
            c0 = obs[0]
            tier = str(items[c0]["tier"])
            if tier == "active_anchor":
                weights[i, c0] = 1.0
            elif tier == "bridge":
                weights[i, c0] = (
                    BRIDGE_WEIGHT_WHEN_ANCHORS_COMPLETE
                    if has_all_anchors
                    else BRIDGE_WEIGHT_WHEN_ANCHORS_INCOMPLETE
                )
            elif tier == "active_specialist":
                spec_obs.append(c0)

        if spec_obs:
            per_spec = min(
                SPECIALIST_MAX_PER_ITEM,
                SPECIALIST_BUDGET_PER_BOARD / len(spec_obs),
            )
            for c in spec_obs:
                weights[i, c] = per_spec

    return weights


def solve_1d_theta(
    ys: np.ndarray,
    ws: np.ndarray,
    as_: np.ndarray,
    ds_: np.ndarray,
    *,
    n_eff: float = N_EFF,
    prior_theta_sd: float = PRIOR_THETA_SD,
    dispersion: float = 1.0,
) -> tuple[float, float]:
    """Exact global optimum of strictly convex 1D MAP negative log-posterior.

    Returns ``(theta_hat, theta_se)`` where ``theta_se`` is the quasi-binomial
    dispersion-calibrated Fisher standard error on the latent ability scale.
    """

    eff_w = ws * n_eff
    inv_var = 1.0 / (prior_theta_sd ** 2)
    implied = ds_ + logit(ys) / np.maximum(as_, 0.1)
    th = float(np.clip(np.sum(eff_w * implied) / max(float(np.sum(eff_w)), 1e-9), -6.0, 6.0))

    def f_val(t: float) -> float:
        eta = as_ * (t - ds_)
        return float(
            np.sum(eff_w * (np.logaddexp(0.0, eta) - ys * eta))
            + 0.5 * (t ** 2) * inv_var
        )

    cur_f = f_val(th)
    for _ in range(50):
        eta = as_ * (th - ds_)
        p = expit(eta)
        g = float(np.sum(eff_w * as_ * (p - ys)) + th * inv_var)
        h = float(np.sum(eff_w * (as_ ** 2) * p * (1.0 - p)) + inv_var)
        step = max(-1.5, min(1.5, g / h))
        if abs(step) < 1e-11:
            break
        alpha = 1.0
        while alpha > 1e-6:
            cand = th - alpha * step
            cand_f = f_val(cand)
            if cand_f <= cur_f + 1e-12:
                th = cand
                cur_f = cand_f
                break
            alpha *= 0.5
        else:
            break

    eta = as_ * (th - ds_)
    p = expit(eta)
    unit_info = float(np.sum(ws * (as_ ** 2) * p * (1.0 - p)) + inv_var / n_eff)
    theta_se = math.sqrt(max(dispersion, 1e-6) / max(unit_info, 1e-12))
    return th, theta_se


def project_tcc_and_se(
    theta: float,
    theta_se: float,
    active_a: np.ndarray,
    active_d: np.ndarray,
    *,
    lcb_lambda: float = LCB_LAMBDA,
) -> tuple[float, float]:
    """Project latent ability to 0-100 active-anchor TCC score and delta-method SE."""

    eff_theta = theta - lcb_lambda * theta_se
    p = expit(active_a * (eff_theta - active_d))
    score = 100.0 * float(np.mean(p))
    deriv = 100.0 * float(np.mean(active_a * p * (1.0 - p)))
    score_se = min(50.0, max(0.0, abs(deriv) * theta_se))
    return score, score_se


def fit_calibration(models: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Fit frozen 2PL-IRT item parameters & dispersion per board on fixed representatives."""

    if not models:
        raise AssertionError("IRT v2 calibration population is empty")
    if len({str(m["variantGroup"]) for m in models}) != len(models):
        raise AssertionError("calibration requires one fixed representative per group")

    max_date, cutoff_date, recent_mask = freshness_window_bounds(models)
    boards_cal: dict[str, Any] = {}

    for board in BOARD_ORDER:
        full_mat, classified = classify_board_items(models, board, recent_mask)
        obs_mask = np.isfinite(full_mat)
        active_or_bridge_idx = [
            it["col"]
            for it in classified
            if it["tier"] != "frozen_specialist"
            and int(obs_mask[:, it["col"]].sum()) >= MIN_ITEM_OBSERVATIONS
        ]
        if not active_or_bridge_idx:
            active_or_bridge_idx = [
                it["col"] for it in classified if int(obs_mask[:, it["col"]].sum()) > 0
            ]
        if not active_or_bridge_idx:
            raise AssertionError(f"board {board!r} has zero observed calibration benchmarks")

        sub_items = [dict(classified[c], sub_col=jj) for jj, c in enumerate(active_or_bridge_idx)]
        sub_mat = full_mat[:, active_or_bridge_idx]
        valid_model_mask = np.isfinite(sub_mat).sum(axis=1) >= 1
        m_idx = np.where(valid_model_mask)[0]

        Y = np.clip(sub_mat[m_idx], SCORE_EPS, 1.0 - SCORE_EPS)
        W_unit = compute_board_weights(sub_mat[m_idx], sub_items, for_calibration=True)
        W_cal = W_unit * N_EFF
        mask = W_cal > 0.0
        nm, nk = Y.shape

        col_means = np.array([float(np.nanmean(Y[:, jj])) for jj in range(nk)])
        d_init = -logit(np.clip(col_means, 0.02, 0.98))
        theta_init = np.zeros(nm, dtype=float)
        for i in range(nm):
            js = np.where(mask[i])[0]
            if len(js):
                theta_init[i] = float(np.mean(logit(Y[i, js]) + d_init[js]))
        sd0 = float(theta_init.std())
        if sd0 > 1e-6:
            theta_init = (theta_init - float(theta_init.mean())) / sd0

        x0 = np.concatenate([theta_init, d_init, np.zeros(nk, dtype=float)])
        bounds = (
            [(-8.0, 8.0)] * nm
            + [(-8.0, 8.0)] * nk
            + [(-LOG_A_BOUND, LOG_A_BOUND)] * nk
        )
        Y_zero = np.where(mask, Y, 0.0)
        item_d_var = PRIOR_D_SD ** 2
        item_la_var = (PRIOR_LOG_A_SD ** 2) / N_EFF
        theta_var = PRIOR_THETA_SD ** 2

        def obj_and_grad(params: np.ndarray) -> tuple[float, np.ndarray]:
            theta = params[:nm]
            d = params[nm : nm + nk]
            log_a = params[nm + nk :]
            a = np.exp(log_a)
            eta = a[None, :] * (theta[:, None] - d[None, :])
            p = expit(eta)
            loss = float(
                np.where(mask, W_cal * (np.logaddexp(0.0, eta) - Y_zero * eta), 0.0).sum()
            )
            loss += 0.5 * float(np.sum((theta ** 2) / theta_var))
            loss += 0.5 * float(np.sum((d ** 2) / item_d_var))
            loss += 0.5 * float(np.sum((log_a ** 2) / item_la_var))
            diff = np.where(mask, W_cal * (p - Y_zero), 0.0)
            g_theta = (diff * a[None, :]).sum(axis=1) + theta / theta_var
            g_d = -(diff * a[None, :]).sum(axis=0) + d / item_d_var
            g_log_a = (diff * eta).sum(axis=0) + log_a / item_la_var
            return loss, np.concatenate([g_theta, g_d, g_log_a])

        res = minimize(
            obj_and_grad,
            x0,
            jac=True,
            method="L-BFGS-B",
            bounds=bounds,
            options={"maxiter": 600, "ftol": 1e-11},
        )
        theta_hat = res.x[:nm]
        d_hat = res.x[nm : nm + nk]
        a_hat = np.exp(res.x[nm + nk :])

        # Empirical quasi-binomial dispersion phi_b for truthful ±SE calibration:
        # phi_b = sum(w * (y - p)^2 / (p*(1-p))) / effective_df
        p_hat = expit(a_hat[None, :] * (theta_hat[:, None] - d_hat[None, :]))
        pearson_terms = np.where(
            mask,
            W_unit * ((Y_zero - p_hat) ** 2) / np.maximum(p_hat * (1.0 - p_hat), 1e-4),
            0.0,
        )
        # Only count residuals on models with >= 2 observed items (models with 1 item have 0 residual df)
        multi_obs = (mask.sum(axis=1) >= 2)
        if int(multi_obs.sum()) >= 5:
            eff_n = float(W_unit[multi_obs].sum())
            eff_df = max(eff_n - float(multi_obs.sum()) - 2.0 * nk, 1.0)
            dispersion = float(np.clip(pearson_terms[multi_obs].sum() / eff_df, 0.005, 0.50))
        else:
            dispersion = 0.05

        item_params_by_key = {
            sub_items[jj]["score_key"]: (float(a_hat[jj]), float(d_hat[jj]))
            for jj in range(nk)
        }
        serialized_items: list[dict[str, Any]] = []
        for it in classified:
            params_pair = item_params_by_key.get(it["score_key"])
            enabled = params_pair is not None and it["tier"] != "frozen_specialist"
            serialized_items.append(
                {
                    "score_key": it["score_key"],
                    "family": it["family"],
                    "role": it["role"],
                    "tier": it["tier"],
                    "title": it["title"],
                    "scope": it["scope"],
                    "enabled": enabled,
                    "observed_count": it["n_all"],
                    "recent_observed_count": it["n_recent"],
                    "recent_ratio": it["recent_ratio"],
                    "discrimination": params_pair[0] if enabled else None,
                    "difficulty": params_pair[1] if enabled else None,
                }
            )

        active_anchor_items = [
            it for it in serialized_items if it["enabled"] and it["tier"] == "active_anchor"
        ]
        active_specialist_items = [
            it for it in serialized_items if it["enabled"] and it["tier"] == "active_specialist"
        ]
        bridge_items = [
            it for it in serialized_items if it["enabled"] and it["tier"] == "bridge"
        ]
        frozen_items = [
            it for it in serialized_items if not it["enabled"]
        ]

        boards_cal[board] = {
            "label": BOARD_LABELS[board],
            "label_zh": BOARD_LABELS_ZH[board],
            "weight": BOARD_WEIGHTS[board],
            "dispersion": dispersion,
            "calibration_model_count": int(nm),
            "items": serialized_items,
            "active_anchor_keys": [it["score_key"] for it in active_anchor_items],
            "active_specialist_keys": [it["score_key"] for it in active_specialist_items],
            "bridge_keys": [it["score_key"] for it in bridge_items],
            "frozen_keys": [it["score_key"] for it in frozen_items],
            # Compatibility keys mirroring site/template helpers
            "core_items": [
                {
                    "item_id": it["score_key"],
                    "score_key": it["score_key"],
                    "canonical_family": it["family"],
                    "title": it["title"],
                    "scope": it["scope"],
                    "discrimination": it["discrimination"],
                    "difficulty": it["difficulty"],
                    "observed_count": it["observed_count"],
                    "recent_observed_count": it["recent_observed_count"],
                }
                for it in active_anchor_items
            ],
            "extension_items": [
                {
                    "item_id": it["score_key"],
                    "score_key": it["score_key"],
                    "canonical_family": it["family"],
                    "title": it["title"],
                    "scope": it["scope"],
                    "tier": it["tier"],
                    "enabled": True,
                    "discrimination": it["discrimination"],
                    "difficulty": it["difficulty"],
                    "observed_count": it["observed_count"],
                    "recent_observed_count": it["recent_observed_count"],
                }
                for it in (active_specialist_items + bridge_items)
            ],
        }

    return {
        "method_id": METHOD_ID,
        "candidate_id": CANDIDATE_ID,
        "policy_version": POLICY_VERSION,
        "display_name": DISPLAY_NAME,
        "display_name_zh": DISPLAY_NAME_ZH,
        "model_family": MODEL_FAMILY,
        "score_projection": SCORE_PROJECTION,
        "freshness_window_days": FRESHNESS_WINDOW_DAYS,
        "freshness_reference_date": max_date,
        "freshness_cutoff_date": cutoff_date,
        "recent_representative_count": int(recent_mask.sum()),
        "n_eff": N_EFF,
        "prior_theta_sd": PRIOR_THETA_SD,
        "prior_d_sd": PRIOR_D_SD,
        "prior_log_a_sd": PRIOR_LOG_A_SD,
        "log_a_bound": LOG_A_BOUND,
        "score_eps": SCORE_EPS,
        "lcb_lambda": LCB_LAMBDA,
        "specialist_budget_per_board": SPECIALIST_BUDGET_PER_BOARD,
        "specialist_max_per_item": SPECIALIST_MAX_PER_ITEM,
        "bridge_weight_when_anchors_complete": BRIDGE_WEIGHT_WHEN_ANCHORS_COMPLETE,
        "bridge_weight_when_anchors_incomplete": BRIDGE_WEIGHT_WHEN_ANCHORS_INCOMPLETE,
        "board_order": list(BOARD_ORDER),
        "board_weights": dict(BOARD_WEIGHTS),
        "population_size": len(models),
        "representative_policy": "variantPriority descending then slug, before calibration",
        "eligibility_policy": (
            f"requires >= 1 enabled benchmark in all {MIN_BOARDS_OBSERVED} capability boards "
            f"and >= {MIN_FAMILIES_OBSERVED} distinct families overall"
        ),
        "fit_apply_policy": (
            "fit bounded 2PL-IRT item parameters once on deduplicated representatives; "
            "apply frozen parameters unchanged to exact configurations"
        ),
        "boards": boards_cal,
    }


def score_models(
    models: Sequence[Mapping[str, Any]],
    calibration: Mapping[str, Any],
    *,
    ranking_grain: str = "variant_group",
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Score all eligible models using frozen 2PL-IRT calibration parameters."""

    if calibration.get("method_id") != METHOD_ID or calibration.get("candidate_id") != CANDIDATE_ID:
        raise AssertionError("IRT v2 calibration identity differs from active policy")
    if calibration.get("board_weights") != BOARD_WEIGHTS:
        raise AssertionError("IRT v2 calibration board weights differ from active policy")

    n_eff = float(calibration.get("n_eff", N_EFF))
    prior_theta_sd = float(calibration.get("prior_theta_sd", PRIOR_THETA_SD))
    eps = float(calibration.get("score_eps", SCORE_EPS))
    lcb_lambda = float(calibration.get("lcb_lambda", LCB_LAMBDA))

    board_results: dict[str, list[dict[str, Any] | None]] = {}
    total_active_anchors = 0
    total_enabled_items = 0

    for board in BOARD_ORDER:
        bcal = calibration["boards"][board]
        enabled_items = [it for it in bcal["items"] if it.get("enabled")]
        total_enabled_items += len(enabled_items)
        active_indices = [
            idx for idx, it in enumerate(enabled_items) if it["tier"] == "active_anchor"
        ]
        total_active_anchors += len(active_indices)
        a_arr = np.array([float(it["discrimination"]) for it in enabled_items], dtype=float)
        d_arr = np.array([float(it["difficulty"]) for it in enabled_items], dtype=float)
        active_a = a_arr[active_indices]
        active_d = d_arr[active_indices]
        dispersion = float(bcal.get("dispersion", 0.05))

        mat = np.full((len(models), len(enabled_items)), np.nan, dtype=float)
        for i, model in enumerate(models):
            for j, it in enumerate(enabled_items):
                val = score_value(model, str(it["score_key"]))
                if val is not None:
                    mat[i, j] = val / 100.0

        W = compute_board_weights(mat, enabled_items, for_calibration=False)
        per_model: list[dict[str, Any] | None] = []
        for i in range(len(models)):
            js = np.where(W[i] > 0.0)[0]
            if len(js) == 0:
                per_model.append(None)
                continue
            ys = np.clip(mat[i, js], eps, 1.0 - eps)
            ws = W[i, js]
            theta, theta_se = solve_1d_theta(
                ys,
                ws,
                a_arr[js],
                d_arr[js],
                n_eff=n_eff,
                prior_theta_sd=prior_theta_sd,
                dispersion=dispersion,
            )
            score, score_se = project_tcc_and_se(
                theta, theta_se, active_a, active_d, lcb_lambda=lcb_lambda
            )
            anchor_obs = sum(1 for j in active_indices if np.isfinite(mat[i, j]))
            spec_obs = sum(
                1 for j in js if enabled_items[j]["tier"] == "active_specialist"
            )
            bridge_obs = sum(
                1 for j in js if enabled_items[j]["tier"] == "bridge"
            )
            scored_items = []
            for j in js:
                it = enabled_items[j]
                raw_pct = float(mat[i, j] * 100.0)
                expected_pct = float(expit(a_arr[j] * (theta - d_arr[j])) * 100.0)
                scored_items.append(
                    {
                        "key": it["score_key"],
                        "family": it["family"],
                        "tier": it["tier"],
                        "observed": raw_pct,
                        "expected": round(expected_pct, 4),
                        "residual": round(raw_pct - expected_pct, 4),
                        "weight": round(float(W[i, j]), 4),
                        "discrimination": round(float(a_arr[j]), 4),
                        "difficulty": round(float(d_arr[j]), 4),
                    }
                )
            per_model.append(
                {
                    "theta": theta,
                    "theta_se": theta_se,
                    "score": score,
                    "score_se": score_se,
                    "anchor_tests": anchor_obs,
                    "anchor_pool": len(active_indices),
                    "specialist_tests": spec_obs,
                    "bridge_tests": bridge_obs,
                    "scored_tests": len(js),
                    "families": {str(enabled_items[j]["family"]) for j in js},
                    "scored_items": scored_items,
                }
            )
        board_results[board] = per_model

    rows: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []
    for i, model in enumerate(models):
        missing_boards = [b for b in BOARD_ORDER if board_results[b][i] is None]
        all_families: set[str] = set()
        for b in BOARD_ORDER:
            br = board_results[b][i]
            if br is not None:
                all_families.update(br["families"])
        if (
            len(BOARD_ORDER) - len(missing_boards) < MIN_BOARDS_OBSERVED
            or len(all_families) < MIN_FAMILIES_OBSERVED
        ):
            excluded.append(
                {
                    "slug": model["slug"],
                    "missing_boards": missing_boards,
                    "observed_families": len(all_families),
                }
            )
            continue

        points: list[float] = []
        var_terms: list[float] = []
        anchors_obs_total = 0
        specialists_obs_total = 0
        bridges_obs_total = 0
        scored_tests_total = 0

        row: dict[str, Any] = {
            "method": METHOD_ID,
            "candidate_id": CANDIDATE_ID,
            "rank": 0,
            "model": str(model.get("model") or ""),
            "creator": str(model.get("creator") or ""),
            "slug": str(model["slug"]),
            "variant_group": str(model["variantGroup"]),
            "ranking_grain": ranking_grain,
            "score_scale": "0-100 weighted five-board active-anchor TCC (2PL-IRT)",
            "ranking_key": "unrounded_score_desc_then_slug_model_for_exact_ties",
        }

        for board in BOARD_ORDER:
            br = board_results[board][i]
            assert br is not None
            w = BOARD_WEIGHTS[board]
            b_score = float(br["score"])
            b_se = float(br["score_se"])
            b_points = b_score * w / 100.0
            points.append(b_points)
            var_terms.append(((w / 100.0) * b_se) ** 2)
            anchors_obs_total += int(br["anchor_tests"])
            specialists_obs_total += int(br["specialist_tests"])
            bridges_obs_total += int(br["bridge_tests"])
            scored_tests_total += int(br["scored_tests"])
            row.update(
                {
                    f"{board}_score_full_precision": format(b_score, ".17g"),
                    f"{board}_score": round(b_score, 6),
                    f"{board}_score_se": round(b_se, 4),
                    f"{board}_theta": round(float(br["theta"]), 6),
                    f"{board}_theta_se": round(float(br["theta_se"]), 6),
                    f"{board}_weight": w,
                    f"{board}_points_full_precision": format(b_points, ".17g"),
                    f"{board}_points": round(b_points, 6),
                    f"{board}_anchor_tests": int(br["anchor_tests"]),
                    f"{board}_anchor_pool": int(br["anchor_pool"]),
                    f"{board}_specialist_tests": int(br["specialist_tests"]),
                    f"{board}_bridge_tests": int(br["bridge_tests"]),
                    f"{board}_tests": int(br["scored_tests"]),
                    f"{board}_scored_items": br["scored_items"],
                }
            )

        final_score = math.fsum(points)
        final_se = math.sqrt(math.fsum(var_terms))
        missing_anchors = total_active_anchors - anchors_obs_total
        if missing_anchors == 0:
            evidence_tier = "Full Active"
        elif anchors_obs_total > 0:
            evidence_tier = "Partial Active"
        else:
            evidence_tier = "Historical Bridge"

        row.update(
            {
                "score_full_precision": format(final_score, ".17g"),
                "score": round(final_score, 6),
                "final_score": round(final_score, 6),
                "score_se": round(final_se, 4),
                "evidence_tier": evidence_tier,
                "active_anchors_observed": anchors_obs_total,
                "active_anchors_total": total_active_anchors,
                "missing_active_anchors": missing_anchors,
                "specialist_tests_total": specialists_obs_total,
                "bridge_tests_total": bridges_obs_total,
                "scored_tests_total": scored_tests_total,
                "enabled_items_total": total_enabled_items,
                "unique_benchmark_families": len(all_families),
                "evidence_coverage_score": round(
                    100.0 * anchors_obs_total / max(total_active_anchors, 1), 3
                ),
            }
        )
        rows.append(row)

    ranked = rank_rows(rows)
    audit = {
        "requested_count": len(models),
        "eligible_count": len(ranked),
        "excluded_count": len(excluded),
        "excluded_models": excluded,
    }
    return ranked, audit


def rank_rows(rows: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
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


def _csv_safe_row(row: Mapping[str, Any]) -> dict[str, Any]:
    return {
        key: value
        for key, value in row.items()
        if not key.endswith("_scored_items")
    }


def write_csv(path: Path, rows: Sequence[Mapping[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    clean_rows = [_csv_safe_row(r) for r in rows]
    if not clean_rows:
        path.write_text("", encoding="utf-8")
        return
    fieldnames: list[str] = []
    seen: set[str] = set()
    for row in clean_rows:
        for field in row:
            if field not in seen:
                seen.add(field)
                fieldnames.append(field)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(clean_rows)


def _validate_rows(rows: Sequence[Mapping[str, Any]], *, grain: str) -> dict[str, Any]:
    failures: list[str] = []
    max_err = 0.0
    prev_score = math.inf
    prev_tie = ("", "")
    seen_slugs: set[str] = set()
    seen_groups: set[str] = set()
    for position, row in enumerate(rows, start=1):
        if int(row["rank"]) != position:
            failures.append(f"{grain} rank gap at position {position}")
        slug = str(row["slug"])
        group = str(row["variant_group"])
        if slug in seen_slugs:
            failures.append(f"{grain} duplicate slug {slug}")
        seen_slugs.add(slug)
        if grain == "variant_group" and group in seen_groups:
            failures.append(f"{grain} duplicate variant_group {group}")
        seen_groups.add(group)
        score = float(row["score_full_precision"])
        if not 0.0 <= score <= 100.0:
            failures.append(f"{grain} {slug} score out of [0,100]: {score}")
        point_sum = math.fsum(float(row[f"{b}_points_full_precision"]) for b in BOARD_ORDER)
        err = abs(score - point_sum)
        max_err = max(max_err, err)
        if err > 1e-10:
            failures.append(f"{grain} {slug} score/points identity mismatch: {err}")
        tie = (slug, str(row["model"]))
        if score > prev_score + 1e-12:
            failures.append(f"{grain} {slug} out of descending score order")
        if math.isclose(score, prev_score, abs_tol=1e-12) and tie < prev_tie:
            failures.append(f"{grain} {slug} tie-break order violation")
        prev_score = score
        prev_tie = tie
    return {
        "ranking_grain": grain,
        "row_count": len(rows),
        "unique_slugs": len(seen_slugs),
        "unique_variant_groups": len(seen_groups),
        "max_final_score_identity_error": max_err,
        "passed": not failures,
        "failures": failures,
    }


def run_aindex_irt_v2_from_payload(
    payload: Mapping[str, Any],
    *,
    raw_rows: Any = None,
    output_dir: Path = DEFAULT_OUTPUT_DIR,
    write_outputs: bool = True,
) -> dict[str, Any]:
    """Run the production AIndex v2 (Continuous 2PL-IRT) pipeline."""

    models = source_models(payload, raw_rows=raw_rows)
    reps = representatives(models)
    calibration = fit_calibration(reps)
    full_rankings, variant_audit = score_models(
        reps, calibration, ranking_grain="variant_group"
    )
    exact_rankings, exact_audit = score_models(
        models, calibration, ranking_grain="exact_config"
    )
    validation = {
        "method_id": METHOD_ID,
        "candidate_id": CANDIDATE_ID,
        "policy_version": POLICY_VERSION,
        "calibration_population_size": len(reps),
        "freshness_reference_date": calibration["freshness_reference_date"],
        "freshness_cutoff_date": calibration["freshness_cutoff_date"],
        "exact_reuses_deduplicated_calibration": True,
        "variant_group": _validate_rows(full_rankings, grain="variant_group"),
        "exact_config": _validate_rows(exact_rankings, grain="exact_config"),
        "eligibility": {
            "variant_group": variant_audit,
            "exact_config": exact_audit,
        },
    }
    validation["passed"] = (
        validation["variant_group"]["passed"] and validation["exact_config"]["passed"]
    )
    if not validation["passed"]:
        raise AssertionError(f"AIndex IRT v2 validation failed: {validation}")

    result = {
        "calibration": calibration,
        "full_rankings": full_rankings,
        "top50": full_rankings[:50],
        "exact_config_full_rankings": exact_rankings,
        "exact_config_top50": exact_rankings[:50],
        "validation": validation,
    }
    if write_outputs:
        output_dir.mkdir(parents=True, exist_ok=True)
        write_csv(output_dir / OUTPUT_FILENAMES["full_rankings"], full_rankings)
        write_csv(output_dir / OUTPUT_FILENAMES["top50"], full_rankings[:50])
        write_csv(
            output_dir / OUTPUT_FILENAMES["exact_config_full_rankings"],
            exact_rankings,
        )
        write_csv(
            output_dir / OUTPUT_FILENAMES["exact_config_top50"],
            exact_rankings[:50],
        )
        (output_dir / OUTPUT_FILENAMES["validation"]).write_bytes(
            (json.dumps(validation, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
        )
    return result
