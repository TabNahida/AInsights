"""Emit canonical normalized observation facts (JSONL) for downstream ranking engines."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Iterable

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_FACTS_JSONL = PROJECT_ROOT / "data" / "facts" / "observations.jsonl"


def _finite_number(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return None
    return numeric if math.isfinite(numeric) else None


def build_observation_facts(
    models: Iterable[dict[str, Any]],
    metrics: Iterable[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Build deterministic canonical observations from assembled site models."""

    metric_by_key = {str(m.get("key") or ""): m for m in metrics if m.get("key")}
    facts: list[dict[str, Any]] = []
    for model in sorted(models, key=lambda item: str(item.get("slug") or "")):
        slug = str(model.get("slug") or "")
        model_name = str(model.get("model") or "")
        variant_group = str(model.get("variantGroup") or "")
        creator = str(model.get("creator") or "")
        release_date = model.get("releaseDate")

        ext_by_key: dict[str, dict[str, Any]] = {}
        for entry in model.get("externalBenchmarks") or []:
            key = str(entry.get("metricKey") or "")
            if key and key not in ext_by_key:
                ext_by_key[key] = entry

        scores = model.get("scores") or {}
        for metric_key in sorted(scores.keys()):
            value = _finite_number(scores.get(metric_key))
            if value is None:
                continue
            meta = metric_by_key.get(metric_key, {})
            ext = ext_by_key.get(metric_key)
            fact: dict[str, Any] = {
                "slug": slug,
                "model": model_name,
                "variantGroup": variant_group,
                "creator": creator,
                "benchmarkKey": metric_key,
                "value": value,
                "unit": meta.get("unit") or "%",
                "source": "external" if ext else "artificial-analysis",
                "aindexRole": meta.get("aindexRole") or "unclassified",
            }
            if release_date:
                fact["releaseDate"] = release_date
            if ext:
                if ext.get("sourceId"):
                    fact["sourceId"] = ext["sourceId"]
                if ext.get("sourceUrl"):
                    fact["sourceUrl"] = ext["sourceUrl"]
                if "variantScoped" in ext:
                    fact["variantScoped"] = bool(ext["variantScoped"])
                if "evidenceEligible" in ext:
                    fact["evidenceEligible"] = bool(ext["evidenceEligible"])
                if ext.get("effort"):
                    fact["effort"] = ext["effort"]
                if ext.get("sharedFromVariant"):
                    fact["sharedFromVariant"] = True
            facts.append(fact)
    return facts


def write_observation_facts(
    models: Iterable[dict[str, Any]],
    metrics: Iterable[dict[str, Any]],
    output_path: Path = DEFAULT_FACTS_JSONL,
) -> int:
    facts = build_observation_facts(models, metrics)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    lines = [json.dumps(fact, ensure_ascii=False, separators=(",", ":")) for fact in facts]
    output_path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    return len(facts)
