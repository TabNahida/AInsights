"""Shared site builder configuration, presets, icons, and benchmark policy metadata."""

from __future__ import annotations

import re
from typing import Any

from ArtificialAnalysis.scrape_artificial_analysis import SCORE_SPECS
from ainsights.ranking import engine as primary

PRIMARY_RANKING_METHOD = primary.METHOD_ID
PRIMARY_CANDIDATE_ID = primary.CANDIDATE_ID
AUDIT_COMPONENT_WEIGHTS = {
    "twopl": 0.80,
    "sparseRasch": 0.20,
}
RANKING_METHOD_KEYS = {
    "rasch": "rasch_equal_board",
    "sparseRasch": "rasch_sparse_item_sensitivity",
    "twopl": "twopl_equal_board",
    "denseRasch": "rasch_dense_item_sensitivity",
}
RANKING_BOARD_IDS = primary.BOARD_ORDER
LOCAL_LOGO_DIR = "assets/logos"
SOURCE_URL = "https://artificialanalysis.ai/evaluations/artificial-analysis-intelligence-index"

AA_PRESET_COLUMNS = {
    "aa-intelligence": "AA Intelligence Index",
    "aa-progress": "AA Progress Index",
    "aa-coding": "AA Coding Index",
    "aa-agentic": "AA Agentic Index",
}

AA_SUITE_WEIGHT_BY_METRIC = {
    "GDPval-AA v2": 20,
    "τ³-Banking": 14,
    "Terminal-Bench v2.1": 16,
    "SciCode": 8,
    "AA-LCR": 6,
    "AA-Omniscience Accuracy": 12,
    "Humanity's Last Exam": 12,
    "GPQA Diamond": 6,
    "CritPt": 6,
}
AA_INTELLIGENCE_SUITE_WEIGHTS = {
    "GDPval-AA v2": 20,
    "τ³-Banking": 14,
    "Terminal-Bench v2.1": 16,
    "SciCode": 8,
    "AA-LCR": 6,
    "AA-Omniscience Accuracy": 8,
    "AA-Omniscience Non-Hallucination Rate": 4,
    "Humanity's Last Exam": 12,
    "GPQA Diamond": 6,
    "CritPt": 6,
}
AA_CODING_SUITE_WEIGHTS = {
    "Terminal-Bench v2.1": 200 / 3,
    "SciCode": 100 / 3,
}
AA_AGENTIC_SUITE_WEIGHTS = {
    "GDPval-AA v2": 1000 / 17,
    "τ³-Banking": 700 / 17,
}
AINDEX_REGULAR_WEIGHTS = {
    "Terminal-Bench v2.1": 28,
    "Terminal-Bench Hard": 22,
    "SciCode": 6,
    "LiveCodeBench": 20,
    "Humanity's Last Exam": 5,
    "GPQA Diamond": 2,
    "AIME 2025": 2,
    "AA-Omniscience Accuracy": 1,
    "CritPt": 13,
    "AA-LCR": 1,
    "IFBench": 0,
}
AINDEX_METRIC_TRANSFORMS = [
    {
        "type": "log1p",
        "factor": 5,
        "metrics": [
            "Terminal-Bench Hard",
            "SciCode",
            "Humanity's Last Exam",
            "CritPt",
        ],
    },
]
AINDEX_BONUS_WEIGHTS = {
    "benchmark:swe-bench-pro": 1.8,
    "benchmark:swe-bench-verified": 1.5,
    "benchmark:swe-bench-multilingual": 1.0,
    "benchmark:terminal-bench-2": 1.5,
    "benchmark:terminal-bench-2-1": 1.2,
    "benchmark:frontiercode-diamond": 1.5,
    "benchmark:frontiermath-tier-1-3": 1.0,
    "benchmark:frontiermath-tier-4": 1.2,
    "benchmark:browsecomp": 1.0,
    "benchmark:hle-tools": 1.0,
    "benchmark:mcp-atlas": 0.8,
    "benchmark:osworld-verified": 0.7,
}
AINDEX_BONUS_CAP = 2
AINDEX_METRIC_FALLBACKS = [
    {
        "type": "linear-fit",
        "source": "benchmark:livecodebench",
        "target": "LiveCodeBench",
        "minimumPairs": 2,
        "min": 0,
        "max": 100,
    },
]
AINDEX_GROUPS = [
    {
        "id": "coding",
        "label": "Coding",
        "weight": 40,
        "metrics": [
            {"key": "benchmark:swe-bench-pro", "weight": 1.5},
            {"key": "LiveCodeBench", "weight": 1.2},
            {"key": "benchmark:swe-bench-verified", "weight": 1.1},
            {"key": "Terminal-Bench Hard", "weight": 1.0},
            {"key": "Terminal-Bench v2.1", "weight": 0.9},
            {"key": "benchmark:swe-bench-multilingual", "weight": 0.8},
            {"key": "SciCode", "weight": 0.8},
        ],
    },
    {
        "id": "agentic-tool-work",
        "label": "Agentic/tool work",
        "weight": 24,
        "metrics": [
            {"key": "benchmark:swe-bench-pro", "weight": 1.3},
            {"key": "benchmark:browsecomp", "weight": 1.0},
            {"key": "benchmark:hle-tools", "weight": 1.0},
            {"key": "benchmark:mcp-atlas", "weight": 0.9},
            {"key": "benchmark:osworld-verified", "weight": 0.8},
            {"key": "benchmark:gdpval-wins-ties", "weight": 0.8},
            {"key": "Terminal-Bench Hard", "weight": 0.8},
            {"key": "benchmark:gdpval-aa-elo", "weight": 0.7},
            {"key": "benchmark:toolathlon", "weight": 0.6},
            {"key": "Terminal-Bench v2.1", "weight": 0.5},
            {"key": "AA-LCR", "weight": 0.5},
        ],
    },
    {
        "id": "hard-reasoning",
        "label": "Hard reasoning",
        "weight": 20,
        "metrics": [
            {"key": "Humanity's Last Exam", "weight": 1.3},
            {"key": "benchmark:hle", "weight": 1.2},
            {"key": "benchmark:frontiermath-tier-4", "weight": 1.2},
            {"key": "CritPt", "weight": 1.1},
            {"key": "benchmark:frontiermath-tier-1-3", "weight": 1.0},
            {"key": "GPQA Diamond", "weight": 0.9},
            {"key": "benchmark:gpqa-diamond", "weight": 0.8},
            {"key": "AIME 2025", "weight": 0.7},
            {"key": "benchmark:aime-2025", "weight": 0.7},
            {"key": "benchmark:aime-2026", "weight": 0.3},
            {"key": "benchmark:hmmt-2026-feb", "weight": 0.3},
        ],
    },
    {
        "id": "knowledge-science",
        "label": "Knowledge/science",
        "weight": 8,
        "metrics": [
            {"key": "AA-Omniscience Accuracy", "weight": 1.0},
            {"key": "GPQA Diamond", "weight": 0.9},
            {"key": "Humanity's Last Exam", "weight": 0.8},
            {"key": "benchmark:mmmlu", "weight": 0.7},
            {"key": "benchmark:mmmu-pro", "weight": 0.7},
            {"key": "SciCode", "weight": 0.5},
            {"key": "benchmark:mmlu-pro", "weight": 0.2},
        ],
    },
    {
        "id": "instruction-context",
        "label": "Instruction/context",
        "weight": 8,
        "metrics": [
            {"key": "IFBench", "weight": 1.0},
            {"key": "AA-LCR", "weight": 0.9},
            {"key": "CritPt", "weight": 0.7},
            {"key": "benchmark:charxiv-tools", "weight": 0.6},
            {"key": "benchmark:charxiv-no-tools", "weight": 0.5},
        ],
    },
]
FRONTIER_INDEX_GROUPS = [
    {
        "id": "aa-suite",
        "label": "AA suite",
        "weight": 90,
        "metrics": [
            "GDPval-AA v2",
            "τ³-Banking",
            "Terminal-Bench v2.1",
            "SciCode",
            "AA-LCR",
            "AA-Omniscience Accuracy",
            "Humanity's Last Exam",
            "GPQA Diamond",
            "CritPt",
        ],
    },
    {
        "id": "agentic-coding",
        "label": "Agentic coding",
        "weight": 10 / 3,
        "metrics": [
            "Terminal-Bench v2.1",
            "SciCode",
            "benchmark:swe-bench-pro",
            "benchmark:swe-bench-verified",
            "benchmark:swe-bench-multilingual",
            "benchmark:terminal-bench-2",
            "benchmark:terminal-bench-2-1",
            "benchmark:livecodebench",
            "benchmark:frontiercode-diamond",
        ],
    },
    {
        "id": "tools-work",
        "label": "Tools/work",
        "weight": 2.5,
        "metrics": [
            "benchmark:browsecomp",
            "benchmark:hle-tools",
            "benchmark:mcp-atlas",
            "benchmark:toolathlon",
            "benchmark:osworld-verified",
            "benchmark:gdpval-wins-ties",
            "benchmark:gdpval-aa-elo",
            "GDPval-AA v2",
            "τ³-Banking",
        ],
    },
    {
        "id": "reasoning",
        "label": "Reasoning",
        "weight": 10 / 3,
        "metrics": [
            "benchmark:hle",
            "Humanity's Last Exam",
            "benchmark:gpqa-diamond",
            "GPQA Diamond",
            "benchmark:mmlu-pro",
            "benchmark:aime-2025",
            "benchmark:aime-2026",
            "benchmark:frontiermath-tier-1-3",
            "benchmark:frontiermath-tier-4",
            "benchmark:hmmt-2026-feb",
            "AA-Omniscience Accuracy",
        ],
    },
    {
        "id": "instruction-long-context",
        "label": "Instruction/long-context",
        "weight": 5 / 6,
        "metrics": [
            "AA-LCR",
            "CritPt",
            "benchmark:ifbench",
            "benchmark:mmmlu",
            "benchmark:mmmu-pro",
            "benchmark:charxiv-no-tools",
            "benchmark:charxiv-tools",
        ],
    },
]
FRONTIER_GROUP_WEIGHTS = {group["id"]: group["weight"] for group in FRONTIER_INDEX_GROUPS}
DEFAULT_FRONTIER_WEIGHTS: dict[str, float] = {}
for _group in FRONTIER_INDEX_GROUPS:
    _group_weight = float(_group["weight"])
    _metrics = list(_group["metrics"])
    _per_metric = _group_weight / len(_metrics)
    for _metric in _metrics:
        DEFAULT_FRONTIER_WEIGHTS[_metric] = DEFAULT_FRONTIER_WEIGHTS.get(_metric, 0.0) + _per_metric

DEFAULT_AINDEX_WEIGHTS: dict[str, float] = {}
for _group in AINDEX_GROUPS:
    _group_weight = float(_group["weight"])
    _metrics = list(_group["metrics"])
    _total = sum(float(m.get("weight") or 0.0) for m in _metrics if isinstance(m, dict))
    if _total <= 0:
        continue
    for _metric in _metrics:
        _key = str(_metric.get("key") or "") if isinstance(_metric, dict) else str(_metric)
        _weight = float(_metric.get("weight") or 0.0) if isinstance(_metric, dict) else 1.0
        if not _key or _weight <= 0:
            continue
        DEFAULT_AINDEX_WEIGHTS[_key] = DEFAULT_AINDEX_WEIGHTS.get(_key, 0.0) + (
            _group_weight * _weight / _total
        )

VARIANT_PRIORITY_BY_SUFFIX = {
    "max": 100,
    "xhigh": 90,
    "extra-high": 90,
    "high": 80,
    "default": 70,
    "thinking": 70,
    "reasoning": 70,
    "medium": 60,
    "fast": 50,
    "low": 40,
    "minimal": 30,
    "min": 30,
    "non-reasoning": 20,
}
PROVIDER_ICON_LABELS = {
    "AI21 Labs": "AI21",
    "Alibaba": "QW",
    "Anthropic": "ANT",
    "ByteDance Seed": "SEED",
    "Cohere": "CO",
    "DeepSeek": "DS",
    "Google": "G",
    "Kimi": "KIMI",
    "Meta": "META",
    "Mistral": "M",
    "Moonshot AI": "KIMI",
    "OpenAI": "OAI",
    "Perplexity": "PPLX",
    "xAI": "xAI",
    "Z AI": "ZAI",
}
PROVIDER_LOGO_SLUGS = {
    "AI21 Labs": "ai21",
    "Alibaba": "alibaba",
    "Anthropic": "anthropic",
    "Baidu": "baidu",
    "ByteDance Seed": "bytedance-seed",
    "Cohere": "cohere",
    "DeepSeek": "deepseek",
    "Google": "google",
    "IBM": "ibm",
    "Meta": "meta",
    "Microsoft": "microsoft",
    "Mistral": "mistral",
    "Moonshot AI": "moonshot",
    "Kimi": "kimi",
    "NVIDIA": "nvidia",
    "OpenAI": "openai",
    "Perplexity": "perplexity",
    "StepFun": "stepfun",
    "xAI": "xai",
    "Z AI": "zai",
}
OFFICIAL_ORGANIZATION_CREATORS = {
    "deepseek-ai": "DeepSeek",
    "moonshot ai": "Kimi",
    "moonshotai": "Kimi",
    "qwen": "Alibaba",
    "zai-org": "Z AI",
}
MODEL_DETAIL_OVERRIDES = {
    "minimax-m3": {
        "inputModalities": ["Text", "Image", "Video"],
        "outputModalities": ["Text"],
        "modelDetails": {
            "parameters": "427B",
            "activeParameters": "23B",
            "reasoningModes": ["thinking", "non-thinking"],
            "architecture": "MiniMax Sparse Attention (MSA), MoE",
            "apiAccess": ["MiniMax API", "OpenAI-compatible", "Anthropic-compatible", "open weights"],
            "license": "minimax-community",
            "contextNote": "1M context window; MiniMax API documents a guaranteed minimum of 512K.",
        },
    },
}
MODALITY_SPECS = [
    ("text", "Text", "text"),
    ("image", "Image", "image"),
    ("speech", "Audio", "audio"),
    ("video", "Video", "video"),
]
EXTERNAL_SOURCES = [
    {
        "id": "artificial-analysis",
        "label": "Artificial Analysis",
        "icon": "AA",
        "url": SOURCE_URL,
        "category": "Composite benchmark",
        "coverage": "520+ model rows",
        "focus": "Composite intelligence, coding, agentic scores, token usage, cost, release date.",
        "note": "Primary source for AInsights Index scoring and operational metrics.",
        "scoreStatus": "active",
        "defaultWeight": 100,
        "relatedMetrics": [spec.column for spec in SCORE_SPECS],
    },
    {
        "id": "arena",
        "label": "Arena / LMArena",
        "icon": "AR",
        "url": "https://arena.ai/leaderboard/",
        "category": "Human preference",
        "coverage": "Text, code, vision, document, search, image and video arenas",
        "focus": "Blind side-by-side human preference rankings across real user prompts.",
        "note": "Useful as a general-experience cross-check, but not directly comparable to fixed benchmark scores.",
        "scoreStatus": "mapped",
        "defaultWeight": 0,
        "relatedMetrics": ["IFBench", "CritPt"],
    },
    {
        "id": "livebench",
        "label": "LiveBench",
        "icon": "LB",
        "url": "https://livebench.ai/",
        "category": "Contamination-resistant benchmark",
        "coverage": "Global, reasoning, coding, math, data analysis, language, IF",
        "focus": "Fresh benchmark releases intended to reduce training-data leakage.",
        "note": "Useful for checking whether static benchmark wins still hold on newer tasks.",
        "scoreStatus": "mapped",
        "defaultWeight": 0,
        "relatedMetrics": ["LiveCodeBench", "AIME 2025", "GPQA Diamond", "IFBench"],
    },
    {
        "id": "swe-bench",
        "label": "SWE-bench",
        "icon": "SWE",
        "url": "https://www.swebench.com/",
        "category": "Software engineering",
        "coverage": "Full, Verified, Lite, Multilingual, Multimodal",
        "focus": "Real GitHub issue resolution, commonly reported as percent resolved.",
        "note": "Best treated as an agent/tooling benchmark rather than a pure base-model leaderboard.",
        "scoreStatus": "mapped",
        "defaultWeight": 0,
        "relatedMetrics": ["Terminal-Bench Hard", "SciCode", "LiveCodeBench", "APEX-Agents-AA", "ITBench-AA"],
    },
    {
        "id": "helm",
        "label": "Stanford HELM",
        "icon": "HELM",
        "url": "https://crfm.stanford.edu/helm/index.html",
        "category": "Holistic evaluation",
        "coverage": "Capabilities, safety, transparency, domain leaderboards",
        "focus": "Transparent, scenario-based evaluation with reproducibility emphasis.",
        "note": "Useful as a methodology benchmark and source for caveats beyond headline rank.",
        "scoreStatus": "mapped",
        "defaultWeight": 0,
        "relatedMetrics": ["Humanity's Last Exam", "GPQA Diamond", "MMMU-Pro", "IFBench", "CritPt"],
    },
    {
        "id": "huggingface-leaderboards",
        "label": "Hugging Face Leaderboards",
        "icon": "HF",
        "url": "https://huggingface.co/docs/leaderboards/index",
        "category": "Community and reproducible evals",
        "coverage": "Eval Results, community Spaces, Open LLM Leaderboard archive",
        "focus": "Hub-hosted model eval results and community-maintained leaderboards.",
        "note": "Useful for open-model reproducibility checks and benchmark result discovery.",
        "scoreStatus": "mapped",
        "defaultWeight": 0,
        "relatedMetrics": ["MMMU-Pro", "AIME 2025", "GPQA Diamond", "LiveCodeBench"],
    },
]

STRENGTH_SUFFIX_RE = re.compile(
    r"\s*\((?:(?:x?high|medium|low|max|min|minimal|default|fast|thinking|non[- ]reasoning|reasoning)(?:\s*,\s*|\s+)*)+\)\s*$",
    re.IGNORECASE,
)
FALLBACK_STRENGTH_SUFFIX_RE = re.compile(
    r"\s*\((x?high|medium|low|max|min|minimal|default|fast|thinking|non[- ]reasoning|reasoning)\s+with fallback\)\s*$",
    re.IGNORECASE,
)
SLUG_SUFFIX_RE = re.compile(
    r"-(?:x?high|medium|low|max|min|minimal|default|fast|thinking|non-reasoning|reasoning)$",
    re.IGNORECASE,
)
MODEL_SUFFIX_RE = re.compile(r"\(([^()]*)\)\s*$")
NON_WORD_RE = re.compile(r"[^a-z0-9]+")


def external_metric_key(benchmark_id: str) -> str:
    return f"benchmark:{benchmark_id}"


def aindex_metric_policy_metadata(metric_key: str) -> dict[str, Any]:
    """Expose the active AIndex v2 (Continuous 2PL-IRT) benchmark policy to the static client."""

    spec = primary.ITEM_SPEC_BY_KEY.get(metric_key) if hasattr(primary, "ITEM_SPEC_BY_KEY") else None
    if spec is None:
        from ainsights.ranking import policy as active_policy

        spec = active_policy.ITEM_SPEC_BY_KEY.get(metric_key)
    if spec is not None:
        is_core_family = spec.role == "core_family"
        role = "core" if is_core_family else "extension"
        is_aa_metric = not metric_key.startswith("benchmark:")
        return {
            "aindexRole": role,
            "aindexBoards": [spec.board],
            "onlyAdd": False,
            "canonicalBenchmarkFamily": spec.family,
            "benchmarkController": (
                "Artificial Analysis / benchmark authors"
                if is_aa_metric
                else "Independent public benchmark owner"
            ),
            "controllerIsRankedModelVendor": False,
            "resultOperator": "Artificial Analysis" if is_aa_metric else "Independent owner leaderboard",
            "resultProtocol": spec.scope or "Direct 0-100 evaluation under pinned benchmark protocol",
            "scoreProvenance": (
                "Artificial Analysis raw score snapshot"
                if is_aa_metric
                else "Pinned independent public leaderboard snapshot"
            ),
            "versionPin": metric_key,
            "sourceUrl": SOURCE_URL,
            "scoringReason": (
                "AIndex v2 core capability family (auto-tiered as Active Anchor or Historical Bridge via 60-day freshness)."
                if is_core_family
                else "AIndex v2 symmetric independent specialist benchmark (auto-activates when refreshed within 60 days; capped per board)."
            ),
            "policyTier": role,
            "protocolStatus": "common-core" if is_aa_metric else "independent-owner",
        }
    return {
        "aindexRole": "custom-only",
        "aindexBoards": [],
        "onlyAdd": False,
        "scoringReason": (
            "Available to Custom Weight tools but outside the AIndex v2 (2PL-IRT) scoring pool."
        ),
    }


def metric_payload(
    key: str,
    label: str,
    *,
    default_weight: float = 0,
    **extra: Any,
) -> dict[str, Any]:
    return {
        "key": key,
        "label": label,
        "defaultWeight": default_weight,
        **extra,
        **aindex_metric_policy_metadata(key),
    }


def build_presets() -> dict[str, dict[str, Any]]:
    return {
        "zhihu-adjusted": {
            "id": "zhihu-adjusted",
            "label": "AInsights Index",
            "kind": "precomputed-ranking",
            "description": "AIndex v2（连续 2PL-IRT）：按近 60 天自动时效分层选出每领域 2 项活跃锚点与活跃专项，并用历史桥梁跨代等值连接。五领域权重 24/24/25/17/10，输出活跃锚点期望得分（0–100）与实证标准误 ±SE。",
            "method": PRIMARY_RANKING_METHOD,
            "candidateId": PRIMARY_CANDIDATE_ID,
            "calculation": "multi-pillar-continuous-2pl-irt-tcc",
            "normalization": "2pl-irt-equated-tcc",
            "missingPolicy": "all-five-boards-required-bridge-equated",
            "boardAggregation": "weighted-additive",
            "boardWeights": dict(primary.BOARD_WEIGHTS),
            "extensionPolicy": "symmetric-freshness-gated-specialist",
            "comparisonMethods": [
                "twopl_equal_board",
                "rasch_equal_board",
                "rasch_dense_item_sensitivity",
            ],
        },
        "aa-intelligence": {
            "label": "AA Intelligence",
            "kind": "aa-column",
            "column": "aa-intelligence",
            "description": "Artificial Analysis 官方 Intelligence Index v5。",
            "weights": AA_INTELLIGENCE_SUITE_WEIGHTS,
        },
        "aa-coding": {
            "label": "AA Coding",
            "kind": "aa-column",
            "column": "aa-coding",
            "description": "Artificial Analysis 官方 Coding Index。",
            "weights": AA_CODING_SUITE_WEIGHTS,
        },
        "aa-agentic": {
            "label": "AA Agentic",
            "kind": "aa-column",
            "column": "aa-agentic",
            "description": "Artificial Analysis 官方 Agentic Index。",
            "weights": AA_AGENTIC_SUITE_WEIGHTS,
        },
        "custom": {
            "label": "自定义占比",
            "kind": "weighted-metrics",
            "description": "提供能力板块混合与逐测试项高级计算；自定义计算不会改变底层真实成绩。",
            "ignoreMissing": True,
            "calculation": "geometric",
            "normalization": "relative-best",
            "missingPolicy": "coverage-discount",
            "coverageDiscountExponent": 0.25,
            "weights": DEFAULT_AINDEX_WEIGHTS,
        },
    }
