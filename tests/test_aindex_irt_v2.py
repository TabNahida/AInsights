"""Unit and invariant tests for AIndex v2 (Freshness-Aware Continuous 2PL-IRT)."""

from __future__ import annotations

import json
import math
import unittest
from pathlib import Path

import numpy as np

from ainsights.paths import DEFAULT_MODELS_JSON, DEFAULT_POLICY_PATH
from ainsights.ranking import irt_v2, policy
from ainsights.ranking.validate_irt_v2 import validate_production_payload


class AIndexIrtV2Tests(unittest.TestCase):
    def test_policy_weights_sum_to_100_and_match_approved_allocation(self):
        self.assertEqual(
            policy.BOARD_WEIGHTS,
            {
                "coding": 24,
                "agentic-tool-work": 24,
                "hard-reasoning": 25,
                "knowledge-science": 17,
                "instruction-context": 10,
            },
        )
        self.assertEqual(sum(policy.BOARD_WEIGHTS.values()), 100)
        self.assertEqual(policy.FRESHNESS_WINDOW_DAYS, 60)
        self.assertEqual(policy.N_EFF, 10.0)
        self.assertEqual(policy.LCB_LAMBDA, 0.0)
        self.assertEqual(policy.BRIDGE_WEIGHT_WHEN_ANCHORS_COMPLETE, 0.0)

    def test_safeguarded_1d_theta_never_diverges_on_steep_slopes(self):
        ys = np.array([0.79, 0.65, 0.92])
        ws = np.array([1.0, 1.0, 0.3])
        as_ = np.array([3.5, 3.2, 1.5])
        ds_ = np.array([0.8, 1.1, 2.0])
        th, se = irt_v2.solve_1d_theta(ys, ws, as_, ds_, n_eff=10.0, prior_theta_sd=2.5, dispersion=0.05)
        self.assertTrue(math.isfinite(th))
        self.assertGreater(th, 1.0)
        self.assertLess(th, 5.0)
        self.assertTrue(math.isfinite(se) and se > 0.0)

    def test_production_payload_passes_independent_irt_v2_validator(self):
        payload = json.loads(DEFAULT_MODELS_JSON.read_text(encoding="utf-8"))
        active_policy = json.loads(DEFAULT_POLICY_PATH.read_text(encoding="utf-8"))
        report = validate_production_payload(payload, active_policy)
        self.assertTrue(report["passed"], report["failures"])
        self.assertEqual(report["method_id"], "aindex_irt_v2")
        self.assertEqual(report["candidate_id"], "irt_v2_2pl_fresh60")
        self.assertLess(report["max_tcc_reproduction_error"], 1e-6)
        self.assertGreaterEqual(report["variant_group_count"], 400)
        self.assertGreaterEqual(report["exact_config_count"], 600)

    def test_freshness_tiering_selects_two_active_anchors_per_board_and_isolates_frozen(self):
        payload = json.loads(DEFAULT_MODELS_JSON.read_text(encoding="utf-8"))
        cal = payload["leaderboard"]["calibration"]
        for board_id in policy.BOARD_ORDER:
            bcal = cal["boards"][board_id]
            self.assertEqual(len(bcal["active_anchor_keys"]), 2, board_id)
            for item in bcal["items"]:
                if item["tier"] == "frozen_specialist":
                    self.assertFalse(item["enabled"])
                    self.assertIsNone(item["discrimination"])
                    self.assertIsNone(item["difficulty"])
                elif item["enabled"]:
                    self.assertGreaterEqual(item["discrimination"], math.exp(-policy.LOG_A_BOUND) - 1e-6)
                    self.assertLessEqual(item["discrimination"], math.exp(policy.LOG_A_BOUND) + 1e-6)

    def test_specialist_evidence_is_symmetric_and_bounded(self):
        payload = json.loads(DEFAULT_MODELS_JSON.read_text(encoding="utf-8"))
        cal = payload["leaderboard"]["calibration"]
        models_by_slug = {m["slug"]: m for m in payload["models"]}
        # Pick a ranked model lacking FrontierPhysics
        target = next(
            m
            for r in payload["leaderboard"]["rows"][:25]
            for m in [models_by_slug[r["selectedSlug"]]]
            if m["scores"].get("FrontierPhysics") is None
        )
        base_rows, _ = irt_v2.score_models([target], cal)
        base_score = float(base_rows[0]["score_full_precision"])

        low_copy = {**target, "scores": {**target["scores"], "FrontierPhysics": 1.0}}
        high_copy = {**target, "scores": {**target["scores"], "FrontierPhysics": 60.0}}
        low_rows, _ = irt_v2.score_models([low_copy], cal)
        high_rows, _ = irt_v2.score_models([high_copy], cal)

        self.assertLess(float(low_rows[0]["score_full_precision"]), base_score)
        self.assertGreater(float(high_rows[0]["score_full_precision"]), base_score)

    def test_missing_one_active_anchor_does_not_halve_board_score(self):
        payload = json.loads(DEFAULT_MODELS_JSON.read_text(encoding="utf-8"))
        cal = payload["leaderboard"]["calibration"]
        top_slug = payload["leaderboard"]["rows"][0]["selectedSlug"]
        top_model = next(m for m in payload["models"] if m["slug"] == top_slug)

        full_row = irt_v2.score_models([top_model], cal)[0][0]
        dropped = {
            **top_model,
            "scores": {k: v for k, v in top_model["scores"].items() if k != "AutomationBench-AA"},
        }
        dropped_row = irt_v2.score_models([dropped], cal)[0][0]
        drift = abs(float(full_row["score_full_precision"]) - float(dropped_row["score_full_precision"]))
        # Unlike missing-as-zero cliffs (-10 to -20 points), 2PL-IRT drift stays modest (< 5 pts)
        self.assertLess(drift, 5.0)
        self.assertEqual(dropped_row["evidence_tier"], "Partial Active")

    def test_anchor_first_fpc_bounds_cross_era_masking_bias_on_frontier_models(self):
        payload = json.loads(DEFAULT_MODELS_JSON.read_text(encoding="utf-8"))
        cal = payload["leaderboard"]["calibration"]
        reps = irt_v2.representatives(payload["models"])
        base_rows, _ = irt_v2.score_models(reps, cal)
        base_by_slug = {r["slug"]: r for r in base_rows}

        # Mask 5 active anchors (one in coding, both in hard-reasoning & knowledge-science)
        # across all Full Active models and verify bridge equating keeps systematic bias modest.
        mask_keys = {
            "FrontierCode-AA 2.0",
            "CritPt v2 Agentic Hard",
            "HLE-Diamond",
            "Terminal-Bench-Science",
            "AA-Omniscience v1.1 Accuracy",
        }
        full_models = [
            m
            for m in reps
            if m["slug"] in base_by_slug
            and int(base_by_slug[m["slug"]]["active_anchors_observed"]) == 10
        ]
        masked_models = [
            {**m, "scores": {k: v for k, v in m["scores"].items() if k not in mask_keys}}
            for m in full_models
        ]
        masked_rows, _ = irt_v2.score_models(masked_models, cal)
        all_diffs = [
            float(r["score_full_precision"]) - float(base_by_slug[r["slug"]]["score_full_precision"])
            for r in masked_rows
        ]
        frontier_diffs = [
            float(r["score_full_precision"]) - float(base_by_slug[r["slug"]]["score_full_precision"])
            for r in masked_rows
            if float(base_by_slug[r["slug"]]["score_full_precision"]) >= 40.0
        ]
        self.assertTrue(all_diffs and frontier_diffs)
        # Anchor-First FPC keeps overall masking MAE < 2.6 pts and frontier mean bias within -3.6 pts
        # (vs baseline joint 2PL which had MAE 3.45 and -6.31 pt frontier downward bias).
        self.assertLess(float(np.mean(np.abs(all_diffs))), 2.6)
        self.assertGreater(float(np.mean(frontier_diffs)), -3.6)

    def test_methodology_html_matches_live_irt_v2_registry(self):
        import re
        from ainsights.paths import DOCS_DIR

        html = (DOCS_DIR / "methodology.html").read_text(encoding="utf-8")
        listed = re.findall(
            r'data-benchmark-key="([^"]+)" data-tier="([^"]+)" data-boards="([^"]+)"',
            html,
        )
        index_payload = json.loads((DOCS_DIR / "data" / "index.json").read_text(encoding="utf-8"))
        cal_boards = index_payload["leaderboard"]["calibration"]["boards"]
        expected = [
            (item["score_key"], item["tier"], board)
            for board, bcal in cal_boards.items()
            for item in bcal["items"]
        ]
        self.assertCountEqual(listed, expected)
        self.assertEqual(len(listed), len(expected))


if __name__ == "__main__":
    unittest.main()
