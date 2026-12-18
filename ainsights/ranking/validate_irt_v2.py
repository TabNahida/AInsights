"""Independent production validator for AIndex v2 (Continuous 2PL-IRT).

Verifies docs/data/models.json without trusting the scoring engine's row values:
  1. Checks board weights, identity, active anchor registry, and exact-config reuse.
  2. Independently checks unrounded score sort order, tie-breaks, and weighted sum.
  3. Independently verifies 1D MAP theta and active-anchor TCC score reproduction
     from serialized item parameters (a_j, d_j) and model scores.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np
from scipy.special import expit, logit

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ainsights.paths import DEFAULT_MODELS_JSON, DEFAULT_POLICY_PATH


def _independent_solve_theta(
    ys: np.ndarray,
    ws: np.ndarray,
    as_: np.ndarray,
    ds_: np.ndarray,
    n_eff: float,
    prior_sd: float,
) -> float:
    eff_w = ws * n_eff
    inv_var = 1.0 / (prior_sd ** 2)
    th = float(np.clip(np.sum(eff_w * (ds_ + logit(ys) / np.maximum(as_, 0.1))) / max(float(np.sum(eff_w)), 1e-9), -6.0, 6.0))
    for _ in range(60):
        eta = as_ * (th - ds_)
        p = expit(eta)
        g = float(np.sum(eff_w * as_ * (p - ys)) + th * inv_var)
        h = float(np.sum(eff_w * (as_ ** 2) * p * (1.0 - p)) + inv_var)
        step = max(-1.0, min(1.0, g / h))
        th -= step
        if abs(step) < 1e-11:
            break
    return th


def validate_production_payload(
    payload: dict[str, Any],
    policy: dict[str, Any],
) -> dict[str, Any]:
    failures: list[str] = []
    lb = payload.get("leaderboard") or {}
    cal = lb.get("calibration") or {}

    if lb.get("defaultMethod") != policy["method_id"]:
        failures.append(f"defaultMethod mismatch: {lb.get('defaultMethod')!r}")
    if lb.get("candidateId") != policy["candidate_id"]:
        failures.append(f"candidateId mismatch: {lb.get('candidateId')!r}")

    expected_weights = {b: int(policy["boards"][b]["weight"]) for b in policy["board_order"]}
    if lb.get("boardWeights") != expected_weights:
        failures.append(f"boardWeights mismatch: {lb.get('boardWeights')!r}")

    rows = lb.get("rows") or []
    exact_rows = lb.get("exactRows") or []
    if not rows:
        failures.append("leaderboard.rows is empty")
    if not exact_rows:
        failures.append("leaderboard.exactRows is empty")
    if len(exact_rows) < len(rows):
        failures.append("exactRows smaller than deduplicated rows")

    models_by_slug = {m["slug"]: m for m in payload.get("models", [])}

    for grain_label, row_list, profile_key, slug_field in (
        ("variant_group", rows, "rankingProfile", "selectedSlug"),
        ("exact_config", exact_rows, "exactRankingProfile", "slug"),
    ):
        prev_score = math.inf
        prev_tie = ("", "")
        seen_ids: set[str] = set()
        for pos, entry in enumerate(row_list, start=1):
            slug = str(entry.get(slug_field) or "")
            model = models_by_slug.get(slug)
            if model is None:
                failures.append(f"{grain_label}: missing model {slug!r}")
                continue
            profile = model.get(profile_key) or {}
            if int(entry.get("publicationRank") or 0) != pos:
                failures.append(f"{grain_label}: non-contiguous rank at {pos}")
            if int(profile.get("publicationRank") or 0) != pos:
                failures.append(f"{grain_label}: profile rank mismatch for {slug}")
            ident = str(entry.get("variantGroup") if grain_label == "variant_group" else slug)
            if ident in seen_ids:
                failures.append(f"{grain_label}: duplicate identity {ident!r}")
            seen_ids.add(ident)

            score = float(entry["scoreFullPrecision"])
            if not 0.0 <= score <= 100.0:
                failures.append(f"{grain_label}: score out of bounds for {slug}: {score}")
            if score > prev_score + 1e-12:
                failures.append(f"{grain_label}: score not descending at {slug}")
            tie = (slug, str(model.get("model") or ""))
            if math.isclose(score, prev_score, abs_tol=1e-12) and tie < prev_tie:
                failures.append(f"{grain_label}: tie-break violated at {slug}")
            prev_score = score
            prev_tie = tie

            # Check weighted board points identity
            boards = profile.get("boards") or {}
            pt_sum = 0.0
            for b in policy["board_order"]:
                b_obj = boards.get(b)
                if not isinstance(b_obj, dict):
                    failures.append(f"{grain_label}: missing board {b} for {slug}")
                    continue
                b_score = float(b_obj["score"])
                b_pts = float(b_obj["points"])
                if not math.isclose(b_pts, b_score * expected_weights[b] / 100.0, abs_tol=1e-9):
                    failures.append(f"{grain_label}: board points mismatch for {slug}/{b}")
                b_se = float(b_obj.get("scoreSe", -1.0))
                if not math.isfinite(b_se) or b_se < 0.0:
                    failures.append(f"{grain_label}: invalid scoreSe for {slug}/{b}")
                pt_sum += b_pts
            if not math.isclose(score, pt_sum, abs_tol=1e-9):
                failures.append(f"{grain_label}: total score != sum of board points for {slug}")

    # Independently reproduce TCC scores on top 25 deduplicated models from serialized calibration
    n_eff = float(cal.get("n_eff", policy["n_eff"]))
    prior_sd = float(
        cal.get(
            "scoring_prior_theta_sd",
            cal.get(
                "prior_theta_sd",
                policy.get("scoring_prior_theta_sd", policy["prior_theta_sd"]),
            ),
        )
    )
    eps = float(cal.get("score_eps", policy["score_eps"]))
    eps_upper = float(cal.get("score_eps_upper", policy.get("score_eps_upper", eps)))
    max_repro_err = 0.0
    for entry in rows[:25]:
        slug = str(entry["selectedSlug"])
        model = models_by_slug.get(slug)
        if not model:
            continue
        profile = model.get("rankingProfile") or {}
        for b in policy["board_order"]:
            b_cal = (cal.get("boards") or {}).get(b) or {}
            enabled = [it for it in b_cal.get("items") or [] if it.get("enabled")]
            active_items = [it for it in enabled if it.get("tier") == "active_anchor"]
            b_prof = (profile.get("boards") or {}).get(b) or {}
            scored_items = b_prof.get("scoredItems") or []
            if not scored_items or not active_items:
                continue
            by_key = {it["score_key"]: it for it in enabled}
            ys = np.clip(
                np.array([float(s["observed"]) / 100.0 for s in scored_items], dtype=float),
                eps,
                1.0 - eps_upper,
            )
            ws = np.array([float(s["weight"]) for s in scored_items], dtype=float)
            as_ = np.array([float(by_key[s["key"]]["discrimination"]) for s in scored_items], dtype=float)
            ds_ = np.array([float(by_key[s["key"]]["difficulty"]) for s in scored_items], dtype=float)
            th = _independent_solve_theta(ys, ws, as_, ds_, n_eff, prior_sd)
            act_a = np.array([float(it["discrimination"]) for it in active_items], dtype=float)
            act_d = np.array([float(it["difficulty"]) for it in active_items], dtype=float)
            repro_tcc = 100.0 * float(np.mean(expit(act_a * (th - act_d))))
            err = abs(repro_tcc - float(b_prof["score"]))
            max_repro_err = max(max_repro_err, err)
            if err > 1e-3:
                failures.append(f"repro error {err:.5f} on {slug}/{b}")

    return {
        "method_id": lb.get("defaultMethod"),
        "candidate_id": lb.get("candidateId"),
        "independent_validator": True,
        "variant_group_count": len(rows),
        "exact_config_count": len(exact_rows),
        "freshness_reference_date": cal.get("freshness_reference_date"),
        "max_tcc_reproduction_error": round(max_repro_err, 8),
        "passed": not failures,
        "failures": failures,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate production AIndex v2 (2PL-IRT) output.")
    parser.add_argument("--input", default=str(DEFAULT_MODELS_JSON))
    parser.add_argument("--policy", default=str(DEFAULT_POLICY_PATH))
    args = parser.parse_args(argv)
    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    policy = json.loads(Path(args.policy).read_text(encoding="utf-8"))
    report = validate_production_payload(payload, policy)
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
