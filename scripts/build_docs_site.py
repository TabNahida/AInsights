"""Build the static ranking data, sharded payloads, observation facts, and HTML pages."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ainsights.paths import (
    ANALYSIS_OUTPUT_DIR,
    DEFAULT_EXTERNAL_BENCHMARKS_JSON,
    DEFAULT_FACTS_JSONL,
    DEFAULT_MODELS_JSON,
    DEFAULT_PROVIDER_PRICING_JSON,
    DEFAULT_RAW_CSV,
    DOCS_DATA_DIR,
    PROJECT_ROOT,
)
from ainsights.ranking import engine as primary
from ainsights.site.catalog import (  # noqa: F401
    add_external_models_if_missing,
    apply_metric_fallbacks,
    attach_external_benchmark_scores,
    build_site_payload,
    enrich_models_from_official_metadata,
    external_result_priority,
    external_sources_payload,
    find_external_benchmark_model,
    load_external_benchmarks,
    modality_flags_from_list,
    modality_flags_from_row,
    modality_labels,
    model_detail_payload,
    model_icon,
    open_source_type,
    pricing_payload,
    provider_logo_slug,
    read_csv_rows,
    share_external_benchmarks_with_variants,
    variant_group,
    variant_priority,
)
from ainsights.site.constants import (  # noqa: F401
    AA_AGENTIC_SUITE_WEIGHTS,
    AA_CODING_SUITE_WEIGHTS,
    AA_INTELLIGENCE_SUITE_WEIGHTS,
    AA_PRESET_COLUMNS,
    AA_SUITE_WEIGHT_BY_METRIC,
    AINDEX_BONUS_CAP,
    AINDEX_BONUS_WEIGHTS,
    AINDEX_GROUPS,
    AINDEX_METRIC_FALLBACKS,
    AINDEX_METRIC_TRANSFORMS,
    AINDEX_REGULAR_WEIGHTS,
    AUDIT_COMPONENT_WEIGHTS,
    DEFAULT_AINDEX_WEIGHTS,
    DEFAULT_FRONTIER_WEIGHTS,
    EXTERNAL_SOURCES,
    FRONTIER_GROUP_WEIGHTS,
    FRONTIER_INDEX_GROUPS,
    LOCAL_LOGO_DIR,
    MODALITY_SPECS,
    MODEL_DETAIL_OVERRIDES,
    OFFICIAL_ORGANIZATION_CREATORS,
    PRIMARY_CANDIDATE_ID,
    PRIMARY_RANKING_METHOD,
    PROVIDER_ICON_LABELS,
    PROVIDER_LOGO_SLUGS,
    RANKING_BOARD_IDS,
    RANKING_METHOD_KEYS,
    SOURCE_URL,
    VARIANT_PRIORITY_BY_SUFFIX,
    aindex_metric_policy_metadata,
    build_presets as _presets,
    external_metric_key,
    metric_payload,
)
from ainsights.site.pricing import (  # noqa: F401
    compute_cheapest_offers_by_slug,
    load_provider_pricing,
    merge_provider_pricing_catalogue,
    publish_provider_pricing_for_models,
    split_provider_pricing_offers_by_model,
)
from ainsights.site.ranking_profiles import (  # noqa: F401
    _board_item_pool_sizes,
    _mixed_core_ranking_profile,
    _rank_consensus_rows_by_composite_score,
    attach_irt_ranking_profiles,
)
from ainsights.site.scoring_presets import (  # noqa: F401
    aa_score_baseline,
    aggregate_weighted_values,
    frontier_group_metric_items,
    frontier_group_score,
    frontier_group_value,
    metric_baselines,
    normalized_metric_value,
    regular_plus_bonus_score,
    score_metric_value,
    score_model_for_preset,
    transformed_metric_value,
    weighted_metric_score,
)
from ainsights.site.sharding import (
    compact_json,
    sparse_models_payload,
    write_sharded_data,
)
from benchmarks.collectors.facts import write_observation_facts

DEFAULT_INPUT_CSV = DEFAULT_RAW_CSV
DEFAULT_OUTPUT_JSON = DEFAULT_MODELS_JSON
DEFAULT_OUTPUT_JS = DOCS_DATA_DIR / "models.js"
DEFAULT_RANKING_OUTPUT_DIR = ANALYSIS_OUTPUT_DIR


def models_asset_version(payload_text: str) -> str:
    """Return the stable 12-char cache key for one serialized payload."""

    return hashlib.sha256(payload_text.encode("utf-8")).hexdigest()[:12]


def refresh_models_asset_versions(html_dir: Path, version: str) -> list[Path]:
    """Update legacy models.js cache-busting parameters when explicitly requested."""

    if not re.fullmatch(r"[a-f0-9]{12}", version):
        raise ValueError(f"invalid models asset version: {version!r}")
    pattern = re.compile(r"(\./data/models\.js\?v=)[^\"'\s>]+")
    updated_paths: list[Path] = []
    for html_path in sorted(html_dir.glob("*.html")):
        with html_path.open("r", encoding="utf-8", newline="") as handle:
            original = handle.read()
        updated, replacements = pattern.subn(
            lambda match: f"{match.group(1)}{version}",
            original,
        )
        if replacements == 0 or updated == original:
            continue
        with html_path.open("w", encoding="utf-8", newline="") as handle:
            handle.write(updated)
        updated_paths.append(html_path)
    return updated_paths


def _run_production_ranking(
    payload: dict[str, Any],
    *,
    raw_rows: list[dict[str, str]],
    output_dir: Path,
    write_outputs: bool,
    include_legacy_audits: bool = False,
) -> dict[str, Any]:
    if include_legacy_audits:
        from analysis.irt_leaderboard_exploration.multi_method_evidence_analysis import (
            run_multi_method_analysis_from_payload,
        )

        return run_multi_method_analysis_from_payload(
            payload,
            raw_rows=raw_rows,
            output_dir=output_dir,
            write_outputs=write_outputs,
        )

    irt_v2 = primary.run_aindex_irt_v2_from_payload(
        payload,
        raw_rows=raw_rows,
        output_dir=output_dir,
        write_outputs=write_outputs,
    )
    return {
        "aindex_irt_v2_full_rankings": irt_v2["full_rankings"],
        "exact_config_aindex_irt_v2_full_rankings": irt_v2["exact_config_full_rankings"],
        "aindex_irt_v2_calibration": irt_v2["calibration"],
        "summary": {
            "methods": {primary.METHOD_ID: primary.DISPLAY_NAME},
            "legacy_audits": {"status": "skipped", "available": False},
        },
    }


def write_site_payload(
    input_csv: Path,
    output_json: Path,
    output_js: Path | None = None,
    external_benchmarks_json: Path | None = DEFAULT_EXTERNAL_BENCHMARKS_JSON,
    *,
    provider_pricing_json: Path | None = DEFAULT_PROVIDER_PRICING_JSON,
    include_irt_ranking: bool | None = None,
    write_analysis_outputs: bool | None = None,
    site_html_dir: Path | None = None,
    write_shards: bool = True,
    write_facts_path: Path | None = None,
    include_legacy_audits: bool = False,
    render_html_pages: bool = False,
) -> dict[str, Any]:
    external_benchmarks = (
        load_external_benchmarks(external_benchmarks_json)
        if external_benchmarks_json is not None
        else {"version": 1, "sources": [], "benchmarks": [], "results": []}
    )
    provider_pricing = load_provider_pricing(provider_pricing_json)
    raw_rows = read_csv_rows(input_csv)
    payload = build_site_payload(raw_rows, external_benchmarks, provider_pricing)
    payload["providerPricing"] = publish_provider_pricing_for_models(
        provider_pricing, payload["models"]
    )
    is_default_output = output_json.resolve() == DEFAULT_OUTPUT_JSON.resolve()
    should_attach_ranking = (
        is_default_output if include_irt_ranking is None else include_irt_ranking
    )
    if should_attach_ranking:
        should_write_analysis = (
            is_default_output
            if write_analysis_outputs is None
            else write_analysis_outputs
        )
        analysis_result = _run_production_ranking(
            payload,
            raw_rows=raw_rows,
            output_dir=DEFAULT_RANKING_OUTPUT_DIR,
            write_outputs=should_write_analysis,
            include_legacy_audits=include_legacy_audits,
        )
        attach_irt_ranking_profiles(payload, analysis_result)

    output_json.parent.mkdir(parents=True, exist_ok=True)
    sparse_payload = sparse_models_payload(payload)
    payload_text = compact_json(sparse_payload)
    output_json.write_text(payload_text, encoding="utf-8")

    manifest: dict[str, Any] | None = None
    if write_shards:
        manifest = write_sharded_data(payload, output_json.parent)

    facts_target = write_facts_path or (DEFAULT_FACTS_JSONL if is_default_output else None)
    if facts_target is not None:
        write_observation_facts(payload["models"], payload["metrics"], facts_target)

    if output_js is not None:
        output_js.parent.mkdir(parents=True, exist_ok=True)
        output_js.write_text(
            "window.AINSIGHTS_MODELS_DATA = " + payload_text + ";\n",
            encoding="utf-8",
        )
        html_dir = site_html_dir
        if (
            html_dir is None
            and is_default_output
            and output_js.resolve() == DEFAULT_OUTPUT_JS.resolve()
        ):
            html_dir = DEFAULT_OUTPUT_JSON.parent.parent
        if html_dir is not None:
            refresh_models_asset_versions(html_dir, models_asset_version(payload_text))

    if render_html_pages:
        from ainsights.site.templates import build_site_assets_and_html

        target_html_dir = site_html_dir or output_json.parent.parent
        build_site_assets_and_html(target_html_dir, manifest=manifest)

    return payload


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Build static ranking data, sharded payloads, and HTML pages."
    )
    parser.add_argument("--input-csv", default=str(DEFAULT_INPUT_CSV), help="Raw scores CSV to read.")
    parser.add_argument("--output-json", default=str(DEFAULT_OUTPUT_JSON), help="JSON payload to write.")
    parser.add_argument(
        "--output-js",
        default=None,
        help="Optional legacy JS payload path (omitted by default to avoid 20 MB duplication).",
    )
    parser.add_argument(
        "--external-benchmarks-json",
        default=str(DEFAULT_EXTERNAL_BENCHMARKS_JSON),
        help="Benchmark scores JSON to merge into the site payload.",
    )
    parser.add_argument(
        "--provider-pricing-json",
        default=str(DEFAULT_PROVIDER_PRICING_JSON),
        help="Provider and plan pricing JSON to merge into the site payload.",
    )
    parser.add_argument(
        "--skip-irt-ranking",
        action="store_true",
        help="Build the raw site payload without attaching the precomputed ranking.",
    )
    parser.add_argument(
        "--skip-analysis-outputs",
        action="store_true",
        help="Attach the ranking without refreshing analysis CSV/JSON artifacts.",
    )
    parser.add_argument(
        "--include-legacy-audits",
        action="store_true",
        help="Also run historical Scheme 18 / 2PL / Rasch multi-method sensitivity audits.",
    )
    parser.add_argument(
        "--skip-html",
        action="store_true",
        help="Skip regenerating docs/*.html and bundled docs/styles.css.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    output_json = Path(args.output_json)
    output_js = Path(args.output_js) if args.output_js else None
    is_default = output_json.resolve() == DEFAULT_OUTPUT_JSON.resolve()
    payload = write_site_payload(
        Path(args.input_csv),
        output_json,
        output_js,
        Path(args.external_benchmarks_json) if args.external_benchmarks_json else None,
        provider_pricing_json=(
            Path(args.provider_pricing_json) if args.provider_pricing_json else None
        ),
        include_irt_ranking=not args.skip_irt_ranking,
        write_analysis_outputs=not args.skip_analysis_outputs,
        include_legacy_audits=args.include_legacy_audits,
        render_html_pages=(is_default and not args.skip_html),
    )
    print(
        f"Wrote {output_json} and sharded docs/data/ with {payload['summary']['modelRows']} rows "
        f"across {payload['summary']['variantGroups']} dedupe groups."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
