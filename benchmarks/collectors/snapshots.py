"""Load all reviewed pinned owner-run leaderboard snapshots."""

from __future__ import annotations

from typing import Any

from benchmarks.aa_public_evaluation_snapshots import load_aa_difficult_snapshots
from benchmarks.cognition_frontiercode_snapshot import (
    load_cognition_frontiercode_snapshot,
)
from benchmarks.deepswe_v1_1_owner_snapshot import load_deepswe_v1_1_owner_snapshot
from benchmarks.epoch_frontiermath_snapshot import load_epoch_frontiermath_snapshot
from benchmarks.epoch_game_reasoning_snapshot import (
    load_epoch_ebr_card_ban_snapshot,
    load_epoch_game_reasoning_snapshots,
)
from benchmarks.osworld_v2_owner_snapshot import load_osworld_v2_owner_snapshot
from benchmarks.owner_leaderboard_snapshots import (
    load_ale_v1_overall_pass_rate_snapshot,
    load_arc_agi_3_standard_snapshot,
    load_toolathlon_verified_owner_snapshot,
)
from benchmarks.swe_marathon_v1_1_owner_snapshot import (
    load_swe_marathon_v1_1_owner_snapshot,
)


def pinned_owner_snapshot_pairs() -> tuple[tuple[dict[str, Any], list[dict[str, Any]]], ...]:
    """Load the reviewed owner-run snapshots without making network requests."""

    return (
        *load_aa_difficult_snapshots(),
        *load_epoch_game_reasoning_snapshots(),
        load_epoch_ebr_card_ban_snapshot(),
        load_cognition_frontiercode_snapshot(),
        load_epoch_frontiermath_snapshot(),
        load_arc_agi_3_standard_snapshot(),
        load_ale_v1_overall_pass_rate_snapshot(),
        load_toolathlon_verified_owner_snapshot(),
        load_osworld_v2_owner_snapshot(),
        load_deepswe_v1_1_owner_snapshot(),
        load_swe_marathon_v1_1_owner_snapshot(),
    )
