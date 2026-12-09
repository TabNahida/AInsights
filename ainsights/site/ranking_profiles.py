"""Attach scorer-owned AIndex v2 (2PL-IRT) ranking profiles and optional audit sensitivity."""

from __future__ import annotations

import math
from typing import Any, Iterable

from ainsights.ranking import engine as primary
from ainsights.ranking import mixed_core as legacy_mixed_core

from .constants import (
    AUDIT_COMPONENT_WEIGHTS,
    PRIMARY_CANDIDATE_ID,
    PRIMARY_RANKING_METHOD,
    RANKING_BOARD_IDS,
    RANKING_METHOD_KEYS,
)
from .scoring_presets import number_or_none


def attach_irt_ranking_profiles(
    payload: dict[str, Any],
    analysis_result: dict[str, Any],
) -> dict[str, Any]:
    """Attach AIndex v2 (or legacy Mixed Core) scores and optional audits to the site payload."""

    if (
        analysis_result.get("aindex_irt_v2_full_rankings") is not None
        or analysis_result.get("irt_v2_full_rankings") is not None
    ):
        return _attach_irt_v2_profiles(payload, analysis_result)
    return _attach_legacy_mixed_core_profiles(payload, analysis_result)


def _attach_irt_v2_profiles(
    payload: dict[str, Any],
    analysis_result: dict[str, Any],
) -> dict[str, Any]:
    rows = _validated_irt_v2_rows(
        _analysis_rows(
            analysis_result,
            "aindex_irt_v2_full_rankings",
            "irt_v2_full_rankings",
        ),
        ranking_grain="variant_group",
    )
    exact_rows = _validated_irt_v2_rows(
        _analysis_rows(
            analysis_result,
            "exact_config_aindex_irt_v2_full_rankings",
            "aindex_irt_v2_exact_config_full_rankings",
            "exact_config_irt_v2_full_rankings",
        ),
        ranking_grain="exact_config",
    )
    if not rows:
        raise ValueError("analysis did not return the AIndex v2 main ranking")
    if not exact_rows:
        raise ValueError("analysis did not return the AIndex v2 exact-config ranking")

    calibration = dict(
        analysis_result.get("aindex_irt_v2_calibration")
        or analysis_result.get("irt_v2_calibration")
        or {}
    )
    candidate_id = str(
        calibration.get("candidate_id")
        or calibration.get("candidateId")
        or rows[0].get("candidate_id")
        or ""
    )
    if candidate_id != PRIMARY_CANDIDATE_ID:
        raise ValueError(f"unexpected AIndex v2 candidate id: {candidate_id!r}")

    evidence_methods = analysis_result.get("full_rankings") or {}
    exact_evidence_methods = analysis_result.get("exact_config_full_rankings") or {}
    has_audit_methods = bool(evidence_methods or exact_evidence_methods)

    evidence_by_key = {
        key: _unique_rows_by_variant_group(evidence_methods[method_id], method_id)
        for key, method_id in RANKING_METHOD_KEYS.items()
        if method_id in evidence_methods
    }
    exact_evidence_by_key = {
        key: _unique_rows_by_field(exact_evidence_methods[method_id], method_id, "slug")
        for key, method_id in RANKING_METHOD_KEYS.items()
        if method_id in exact_evidence_methods
    }

    summary = analysis_result.get("summary") or {}
    audit_pool_sizes = {
        key: _summary_method_pool_sizes(summary, method_id)
        for key, method_id in RANKING_METHOD_KEYS.items()
        if evidence_methods.get(method_id)
    }
    exact_audit_pool_sizes = {
        key: _summary_method_pool_sizes(
            summary,
            method_id,
            collection_key="exact_config_board_item_pool_sizes",
        )
        for key, method_id in RANKING_METHOD_KEYS.items()
        if exact_evidence_methods.get(method_id)
    }

    model_by_slug: dict[str, dict[str, Any]] = {}
    for model in payload.get("models", []):
        slug = str(model.get("slug") or "")
        if not slug:
            continue
        if slug in model_by_slug:
            raise ValueError(f"duplicate model slug in site payload: {slug!r}")
        model_by_slug[slug] = model

    population_size = len(rows)
    attached_slugs: set[str] = set()
    leaderboard_rows: list[dict[str, Any]] = []
    for row in rows:
        variant_group_id = str(row.get("variant_group") or "")
        selected_slug = str(row.get("slug") or "")
        model = model_by_slug.get(selected_slug)
        if model is None:
            raise ValueError(f"ranked slug {selected_slug!r} is absent from site payload")
        if str(model.get("variantGroup") or "") != variant_group_id:
            raise ValueError(f"ranked slug {selected_slug!r} has mismatched variant group")
        if selected_slug in attached_slugs:
            raise ValueError(f"ranked slug {selected_slug!r} was attached twice")
        attached_slugs.add(selected_slug)

        component_rows = {
            key: m_rows.get(variant_group_id)
            for key, m_rows in evidence_by_key.items()
            if m_rows.get(variant_group_id) is not None
            and str(m_rows[variant_group_id].get("slug") or "") == selected_slug
        }
        profile = _irt_v2_ranking_profile(
            row=row,
            audit_rows=component_rows,
            audit_pool_sizes=audit_pool_sizes,
            calibration=calibration,
            ranking_grain="variant_group",
        )
        model["rankingProfile"] = profile
        leaderboard_rows.append(
            {
                "publicationRank": profile["publicationRank"],
                "displayScore": profile["displayScore"],
                "scoreSe": profile["scoreSe"],
                "evidenceTier": profile["evidenceTier"],
                "scoreFullPrecision": profile["scoreFullPrecision"],
                "selectedSlug": selected_slug,
                "variantGroup": variant_group_id,
            }
        )

    exact_population_size = len(exact_rows)
    exact_attached_slugs: set[str] = set()
    exact_leaderboard_rows: list[dict[str, Any]] = []
    for row in exact_rows:
        selected_slug = str(row.get("slug") or "")
        variant_group_id = str(row.get("variant_group") or "")
        model = model_by_slug.get(selected_slug)
        if model is None:
            raise ValueError(f"exact-config slug {selected_slug!r} is absent from site payload")
        if str(model.get("variantGroup") or "") != variant_group_id:
            raise ValueError(f"exact-config slug {selected_slug!r} has mismatched variant group")
        if selected_slug in exact_attached_slugs:
            raise ValueError(f"exact-config slug {selected_slug!r} was attached twice")
        exact_attached_slugs.add(selected_slug)

        component_rows = {
            key: m_rows.get(selected_slug)
            for key, m_rows in exact_evidence_by_key.items()
            if m_rows.get(selected_slug) is not None
            and str(m_rows[selected_slug].get("slug") or "") == selected_slug
        }
        exact_profile = _irt_v2_ranking_profile(
            row=row,
            audit_rows=component_rows,
            audit_pool_sizes=exact_audit_pool_sizes,
            calibration=calibration,
            ranking_grain="exact_config",
        )
        model["exactRankingProfile"] = exact_profile
        exact_leaderboard_rows.append(
            {
                "publicationRank": exact_profile["publicationRank"],
                "displayScore": exact_profile["displayScore"],
                "scoreSe": exact_profile["scoreSe"],
                "evidenceTier": exact_profile["evidenceTier"],
                "scoreFullPrecision": exact_profile["scoreFullPrecision"],
                "slug": selected_slug,
                "variantGroup": variant_group_id,
            }
        )

    boards_cal = calibration.get("boards") or {}
    active_anchors = {
        b: list((boards_cal.get(b) or {}).get("active_anchor_keys") or [])
        for b in RANKING_BOARD_IDS
    }
    active_specialists = {
        b: list((boards_cal.get(b) or {}).get("active_specialist_keys") or [])
        for b in RANKING_BOARD_IDS
    }
    bridge_items = {
        b: list((boards_cal.get(b) or {}).get("bridge_keys") or [])
        for b in RANKING_BOARD_IDS
    }
    frozen_items = {
        b: list((boards_cal.get(b) or {}).get("frozen_keys") or [])
        for b in RANKING_BOARD_IDS
    }
    extension_items = {
        b: active_specialists[b] + bridge_items[b]
        for b in RANKING_BOARD_IDS
    }

    payload["leaderboard"] = {
        "defaultMethod": PRIMARY_RANKING_METHOD,
        "candidateId": candidate_id,
        "displayName": primary.DISPLAY_NAME,
        "displayNameZh": primary.DISPLAY_NAME_ZH,
        "policyVersion": primary.POLICY_VERSION,
        "modelFamily": primary.MODEL_FAMILY,
        "scoreProjection": primary.SCORE_PROJECTION,
        "freshnessWindowDays": int(
            calibration.get("freshness_window_days", primary.FRESHNESS_WINDOW_DAYS)
        ),
        "freshnessReferenceDate": calibration.get("freshness_reference_date"),
        "freshnessCutoffDate": calibration.get("freshness_cutoff_date"),
        "populationSize": population_size,
        "exactPopulationSize": exact_population_size,
        "fitPopulation": int(calibration.get("population_size") or population_size),
        "boardOrder": list(RANKING_BOARD_IDS),
        "boardWeights": dict(primary.BOARD_WEIGHTS),
        "coreItems": active_anchors,
        "extensionItems": extension_items,
        "activeAnchors": active_anchors,
        "activeSpecialists": active_specialists,
        "bridgeItems": bridge_items,
        "frozenItems": frozen_items,
        "rankingKey": "unrounded_final_score_desc_then_slug_model_for_exact_ties",
        "missingPolicy": str(calibration.get("eligibility_policy") or ""),
        "calibration": calibration,
        "boardItemPoolSizesByMethod": {
            method_id: {board_id: int(size) for board_id, size in method_sizes.items()}
            for method_id, method_sizes in (summary.get("board_item_pool_sizes") or {}).items()
            if isinstance(method_sizes, dict)
        },
        "exactBoardItemPoolSizesByMethod": {
            method_id: {board_id: int(size) for board_id, size in method_sizes.items()}
            for method_id, method_sizes in (
                summary.get("exact_config_board_item_pool_sizes") or {}
            ).items()
            if isinstance(method_sizes, dict)
        },
        "methods": {
            "primary": [PRIMARY_RANKING_METHOD],
            "comparison": list(RANKING_METHOD_KEYS.values()) if has_audit_methods else [],
            "comparisonRole": "audit-and-sensitivity-only",
            "labels": dict(summary.get("methods") or {}),
        },
        "auditStatus": summary.get("legacy_audits")
        or {"status": "available" if has_audit_methods else "skipped", "available": has_audit_methods},
        "rows": leaderboard_rows,
        "exactRows": exact_leaderboard_rows,
    }
    payload.setdefault("summary", {})["rankedVariantGroups"] = population_size
    payload.setdefault("summary", {})["rankedExactConfigurations"] = exact_population_size
    payload.setdefault("summary", {})["eligibleExactConfigurationsExposed"] = len(
        exact_attached_slugs - attached_slugs
    )
    return payload


def _irt_v2_ranking_profile(
    *,
    row: dict[str, Any],
    audit_rows: dict[str, dict[str, Any]],
    audit_pool_sizes: dict[str, dict[str, int]],
    calibration: dict[str, Any],
    ranking_grain: str,
) -> dict[str, Any]:
    boards_cal = calibration.get("boards") or {}
    core_items = {
        b: list((boards_cal.get(b) or {}).get("active_anchor_keys") or [])
        for b in RANKING_BOARD_IDS
    }
    extension_items = {
        b: list((boards_cal.get(b) or {}).get("active_specialist_keys") or [])
        + list((boards_cal.get(b) or {}).get("bridge_keys") or [])
        for b in RANKING_BOARD_IDS
    }
    method_profiles: dict[str, dict[str, Any]] = {}
    for key, method_id in RANKING_METHOD_KEYS.items():
        evidence_row = audit_rows.get(key)
        if evidence_row is None:
            continue
        audit_rank = int(evidence_row["rank"])
        method_profiles[key] = {
            "id": method_id,
            "role": "audit-and-sensitivity-only",
            "auditRank": audit_rank,
            "evidenceRank": audit_rank,
            "score": _required_number(evidence_row, "score"),
            "evidenceTier": str(evidence_row.get("evidence_tier") or ""),
            "boards": {
                board_id: {
                    "score": _required_number(evidence_row, f"{board_id}_score"),
                    "tests": int(evidence_row.get(f"{board_id}_tests") or 0),
                }
                for board_id in RANKING_BOARD_IDS
            },
        }

    boards: dict[str, dict[str, Any]] = {}
    for board_id in RANKING_BOARD_IDS:
        board_score = _required_number(
            row,
            f"{board_id}_score_full_precision"
            if row.get(f"{board_id}_score_full_precision") is not None
            else f"{board_id}_score",
        )
        points = _required_number(
            row,
            f"{board_id}_points_full_precision"
            if row.get(f"{board_id}_points_full_precision") is not None
            else f"{board_id}_points",
        )
        weight = primary.BOARD_WEIGHTS[board_id]
        if not math.isclose(points, board_score * weight / 100.0, abs_tol=1e-9):
            raise ValueError(f"AIndex v2 board points identity failed for {board_id}")
        anchor_tests = int(row.get(f"{board_id}_anchor_tests") or 0)
        anchor_pool = int(row.get(f"{board_id}_anchor_pool") or len(core_items[board_id]))
        specialist_tests = int(row.get(f"{board_id}_specialist_tests") or 0)
        bridge_tests = int(row.get(f"{board_id}_bridge_tests") or 0)
        tests = int(row.get(f"{board_id}_tests") or 0)
        boards[board_id] = {
            "score": board_score,
            "scoreSe": _required_number(row, f"{board_id}_score_se"),
            "theta": _required_number(row, f"{board_id}_theta"),
            "thetaSe": _required_number(row, f"{board_id}_theta_se"),
            "weight": weight,
            "points": points,
            "anchorTests": anchor_tests,
            "anchorPool": anchor_pool,
            "specialistTests": specialist_tests,
            "bridgeTests": bridge_tests,
            "coreTests": anchor_tests,
            "coreItemPoolSize": anchor_pool,
            "extensionTests": specialist_tests + bridge_tests,
            "extensionItemPoolSize": len(extension_items[board_id]),
            "tests": tests,
            "itemPoolSize": anchor_pool + len(extension_items[board_id]),
            "scoredItems": list(row.get(f"{board_id}_scored_items") or []),
        }

    final_score = _row_score(row)
    point_sum = sum(board["points"] for board in boards.values())
    if not math.isclose(final_score, point_sum, abs_tol=1e-9):
        raise ValueError("AIndex v2 final score is not the sum of five board points")
    score_full_precision = str(
        row.get("score_full_precision") or format(final_score, ".17g")
    )
    score_se = _required_number(row, "score_se")
    anchors_obs = int(row.get("active_anchors_observed") or 0)
    anchors_tot = int(row.get("active_anchors_total") or sum(len(v) for v in core_items.values()))
    missing_anchors = int(row.get("missing_active_anchors") or max(0, anchors_tot - anchors_obs))
    return {
        "method": PRIMARY_RANKING_METHOD,
        "candidateId": PRIMARY_CANDIDATE_ID,
        "rankingGrain": ranking_grain,
        "publicationRank": int(row["rank"]),
        "evidenceRank": int(row["rank"]),
        "displayScore": round(final_score, 4),
        "finalScore": final_score,
        "scoreSe": round(score_se, 4),
        "scoreFullPrecision": score_full_precision,
        "rankingKey": "unrounded_final_score_desc_then_slug_model_for_exact_ties",
        "scoreScale": "0-100 weighted five-board active-anchor TCC (2PL-IRT)",
        "evidenceTier": str(row.get("evidence_tier") or "Full Active"),
        "activeAnchorsObserved": anchors_obs,
        "activeAnchorsTotal": anchors_tot,
        "missingActiveAnchors": missing_anchors,
        "coreComplete": missing_anchors == 0,
        "specialistTestsTotal": int(row.get("specialist_tests_total") or 0),
        "bridgeTestsTotal": int(row.get("bridge_tests_total") or 0),
        "scoredTestsTotal": int(row.get("scored_tests_total") or 0),
        "boardTestSlotsTotal": int(row.get("scored_tests_total") or 0),
        "extensionTestsTotal": int(row.get("specialist_tests_total") or 0)
        + int(row.get("bridge_tests_total") or 0),
        "uniqueBenchmarkFamilies": int(row.get("unique_benchmark_families") or 0),
        "evidenceCoverageScore": _required_number(row, "evidence_coverage_score"),
        "boardWeights": dict(primary.BOARD_WEIGHTS),
        "boards": boards,
        "coreItems": core_items,
        "extensionItems": extension_items,
        "boardItemPoolSizes": {board_id: len(core_items[board_id]) for board_id in RANKING_BOARD_IDS},
        "extensionItemPoolSizes": {
            board_id: len(extension_items[board_id]) for board_id in RANKING_BOARD_IDS
        },
        "boardItemPoolSizesByMethod": {key: dict(sizes) for key, sizes in audit_pool_sizes.items()},
        "methods": method_profiles,
    }


def _validated_irt_v2_rows(
    rows: Iterable[dict[str, Any]],
    *,
    ranking_grain: str,
) -> list[dict[str, Any]]:
    result = [dict(row) for row in rows]
    if not result:
        return []
    seen: set[str] = set()
    previous_score = math.inf
    previous_tie_key = ""
    for position, row in enumerate(result, start=1):
        candidate_id = str(row.get("candidate_id") or PRIMARY_CANDIDATE_ID)
        if candidate_id != PRIMARY_CANDIDATE_ID:
            raise ValueError(f"unexpected AIndex v2 row candidate: {candidate_id!r}")
        if int(row.get("rank") or 0) != position:
            raise ValueError("AIndex v2 ranks must be contiguous and pre-sorted")
        identity = str(
            row.get("slug") if ranking_grain == "exact_config" else row.get("variant_group") or ""
        )
        if not identity or identity in seen:
            raise ValueError(f"duplicate or missing AIndex v2 identity: {identity!r}")
        seen.add(identity)
        score = _row_score(row)
        tie_key = f"{row.get('slug') or ''}\0{row.get('model') or ''}"
        if score > previous_score + 1e-12:
            raise ValueError("AIndex v2 rows are not sorted by unrounded score")
        if math.isclose(score, previous_score, rel_tol=0.0, abs_tol=1e-12):
            if previous_tie_key and tie_key < previous_tie_key:
                raise ValueError("AIndex v2 exact ties are not stably ordered")
        else:
            previous_tie_key = ""
        previous_score = score
        previous_tie_key = tie_key
    return result


# ---------------------------------------------------------------------------
# Legacy Mixed Core 07 attachment helpers (retained for historical unit tests)
# ---------------------------------------------------------------------------


def _attach_legacy_mixed_core_profiles(
    payload: dict[str, Any],
    analysis_result: dict[str, Any],
) -> dict[str, Any]:
    scheme_rows = _validated_mixed_core_rows(
        _analysis_rows(
            analysis_result,
            "aindex_mixed_core_full_rankings",
            "mixed_core_full_rankings",
        ),
        ranking_grain="variant_group",
    )
    exact_scheme_rows = _validated_mixed_core_rows(
        _analysis_rows(
            analysis_result,
            "exact_config_aindex_mixed_core_full_rankings",
            "aindex_mixed_core_exact_config_full_rankings",
            "exact_config_mixed_core_full_rankings",
        ),
        ranking_grain="exact_config",
    )
    if not scheme_rows or not exact_scheme_rows:
        raise ValueError("analysis did not return the ranking rows")

    calibration = dict(
        analysis_result.get("aindex_mixed_core_calibration")
        or analysis_result.get("mixed_core_calibration")
        or {}
    )
    candidate_id = str(
        calibration.get("candidateId")
        or calibration.get("candidate_id")
        or scheme_rows[0].get("candidate_id")
        or legacy_mixed_core.CANDIDATE_ID
    )
    evidence_methods = analysis_result.get("full_rankings") or {}
    exact_evidence_methods = analysis_result.get("exact_config_full_rankings") or {}
    has_audit_methods = bool(evidence_methods or exact_evidence_methods)
    evidence_by_key = {
        key: _unique_rows_by_variant_group(evidence_methods[method_id], method_id)
        for key, method_id in RANKING_METHOD_KEYS.items()
        if method_id in evidence_methods
    }
    exact_evidence_by_key = {
        key: _unique_rows_by_field(exact_evidence_methods[method_id], method_id, "slug")
        for key, method_id in RANKING_METHOD_KEYS.items()
        if method_id in exact_evidence_methods
    }
    summary = analysis_result.get("summary") or {}
    audit_pool_sizes = {
        key: _summary_method_pool_sizes(summary, method_id)
        for key, method_id in RANKING_METHOD_KEYS.items()
        if evidence_methods.get(method_id)
    }
    exact_audit_pool_sizes = {
        key: _summary_method_pool_sizes(
            summary,
            method_id,
            collection_key="exact_config_board_item_pool_sizes",
        )
        for key, method_id in RANKING_METHOD_KEYS.items()
        if exact_evidence_methods.get(method_id)
    }
    model_by_slug = {
        str(m.get("slug") or ""): m for m in payload.get("models", []) if m.get("slug")
    }
    leaderboard_rows: list[dict[str, Any]] = []
    attached_slugs: set[str] = set()
    for scheme_row in scheme_rows:
        vg = str(scheme_row["variant_group"])
        slug = str(scheme_row["slug"])
        model = model_by_slug[slug]
        attached_slugs.add(slug)
        comp = {
            k: r.get(vg)
            for k, r in evidence_by_key.items()
            if r.get(vg) is not None and str(r[vg].get("slug") or "") == slug
        }
        profile = _mixed_core_ranking_profile(
            scheme_row=scheme_row,
            audit_rows=comp,
            audit_pool_sizes=audit_pool_sizes,
            calibration=calibration,
            ranking_grain="variant_group",
        )
        model["rankingProfile"] = profile
        leaderboard_rows.append(
            {
                "publicationRank": profile["publicationRank"],
                "displayScore": profile["displayScore"],
                "scoreFullPrecision": profile["scoreFullPrecision"],
                "selectedSlug": slug,
                "variantGroup": vg,
            }
        )

    exact_leaderboard_rows: list[dict[str, Any]] = []
    exact_attached_slugs: set[str] = set()
    for scheme_row in exact_scheme_rows:
        vg = str(scheme_row["variant_group"])
        slug = str(scheme_row["slug"])
        model = model_by_slug[slug]
        exact_attached_slugs.add(slug)
        comp = {
            k: r.get(slug)
            for k, r in exact_evidence_by_key.items()
            if r.get(slug) is not None and str(r[slug].get("slug") or "") == slug
        }
        exact_profile = _mixed_core_ranking_profile(
            scheme_row=scheme_row,
            audit_rows=comp,
            audit_pool_sizes=exact_audit_pool_sizes,
            calibration=calibration,
            ranking_grain="exact_config",
        )
        model["exactRankingProfile"] = exact_profile
        exact_leaderboard_rows.append(
            {
                "publicationRank": exact_profile["publicationRank"],
                "displayScore": exact_profile["displayScore"],
                "scoreFullPrecision": exact_profile["scoreFullPrecision"],
                "slug": slug,
                "variantGroup": vg,
            }
        )

    payload["leaderboard"] = {
        "defaultMethod": legacy_mixed_core.METHOD_ID,
        "candidateId": candidate_id,
        "populationSize": len(scheme_rows),
        "exactPopulationSize": len(exact_scheme_rows),
        "boardOrder": list(RANKING_BOARD_IDS),
        "coreItems": _mixed_core_item_registry(calibration, "core"),
        "extensionItems": _mixed_core_item_registry(calibration, "extension"),
        "bonusCap": _mixed_core_cap(calibration),
        "bonusCapRule": str(
            calibration.get("cap_rule") or "pooled positive residual mean + sqrt(2) population SD"
        ),
        "boardWeights": dict(legacy_mixed_core.BOARD_WEIGHTS),
        "calibration": calibration,
        "methods": {
            "primary": [legacy_mixed_core.METHOD_ID],
            "comparison": list(RANKING_METHOD_KEYS.values()) if has_audit_methods else [],
            "comparisonRole": "audit-and-sensitivity-only",
            "labels": dict(summary.get("methods") or {}),
        },
        "rows": leaderboard_rows,
        "exactRows": exact_leaderboard_rows,
    }
    payload.setdefault("summary", {})["rankedVariantGroups"] = len(scheme_rows)
    payload.setdefault("summary", {})["rankedExactConfigurations"] = len(exact_scheme_rows)
    payload.setdefault("summary", {})["eligibleExactConfigurationsExposed"] = len(
        exact_attached_slugs - attached_slugs
    )
    return payload


def _analysis_rows(analysis_result: dict[str, Any], *keys: str) -> list[dict[str, Any]]:
    for key in keys:
        rows = analysis_result.get(key)
        if rows is not None:
            return list(rows)
    return []


def _row_score(row: dict[str, Any]) -> float:
    value = number_or_none(
        row.get("score_full_precision")
        if row.get("score_full_precision") is not None
        else row.get("final_score")
        if row.get("final_score") is not None
        else row.get("score")
    )
    if value is None or not 0.0 <= value <= 100.0:
        raise ValueError("ranking row has no valid 0-100 final score")
    return value


def _validated_mixed_core_rows(
    rows: Iterable[dict[str, Any]],
    *,
    ranking_grain: str,
) -> list[dict[str, Any]]:
    result = [dict(row) for row in rows]
    if not result:
        return []
    seen: set[str] = set()
    previous_score = math.inf
    previous_tie_key = ""
    for position, row in enumerate(result, start=1):
        if int(row.get("rank") or 0) != position:
            raise ValueError("Mixed Core 07 ranks must be contiguous and pre-sorted")
        identity = str(
            row.get("slug") if ranking_grain == "exact_config" else row.get("variant_group") or ""
        )
        if not identity or identity in seen:
            raise ValueError(f"duplicate or missing Mixed Core 07 identity: {identity!r}")
        seen.add(identity)
        score = _row_score(row)
        tie_key = f"{row.get('slug') or ''}\0{row.get('model') or ''}"
        if score > previous_score + 1e-12:
            raise ValueError("Mixed Core 07 rows are not sorted by unrounded score")
        if math.isclose(score, previous_score, rel_tol=0.0, abs_tol=1e-12):
            if previous_tie_key and tie_key < previous_tie_key:
                raise ValueError("Mixed Core 07 exact ties are not stably ordered")
        else:
            previous_tie_key = ""
        previous_score = score
        previous_tie_key = tie_key
    return result


def _mixed_core_item_registry(calibration: dict[str, Any], tier: str) -> dict[str, list[str]]:
    candidates = (
        calibration.get(f"{tier}Items"),
        calibration.get(f"{tier}_items"),
        calibration.get(f"{tier}ItemRegistry"),
    )
    raw = next((value for value in candidates if isinstance(value, dict)), None)
    if raw is not None:
        return {
            board_id: [
                str(item.get("score_key") or item) if isinstance(item, dict) else str(item)
                for item in raw.get(board_id, [])
            ]
            for board_id in RANKING_BOARD_IDS
        }
    boards = calibration.get("boards") or {}
    return {
        board_id: [
            str(item.get("score_key") or "")
            for item in ((boards.get(board_id) or {}).get(f"{tier}_items") or [])
            if item.get("score_key")
        ]
        for board_id in RANKING_BOARD_IDS
    }


def _mixed_core_cap(calibration: dict[str, Any]) -> float:
    value = number_or_none(
        calibration.get("bonusCap")
        if calibration.get("bonusCap") is not None
        else calibration.get("bonus_cap")
        if calibration.get("bonus_cap") is not None
        else calibration.get("bonus_cap_per_board")
    )
    if value is None or value < 0.0:
        raise ValueError("Mixed Core 07 calibration has no valid bonus cap")
    return value


def _rank_consensus_rows_by_composite_score(
    consensus_rows: Iterable[dict[str, Any]],
    component_rows_by_key: dict[str, dict[str, dict[str, Any]]],
    *,
    identity_field: str,
) -> list[dict[str, Any]]:
    twopl_rows = component_rows_by_key["twopl"]
    sparse_rows = component_rows_by_key["sparseRasch"]
    twopl_weight = AUDIT_COMPONENT_WEIGHTS["twopl"]
    sparse_weight = AUDIT_COMPONENT_WEIGHTS["sparseRasch"]
    legacy_publication_fields = (
        "publication_order_rule",
        "required_order_target",
        "rank_change_due_to_required_order",
        "evidence_rank",
        "rank_percentile",
    )

    ranked: list[dict[str, Any]] = []
    seen: set[str] = set()
    for source in consensus_rows:
        identity = str(source.get(identity_field) or "")
        if not identity or identity in seen:
            raise ValueError(f"invalid or duplicate consensus {identity_field}: {identity!r}")
        seen.add(identity)
        twopl = twopl_rows.get(identity)
        sparse = sparse_rows.get(identity)
        if twopl is None or sparse is None:
            raise ValueError(
                f"consensus {identity_field} {identity!r} is missing a primary component row"
            )
        twopl_score = _required_number(twopl, "score")
        sparse_score = _required_number(sparse, "score")
        if not 0 <= twopl_score <= 100 or not 0 <= sparse_score <= 100:
            raise ValueError(
                f"consensus {identity_field} {identity!r} has a method score outside 0–100"
            )
        row = dict(source)
        for field in legacy_publication_fields:
            row.pop(field, None)
        row["rank"] = 0
        raw_score = twopl_weight * twopl_score + sparse_weight * sparse_score
        row["score"] = round(raw_score, 4)
        row["score_role"] = "user_facing_0_100_weighted_method_score"
        row["rank_tie_break_policy"] = "higher_unrounded_score_then_stable_id"
        row["_raw_score_sort"] = raw_score
        ranked.append(row)

    ranked.sort(
        key=lambda row: (
            -float(row["_raw_score_sort"]),
            str(row.get("slug") or row.get(identity_field) or ""),
        )
    )
    for position, row in enumerate(ranked, start=1):
        row["rank"] = position
        row["score_rank"] = position
        row.pop("_raw_score_sort", None)
    return ranked


def _unique_rows_by_variant_group(
    rows: Iterable[dict[str, Any]], method_id: str
) -> dict[str, dict[str, Any]]:
    return _unique_rows_by_field(rows, method_id, "variant_group")


def _unique_rows_by_field(
    rows: Iterable[dict[str, Any]], method_id: str, field: str
) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    for row in rows:
        key = str(row.get(field) or "")
        if not key or key in result:
            raise ValueError(f"{method_id} invalid or duplicate {field}: {key!r}")
        result[key] = row
    return result


def _board_item_pool_sizes(
    summary: dict[str, Any], consensus_rows: list[dict[str, Any]]
) -> dict[str, int]:
    summary_pools = summary.get("board_item_pool_sizes")
    consensus_pools = consensus_rows[0].get("board_item_pool_sizes") if consensus_rows else None
    candidates = (
        summary.get("core_board_item_pool_sizes"),
        summary_pools.get("twopl_equal_board") if isinstance(summary_pools, dict) else None,
        summary_pools.get("rasch_equal_board") if isinstance(summary_pools, dict) else None,
        summary_pools,
        consensus_pools.get("twopl_equal_board") if isinstance(consensus_pools, dict) else None,
        consensus_pools.get("rasch_equal_board") if isinstance(consensus_pools, dict) else None,
        consensus_pools,
    )
    raw = next((value for value in candidates if isinstance(value, dict)), None)
    if raw is None:
        raise ValueError("IRT analysis did not report primary board item-pool sizes")
    sizes = {board_id: int(raw.get(board_id) or 0) for board_id in RANKING_BOARD_IDS}
    if any(size <= 0 for size in sizes.values()):
        raise ValueError(f"invalid IRT board item-pool sizes: {sizes}")
    return sizes


def _summary_method_pool_sizes(
    summary: dict[str, Any],
    method_id: str,
    *,
    collection_key: str = "board_item_pool_sizes",
) -> dict[str, int]:
    all_sizes = summary.get(collection_key) or {}
    raw = all_sizes.get(method_id) if isinstance(all_sizes, dict) else None
    if not isinstance(raw, dict):
        raise ValueError(f"IRT analysis did not report {collection_key} sizes for {method_id}")
    sizes = {board_id: int(raw.get(board_id) or 0) for board_id in RANKING_BOARD_IDS}
    if any(size <= 0 for size in sizes.values()):
        raise ValueError(f"invalid {method_id} board item-pool sizes: {sizes}")
    return sizes


def _required_number(row: dict[str, Any], key: str) -> float:
    value = number_or_none(row.get(key))
    if value is None:
        raise ValueError(f"ranking row is missing numeric {key!r}")
    return value


def _mixed_core_ranking_profile(
    *,
    scheme_row: dict[str, Any],
    audit_rows: dict[str, dict[str, Any]],
    audit_pool_sizes: dict[str, dict[str, int]],
    calibration: dict[str, Any],
    ranking_grain: str,
) -> dict[str, Any]:
    core_items = _mixed_core_item_registry(calibration, "core")
    extension_items = _mixed_core_item_registry(calibration, "extension")
    cap = _mixed_core_cap(calibration)
    method_profiles: dict[str, dict[str, Any]] = {}
    for key, method_id in RANKING_METHOD_KEYS.items():
        evidence_row = audit_rows.get(key)
        if evidence_row is None:
            continue
        audit_rank = int(evidence_row["rank"])
        method_profiles[key] = {
            "id": method_id,
            "role": "audit-and-sensitivity-only",
            "auditRank": audit_rank,
            "evidenceRank": audit_rank,
            "score": _required_number(evidence_row, "score"),
            "evidenceTier": str(evidence_row.get("evidence_tier") or ""),
            "boards": {
                board_id: {
                    "score": _required_number(evidence_row, f"{board_id}_score"),
                    "tests": int(evidence_row.get(f"{board_id}_tests") or 0),
                }
                for board_id in RANKING_BOARD_IDS
            },
        }
    boards: dict[str, dict[str, Any]] = {}
    total_tests = 0
    total_extension_tests = 0
    total_extension_slots = 0
    for board_id in RANKING_BOARD_IDS:
        core_score = _required_number(scheme_row, f"{board_id}_core_score")
        bonus = _required_number(scheme_row, f"{board_id}_extension_bonus")
        board_score = _required_number(
            scheme_row,
            f"{board_id}_score_full_precision"
            if scheme_row.get(f"{board_id}_score_full_precision") is not None
            else f"{board_id}_score",
        )
        points = _required_number(
            scheme_row,
            f"{board_id}_points_full_precision"
            if scheme_row.get(f"{board_id}_points_full_precision") is not None
            else f"{board_id}_points",
        )
        core_tests = int(scheme_row.get(f"{board_id}_core_tests") or len(core_items[board_id]))
        extension_tests = int(scheme_row.get(f"{board_id}_extension_tests") or 0)
        weight = legacy_mixed_core.BOARD_WEIGHTS[board_id]
        extension_pool_size = len(extension_items[board_id])
        coverage = 100.0 * extension_tests / extension_pool_size if extension_pool_size else None
        total_extension_slots += extension_pool_size
        total_tests += core_tests + extension_tests
        total_extension_tests += extension_tests
        boards[board_id] = {
            "coreScore": core_score,
            "weight": weight,
            "coreComplete": core_tests == len(core_items[board_id]),
            "coreItems": [
                {
                    "key": key,
                    "observed": bool(scheme_row.get(f"{board_id}_item{i}_observed")),
                    "adjustedScore": scheme_row.get(f"{board_id}_item{i}_adjusted"),
                    "basePoints": scheme_row.get(f"{board_id}_item{i}_base_points"),
                    "share": 1 / len(core_items[board_id]),
                }
                for i, key in enumerate(core_items[board_id], 1)
            ],
            "extensionBonus": bonus,
            "score": board_score,
            "points": points,
            "coreTests": core_tests,
            "extensionTests": extension_tests,
            "coreItemPoolSize": len(core_items[board_id]),
            "extensionItemPoolSize": extension_pool_size,
            "extensionCoverageScore": round(coverage, 3) if coverage is not None else None,
            "tests": core_tests + extension_tests,
            "itemPoolSize": len(core_items[board_id]) + extension_pool_size,
        }
    final_score = _row_score(scheme_row)
    score_full_precision = str(
        scheme_row.get("score_full_precision") or format(final_score, ".17g")
    )
    extension_coverage = (
        100.0 * total_extension_tests / total_extension_slots if total_extension_slots else 0.0
    )
    missing_core_count = sum(b["coreItemPoolSize"] - b["coreTests"] for b in boards.values())
    return {
        "method": legacy_mixed_core.METHOD_ID,
        "candidateId": legacy_mixed_core.CANDIDATE_ID,
        "rankingGrain": ranking_grain,
        "publicationRank": int(scheme_row["rank"]),
        "evidenceRank": int(scheme_row["rank"]),
        "displayScore": round(final_score, 4),
        "finalScore": final_score,
        "scoreFullPrecision": score_full_precision,
        "rankingKey": "unrounded_final_score_desc_then_slug_model_for_exact_ties",
        "scoreScale": "0-100 weighted-additive five-board points",
        "coreComplete": missing_core_count == 0,
        "missingCoreCount": missing_core_count,
        "boardWeights": dict(legacy_mixed_core.BOARD_WEIGHTS),
        "bonusCap": cap,
        "evidenceTier": "Main" if missing_core_count == 0 else "Partial Core",
        "boardTestSlotsTotal": total_tests,
        "extensionTestsTotal": total_extension_tests,
        "extensionCoverageScore": round(extension_coverage, 3),
        "evidenceCoverageScore": round(extension_coverage, 3),
        "boards": boards,
        "coreItems": core_items,
        "extensionItems": extension_items,
        "boardItemPoolSizes": {board_id: len(core_items[board_id]) for board_id in RANKING_BOARD_IDS},
        "extensionItemPoolSizes": {
            board_id: len(extension_items[board_id]) for board_id in RANKING_BOARD_IDS
        },
        "boardItemPoolSizesByMethod": {key: dict(sizes) for key, sizes in audit_pool_sizes.items()},
        "methods": method_profiles,
    }
