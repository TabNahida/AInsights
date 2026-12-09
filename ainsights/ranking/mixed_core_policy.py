"""Declarative ranking policy loader and benchmark family metadata."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from ainsights.paths import LEGACY_MIXED_CORE_POLICY_PATH
from analysis.irt_leaderboard_exploration import v5_benchmark_policy
from analysis.irt_leaderboard_exploration.mixed_core_extension_policy import (
    CURRENT_EXTENSION_POLICIES,
)


def load_active_policy(path: Path = LEGACY_MIXED_CORE_POLICY_PATH) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


ACTIVE_POLICY: dict[str, Any] = load_active_policy()

METHOD_ID: str = str(ACTIVE_POLICY["method_id"])
CANDIDATE_ID: str = str(ACTIVE_POLICY["candidate_id"])
POLICY_VERSION: str = str(ACTIVE_POLICY["policy_version"])
CORE_FIT: str = str(ACTIVE_POLICY["core_fit"])
CAP_RULE: str = str(ACTIVE_POLICY["cap_rule"])
EXTENSION_AGGREGATOR: str = str(ACTIVE_POLICY["extension_aggregator"])
MINIMUM_EXTENSION_OBSERVED: int = int(ACTIVE_POLICY["minimum_extension_observed"])
MAX_MISSING_CORE_EXCLUSIVE: int = int(ACTIVE_POLICY["max_missing_core_exclusive"])
BOARD_ORDER: tuple[str, ...] = tuple(ACTIVE_POLICY["board_order"])
BOARD_WEIGHTS: dict[str, int] = {
    board: int(ACTIVE_POLICY["boards"][board]["weight"]) for board in BOARD_ORDER
}
CORE_ITEMS: dict[str, tuple[str, ...]] = {
    board: tuple(ACTIVE_POLICY["boards"][board]["core_items"]) for board in BOARD_ORDER
}
EXCLUDED_EXTENSION_KEYS: frozenset[str] = frozenset(
    ACTIVE_POLICY["excluded_extension_keys"]
)

# Historical base policies from v5_benchmark_policy filtered identically to production
def _base_v5_policies() -> tuple[
    dict[str, tuple[v5_benchmark_policy.BenchmarkPolicy, ...]],
    dict[str, tuple[v5_benchmark_policy.BenchmarkPolicy, ...]],
]:
    core: dict[str, list[v5_benchmark_policy.BenchmarkPolicy]] = {
        board: [] for board in BOARD_ORDER
    }
    extension: dict[str, list[v5_benchmark_policy.BenchmarkPolicy]] = {
        board: [] for board in BOARD_ORDER
    }
    seen_core: dict[str, set[str]] = {board: set() for board in BOARD_ORDER}
    seen_ext: dict[str, set[str]] = {board: set() for board in BOARD_ORDER}
    for policy in v5_benchmark_policy.BENCHMARK_POLICIES:
        if not policy.publication_eligible or policy.scale != "percent":
            continue
        if policy.tier == "core":
            for board in policy.boards:
                if policy.canonical_family not in seen_core[board]:
                    core[board].append(policy)
                    seen_core[board].add(policy.canonical_family)
        elif policy.tier == "conditional_extension" and policy.controller_is_ranked_model_vendor is False:
            for board in policy.boards:
                if (
                    policy.canonical_family not in seen_core[board]
                    and policy.canonical_family not in seen_ext[board]
                ):
                    extension[board].append(policy)
                    seen_ext[board].add(policy.canonical_family)
    return (
        {board: tuple(items) for board, items in core.items()},
        {board: tuple(items) for board, items in extension.items()},
    )


_V5_CORE_POLICIES, _V5_EXTENSION_POLICIES = _base_v5_policies()


def canonical_family(key: str) -> str:
    for policy in CURRENT_EXTENSION_POLICIES:
        if policy.score_key == key:
            return policy.canonical_family
    if key.startswith("Terminal-Bench") or key.startswith("benchmark:terminal-bench"):
        return "terminal-bench"
    aliases = {
        "AA-LCR": "aa-lcr",
        "AA-LCR v1.1": "aa-lcr",
        "AA-Omniscience Accuracy": "omniscience",
        "AA-Omniscience Non-Hallucination Rate": "omniscience",
        "LiveCodeBench": "livecodebench",
        "benchmark:livecodebench": "livecodebench",
        "GDPval-AA": "gdpval",
        "GDPval-AA v2": "gdpval",
    }
    if key in aliases:
        return aliases[key]
    for registry in (_V5_CORE_POLICIES, _V5_EXTENSION_POLICIES):
        for policies in registry.values():
            for policy in policies:
                if policy.score_key == key:
                    return policy.canonical_family
    return key


_CORE_FAMILIES = {
    canonical_family(key) for keys in CORE_ITEMS.values() for key in keys
}
_HLE_POLICY = next(
    policy
    for policy in _V5_CORE_POLICIES["hard-reasoning"]
    if policy.score_key == "Humanity's Last Exam"
)
if (
    _HLE_POLICY.controller_is_ranked_model_vendor is not False
    or _HLE_POLICY.result_protocol != "AA common protocol"
    or _HLE_POLICY.score_provenance != "direct_observation"
):
    raise AssertionError("HLE Extra must retain independent AA common-protocol evidence")
if any(
    policy.controller_is_ranked_model_vendor is not False
    or not policy.publication_eligible
    or policy.scale != "percent"
    for policy in CURRENT_EXTENSION_POLICIES
):
    raise AssertionError("reviewed Extra Tests need independent percentage evidence")


def _extension_allowed(policy: v5_benchmark_policy.BenchmarkPolicy) -> bool:
    key = policy.score_key
    family = canonical_family(key)
    return (
        policy.publication_eligible
        and policy.controller_is_ranked_model_vendor is False
        and family not in _CORE_FAMILIES
        and family != "terminal-bench"
        and "aime" not in family.casefold()
        and "aime" not in key.casefold()
        and key not in EXCLUDED_EXTENSION_KEYS
    )


EXTENSION_POLICIES = {
    board: tuple(
        policy
        for policy in policies
        + tuple(p for p in CURRENT_EXTENSION_POLICIES if board in p.boards)
        + ((_HLE_POLICY,) if board == "hard-reasoning" else ())
        if _extension_allowed(policy)
    )
    for board, policies in _V5_EXTENSION_POLICIES.items()
}
for _board, _policies in EXTENSION_POLICIES.items():
    _families = [policy.canonical_family for policy in _policies]
    if len(_families) != len(set(_families)):
        raise AssertionError(f"duplicate Extra Test family in {_board}")

EXTENSION_ITEMS: dict[str, tuple[str, ...]] = {
    board: tuple(policy.score_key for policy in policies)
    for board, policies in EXTENSION_POLICIES.items()
}
