"""Load declarative JSON registries for external benchmark collection."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[2]
REGISTRY_DIR = PROJECT_ROOT / "registry"


def _load_json(filename: str) -> Any:
    path = REGISTRY_DIR / filename
    return json.loads(path.read_text(encoding="utf-8"))


def load_urls() -> dict[str, str]:
    return dict(_load_json("urls.json"))


def load_model_aliases() -> dict[str, list[str]]:
    return dict(_load_json("model_aliases.json"))


def load_benchmarks() -> list[dict[str, Any]]:
    return list(_load_json("benchmarks.json"))


def load_seed_openai_values() -> tuple[list[str], dict[str, list[float | None]]]:
    data = _load_json("seed_openai_values.json")
    return list(data["columns"]), dict(data["values"])


def load_curated_official_sources() -> list[dict[str, Any]]:
    return list(_load_json("official_sources.json"))
