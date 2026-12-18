import hashlib
import json
import re
import unittest
from pathlib import Path

from ainsights.ranking.policy import ACTIVE_POLICY, BOARD_ORDER, BOARD_POOL_SPECS, BOARD_WEIGHTS
from ainsights.site.templates import (
    _short_hash_bytes,
    compute_js_version,
    compute_manifest_version,
)
from scripts.build_docs_site import load_provider_pricing


class DocsMarkupTests(unittest.TestCase):
    def test_static_site_has_separate_single_view_entry_pages(self):
        docs_dir = Path(__file__).resolve().parents[1] / "docs"
        expected_pages = {
            "index.html": ("home", 'id="homeView"'),
            "full-rank.html": ("ranking", 'id="rankingView"'),
            "model.html": ("model", 'id="modelView"'),
            "provider.html": ("provider", 'id="providerView"'),
            "providers.html": ("providers", 'id="pricingProviderView"'),
            "compare.html": ("compare", 'id="compareView"'),
            "benchmark.html": ("benchmark", 'id="benchmarkView"'),
            "sources.html": ("sources", 'id="sourcesView"'),
            "contribute.html": ("contribute", 'id="contributeView"'),
            "methodology.html": ("methodology", 'id="methodologyView"'),
        }
        for filename, (page_id, view_marker) in expected_pages.items():
            html = (docs_dir / filename).read_text(encoding="utf-8")
            self.assertIn(f'data-page="{page_id}"', html, filename)
            self.assertIn(view_marker, html, filename)
            self.assertNotIn("Scheme 18", html, filename)
            self.assertNotIn("方案 18", html, filename)
            self.assertNotIn("models.js", html, filename)

    def test_app_pages_reference_synced_manifest_css_and_es_module_versions(self):
        root = Path(__file__).resolve().parents[1]
        docs_dir = root / "docs"
        expected_manifest = compute_manifest_version(docs_dir / "data")
        expected_css = _short_hash_bytes((docs_dir / "styles.css").read_bytes())
        expected_js = compute_js_version(docs_dir / "js")

        app_pages = [
            "index.html",
            "full-rank.html",
            "model.html",
            "provider.html",
            "providers.html",
            "compare.html",
            "benchmark.html",
            "sources.html",
            "contribute.html",
        ]
        for name in app_pages:
            html = (docs_dir / name).read_text(encoding="utf-8")
            self.assertIn(f'./data/manifest.json?v={expected_manifest}', html, name)
            self.assertIn(f'./styles.css?v={expected_css}', html, name)
            self.assertIn(f'<script type="module" src="./js/main.js?v={expected_js}"></script>', html, name)

        methodology_html = (docs_dir / "methodology.html").read_text(encoding="utf-8")
        self.assertIn(f'./styles.css?v={expected_css}', methodology_html)
        self.assertIn(f'<script type="module" src="./js/methodology-viz.js?v={expected_js}"></script>', methodology_html)
        self.assertIn('id="methodologyCalibrationData"', methodology_html)
        self.assertIn('id="languageButtons"', methodology_html)
        self.assertIn('data-lang="zh-CN"', methodology_html)
        self.assertIn('data-lang="en"', methodology_html)
        self.assertIn('data-zh="', methodology_html)
        for viz_id in ("mvizPipeline", "mvizFreshness", "mvizIrtTcc", "mvizSeSpec"):
            self.assertIn(f'id="{viz_id}"', methodology_html)
        self.assertNotIn("js/main.js", methodology_html)

    def test_all_static_pages_expose_search_metadata(self):
        docs_dir = Path(__file__).resolve().parents[1] / "docs"
        for path in docs_dir.glob("*.html"):
            html = path.read_text(encoding="utf-8")
            expected_url = (
                "https://ainsights.tab.homes/"
                if path.name == "index.html"
                else f"https://ainsights.tab.homes/{path.name}"
            )
            self.assertIn('name="description"', html, path.name)
            self.assertIn("AIndex", html, path.name)
            self.assertIn(f'rel="canonical" href="{expected_url}"', html, path.name)
            self.assertIn(f'property="og:url" content="{expected_url}"', html, path.name)
            self.assertIn(f'"url":"{expected_url}"', html, path.name)
            self.assertIn('property="og:description"', html, path.name)

    def test_methodology_html_matches_declarative_policy_registry(self):
        docs_dir = Path(__file__).resolve().parents[1] / "docs"
        methodology_html = (docs_dir / "methodology.html").read_text(encoding="utf-8")
        for board_id in BOARD_ORDER:
            self.assertIn(f"<td>{BOARD_WEIGHTS[board_id]}%</td>", methodology_html)
            for spec in BOARD_POOL_SPECS[board_id]:
                self.assertIn(f'data-benchmark-key="{spec.score_key}"', methodology_html)
        self.assertEqual(ACTIVE_POLICY["candidate_id"], "irt_v2_2pl_fresh60")
        self.assertIn("Continuous 2PL-IRT", methodology_html)
        self.assertIn("±SE", methodology_html)

    def test_sharded_data_artifacts_are_complete_sparse_and_consistent(self):
        docs_data = Path(__file__).resolve().parents[1] / "docs" / "data"
        self.assertFalse((docs_data / "models.js").exists())
        manifest = json.loads((docs_data / "manifest.json").read_text(encoding="utf-8"))
        index_data = json.loads((docs_data / "index.json").read_text(encoding="utf-8"))
        benchmarks_data = json.loads((docs_data / "benchmarks.json").read_text(encoding="utf-8"))
        pricing_data = json.loads((docs_data / "pricing.json").read_text(encoding="utf-8"))
        models_data = json.loads((docs_data / "models.json").read_text(encoding="utf-8"))

        self.assertEqual(len(index_data["models"]), len(models_data["models"]))
        self.assertEqual(len(manifest["files"]["buckets"]), manifest["bucketCount"])
        self.assertTrue(benchmarks_data["metrics"])
        self.assertTrue(pricing_data["providerPricing"]["offers"])

        # No null values leaked into sparse scores
        for model in models_data["models"]:
            self.assertTrue(all(value is not None for value in model["scores"].values()))

        # Every bucket file exists and covers every model
        seen_slugs: set[str] = set()
        for bucket_id, rel_url in manifest["files"]["buckets"].items():
            bucket_file = docs_data / rel_url.split("?", 1)[0]
            self.assertTrue(bucket_file.exists(), bucket_id)
            bucket_payload = json.loads(bucket_file.read_text(encoding="utf-8"))
            seen_slugs.update(bucket_payload["models"].keys())
        self.assertEqual(seen_slugs, {m["slug"] for m in models_data["models"]})

    def test_modular_css_partials_match_bundled_styles(self):
        root = Path(__file__).resolve().parents[1]
        partials = sorted((root / "frontend" / "css").glob("*.css"))
        self.assertGreaterEqual(len(partials), 8)
        bundled = "".join(p.read_text(encoding="utf-8") for p in partials)
        self.assertEqual((root / "docs" / "styles.css").read_text(encoding="utf-8"), bundled)

    def test_modular_js_files_preserve_key_invariants(self):
        js_dir = Path(__file__).resolve().parents[1] / "docs" / "js"
        self.assertFalse((js_dir.parent / "app.js").exists())
        self.assertFalse((js_dir.parent / "app-utils.js").exists())

        radar_js = (js_dir / "radar.js").read_text(encoding="utf-8")
        self.assertEqual(
            re.findall(r'id: "([^"]+)"', radar_js.split("export function radarAxes()", 1)[1].split("export function renderRadarBasisNotes()", 1)[0]),
            [
                "coding",
                "agentic-tool-work",
                "hard-reasoning",
                "knowledge-science",
                "instruction-context",
                "visual-understanding",
            ],
        )
        self.assertIn('metricKey: "MMMU-Pro"', radar_js)
        self.assertIn("values.some((value) => !Number.isFinite(value))", radar_js)

        utils_js = (js_dir / "utils.js").read_text(encoding="utf-8")
        self.assertIn('return text.includes(".") ? text.replace(/\\.?0+$/, "") : text;', utils_js)

        pricing_js = (js_dir / "pricing.js").read_text(encoding="utf-8")
        self.assertNotIn("observedModelOffer", pricing_js)
        self.assertNotIn("inheritVariantGroupPricing", pricing_js)

    def test_table_omits_raw_aa_columns_and_shows_operational_columns(self):
        html = (Path(__file__).resolve().parents[1] / "docs" / "full-rank.html").read_text(encoding="utf-8")
        self.assertIn('id="sourceHeader"', html)
        self.assertIn('id="speedHeader"', html)
        self.assertIn('id="contextHeader"', html)
        self.assertIn('id="priceHeader"', html)
        self.assertNotIn('id="indexCostHeader"', html)
        self.assertNotIn("<th>AA Intelligence</th>", html)
        self.assertNotIn("<th>AA Coding</th>", html)
        self.assertNotIn("<th>AA Agentic</th>", html)

    def test_unpublished_minimax_quota_never_enters_comparable_price_logic(self):
        root = Path(__file__).resolve().parents[1]
        catalogue = load_provider_pricing(root / "data" / "pricing" / "provider_pricing.json")
        weights = catalogue["workloadScenario"]["weights"]
        comparable = []
        for offer in catalogue["offers"]:
            if offer.get("comparable") is False or "minimax-m3" not in offer.get("modelSlugs", []):
                continue
            included = offer.get("effectiveUsdPerMillionIncludedTokens")
            explicit_mix = offer.get("effectiveUsdPerMillionTokens")
            if included is not None:
                comparable.append((float(included), "included", offer["providerId"], offer["id"]))
                continue
            if explicit_mix is not None:
                comparable.append((float(explicit_mix), "mix", offer["providerId"], offer["id"]))
                continue
            input_rate = offer.get("inputPerMillionTokensUsd")
            output_rate = offer.get("outputPerMillionTokensUsd")
            if input_rate is None or output_rate is None:
                continue
            cache_rate = offer.get("cacheReadPerMillionTokensUsd")
            if cache_rate is None:
                cache_rate = input_rate
            mixed = (
                float(input_rate) * weights["input"]
                + float(cache_rate) * weights["cacheRead"]
                + float(output_rate) * weights["output"]
            )
            comparable.append((mixed, "mix", offer["providerId"], offer["id"]))

        minimax = [
            offer
            for offer in catalogue["offers"]
            if offer["providerId"] == "minimax" and "minimax-m3" in offer["modelSlugs"]
        ]
        self.assertEqual(len(minimax), 3)
        self.assertTrue(all(not offer["comparable"] for offer in minimax))
        self.assertTrue(comparable)
        cheapest = min(comparable)
        self.assertNotEqual(cheapest[2], "minimax")
        self.assertGreater(cheapest[0], 0)

    def test_model_icons_use_local_assets(self):
        data = (Path(__file__).resolve().parents[1] / "docs" / "data" / "models.json").read_text(encoding="utf-8")
        self.assertIn('"src":"assets/logos/', data)
        self.assertNotIn('"src":"https://artificialanalysis.ai/img/logos/', data)


if __name__ == "__main__":
    unittest.main()
