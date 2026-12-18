"""Declarative ranking policy loader for AIndex v2 (Continuous 2PL-IRT)."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ainsights.paths import DEFAULT_POLICY_PATH


@dataclass(frozen=True)
class PoolItemSpec:
    score_key: str
    family: str
    role: str  # "core_family" | "specialist"
    title: str
    scope: str
    scope_zh: str
    board: str


def load_active_policy(path: Path = DEFAULT_POLICY_PATH) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


ACTIVE_POLICY: dict[str, Any] = load_active_policy()

METHOD_ID: str = str(ACTIVE_POLICY["method_id"])
CANDIDATE_ID: str = str(ACTIVE_POLICY["candidate_id"])
POLICY_VERSION: str = str(ACTIVE_POLICY["policy_version"])
DISPLAY_NAME: str = str(ACTIVE_POLICY["display_name"])
DISPLAY_NAME_ZH: str = str(ACTIVE_POLICY.get("display_name_zh") or DISPLAY_NAME)
MODEL_FAMILY: str = str(ACTIVE_POLICY["model_family"])
SCORE_PROJECTION: str = str(ACTIVE_POLICY["score_projection"])

FRESHNESS_WINDOW_DAYS: int = int(ACTIVE_POLICY["freshness_window_days"])
ACTIVE_ANCHOR_MIN_RATIO: float = float(ACTIVE_POLICY["active_anchor_min_ratio"])
ACTIVE_SPECIALIST_MIN_RECENT: int = int(ACTIVE_POLICY["active_specialist_min_recent"])
BRIDGE_MIN_TOTAL: int = int(ACTIVE_POLICY["bridge_min_total"])
MIN_ITEM_OBSERVATIONS: int = int(ACTIVE_POLICY["min_item_observations"])

N_EFF: float = float(ACTIVE_POLICY["n_eff"])
PRIOR_THETA_SD: float = float(ACTIVE_POLICY["prior_theta_sd"])
SCORING_PRIOR_THETA_SD: float = float(
    ACTIVE_POLICY.get("scoring_prior_theta_sd", PRIOR_THETA_SD)
)
PRIOR_D_SD: float = float(ACTIVE_POLICY["prior_d_sd"])
PRIOR_LOG_A_SD: float = float(ACTIVE_POLICY["prior_log_a_sd"])
LOG_A_BOUND: float = float(ACTIVE_POLICY["log_a_bound"])
SCORE_EPS: float = float(ACTIVE_POLICY["score_eps"])
SCORE_EPS_UPPER: float = float(ACTIVE_POLICY.get("score_eps_upper", SCORE_EPS))
FPC_MIN_DIRECT_OVERLAP: int = int(ACTIVE_POLICY.get("fpc_min_direct_overlap", 15))
LCB_LAMBDA: float = float(ACTIVE_POLICY["lcb_lambda"])

SPECIALIST_BUDGET_PER_BOARD: float = float(ACTIVE_POLICY["specialist_budget_per_board"])
SPECIALIST_MAX_PER_ITEM: float = float(ACTIVE_POLICY["specialist_max_per_item"])
BRIDGE_WEIGHT_WHEN_ANCHORS_COMPLETE: float = float(
    ACTIVE_POLICY["bridge_weight_when_anchors_complete"]
)
BRIDGE_WEIGHT_WHEN_ANCHORS_INCOMPLETE: float = float(
    ACTIVE_POLICY["bridge_weight_when_anchors_incomplete"]
)
CALIBRATION_TIER_WEIGHTS: dict[str, float] = {
    str(k): float(v) for k, v in ACTIVE_POLICY["calibration_tier_weights"].items()
}
MIN_BOARDS_OBSERVED: int = int(ACTIVE_POLICY["min_boards_observed"])
MIN_FAMILIES_OBSERVED: int = int(ACTIVE_POLICY["min_families_observed"])

BOARD_ORDER: tuple[str, ...] = tuple(ACTIVE_POLICY["board_order"])
BOARD_WEIGHTS: dict[str, int] = {
    board: int(ACTIVE_POLICY["boards"][board]["weight"]) for board in BOARD_ORDER
}
BOARD_LABELS: dict[str, str] = {
    board: str(ACTIVE_POLICY["boards"][board]["label"]) for board in BOARD_ORDER
}
BOARD_LABELS_ZH: dict[str, str] = {
    board: str(ACTIVE_POLICY["boards"][board].get("label_zh") or BOARD_LABELS[board])
    for board in BOARD_ORDER
}

BOARD_POOL_SPECS: dict[str, tuple[PoolItemSpec, ...]] = {
    board: tuple(
        PoolItemSpec(
            score_key=str(item["score_key"]),
            family=str(item["family"]),
            role=str(item["role"]),
            title=str(item.get("title") or item["score_key"]),
            scope=str(item.get("scope") or ""),
            scope_zh=str(item.get("scope_zh") or item.get("scope") or ""),
            board=board,
        )
        for item in ACTIVE_POLICY["boards"][board]["items"]
    )
    for board in BOARD_ORDER
}

ITEM_SPEC_BY_KEY: dict[str, PoolItemSpec] = {
    spec.score_key: spec
    for specs in BOARD_POOL_SPECS.values()
    for spec in specs
}

CORE_FAMILY_ITEMS: dict[str, tuple[str, ...]] = {
    board: tuple(spec.score_key for spec in specs if spec.role == "core_family")
    for board, specs in BOARD_POOL_SPECS.items()
}

SPECIALIST_ITEMS: dict[str, tuple[str, ...]] = {
    board: tuple(spec.score_key for spec in specs if spec.role == "specialist")
    for board, specs in BOARD_POOL_SPECS.items()
}


def canonical_family(key: str) -> str:
    spec = ITEM_SPEC_BY_KEY.get(key)
    if spec is not None:
        return spec.family
    if key.startswith("Terminal-Bench") or key.startswith("benchmark:terminal-bench"):
        return "terminal-bench"
    return key
