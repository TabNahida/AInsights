# AInsights

Compare AI models across intelligence, coding, agentic behavior, speed, cost, and raw benchmark quality.

The default leaderboard uses **AIndex v2 (Freshness-Aware Continuous 2PL-IRT)**. Coding, agentic/tool work, hard reasoning, knowledge/science, and instruction/context use fixed weights **24%, 24%, 25%, 17%, 10%** respectively.

| Board | Current Active Anchors (60-day) | Weight |
| --- | --- | ---: |
| Coding | Terminal-Bench v4.1 + FrontierCode-AA 2.0 | 24% |
| Agentic/tool work | AutomationBench-AA + AA-Briefcase | 24% |
| Hard reasoning | CritPt v2 Agentic Hard + HLE-Diamond | 25% |
| Knowledge/science | Terminal-Bench-Science + AA-Omniscience v1.1 Accuracy | 17% |
| Instruction/context | GDP.pdf + MLCR-AA Overall | 10% |

Each refresh classifies every benchmark in each capability pool deterministically over a rolling 60-day freshness window relative to the latest release date into **Active Anchors** (core-family tests observed on ≥50% of recent releases), **Active Specialists** (targeted independent tests with ≥5 recent observations, contributing symmetrically under a 0.45 per-board weight cap), **Historical Bridges** (older or retired core-family tests with ≥10 total observations linking earlier generations without missing-as-zero cliffs), or **Frozen Snapshots** (isolated until refreshed). Representatives are chosen per `variantGroup` by descending `variantPriority` and then ascending slug **before** eligibility; exact configurations reuse the frozen deduplicated item parameters (`a ∈ [0.58, 1.73]`, `d`, `N_eff = 10`).

Eligibility requires at least one enabled benchmark in all five boards and at least five distinct families overall. Latent board ability `θ_ib` is projected via the **Test Characteristic Curve (TCC)** over each board's Active Anchors onto a 0–100 expected score, combined with fixed board weights (24/24/25/17/10), and paired with empirically dispersion-calibrated `±SE` uncertainty and an explicit evidence tier (`Full Active` / `Partial Active` / `Historical Bridge`). Full fitted parameters and pool details are auto-generated in [Methodology](docs/methodology.html#benchmark-registry).

The displayed 0–100 points are direct TCC expected scores. Named-model ordering preferences never gate publication or retune weights. Legacy Mixed Core 07, Scheme 18, equal-board 2PL, and Rasch outputs remain optional historical/sensitivity audits.

## Update data

For an agent-led research pass, use the English
[model data research playbook](docs/guides/model-data-research.md) and
[TokenPlan pricing research playbook](docs/guides/token-plan-pricing-research.md).
The [September 22 worked audit](analysis/model-and-token-plan-audit-2026-09-22.md)
checks MiMo V2.6 / Grok 4.7 coverage and calculates Xiaomi, Baidu, and Alibaba
plan examples from current official terms. Its reviewed inputs and offline
calculator distinguish full-quota normalization from actual workload cost.

```powershell
python -m pip install -r requirements.txt
python ArtificialAnalysis\scrape_artificial_analysis.py --output-dir ArtificialAnalysis
python benchmarks\discover_official_model_cards.py --output-json data\benchmarks\official_model_cards.json
python benchmarks\discover_official_vendor_pages.py --output-json data\benchmarks\official_vendor_pages.json
python benchmarks\collect_benchmark_scores.py --output-json data\benchmarks\benchmark_scores.json
python benchmarks\validate_official_sources.py
python scripts\build_docs_site.py
python -B ainsights\ranking\validate_irt_v2.py --input docs\data\models.json
```

The daily workflow refreshes Artificial Analysis and rebuilds the site; a separate
Monday workflow discovers and refreshes external benchmark sources. Discovery watches the verified
`Qwen`, `zai-org`, `moonshotai`, `deepseek-ai`, and `XiaomiMiMo` Hugging Face organizations as
well as pinned Qwen, Z.ai, Kimi, and DeepSeek first-party release indexes. It
preserves previously discovered cards and pages during transient outages and
feeds new candidates into the benchmark collector. Curated source specifications
remain authoritative for versioned or multi-value benchmark semantics.

The AA import covers the [Intelligence Index v5 & Progress Index v1 suite](https://artificialanalysis.ai/methodology/intelligence-benchmarking),
including Terminal-Bench v4.1, FrontierCode-AA 2.0, CritPt v2 Agentic Hard, HLE-Diamond,
Terminal-Bench-Science, AA-Omniscience v1.1 Accuracy (kept strictly separate from legacy v1.0),
MLCR-AA Overall, AA-Briefcase, AutomationBench-AA, GDP.pdf, AA-AnalystAgent (pass^5),
EnterpriseOps-Gym, Harvey LAB-AA, FrontierPhysics, VIALS, HealthBench Professional, and MKA-Climb.
AA-Briefcase and GDPval-AA v2 use the bounded `100 * clamp((Elo - 500) / 2000, 0, 1)` scale;
these are Elo-derived points, not task pass percentages. The import uses the published current
Elo/normalized fields, not the frozen-at-entry Elo values used internally by AA's composite.
AutomationBench-AA uses objective completion with guardrail failures, GDP.pdf uses all-pass
(not mean criterion pass rate), and the other task scores are converted from fractions to
percentages. Prior v4.2/v4.3 CSV schemas are accepted during migration without disabling row or
score coverage validation. Adding these data columns makes them available to the site and to
AIndex v2's automatic freshness tiering in `registry/policies/aindex_irt_v2.json`.

The AA scraper validates row and score coverage before atomically replacing the
snapshot. A large SciCode withdrawal is accepted only when the models page and
the dedicated SciCode evaluation page agree on the complete model catalogue and
every score/null. Confirmed withdrawn scores and ranks stay blank. Models missing
enough Core observations to fail the above eligibility rules remain in the
catalogue but are excluded from scoring, with missing items recorded in the validation summary. Other unexpected coverage losses still fail validation. The daily workflow's
`--allow-stale` option can retain a validated snapshot during upstream outages;
check its warning annotations before treating a green run as a fresh import.

September 2026 sources include GPT-6 Astra, Claude Fable 5.1, Gemini 3.8 Flash,
Qwen3.8-Flash-Next, GLM-5.3-Flash, and DeepSeek V4 Flash Vision. Official results
reported as best across unspecified effort settings remain reference evidence;
they are not assigned to a particular reasoning configuration. Versioned
Terminal-Bench, OSWorld, HLE-Verified, and CursorBench results remain distinct.

The September 18 refresh adds official cards for K2 Horizon 0.9B, 3.7B, 7B,
MoVA 36B A4B, and Ling-3.0-flash-Fin, including 42 reference results and
official license/context metadata. K2 tables are refreshed automatically;
Ling's image-only chart is manually transcribed with its URL and evaluation
protocols recorded in the source note. Unspecified effort settings remain
reference-only, and versioned LiveCodeBench and SpreadsheetBench rows stay
separate. Qwen3.8-Max's August release scores bind to the dated `0803` identity;
AA's rolling `qwen3-8-max` slug now identifies the September `0902` checkpoint.
Daily regression checks validate observed coverage and evidence tiers rather
than requiring named models to retain historical benchmark counts.

The September 22 refresh adds 17 official MiMo V2.6 Pro observations, a Flash
catalogue entry with 16 observations, and eight Grok 4.7 observations (seven
xhigh and the explicitly footnoted high-effort DeepSWE result). Final MiMo
report tables take precedence over intermediate training curves. Corrected
CyberGym, internal tasks, benchmark versions and Elo units remain distinct.
An initial import missed renamed AA fields. The corrected scraper supports
`terminalBench40`, `terminalBench21`, and flat Omniscience accuracy/hallucination
fields as well as the previous schemas. Live catalogue/evaluation manifests
agree on the recovered observations. Pro and both Grok configurations now lack
only τ³-Banking; AIndex is recalculated from AA's own scores. Model detail groups
use the production scoring role, so GDP.pdf and AA Terminal-Bench are correctly
shown as Core regardless of Custom template weights.

The static ranking site lives in `docs/` and reads `docs/data/models.json`. The detailed calculation is documented in `docs/methodology.html`; reproducible analysis outputs live in `analysis/irt_leaderboard_exploration/outputs/`.
