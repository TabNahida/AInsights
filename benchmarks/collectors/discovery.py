"""Convert discovered Hugging Face cards and vendor release pages into source specs."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OFFICIAL_MODEL_CARDS_JSON = (
    PROJECT_ROOT / "data" / "benchmarks" / "official_model_cards.json"
)
DEFAULT_OFFICIAL_VENDOR_PAGES_JSON = (
    PROJECT_ROOT / "data" / "benchmarks" / "official_vendor_pages.json"
)

DISCOVERED_CANONICAL_ROW_LABELS = {
    "GDPval-AA v2": "gdpval-aa-v2-elo",
    "Tau² Bench": "tau2-bench-weighted",
}

VENDOR_PAGE_DISCOVERY_SOURCES = {
    "qwen-article-json": {"vendor": "qwen", "host": "qwen.ai", "creator": "Alibaba"},
    "glm-docs-llms": {"vendor": "glm", "host": "docs.z.ai", "creator": "Z AI"},
    "kimi-blog-sitemap": {"vendor": "kimi", "host": "www.kimi.com", "creator": "Kimi"},
    "deepseek-api-docs-sitemap": {
        "vendor": "deepseek",
        "host": "api-docs.deepseek.com",
        "creator": "DeepSeek",
    },
}


def _match_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(value or "").lower()).strip()


def _known_inventory(
    curated_specs: list[dict[str, Any]],
    benchmarks: list[dict[str, Any]],
) -> tuple[set[str], set[str], set[str], dict[str, str]]:
    known_aliases: set[str] = set()
    known_urls: set[str] = set()
    known_source_ids: set[str] = set()
    row_labels = {
        str(benchmark["label"]): str(benchmark["id"])
        for benchmark in benchmarks
        if benchmark.get("label") and benchmark.get("id")
    }
    for spec in curated_specs:
        known_source_ids.add(str(spec.get("id") or ""))
        known_urls.update(
            str(url) for url in (spec.get("url"), spec.get("rawUrl")) if url
        )
        alias_values = [
            spec.get("modelId"),
            *(spec.get("modelAliases") or []),
            *(spec.get("modelKeys") or []),
            *(spec.get("columns") or {}).keys(),
            *(spec.get("columns") or {}).values(),
            *(spec.get("scores") or {}).keys(),
        ]
        known_aliases.update(key for value in alias_values if (key := _match_key(value)))
        for label, benchmark_id in (spec.get("rowLabels") or {}).items():
            if label and benchmark_id:
                row_labels.setdefault(str(label), str(benchmark_id))
    row_labels.update(DISCOVERED_CANONICAL_ROW_LABELS)
    return known_aliases, known_urls, known_source_ids, row_labels


def discovered_model_card_specs(
    manifest: dict[str, Any],
    curated_specs: list[dict[str, Any]],
    benchmarks: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Turn the discovery manifest into conservative generic source specs."""

    known_aliases, known_urls, known_source_ids, row_labels = _known_inventory(
        curated_specs, benchmarks
    )
    specs: list[dict[str, Any]] = []
    for model in manifest.get("models", []):
        if not isinstance(model, dict):
            continue
        model_id = str(model.get("modelId") or "").strip()
        name = str(model.get("name") or model_id.rsplit("/", 1)[-1]).strip()
        display_name = str(model.get("displayName") or name).strip()
        url = str(model.get("url") or "").strip()
        raw_url = str(model.get("rawUrl") or "").strip()
        aliases = [
            str(alias).strip()
            for alias in (model.get("aliases") or [display_name, name, model_id])
            if str(alias).strip()
        ]
        alias_keys = {key for alias in aliases if (key := _match_key(alias))}
        if not model_id or not url or not raw_url:
            continue
        if url in known_urls or raw_url in known_urls or alias_keys & known_aliases:
            continue

        source_slug = re.sub(r"[^a-z0-9]+", "-", model_id.lower()).strip("-")
        source_id = f"hf-{source_slug}-card"
        if source_id in known_source_ids:
            continue
        column_aliases = []
        for alias in (name, display_name, re.sub(r"[-_.]+", " ", name)):
            if alias and alias not in column_aliases:
                column_aliases.append(alias)

        specs.append(
            {
                "id": source_id,
                "label": f"{display_name} official model card",
                "url": url,
                "rawUrl": raw_url,
                "modelId": model_id,
                "organization": model.get("organization") or "",
                "createdAt": model.get("createdAt") or "",
                "lastModified": model.get("lastModified") or "",
                "revision": model.get("revision") or "",
                "tags": [
                    str(tag)
                    for tag in (model.get("tags") or [])
                    if isinstance(tag, str) and tag.strip()
                ],
                "category": "Official model card",
                "autoDiscovered": True,
                "scoreStatus": "reference",
                "modelAliases": aliases,
                "variantScoped": True,
                "exactBenchmarkLabelsOnly": True,
                "configurationConfidence": "model-card-default",
                "note": (
                    "Automatically discovered in a verified first-party Hugging Face "
                    "organization. Only previously reviewed benchmark labels are ingested; "
                    "unrecognized rows remain quarantined as reference-only metadata."
                ),
                "columns": {alias: display_name for alias in column_aliases},
                "rowLabels": row_labels,
                "modelResultOverrides": {
                    display_name: {"modelAliases": aliases, "variantScoped": True}
                },
                "compositeRows": {
                    "agents-last-exam": [
                        {"benchmarkId": "agents-last-exam", "component": 1},
                    ],
                    "claw-eval-mm-pass3": [
                        {"benchmarkId": "claw-eval-mm-pass3", "component": 0},
                        {"benchmarkId": "claw-eval-mm-average", "component": 1},
                    ],
                    "mathvision": [
                        {"benchmarkId": "mathvision", "component": 0},
                        {"benchmarkId": "mathvision-python", "component": 1},
                    ],
                    "babyvision": [
                        {"benchmarkId": "babyvision", "component": 0},
                        {"benchmarkId": "babyvision-python", "component": 1},
                    ],
                    "charxiv-no-tools": [
                        {"benchmarkId": "charxiv-no-tools", "component": 0},
                        {"benchmarkId": "charxiv-tools", "component": 1},
                    ],
                },
            }
        )
        known_source_ids.add(source_id)
        known_urls.update({url, raw_url})
        known_aliases.update(alias_keys)
    return specs


def load_discovered_model_card_specs(
    curated_specs: list[dict[str, Any]],
    benchmarks: list[dict[str, Any]],
    manifest_path: Path = DEFAULT_OFFICIAL_MODEL_CARDS_JSON,
) -> list[dict[str, Any]]:
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(manifest, dict):
        return []
    return discovered_model_card_specs(manifest, curated_specs, benchmarks)


def discovered_vendor_page_specs(
    manifest: dict[str, Any],
    curated_specs: list[dict[str, Any]],
    benchmarks: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Turn verified first-party release pages into conservative source specs."""

    def valid_url(value: str, expected_host: str) -> bool:
        try:
            parsed = urlsplit(value)
            port = parsed.port
        except ValueError:
            return False
        return bool(
            parsed.scheme == "https"
            and parsed.hostname == expected_host
            and port is None
            and parsed.username is None
            and parsed.password is None
            and not parsed.fragment
        )

    known_aliases, known_urls, known_source_ids, row_labels = _known_inventory(
        curated_specs, benchmarks
    )
    specs: list[dict[str, Any]] = []
    for page in manifest.get("pages", []):
        if not isinstance(page, dict):
            continue
        source_key = str(page.get("sourceKey") or "")
        source_config = VENDOR_PAGE_DISCOVERY_SOURCES.get(source_key)
        if not source_config or page.get("vendor") != source_config["vendor"]:
            continue
        url = str(page.get("url") or "").strip()
        raw_url = str(page.get("rawUrl") or "").strip()
        if not valid_url(url, source_config["host"]) or not valid_url(
            raw_url, source_config["host"]
        ):
            continue

        name = str(page.get("name") or "").strip()
        display_name = str(page.get("displayName") or name).strip()
        aliases = []
        for alias in [display_name, name, *(page.get("aliases") or [])]:
            alias = str(alias or "").strip()
            if alias and alias not in aliases:
                aliases.append(alias)
        alias_keys = {key for alias in aliases if (key := _match_key(alias))}
        if (
            not name
            or not display_name
            or url in known_urls
            or raw_url in known_urls
            or alias_keys & known_aliases
        ):
            continue

        metadata = page.get("sourceMetadata")
        metadata = metadata if isinstance(metadata, dict) else {}
        parsed_url = urlsplit(url)
        query_id = parse_qs(parsed_url.query).get("id", [""])[0]
        identity = str(
            metadata.get("path") or query_id or parsed_url.path.rsplit("/", 1)[-1]
        )
        identity_slug = re.sub(r"[^a-z0-9]+", "-", identity.lower()).strip("-")
        name_slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        source_id = f"official-{source_config['vendor']}-{identity_slug or name_slug}-page"
        if source_id in known_source_ids:
            continue

        release_date = str(metadata.get("publishedAt") or "")[:10]
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", release_date):
            release_date = ""
        model_metadata: dict[str, Any] = {
            "model": display_name,
            "displayName": display_name,
            "modelKey": display_name,
            "slug": name_slug,
            "creator": source_config["creator"],
            "modelUrl": url,
        }
        if release_date:
            model_metadata["releaseDate"] = release_date

        spec: dict[str, Any] = {
            "id": source_id,
            "label": f"{display_name} automatically discovered official release",
            "url": url,
            "rawUrl": raw_url,
            "vendor": source_config["vendor"],
            "discoverySourceKey": source_key,
            "category": "Official release",
            "autoDiscoveredVendorPage": True,
            "scoreStatus": "reference",
            "modelAliases": aliases,
            "variantScoped": True,
            "exactBenchmarkLabelsOnly": True,
            "allowAttachedFootnoteLabels": source_key == "qwen-article-json",
            "configurationConfidence": "release-page-default",
            "addModelIfMissing": True,
            "modelMetadata": model_metadata,
            "note": (
                "Automatically discovered from a pinned first-party vendor index. "
                "Only previously reviewed benchmark labels are ingested; unrecognized "
                "rows remain quarantined as reference-only metadata."
            ),
            "columns": {alias: display_name for alias in aliases},
            "rowLabels": row_labels,
            "modelResultOverrides": {
                display_name: {"modelAliases": aliases, "variantScoped": True}
            },
        }
        if source_key == "qwen-article-json":
            article_path = str(metadata.get("path") or query_id)
            if not article_path:
                continue
            spec.update(
                {
                    "requestHeaders": {"Accept": "application/json"},
                    "requestIdHeader": "X-Request-Id",
                    "jsonArticlesPath": ["data", "articles"],
                    "jsonArticleSelector": {"path": article_path},
                    "jsonArticleContentKey": "content",
                }
            )

        specs.append(spec)
        known_source_ids.add(source_id)
        known_urls.update({url, raw_url})
        known_aliases.update(alias_keys)
    return specs


def load_discovered_vendor_page_specs(
    curated_specs: list[dict[str, Any]],
    benchmarks: list[dict[str, Any]],
    manifest_path: Path = DEFAULT_OFFICIAL_VENDOR_PAGES_JSON,
) -> list[dict[str, Any]]:
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(manifest, dict):
        return []
    return discovered_vendor_page_specs(manifest, curated_specs, benchmarks)
