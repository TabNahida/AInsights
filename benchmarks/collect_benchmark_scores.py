"""Collect source-backed external benchmark scores for the static site.

Curated registries live as declarative JSON under ``registry/``; parsing,
discovery, HTTP retrieval, and snapshot loading live under
``benchmarks/collectors/``. This module remains the CLI entry point and
compatibility facade for tests and workflows.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from http.client import IncompleteRead
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from benchmarks.collectors import discovery as _discovery
from benchmarks.collectors import http_fetch as _http_fetch
from benchmarks.collectors import parsing as _parsing
from benchmarks.collectors import registry as _registry
from benchmarks.collectors import snapshots as _snapshots

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT_JSON = PROJECT_ROOT / "data" / "benchmarks" / "benchmark_scores.json"
DEFAULT_OFFICIAL_MODEL_CARDS_JSON = _discovery.DEFAULT_OFFICIAL_MODEL_CARDS_JSON
DEFAULT_OFFICIAL_VENDOR_PAGES_JSON = _discovery.DEFAULT_OFFICIAL_VENDOR_PAGES_JSON

# Load declarative registries from registry/*.json
_URLS = _registry.load_urls()
globals().update(_URLS)
OPENAI_GPT55_URL = _URLS["OPENAI_GPT55_URL"]

MODEL_ALIASES: dict[str, list[str]] = _registry.load_model_aliases()
OPENAI_MODEL_COLUMNS, SEED_OPENAI_VALUES = _registry.load_seed_openai_values()
BENCHMARKS: list[dict[str, Any]] = _registry.load_benchmarks()
_BENCHMARKS_BY_ID: dict[str, dict[str, Any]] = {
    str(item["id"]): item for item in BENCHMARKS if item.get("id")
}

DISCOVERED_CANONICAL_ROW_LABELS = _discovery.DISCOVERED_CANONICAL_ROW_LABELS
VENDOR_PAGE_DISCOVERY_SOURCES = _discovery.VENDOR_PAGE_DISCOVERY_SOURCES

OFFICIAL_SOURCE_SPECS: list[dict[str, Any]] = _registry.load_curated_official_sources()


def discovered_model_card_specs(
    manifest: dict[str, Any],
    curated_specs: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    return _discovery.discovered_model_card_specs(
        manifest,
        curated_specs if curated_specs is not None else OFFICIAL_SOURCE_SPECS,
        BENCHMARKS,
    )


def load_discovered_model_card_specs(
    manifest_path: Path = DEFAULT_OFFICIAL_MODEL_CARDS_JSON,
) -> list[dict[str, Any]]:
    return _discovery.load_discovered_model_card_specs(
        OFFICIAL_SOURCE_SPECS, BENCHMARKS, manifest_path
    )


def discovered_vendor_page_specs(
    manifest: dict[str, Any],
    curated_specs: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    return _discovery.discovered_vendor_page_specs(
        manifest,
        curated_specs if curated_specs is not None else OFFICIAL_SOURCE_SPECS,
        BENCHMARKS,
    )


def load_discovered_vendor_page_specs(
    manifest_path: Path = DEFAULT_OFFICIAL_VENDOR_PAGES_JSON,
) -> list[dict[str, Any]]:
    return _discovery.load_discovered_vendor_page_specs(
        OFFICIAL_SOURCE_SPECS, BENCHMARKS, manifest_path
    )


# First-party release pages win over a simultaneously discovered Hugging Face
# card for the same model; both remain eligible when explicitly curated.
OFFICIAL_SOURCE_SPECS.extend(load_discovered_vendor_page_specs())
OFFICIAL_SOURCE_SPECS.extend(load_discovered_model_card_specs())

# Re-export parser helpers for compatibility
_VisibleTextParser = _parsing._VisibleTextParser
_HTMLTableParser = _parsing._HTMLTableParser
visible_text_tokens = _parsing.visible_text_tokens
markdown_tables = _parsing.markdown_tables
html_tables = _parsing.html_tables
embedded_sheet_tables = _parsing.embedded_sheet_tables
dedupe_result_rows = _parsing.dedupe_result_rows
merge_result_rows = _parsing.merge_result_rows
_benchmark_id_from_row = _parsing.benchmark_id_from_row
_line_tail_after_label = _parsing.line_tail_after_label
_clean_markdown_cell = _parsing.clean_markdown_cell
_is_markdown_separator = _parsing.is_markdown_separator
_numeric_cell = _parsing.numeric_cell
_numeric_cell_values = _parsing.numeric_cell_values
_find_label_index = _parsing.find_label_index
_next_percent_values = _parsing.next_percent_values
_normalize_label = _parsing.normalize_label


def fetch_html(
    url: str,
    timeout: float = 30,
    headers: dict[str, str] | None = None,
) -> str:
    return _http_fetch.fetch_html(url, timeout=timeout, headers=headers)


def fetch_official_source_text(spec: dict[str, Any], timeout: float = 30) -> str:
    return _http_fetch.fetch_official_source_text(
        spec, timeout=timeout, fetcher=fetch_html
    )


def parse_openai_scores(html: str) -> dict[str, list[float | None]]:
    return _parsing.parse_openai_scores(html, BENCHMARKS, OPENAI_MODEL_COLUMNS)


def pinned_owner_snapshot_pairs() -> tuple[tuple[dict[str, Any], list[dict[str, Any]]], ...]:
    return _snapshots.pinned_owner_snapshot_pairs()


def _result_row(
    spec: dict[str, Any], model_name: str, benchmark_id: str, value: Any
) -> dict[str, Any]:
    return _parsing.build_result_row(
        spec,
        model_name,
        benchmark_id,
        value,
        benchmarks_by_id=_BENCHMARKS_BY_ID,
        model_aliases=MODEL_ALIASES,
    )


def parse_markdown_source_scores(text: str, spec: dict[str, Any]) -> list[dict[str, Any]]:
    return _parsing.parse_markdown_source_scores(
        text, spec, benchmarks_by_id=_BENCHMARKS_BY_ID, model_aliases=MODEL_ALIASES
    )


def parse_grok47_release_scores(text: str, spec: dict[str, Any]) -> list[dict[str, Any]]:
    return _parsing.parse_grok47_release_scores(
        text, spec, benchmarks_by_id=_BENCHMARKS_BY_ID, model_aliases=MODEL_ALIASES
    )


def parse_plain_text_source_scores(text: str, spec: dict[str, Any]) -> list[dict[str, Any]]:
    return _parsing.parse_plain_text_source_scores(
        text, spec, benchmarks_by_id=_BENCHMARKS_BY_ID, model_aliases=MODEL_ALIASES
    )


def official_seed_results_for_source(spec: dict[str, Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for model_name, scores in spec.get("scores", {}).items():
        for benchmark_id, value in scores.items():
            rows.append(_result_row(spec, str(model_name), str(benchmark_id), value))
    return rows


def official_seed_results() -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for spec in OFFICIAL_SOURCE_SPECS:
        results.extend(official_seed_results_for_source(spec))
    return results


def build_payload(
    openai_scores: dict[str, list[float | None]],
    collection_status: str,
    source_statuses: dict[str, str] | None = None,
    official_results: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    generated_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    benchmarks = [
        {key: value for key, value in benchmark.items() if key != "openaiLabel"}
        for benchmark in BENCHMARKS
    ]
    source_statuses = source_statuses or {}
    source = {
        "id": "openai-gpt-5-5",
        "label": "OpenAI GPT-5.5 launch evaluations",
        "url": OPENAI_GPT55_URL,
        "category": "Official model release",
        "collectionStatus": collection_status,
        "note": (
            "Official OpenAI table covering GPT-5.5, GPT-5.4, GPT-5.5 Pro, "
            "GPT-5.4 Pro, Claude Opus 4.7, and Gemini 3.1 Pro."
        ),
    }
    additional_sources = []
    for spec in OFFICIAL_SOURCE_SPECS:
        official_source = {
            "id": spec["id"],
            "label": spec["label"],
            "url": spec["url"],
            "rawUrl": spec.get("rawUrl") or spec["url"],
            "category": spec.get("category") or "Official model card",
            "collectionStatus": source_statuses.get(spec["id"], "seeded-official-values"),
            "note": spec.get("note") or "",
        }
        for key in (
            "coverage",
            "focus",
            "scoreStatus",
            "modelAliases",
            "modelKeys",
            "variantScoped",
            "displayReferenceScores",
            "exactBenchmarkLabelsOnly",
            "modelScoreEligible",
            "evidenceEligible",
            "systemScore",
            "effort",
            "configurationConfidence",
            "composite",
            "compositeModelResult",
            "fallbackConfigured",
            "fallbackObserved",
            "fallbackRate",
            "productEvidenceEligible",
            "pureModelEligible",
            "modelId",
            "organization",
            "createdAt",
            "lastModified",
            "revision",
            "tags",
            "autoDiscovered",
            "autoDiscoveredVendorPage",
            "verifiedSeedAt",
            "vendor",
            "discoverySourceKey",
            "addModelIfMissing",
            "modelMetadata",
        ):
            if key in spec and spec[key] is not None:
                official_source[key] = spec[key]
        additional_sources.append(official_source)

    results = []
    for benchmark in BENCHMARKS:
        values = openai_scores.get(benchmark["id"], SEED_OPENAI_VALUES.get(benchmark["id"], []))
        for model_name, value in zip(OPENAI_MODEL_COLUMNS, values):
            if value is None:
                continue
            results.append(
                {
                    "benchmarkId": benchmark["id"],
                    "benchmarkLabel": benchmark["label"],
                    "model": model_name,
                    "modelAliases": MODEL_ALIASES.get(model_name, [model_name]),
                    "value": value,
                    "unit": benchmark["unit"],
                    "sourceId": source["id"],
                    "sourceUrl": source["url"],
                    "sourceLabel": source["label"],
                }
            )
    results.extend(official_results if official_results is not None else official_seed_results())
    for owner_source, owner_results in pinned_owner_snapshot_pairs():
        additional_sources.append(owner_source)
        results.extend(owner_results)

    return {
        "version": 1,
        "generatedAt": generated_at,
        "sources": [source, *additional_sources],
        "benchmarks": benchmarks,
        "results": results,
    }


def collect(timeout: float = 30) -> dict[str, Any]:
    try:
        html = fetch_html(OPENAI_GPT55_URL, timeout=timeout)
        parsed = parse_openai_scores(html)
    except (HTTPError, URLError, TimeoutError, OSError, IncompleteRead) as exc:
        official_results, source_statuses = collect_official_sources(timeout=timeout)
        return build_payload(
            SEED_OPENAI_VALUES,
            f"seeded-official-values; refresh blocked: {exc.__class__.__name__}",
            source_statuses,
            official_results,
        )

    missing = {benchmark["id"] for benchmark in BENCHMARKS} - set(parsed)
    if missing:
        merged = {**SEED_OPENAI_VALUES, **parsed}
        openai_status = f"partial-refresh; seeded {len(missing)} benchmark rows"
    else:
        merged = parsed
        openai_status = "refreshed"

    official_results, source_statuses = collect_official_sources(timeout=timeout)
    return build_payload(merged, openai_status, source_statuses, official_results)


def collect_official_sources(timeout: float = 30) -> tuple[list[dict[str, Any]], dict[str, str]]:
    results: list[dict[str, Any]] = []
    statuses: dict[str, str] = {}
    for spec in OFFICIAL_SOURCE_SPECS:
        seed_rows = official_seed_results_for_source(spec)
        try:
            text = fetch_official_source_text(spec, timeout=timeout)
            parsed_rows = parse_markdown_source_scores(text, spec)
        except (
            HTTPError,
            URLError,
            TimeoutError,
            OSError,
            IncompleteRead,
            json.JSONDecodeError,
            ValueError,
        ) as exc:
            results.extend(seed_rows)
            status_prefix = "seeded-official-values" if seed_rows else "reference-only"
            statuses[spec["id"]] = f"{status_prefix}; refresh blocked: {exc.__class__.__name__}"
            continue

        if parsed_rows:
            merged_rows = merge_result_rows(seed_rows, parsed_rows)
            statuses[spec["id"]] = (
                "refreshed"
                if len(parsed_rows) >= len(seed_rows)
                else f"partial-refresh; parsed {len(parsed_rows)} of {len(seed_rows)} seeded scores"
            )
            results.extend(merged_rows)
        elif seed_rows:
            results.extend(seed_rows)
            verified_at = str(spec.get("verifiedSeedAt") or "").strip()
            statuses[spec["id"]] = (
                f"seeded-official-values; manually verified {verified_at}"
                if verified_at
                else "seeded-official-values; no parseable benchmark table found"
            )
        else:
            statuses[spec["id"]] = "reference-only; no parseable benchmark table found"
    return results, statuses


def retain_previous_results_on_blocked_refresh(
    payload: dict[str, Any],
    previous_payload: dict[str, Any] | None,
) -> dict[str, Any]:
    if not previous_payload:
        return payload

    current_rows_by_source: dict[str, list[dict[str, Any]]] = {}
    for row in payload.get("results", []):
        current_rows_by_source.setdefault(str(row.get("sourceId") or ""), []).append(row)

    previous_rows_by_source: dict[str, list[dict[str, Any]]] = {}
    for row in previous_payload.get("results", []):
        previous_rows_by_source.setdefault(str(row.get("sourceId") or ""), []).append(row)

    previous_sources_by_id = {
        str(source.get("id") or ""): source
        for source in previous_payload.get("sources", [])
        if isinstance(source, dict)
    }

    allowed_models_by_source: dict[str, set[str]] = {}
    for spec in OFFICIAL_SOURCE_SPECS:
        allowed_models = {
            str(model)
            for model in [
                *(spec.get("columns") or {}).values(),
                *(spec.get("scores") or {}).keys(),
                *(spec.get("modelResultOverrides") or {}).keys(),
            ]
            if str(model or "").strip()
        }
        if allowed_models:
            allowed_models_by_source[str(spec.get("id") or "")] = allowed_models

    merged_results: list[dict[str, Any]] = []
    source_ids: set[str] = set()
    for source in payload.get("sources", []):
        source_id = str(source.get("id") or "")
        source_ids.add(source_id)
        current_rows = current_rows_by_source.get(source_id, [])
        previous_rows = previous_rows_by_source.get(source_id, [])
        allowed_models = allowed_models_by_source.get(source_id)
        if allowed_models is not None:
            previous_rows = [
                row for row in previous_rows if str(row.get("model") or "") in allowed_models
            ]
        status = str(source.get("collectionStatus") or "")
        previous_source = previous_sources_by_id.get(source_id, {})
        benchmark_label_policy_changed = source.get(
            "exactBenchmarkLabelsOnly"
        ) != previous_source.get("exactBenchmarkLabelsOnly")
        refresh_failed = (
            "refresh blocked:" in status
            or "no parseable benchmark table found" in status
        )
        parsed_regressed = (
            bool(
                source.get("autoDiscovered")
                or source.get("autoDiscoveredVendorPage")
            )
            and bool(current_rows)
            and len(current_rows) < len(previous_rows)
            and not benchmark_label_policy_changed
        )
        if previous_rows and (refresh_failed or parsed_regressed):
            parsed_count = len(current_rows)
            if refresh_failed:
                current_by_key = {
                    (row.get("model"), row.get("benchmarkId")): row
                    for row in current_rows
                }
                enriched_previous_rows = []
                for previous_row in previous_rows:
                    retained_row = dict(previous_row)
                    current_row = current_by_key.get(
                        (previous_row.get("model"), previous_row.get("benchmarkId"))
                    )
                    if current_row:
                        retained_value = retained_row.get("value")
                        retained_row.update(
                            {
                                key: value
                                for key, value in current_row.items()
                                if key != "value"
                            }
                        )
                        retained_row["value"] = retained_value
                    for key in (
                        "variantScoped",
                        "modelScoreEligible",
                        "evidenceEligible",
                        "systemScore",
                        "effort",
                        "configurationConfidence",
                        "composite",
                        "compositeModelResult",
                        "fallbackConfigured",
                        "fallbackObserved",
                        "fallbackRate",
                        "productEvidenceEligible",
                        "pureModelEligible",
                    ):
                        if key not in retained_row and key in source:
                            retained_row[key] = source[key]
                    enriched_previous_rows.append(retained_row)
                current_rows = merge_result_rows(current_rows, enriched_previous_rows)
                reason = (
                    status[status.index("refresh blocked:") :]
                    if "refresh blocked:" in status
                    else "no parseable benchmark table found"
                )
            else:
                current_rows = merge_result_rows(previous_rows, current_rows)
                reason = (
                    f"parsed score count regressed from {len(previous_rows)} "
                    f"to {parsed_count}"
                )
            source["collectionStatus"] = f"stale-retained; {reason}"
        merged_results.extend(current_rows)

    for source_id, rows in current_rows_by_source.items():
        if source_id not in source_ids:
            merged_results.extend(rows)
    payload["results"] = merged_results
    return payload


def write_payload(output_json: Path, timeout: float = 30) -> dict[str, Any]:
    previous_payload: dict[str, Any] | None = None
    try:
        previous_payload = json.loads(output_json.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        pass
    payload = collect(timeout=timeout)
    retain_previous_results_on_blocked_refresh(payload, previous_payload)
    output_json.parent.mkdir(parents=True, exist_ok=True)
    output_json.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return payload


def refresh_pinned_owner_snapshots(output_json: Path) -> dict[str, Any]:
    """Update owner snapshots while retaining unrelated collected observations."""

    payload = json.loads(output_json.read_text(encoding="utf-8"))
    pairs = pinned_owner_snapshot_pairs()
    source_ids = {source["id"] for source, _ in pairs}
    benchmark_ids = {row["benchmarkId"] for _, rows in pairs for row in rows}
    replaced_source_ids = {
        row["sourceId"]
        for row in payload["results"]
        if row["benchmarkId"] in benchmark_ids
    }
    benchmark_definitions = [
        {key: value for key, value in benchmark.items() if key != "openaiLabel"}
        for benchmark in BENCHMARKS
        if benchmark["id"] in benchmark_ids
    ]
    if len(benchmark_definitions) != len(benchmark_ids):
        raise ValueError("A pinned benchmark is missing from the collector registry")
    payload["benchmarks"] = [
        benchmark for benchmark in payload["benchmarks"] if benchmark["id"] not in benchmark_ids
    ] + benchmark_definitions
    retained_results = [
        row
        for row in payload["results"]
        if row["benchmarkId"] not in benchmark_ids and row["sourceId"] not in source_ids
    ]
    retained_source_ids = {row["sourceId"] for row in retained_results}
    payload["sources"] = [
        source
        for source in payload["sources"]
        if source["id"] not in source_ids
        and (
            source["id"] not in replaced_source_ids
            or source["id"] in retained_source_ids
        )
    ] + [source for source, _ in pairs]
    payload["results"] = retained_results + [row for _, rows in pairs for row in rows]
    payload["generatedAt"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    output_json.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return payload


def write_seed_payload(output_json: Path) -> dict[str, Any]:
    source_statuses = {
        spec["id"]: "seeded-official-values" for spec in OFFICIAL_SOURCE_SPECS
    }
    payload = build_payload(
        {},
        "seeded-official-values",
        source_statuses,
        official_seed_results(),
    )
    output_json.parent.mkdir(parents=True, exist_ok=True)
    output_json.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return payload


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Collect benchmark scores for the static site.")
    parser.add_argument("--output-json", default=str(DEFAULT_OUTPUT_JSON), help="JSON payload to write.")
    parser.add_argument("--timeout", type=float, default=30, help="HTTP timeout in seconds.")
    parser.add_argument(
        "--seed-only",
        action="store_true",
        help="Write curated official seed rows without HTTP refresh.",
    )
    parser.add_argument(
        "--pinned-only",
        action="store_true",
        help="Refresh the checked benchmark-owner snapshots and preserve other collected rows.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        if args.seed_only and args.pinned_only:
            raise ValueError("--seed-only and --pinned-only cannot be combined")
        payload = (
            refresh_pinned_owner_snapshots(Path(args.output_json))
            if args.pinned_only
            else write_seed_payload(Path(args.output_json))
            if args.seed_only
            else write_payload(Path(args.output_json), timeout=args.timeout)
        )
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    official_sources = [source for source in payload["sources"] if source["id"] != "openai-gpt-5-5"]
    refreshed = sum(1 for source in official_sources if source.get("collectionStatus") == "refreshed")
    fallback = len(official_sources) - refreshed
    print(
        f"Wrote {args.output_json} with {len(payload['results'])} benchmark scores "
        f"({payload['sources'][0]['collectionStatus']}; "
        f"{refreshed} official sources refreshed, {fallback} seeded/reference)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
