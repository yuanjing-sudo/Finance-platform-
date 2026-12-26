import assert from "node:assert/strict";
import {
  analyzeFactorStructure,
  runBlockRobustness,
  optimizeRiskParity,
  calculateAdvancedRisk,
  calculatePortfolioStress,
  calculateCrossAssetDependence,
  validateModelManifest,
} from "../server/quant/quantitativeExpansion.ts";

const n = 180;
const times = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString());
const market = Array.from({ length: n }, (_, i) => 0.0003 + Math.sin(i * 0.17) * 0.008 + Math.cos(i * 0.037) * 0.002);
const quality = Array.from({ length: n }, (_, i) => market[i] * 0.2 + Math.sin(i * 0.071) * 0.004);
const momentum = Array.from({ length: n }, (_, i) => Math.cos(i * 0.113) * 0.005 + market[i] * 0.1);
const target = Array.from({ length: n }, (_, i) => 0.35 * market[i] + 0.2 * quality[i] + Math.sin(i * 0.41) * 0.0015);
const factorRows = times.map((time, i) => ({ time, featureAvailableAt:time, labelAvailableAt:new Date(Date.parse(time)+20*86400000).toISOString(), target: target[i], factors: { market: market[i], quality: quality[i], momentum: momentum[i] } }));

// Factor validation must use multiple expanding, strictly chronological folds and
// expose conditional factor contribution rather than one lucky holdout score.
const factor = analyzeFactorStructure(factorRows, ["market", "quality", "momentum"], { trainFraction: 0.6, ridge: 0.001 });
assert.ok(factor.foldCount >= 2);
assert.equal(factor.folds.length, factor.foldCount);
assert.ok(factor.folds.every((x: any) => x.trainingObservations < n && x.testObservations > 0));
assert.equal(factor.factorIncrementalOosR2.length, 3);
assert.ok(Number.isFinite(factor.incrementalOutOfSampleR2!));
assert.ok(factor.vif.every((x: any) => x.vif >= 1));

// Turnover-aware costs must be lower than a frictionless run, and the seeded
// moving-block bootstrap must return reproducible path-risk statistics.
const returnRows = times.map((time, i) => ({ time, value: market[i] }));
const frictionless = runBlockRobustness(returnRows, { costBps: 0, slippageBps: 0, blockLength: 5, replicates: 400, seed: 17, annualization: 252 });
const netOfCosts = runBlockRobustness(returnRows, { costBps: 3, slippageBps: 2, turnover: Array(n).fill(1), blockLength: 5, replicates: 400, seed: 17, annualization: 252 });
assert.ok(netOfCosts.netTotalReturnPct < frictionless.netTotalReturnPct);
assert.equal(netOfCosts.bootstrapSharpe95PctInterval.length, 2);
assert.ok(netOfCosts.bootstrapMaximumDrawdown95Pct >= 0);
const repeat = runBlockRobustness(returnRows, { costBps: 3, slippageBps: 2, turnover: Array(n).fill(1), blockLength: 5, replicates: 400, seed: 17, annualization: 252 });
assert.equal(repeat.bootstrapMedianTotalReturnPct, netOfCosts.bootstrapMedianTotalReturnPct);

// ERC output must report convergence and concentration diagnostics, and reject
// zero-variance assets for which equal-risk contribution is undefined.
const bond = Array.from({ length: n }, (_, i) => market[i] * 0.25 + Math.sin(i * 0.09) * 0.003);
const erc = optimizeRiskParity([
  { symbol: "EQ", assetClass: "equity", returns: market },
  { symbol: "FI", assetClass: "fixed_income", returns: bond },
], { periodsPerYear: 252, maxWeight: 0.8, shrinkage: 0.2, iterations: 4000 });
assert.ok(Math.abs(erc.weights.reduce((s: number, x: any) => s + x.weight, 0) - 1) < 1e-8);
assert.ok(erc.maxAbsoluteRiskShareError >= 0);
assert.equal(erc.converged, erc.maxAbsoluteRiskShareError < 1e-6);
assert.ok(erc.concentration.effectiveNumberOfPositions >= 1);
assert.throws(() => optimizeRiskParity([
  { symbol: "EQ", assetClass: "equity", returns: market },
  { symbol: "CASH", assetClass: "cash", returns: Array(n).fill(0) },
], { periodsPerYear: 252, maxWeight: 0.8, shrinkage: 0.2 }));

// Tail diagnostics distinguish historical VaR/ES from drawdown-path statistics.
const risk = calculateAdvancedRisk(market, 252, 0.975);
assert.ok(risk.historicalExpectedShortfallPct >= risk.historicalVaRPct);
assert.ok(risk.maximumDrawdownPct >= 0);
assert.ok(risk.ulcerIndexPct >= 0);
assert.equal(risk.worstObservationsPct.length, 5);
assert.ok(risk.maximumUnderwaterPeriods >= 0);

// Stress reports empirical tails and rejects unknown shock keys only by flagging
// them explicitly, never silently pretending those shocks mapped to portfolio assets.
const stress = calculatePortfolioStress([
  { symbol: "EQ", weight: 0.6, returns: market },
  { symbol: "FI", weight: 0.4, returns: bond },
], [{ name: "rates-and-growth", shocks: { EQ: -0.2, FI: -0.08, TYPO: -0.5 } }], 252);
assert.ok(Number.isFinite(stress.historical95ExpectedShortfallPct));
assert.deepEqual(stress.scenarios[0].unknownShockSymbols, ["TYPO"]);
assert.ok(stress.concentration.effectiveNumberOfPositions !== null && stress.concentration.effectiveNumberOfPositions >= 1);

// Multi-asset diagnostics should expose both 60- and 126-observation rolling
// correlations, but must not fabricate a shortened window for short histories.
const multiRows = (values: number[]) => times.map((time, i) => ({ time, value: values[i] }));
const dependence = calculateCrossAssetDependence([
  { symbol: "EQ", assetClass: "equity", baseCurrency: "USD", returns: multiRows(market) },
  { symbol: "FI", assetClass: "fixed_income", baseCurrency: "USD", returns: multiRows(bond) },
], 252);
assert.equal(dependence.rollingCorrelations.short[0].observations, 60);
assert.equal(dependence.rollingCorrelations.long[0].observations, 126);
assert.ok(Number.isFinite(dependence.rollingCorrelations.short[0].rollingCorrelation));

// An AUC at chance level is ineligible even when optional Brier/calibration
// metrics are omitted from the manifest.
const manifest = validateModelManifest({
  modelId: "demo", version: "1.0.0", featureSchema: "v1", targetDefinition: "target-v1",
  trainingStart: "2024-01-01T00:00:00.000Z", trainingEnd: "2024-06-01T00:00:00.000Z",
  createdAt: "2024-09-01T00:00:00.000Z", dataFingerprint: "sha256:0123456789abcdef",
  codeRevision: "abcdef1234567", metrics: { auc: 0.5 }, foldMetrics: [{evaluationWindowStart:"2024-06-02T00:00:00.000Z",evaluationWindowEnd:"2024-06-30T00:00:00.000Z",sampleCount:40,auc:0.55},{evaluationWindowStart:"2024-07-01T00:00:00.000Z",evaluationWindowEnd:"2024-07-31T00:00:00.000Z",sampleCount:40,auc:0.56},{evaluationWindowStart:"2024-08-01T00:00:00.000Z",evaluationWindowEnd:"2024-08-31T00:00:00.000Z",sampleCount:40,auc:0.54}], validationFolds: 3,
});
assert.equal(manifest.eligible, false);
assert.ok(manifest.errors.some((x: string) => x.includes("AUC")));

console.log("✓ Institutional quantitative diagnostics tests passed.");
