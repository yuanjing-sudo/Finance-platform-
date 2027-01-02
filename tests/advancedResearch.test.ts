import assert from 'node:assert/strict';
import {
  buildMarketIntelligenceGraph,
  evaluateModelGovernance,
  runAlphaDiscoveryLab,
  runSystemicRiskObservatory,
} from '../server/engines/advancedResearchEngine.ts';
import type { ResearchDataset } from '../server/engines/researchPlatformEngine.ts';

const dates = Array.from({ length: 190 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10));
const symbols = ['AAA', 'BBB', 'CCC', 'SPY', 'BTC'];
const assets: ResearchDataset['assets'] = symbols.map((symbol, j) => ({
  symbol,
  assetClass: symbol === 'SPY' ? 'etf' : symbol === 'BTC' ? 'crypto' : 'equity',
  currency: 'USD',
  corporateActionAdjusted: true,
  points: dates.map((date, i) => ({
    date,
    close: 100 * Math.exp((j + 1) * 0.00012 * i + Math.sin(i * (0.07 + j * 0.009)) * (0.012 + j * 0.002)),
    volume: 100000 + (j + 1) * i * 13 + Math.cos(i * (0.13 + j * 0.017)) * 1000 * (1 + j * 0.1),
    availableAt: date,
  })),
}));
const dataset: ResearchDataset = {
  datasetId: 'advanced-research-fixture-01',
  source: 'deterministic-test-fixture',
  asOf: dates.at(-1)!,
  universeAsOf: dates.at(-1)!,
  includeDelisted: true,
  benchmark: 'SPY',
  assets,
};

const graph = buildMarketIntelligenceGraph(dataset, [
  { symbol: 'AAA', name: 'Alpha Systems', sector: 'Technology', themes: ['AI infrastructure'] },
  { symbol: 'BBB', name: 'Beta Networks', sector: 'Technology', themes: ['AI infrastructure'] },
  { symbol: 'CCC', name: 'Gamma Energy', sector: 'Energy' },
  { symbol: 'PRIVATE', name: 'Private Component Supplier', sector: 'Industrials' },
  { symbol: 'MACRO:RATES', kind: 'macro_factor', name: 'Interest-rate regime' },
], [{ from: 'AAA', to: 'PRIVATE', type: 'supplier', source: 'fixture relationship record', observedAt: dates.at(-2)! }, { from: 'AAA', to: 'MACRO:RATES', type: 'macro_factor', source: 'fixture macro exposure record', observedAt: dates.at(-2)! }]);
assert.ok(graph.nodes.length > dataset.assets.length, 'Graph should create metadata nodes.');
assert.ok(graph.edges.some((edge) => edge.type === 'supplier' && edge.evidence === 'user-supplied'));
assert.ok(graph.nodes.some((node) => node.id === 'PRIVATE' && node.kind === 'company'), 'Private counterparties can exist without a price series');
assert.ok(graph.nodes.some((node) => node.id === 'MACRO:RATES' && node.kind === 'macro_factor'));
assert.ok(graph.edges.some((edge) => edge.type === 'macro_factor'));
assert.ok(graph.edges.every((edge) => edge.evidence !== 'user-supplied' || Boolean(edge.source && edge.observedAt)));
assert.throws(() => buildMarketIntelligenceGraph(dataset, [], [{ from: 'AAA', to: 'MISSING', type: 'supplier', source: 'x', observedAt: dates.at(-1)! }]), /unknown/i);
assert.throws(() => buildMarketIntelligenceGraph(dataset, [{ symbol: 'PRIVATE' }], [{ from: 'AAA', to: 'PRIVATE', type: 'supplier', source: 'x', observedAt: '2027-01-01' }]), /no later than/i);

const alpha = runAlphaDiscoveryLab(dataset);
assert.equal(alpha.candidates.length, 4);
assert.ok(alpha.candidates.every((candidate) => candidate.icObservations > 0));
assert.ok(alpha.candidates.every((candidate) => candidate.dsrProbability >= 0 && candidate.dsrProbability <= 1));
assert.ok(alpha.candidates.every((candidate) => candidate.fdrQValue >= 0 && candidate.fdrQValue <= 1));
assert.ok(alpha.candidates.every((candidate) => candidate.realityCheckPValue > 0));
assert.equal(new Set(alpha.candidates.map((candidate) => candidate.realityCheckPValue)).size, 1, 'White Reality Check is a family-wise test and should share one p-value across candidates');
assert.ok(['CANDIDATE_FOR_INDEPENDENT_HOLDOUT', 'NO_ALPHA_PROMOTION'].includes(alpha.researchGate));

const risk = runSystemicRiskObservatory(dataset);
assert.equal(risk.correlationMatrix.length, assets.length);
assert.ok(risk.portfolioTailRisk.historicalVaR99DailyPct >= risk.portfolioTailRisk.historicalVaR95DailyPct);
assert.equal(risk.scenarios.length, 5);
assert.ok(risk.contagionNetwork.every((item) => Number.isFinite(item.systemicImportance)));

const baseModel = {
  version: '1.0.0',
  datasetId: dataset.datasetId,
  codeHash: 'a'.repeat(40),
  featureSchemaHash: 'b'.repeat(40),
  randomSeed: 17,
  oosSamples: 180,
  oosSharpe: 1.2,
  maxDrawdownPct: 18,
  dsrProbability: 0.98,
  psiMax: 0.08,
  calibrationError: 0.04,
  pointInTimeValidated: true,
  independentHoldout: true,
};
const governance = evaluateModelGovernance([
  { ...baseModel, modelId: 'catboost-v1', family: 'catboost', residualCorrelation: { 'lightgbm-v1': 0.95 } },
  { ...baseModel, modelId: 'lightgbm-v1', family: 'lightgbm', oosSharpe: 1.05, residualCorrelation: { 'catboost-v1': 0.95 } },
  { ...baseModel, modelId: 'xgboost-v1', family: 'xgboost', oosSharpe: 0.95 },
]);
assert.equal(governance.evaluations.filter((model) => model.eligibleForPaper).length, 3);
assert.ok(governance.ensemble.weights.every((model) => model.weightPct <= 35));
assert.ok(governance.evaluations.find((model) => model.modelId === 'catboost-v1')!.diversityAdjustedScore < governance.evaluations.find((model) => model.modelId === 'xgboost-v1')!.diversityAdjustedScore, 'Highly correlated models receive a diversity discount');
assert.ok(Math.abs(governance.ensemble.weights.reduce((sum, model) => sum + model.weightPct, 0) - 100) < 0.1);
const blocked = evaluateModelGovernance([{ ...baseModel, modelId: 'leaky-v1', family: 'xgboost', pointInTimeValidated: false, independentHoldout: false, oosSamples: 20 }]);
assert.equal(blocked.evaluations[0].eligibleForPaper, false);
assert.equal(blocked.ensemble.weights.length, 0);
const singleEligible = evaluateModelGovernance([{ ...baseModel, modelId: 'single-v1', family: 'linear' }]);
assert.equal(singleEligible.ensemble.allocatedWeightPct, 35);
assert.equal(singleEligible.ensemble.unallocatedWeightPct, 65, 'Unused ensemble weight must remain explicit when the per-model cap binds');
const twoEligible = evaluateModelGovernance([
  { ...baseModel, modelId: 'pair-a', family: 'linear' },
  { ...baseModel, modelId: 'pair-b', family: 'random_forest' },
]);
assert.equal(twoEligible.ensemble.allocatedWeightPct, 70);
assert.equal(twoEligible.ensemble.unallocatedWeightPct, 30);
assert.throws(() => evaluateModelGovernance([{ ...baseModel, modelId: 'dup', family: 'linear' }, { ...baseModel, modelId: 'dup', family: 'neural' }]), /Duplicate/);

console.log('Advanced research engine tests passed.');


assert.throws(() => buildMarketIntelligenceGraph(dataset, [{ symbol: 'PRIVATE' }, { symbol: 'private' }]), /unique after normalization/);
assert.throws(() => buildMarketIntelligenceGraph(dataset, [{ symbol: 'PRIVATE' }], [
  { from: 'AAA', to: 'PRIVATE', type: 'supplier', source: 'invalid date fixture', observedAt: '2025-02-31' },
]), /valid observedAt date/);

const validGraph = buildMarketIntelligenceGraph(dataset, [{ symbol: 'PRIVATE' }], [
  { from: 'AAA', to: 'PRIVATE', type: 'supplier', source: 'verified filing', observedAt: '2025-02-28' },
]);
assert.ok(validGraph.edges.some(edge => edge.from === 'AAA' && edge.to === 'PRIVATE'));
assert.throws(() => buildMarketIntelligenceGraph(dataset, [{ symbol: 'PRIVATE' }], [
  { from: 'AAA', to: 'PRIVATE', type: 'supplier', source: 'future fixture', observedAt: '2025-03-02' },
]), /no later than the dataset as-of date/);
