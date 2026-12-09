"""Compatibility facade re-exporting production AIndex Mixed Core 07 from ``ainsights.ranking``."""

from __future__ import annotations

import sys
from pathlib import Path

_PROJECT_ROOT = str(Path(__file__).resolve().parents[2])
if _PROJECT_ROOT not in sys.path:
    sys.path.insert(0, _PROJECT_ROOT)

from ainsights.ranking.mixed_core import (  # noqa: E402, F401
    BOARD_ORDER,
    BOARD_WEIGHTS,
    CANDIDATE_ID,
    CAP_RULE,
    CORE_FIT,
    CORE_ITEMS,
    DEFAULT_OUTPUT_DIR,
    EXTENSION_AGGREGATOR,
    EXTENSION_ITEMS,
    EXTENSION_POLICIES,
    METHOD_ID,
    OUTPUT_FILENAMES,
    POLICY_VERSION,
    _apply_extension_trends,
    _fit_positive_residuals,
    canonical_family,
    derive_cap,
    extension_bonus,
    finite_number,
    fit_calibration,
    fixed_share_base,
    prepare,
    rank_rows,
    representatives,
    run_aindex_mixed_core_from_payload,
    score_matrix,
    score_models,
    score_value,
    source_models,
    validate_rankings,
    write_csv,
)
