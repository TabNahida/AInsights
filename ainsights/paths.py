"""Canonical repository paths shared across AInsights modules."""

from __future__ import annotations

from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
REGISTRY_DIR = PROJECT_ROOT / "registry"
POLICIES_DIR = REGISTRY_DIR / "policies"
DATA_DIR = PROJECT_ROOT / "data"
BENCHMARKS_DATA_DIR = DATA_DIR / "benchmarks"
PRICING_DATA_DIR = DATA_DIR / "pricing"
FACTS_DATA_DIR = DATA_DIR / "facts"
DOCS_DIR = PROJECT_ROOT / "docs"
DOCS_DATA_DIR = DOCS_DIR / "data"
ANALYSIS_OUTPUT_DIR = (
    PROJECT_ROOT / "analysis" / "irt_leaderboard_exploration" / "outputs"
)
DEFAULT_POLICY_PATH = POLICIES_DIR / "aindex_irt_v2.json"
LEGACY_MIXED_CORE_POLICY_PATH = POLICIES_DIR / "mixed_core_07.json"
DEFAULT_RAW_CSV = PROJECT_ROOT / "ArtificialAnalysis" / "artificialanalysis_raw_scores_wide.csv"
DEFAULT_EXTERNAL_BENCHMARKS_JSON = BENCHMARKS_DATA_DIR / "benchmark_scores.json"
DEFAULT_PROVIDER_PRICING_JSON = PRICING_DATA_DIR / "provider_pricing.json"
DEFAULT_FACTS_JSONL = FACTS_DATA_DIR / "observations.jsonl"
DEFAULT_MODELS_JSON = DOCS_DATA_DIR / "models.json"
