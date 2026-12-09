import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Minimal browser globals needed by pure helpers during Node ES module testing
globalThis.location = { search: '', pathname: '/index.html', hash: '' };
globalThis.history = { replaceState() {} };

import { state, els, registerAppHooks } from '../docs/js/state.js';
import {
  bucketForSlug,
  rehydrateIndexPayload,
  rehydrateSlimProfile,
} from '../docs/js/data-loader.js';
import {
  radarAxes,
  radarAxisValue,
  radarHasData,
  radarLinePath,
  radarPolygonPoints,
  radarAxisAverage,
  radarAxisRank,
  radarVisionOptions,
  modelVisionResults,
  renderVisionAvailability,
  radarVisionComparisonGroup,
  radarVisionCohortValues,
} from '../docs/js/radar.js';
import { handleCustomAction, customWeightsForPreset } from '../docs/js/scoring.js';
import { cheapestPricingOffer, invalidatePricingIndexes } from '../docs/js/pricing.js';
import { benchmarkMatchesSearch, benchmarkRankingRows } from '../docs/js/pages/benchmark.js';
import { benchmarkProfileRows } from '../docs/js/pages/model.js';
import { benchmarkHref } from '../docs/js/utils.js';

function resetState() {
  state.data = { models: [], metrics: [], presets: { custom: {} }, providerPricing: { offers: [] } };
  state.dedupe = true;
  state.language = 'zh-CN';
  state.customToolMode = 'board-score';
  state.customWeightPresetId = 'benchmark-lab';
  state.customWeights = {};
  state.customMetricGroupsCache = null;
  invalidatePricingIndexes();
  registerAppHooks({
    render: () => {},
    renderResults: () => {},
    renderWeights: () => {},
    renderStaticControls: () => {},
    invalidatePricing: invalidatePricingIndexes,
  });
}

test('vision uses the observed AA score and preserves zero and missing values', () => {
  resetState();
  const axis = radarAxes().at(-1);
  assert.equal(axis.id, 'visual-understanding');
  assert.equal(radarAxisValue({ scores: { 'MMMU-Pro': 82.4 } }, axis), 82.4);
  assert.equal(radarAxisValue({ scores: { 'MMMU-Pro': 0 } }, axis), 0);
  for (const value of [undefined, null, '', NaN]) {
    assert.equal(radarAxisValue({ scores: { 'MMMU-Pro': value } }, axis), null);
  }
  assert.equal(
    radarAxisValue(
      { scores: { 'benchmark:mmmu-pro': 90 }, rankingProfile: { extensionCoverageScore: 100 } },
      axis,
    ),
    null,
  );
});

test('detail benchmarks follow AIndex policy, not Custom template weights', () => {
  resetState();
  state.data.metrics = [
    { key: 'GDP.pdf', label: 'GDP.pdf', aindexRole: 'core' },
    { key: 'Terminal-Bench v4.0', label: 'Terminal-Bench v4.0', aindexRole: 'core' },
    { key: 'extension', label: 'Extension', aindexRole: 'extension' },
    { key: 'benchmark:terminal-bench-4', label: 'Terminal-Bench 4.0', aindexRole: 'custom-only', source: 'benchmark' },
    { key: 'legacy', label: 'Legacy', aindexRole: 'excluded' },
  ];
  state.data.presets = { custom: { weights: { legacy: 100, 'GDP.pdf': 0 } } };
  const model = {
    scores: {
      'GDP.pdf': 19.2,
      'Terminal-Bench v4.0': 34.8485,
      extension: 0,
      'benchmark:terminal-bench-4': 34.9,
      legacy: 90,
    },
    externalBenchmarks: [{ metricKey: 'benchmark:terminal-bench-4', sourceLabel: 'Xiaomi' }],
  };
  const scoring = benchmarkProfileRows(model);
  assert.deepEqual(Array.from(scoring, (r) => r.key), ['GDP.pdf', 'Terminal-Bench v4.0', 'extension']);
  assert.equal(scoring[0].sourceLabel, 'Artificial Analysis');
  const other = benchmarkProfileRows(model, { reference: false });
  assert.equal(other.find((r) => r.key === 'benchmark:terminal-bench-4').sourceLabel, 'Xiaomi');
  model.scores['Terminal-Bench v4.0'] = null;
  assert.ok(!benchmarkProfileRows(model).some((r) => r.key === 'Terminal-Bench v4.0'));
  assert.equal(model.scores['benchmark:terminal-bench-4'], 34.9);
});

test('missing vision retains other axes without drawing a fabricated zero or closed area', () => {
  resetState();
  const model = { rankingProfile: { boards: { coding: { score: 50 } } } };
  assert.equal(radarHasData(model), true);
  assert.equal(radarHasData({}), false);
  const values = [50, 60, 70, 80, 90, null];
  const center = { x: 100, y: 100 };
  assert.equal(radarPolygonPoints(values, center, 80), '');
  assert.equal((radarLinePath(values, center, 80).match(/M/g) || []).length, 4);
  assert.equal((radarLinePath([0, 60, 70, 80, 90, 95], center, 80).match(/M/g) || []).length, 6);
});

test('each axis average uses its own observed population and excludes unranked models', () => {
  resetState();
  state.data.models = [
    { rankingProfile: { boards: { coding: { score: 40 } } }, scores: { 'MMMU-Pro': 80 } },
    { rankingProfile: { boards: { coding: { score: 60 } } }, scores: {} },
    { rankingProfile: { boards: { coding: { score: 80 } } }, scores: { 'MMMU-Pro': 0 } },
    { scores: { 'MMMU-Pro': 100 } },
  ];
  const axes = radarAxes();
  assert.equal(radarAxisAverage(axes[0]), 60);
  assert.equal(radarAxisAverage(axes.at(-1)), 40);
});

test('search normalizes case, spaces and full-width text and searches across fields', () => {
  assert.equal(benchmarkMatchesSearch('  ＧＰＴ OpenAI ', ['GPT-6', 'OpenAI']), true);
  assert.equal(benchmarkMatchesSearch('视觉', ['视觉理解', 'MMMU-Pro']), true);
  assert.equal(benchmarkMatchesSearch('', ['anything']), true);
  assert.equal(benchmarkMatchesSearch('Gemini', ['GPT-6', 'OpenAI']), false);
});

test('model filtering keeps competition ranks, ties and measured zero scores', () => {
  resetState();
  state.data.models = [
    { model: 'Alpha', scores: { test: 90 } },
    { model: 'Beta', scores: { test: 80 } },
    { model: 'Beta tied', scores: { test: 80 } },
    { model: 'Beta zero', scores: { test: 0 } },
    { model: 'Missing', scores: {} },
  ];
  const rows = benchmarkRankingRows({ key: 'test' });
  const filtered = rows.filter((row) => benchmarkMatchesSearch('beta', [row.model.model]));
  assert.deepEqual(Array.from(filtered, (row) => row.rank), [2, 2, 4]);
  assert.equal(filtered.at(-1).value, 0);
});

test('benchmark navigation retains both searches with correctly encoded URLs', () => {
  globalThis.location = { search: '?id=old&benchmarkSearch=MMMU&modelSearch=Claude+%26+GPT', pathname: '/benchmark.html', hash: '' };
  const result = new URL(benchmarkHref('benchmark:mmmu-pro'), 'https://example.org');
  assert.equal(result.searchParams.get('id'), 'benchmark:mmmu-pro');
  assert.equal(result.searchParams.get('benchmarkSearch'), 'MMMU');
  assert.equal(result.searchParams.get('modelSearch'), 'Claude & GPT');
  globalThis.location = { search: '', pathname: '/index.html', hash: '' };
});

test('visual selection keeps one benchmark and does not substitute another test or tier', () => {
  resetState();
  const official = { benchmarkId: 'mmmu', label: 'MMMU', value: 72, exactConfiguration: true };
  const model = {
    scores: {},
    visionBenchmarks: [official, { benchmarkId: 'charxiv-no-tools', value: 85, exactConfiguration: false }],
  };
  const axis = { visionBenchmark: 'mmmu' };
  assert.equal(radarAxisValue(model, axis), 72);
  assert.equal(radarAxisValue(model, { visionBenchmark: 'mmmu-pro' }), null);
  assert.equal(radarAxisValue(model, { visionBenchmark: 'charxiv-no-tools' }), null);
  assert.equal(radarAxisAverage(axis), null);
  assert.equal(radarAxisRank(axis, model), null);
  assert.equal(radarVisionOptions([model])[0].id, 'mmmu');
  assert.ok(!radarVisionOptions([model]).some((option) => option.id === 'charxiv-no-tools'));
});

test('comparison selects the test with the most matching configurations and prefers AA on ties', () => {
  resetState();
  const official = { benchmarkId: 'mmmu', label: 'MMMU', value: 70, exactConfiguration: true };
  const a = { scores: { 'MMMU-Pro': 80 }, visionBenchmarks: [official] };
  const b = { scores: {}, visionBenchmarks: [official] };
  assert.equal(radarVisionOptions([a])[0].id, 'aa');
  assert.equal(radarVisionOptions([a, b])[0].id, 'mmmu');
});

test('restore keeps the benchmark preset and leaves other mode weights intact', () => {
  resetState();
  els.weightsGrid = { querySelector: () => ({ focus() {} }) };
  state.data = {
    metrics: [
      { key: 'vision', label: 'Vision' },
      { key: 'reasoning', label: 'Reasoning' },
    ],
    presets: { custom: { weights: { vision: 20, reasoning: 80 } } },
    models: [],
  };
  state.customToolMode = 'benchmark-lab';
  state.customWeightPresetId = 'manual';
  state.customWeights = { vision: 0, reasoning: 0 };
  state.customMethodWeights = { rasch: 15 };
  state.customBoardWeights = { coding: 35 };

  handleCustomAction('restore');
  assert.equal(state.customWeightPresetId, 'benchmark-lab');
  assert.deepEqual(state.customWeights, customWeightsForPreset('benchmark-lab'));
  assert.equal(state.customMethodWeights.rasch, 15);
  assert.equal(state.customBoardWeights.coding, 35);

  handleCustomAction('clear');
  assert.equal(state.customWeightPresetId, 'manual');
  assert.deepEqual(state.customWeights, { vision: 0, reasoning: 0 });
});

test('missing selected vision exposes tested alternatives without mixing comparison scores', () => {
  resetState();
  const fable = {
    model: 'Fable',
    scores: {},
    visionBenchmarks: [
      { benchmarkId: 'chartography-no-tools', label: 'Chartography', value: 42.6, exactConfiguration: true },
    ],
  };
  const opus = { model: 'Opus', scores: { 'MMMU-Pro': 84.7 } };
  const html = renderVisionAvailability([fable, opus], 'aa');
  assert.match(html, /Fable/);
  assert.match(html, /data-vision-select="chartography-no-tools"/);
  assert.doesNotMatch(html, /<strong>Opus/);
  assert.equal(modelVisionResults(fable)[0].value, 42.6);
  assert.equal(radarAxisValue(fable, radarAxes().at(-1)), null);
  assert.equal(renderVisionAvailability([fable], 'chartography-no-tools'), '');
});

test('reference-only vision explains the missing configuration without a score switch', () => {
  resetState();
  const model = {
    model: 'Fable low',
    scores: {},
    visionBenchmarks: [
      { benchmarkId: 'chartography-no-tools', label: 'Chartography', value: 42.6, exactConfiguration: false },
    ],
  };
  assert.equal(modelVisionResults(model).length, 0);
  const html = renderVisionAvailability([model], 'aa');
  assert.match(html, /仅有其他档位或版本的参考成绩/);
  assert.doesNotMatch(html, /data-vision-select/);
});

test('Fable detail radar closes both model and same-protocol mean on sharded index.json', () => {
  resetState();
  const indexRaw = JSON.parse(fs.readFileSync(path.join(rootDir, 'docs/data/index.json'), 'utf8'));
  state.data = rehydrateIndexPayload(indexRaw);
  state.dedupe = true;
  for (const [slug, score] of [['claude-fable-5', 36.6], ['claude-fable-5-1', 42.6]]) {
    const model = state.data.models.find((row) => row.slug === slug);
    const option = radarVisionOptions([model])[0];
    assert.equal(option.id, 'chartography-no-tools');
    const axes = radarAxes();
    axes[5] = {
      visionBenchmark: option.id,
      visionComparisonGroup: radarVisionComparisonGroup([model], option.id),
    };
    assert.equal(radarAxisValue(model, axes[5]), score);
    assert.equal(radarVisionCohortValues(axes[5]).length, 4);
    assert.ok(Math.abs(radarAxisAverage(axes[5]) - 31.2) < 1e-10);
    assert.equal(radarAxisRank(axes[5], model), null);
    assert.ok(radarPolygonPoints(axes.map((axis) => radarAxisValue(model, axis)), { x: 100, y: 100 }, 80));
    assert.ok(radarPolygonPoints(axes.map((axis) => radarAxisAverage(axis)), { x: 100, y: 100 }, 80));
    assert.ok(
      Math.abs(
        radarAxisAverage({
          visionBenchmark: 'chartography-tools',
          visionComparisonGroup: radarVisionComparisonGroup([model], 'chartography-tools'),
        }) - 81.3,
      ) < 1e-10,
    );
  }
  for (const slug of ['gpt-6-astra', 'claude-opus-5']) {
    const model = state.data.models.find((row) => row.slug === slug);
    assert.ok(model, slug);
    assert.equal(radarVisionOptions([model])[0].id, 'aa');
    assert.equal(radarAxisValue(model, radarAxes()[5]), model.scores['MMMU-Pro']);
  }
});

test('official means exclude reference tiers, unrelated protocols and singleton cohorts', () => {
  resetState();
  const row = { benchmarkId: 'mmmu', exactConfiguration: true, comparisonGroup: 'same-protocol', value: 40 };
  const a = { slug: 'a', visionBenchmarks: [row] };
  const b = { slug: 'b', visionBenchmarks: [{ ...row, value: 60 }] };
  const reference = { slug: 'reference', visionBenchmarks: [{ ...row, exactConfiguration: false, value: 99 }] };
  const other = { slug: 'other', visionBenchmarks: [{ ...row, comparisonGroup: 'different', value: 100 }] };
  const axis = { visionBenchmark: 'mmmu', visionComparisonGroup: 'same-protocol' };
  state.data = { models: [a, b, reference, other, a] };
  assert.equal(radarAxisAverage(axis), 50);
  assert.equal(radarVisionComparisonGroup([a, other], 'mmmu'), null);
  state.data = { models: [a, reference, other] };
  assert.equal(radarAxisAverage(axis), null);
});

test('sharded bucketForSlug matches Python manifest buckets and index cheapestOffer hydrates pricing without pricing.json', () => {
  resetState();
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'docs/data/manifest.json'), 'utf8'));
  const indexRaw = JSON.parse(fs.readFileSync(path.join(rootDir, 'docs/data/index.json'), 'utf8'));
  state.data = rehydrateIndexPayload(indexRaw);

  const sample = state.data.models.find((m) => m.slug === 'gpt-6-astra');
  assert.ok(sample);
  assert.equal(bucketForSlug(sample.slug, manifest.bucketCount), sample.bucket);
  assert.ok(manifest.files.buckets[sample.bucket]);

  // Verify rehydrateSlimProfile restores board pool sizes and weights from leaderboard
  assert.equal(sample.rankingProfile.boards.coding.weight, 24);
  assert.equal(sample.rankingProfile.boards.coding.coreItemPoolSize, 2);
  assert.equal(sample.rankingProfile.boards['hard-reasoning'].weight, 25);
  assert.equal(sample.rankingProfile.boards['knowledge-science'].weight, 17);
  assert.equal(sample.rankingProfile.boards['instruction-context'].weight, 10);
  assert.ok(Number.isFinite(sample.rankingProfile.scoreSe) && sample.rankingProfile.scoreSe > 0);
  assert.ok(['Full Active', 'Partial Active', 'Historical Bridge'].includes(sample.rankingProfile.evidenceTier));

  // Verify Home price leaderboards work from precomputed cheapestOffer without loading 3.2MB pricing.json
  const pricedModel = state.data.models.find((m) => m.cheapestOffer);
  assert.ok(pricedModel);
  const cheapest = cheapestPricingOffer(pricedModel);
  assert.ok(cheapest);
  assert.equal(cheapest.effectivePrice, pricedModel.cheapestOffer.effectivePrice);
  assert.equal(cheapest.comparable, true);
});
