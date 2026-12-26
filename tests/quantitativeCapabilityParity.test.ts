import assert from "node:assert/strict";
import {
  analyzeFactorIndependence,
  analyzeFactorStructure,
  calculateAdvancedRisk,
  calculateCrossAssetDependence,
  calculateFeatureDrift,
  calculatePortfolioStress,
  optimizeRiskParity,
  runBlockRobustness,
  validateModelManifest,
  validateMonitoringSnapshot,
} from "../server/quant/quantitativeExpansion.ts";

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const sampleVariance = (values: number[]) => {
  const center = mean(values);
  return values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1);
};
const covariance = (left: number[], right: number[]) => {
  const leftMean = mean(left), rightMean = mean(right);
  return left.reduce((sum, value, index) => sum + (value - leftMean) * (right[index] - rightMean), 0) / (left.length - 1);
};
const close = (actual: number, expected: number, tolerance = 1e-8) => {
  assert.ok(Number.isFinite(actual), `Expected a finite value; received ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `Expected ${expected}; received ${actual}`);
};
const quantile = (values: number[], probability: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position), upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
};

// 1. Independent return sources: verify the chronological OOS regression,
// baseline comparison, factor correlation and two-factor VIF independently.
{
  const count = 120;
  const x = Array.from({ length: count }, (_, i) => Math.sin(i * 0.13) + Math.cos(i * 0.037) * 0.3);
  const z = Array.from({ length: count }, (_, i) => Math.cos(i * 0.091) + 0.22 * x[i]);
  const target = x.map((value, i) => 0.002 + 0.0008 * value - 0.00045 * z[i] + Math.sin(i * 0.41) * 0.0003);
  const rows = x.map((value, i) => ({ time: new Date(Date.UTC(2024, 0, i + 1)).toISOString(), target: target[i], factors: { x: value, z: z[i] } }));
  const result = analyzeFactorStructure(rows, ["x", "z"], { trainFraction: 0.65, ridge: 0 });
  const split = Math.floor(count * 0.65);
  const trainX = x.slice(0, split), trainZ = z.slice(0, split), trainY = target.slice(0, split);
  const mx = mean(trainX), mz = mean(trainZ), my = mean(trainY);
  const xx = covariance(trainX, trainX), zz = covariance(trainZ, trainZ), xz = covariance(trainX, trainZ);
  const xy = covariance(trainX, trainY), zy = covariance(trainZ, trainY);
  const determinant = xx * zz - xz * xz;
  const betaX = (xy * zz - zy * xz) / determinant;
  const betaZ = (zy * xx - xy * xz) / determinant;
  const testY = target.slice(split), testX = x.slice(split), testZ = z.slice(split);
  const baselineSse = testY.reduce((sum, value) => sum + (value - my) ** 2, 0);
  const modelSse = testY.reduce((sum, value, i) => sum + (value - (my + betaX * (testX[i] - mx) + betaZ * (testZ[i] - mz))) ** 2, 0);
  const corr = covariance(x, z) / Math.sqrt(sampleVariance(x) * sampleVariance(z));
  close(result.baselineOosMSE, baselineSse / testY.length);
  close(result.factorModelOosMSE, modelSse / testY.length);
  close(result.incrementalOutOfSampleR2!, 1 - modelSse / baselineSse);
  close(result.correlationMatrix[0][1], corr);
  close(result.vif[0].vif, 1 / (1 - corr * corr));
  const overlap = analyzeFactorIndependence(rows.map(row => ({ time: row.time, factors: row.factors })), ["x", "z"]);
  close(overlap.correlationMatrix[0][1], corr);
}

// 2. Robustness: independently reproduce the seeded moving-block bootstrap,
// cost arithmetic, log-growth quantiles and event probability.
{
  const count = 96;
  const rows = Array.from({ length: count }, (_, i) => ({
    time: new Date(Date.UTC(2025, 0, i + 1)).toISOString(),
    value: Math.sin(i * 0.29) * 0.008 + Math.cos(i * 0.071) * 0.002 - 0.0001 + (i % 17 === 0 ? -0.004 : 0),
  }));
  const config = { costBps: 2, slippageBps: 1, blockLength: 4, replicates: 320, seed: 9876, annualization: 252 };
  const result = runBlockRobustness(rows, config);
  const net = rows.map(row => row.value - 2 * (config.costBps + config.slippageBps) / 10000);
  let state = config.seed >>> 0;
  const random = () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; };
  const statistics: number[] = [];
  for (let path = 0; path < config.replicates; path++) {
    const sample: number[] = [];
    while (sample.length < net.length) {
      const start = Math.floor(random() * (net.length - config.blockLength + 1));
      for (let offset = 0; offset < config.blockLength && sample.length < net.length; offset++) sample.push(net[start + offset]);
    }
    statistics.push(sample.reduce((sum, value) => sum + Math.log1p(value), 0));
  }
  statistics.sort((a, b) => a - b);
  const q = (p: number) => statistics[Math.floor((statistics.length - 1) * p)];
  const realizedLogGrowth = net.reduce((sum, value) => sum + Math.log1p(value), 0);
  close(result.netTotalReturnPct, Math.expm1(realizedLogGrowth) * 100);
  close(result.bootstrapMedianTotalReturnPct, Math.expm1(q(0.5)) * 100);
  close(result.bootstrap95PctInterval[0], Math.expm1(q(0.025)) * 100);
  close(result.bootstrap95PctInterval[1], Math.expm1(q(0.975)) * 100);
  close(result.probabilityPositiveBootstrapPct, statistics.filter(value => value > 0).length / statistics.length * 100);
  assert.equal(result.seed, config.seed);
  assert.throws(() => runBlockRobustness(rows, { ...config, blockLength: 0 }));
}

// 3. Portfolio optimisation: independently reconstruct the shrunk covariance,
// portfolio variance, Euler component-risk shares and feasibility.
{
  const count = 160;
  const a = Array.from({ length: count }, (_, i) => 0.0002 + Math.sin(i * 0.17) * 0.012 + Math.cos(i * 0.037) * 0.002);
  const b = Array.from({ length: count }, (_, i) => -0.0001 + Math.sin(i * 0.17) * 0.004 + Math.cos(i * 0.091) * 0.009);
  const assets = [{ symbol: "A", assetClass: "equity", returns: a }, { symbol: "B", assetClass: "fixed_income", returns: b }];
  const shrinkage = 0.35;
  const result = optimizeRiskParity(assets, { periodsPerYear: 252, maxWeight: 0.8, shrinkage, iterations: 5000 });
  const raw = [[covariance(a, a), covariance(a, b)], [covariance(b, a), covariance(b, b)]];
  const shrunk = raw.map((row, i) => row.map((value, j) => shrinkage * value + (i === j ? (1 - shrinkage) * raw[i][i] : 0)));
  const weights = result.weights.map(item => item.weight);
  const marginal = shrunk.map(row => row.reduce((sum, value, j) => sum + value * weights[j], 0));
  const portfolioVariance = weights.reduce((sum, weight, i) => sum + weight * marginal[i], 0);
  close(weights.reduce((sum, value) => sum + value, 0), 1);
  assert.ok(weights.every(value => value >= 0 && value <= 0.8 + 1e-8));
  close(result.annualizedVolatilityPct, Math.sqrt(portfolioVariance * 252) * 100);
  close(result.weights[0].riskContributionPct, weights[0] * marginal[0] / portfolioVariance * 100);
  close(result.weights[1].riskContributionPct, weights[1] * marginal[1] / portfolioVariance * 100);
  close(result.weights.reduce((sum, item) => sum + item.riskContributionPct, 0), 100);
  assert.equal(result.optimizerDiagnostics.converged, result.optimizerDiagnostics.convergenceResidualPct < 0.05);
  assert.ok(result.optimizerDiagnostics.weightSumError < 1e-8);
  assert.throws(() => optimizeRiskParity([{ symbol: "A", assetClass: "equity", returns: a }, { symbol: "ZERO", assetClass: "cash", returns: Array(count).fill(0) }], { periodsPerYear: 252, maxWeight: 0.8, shrinkage, iterations: 1000 }));
}

// 4. Advanced risk: empirical VaR interpolation and fractional expected shortfall.
// The 95% tail of 101 observations has mass 5.05, not six whole observations.
{
  const returns = Array.from({ length: 101 }, (_, i) => Math.sin(i * 0.37) * 0.012 + Math.cos(i * 0.091) * 0.003 + (i % 17 === 0 ? -0.025 : 0));
  const confidence = 0.95;
  const result = calculateAdvancedRisk(returns, 252, confidence);
  const tailProbability = 1 - confidence;
  const sorted = [...returns].sort((a, b) => a - b);
  const varReturn = quantile(sorted, tailProbability);
  const tailMass = tailProbability * returns.length;
  const whole = Math.floor(tailMass), fraction = tailMass - whole;
  const expectedShortfall = (sorted.slice(0, whole).reduce((sum, value) => sum + value, 0) + fraction * sorted[whole]) / tailMass;
  close(result.historicalVaRPct, -varReturn * 100);
  close(result.historicalExpectedShortfallPct, -expectedShortfall * 100);
  close(result.empiricalTailEquivalentObservations, 5.05);
  close(result.empiricalTailProbabilityPct, 5);
  assert.ok(result.historicalExpectedShortfallPct >= result.historicalVaRPct);
}

// 5. Advanced risk scenarios: independently calculate the weighted instantaneous
// shock and Euler component risk from the sample covariance matrix.
{
  const count = 100;
  const a = Array.from({ length: count }, (_, i) => Math.sin(i * 0.23) * 0.011 + (i % 19 === 0 ? -0.018 : 0));
  const b = Array.from({ length: count }, (_, i) => Math.cos(i * 0.17) * 0.006 + Math.sin(i * 0.04) * 0.002);
  const weights = [0.6, 0.4];
  const portfolio = a.map((value, i) => weights[0] * value + weights[1] * b[i]);
  const result = calculatePortfolioStress([
    { symbol: "EQ", weight: weights[0], returns: a },
    { symbol: "FI", weight: weights[1], returns: b },
  ], [{ name: "risk-off", shocks: { EQ: -0.2, FI: -0.07, UNKNOWN: -0.5 } }], 252);
  close(result.scenarios[0].portfolioReturnPct, (weights[0] * -0.2 + weights[1] * -0.07) * 100);
  assert.deepEqual(result.scenarios[0].unmappedSymbols, []);
  assert.deepEqual(result.scenarios[0].unknownShockSymbols, ["UNKNOWN"]);
  close(result.annualizedVolatilityPct, Math.sqrt(sampleVariance(portfolio)) * Math.sqrt(252) * 100);
  const covA = covariance(a, a), covB = covariance(b, b), covAB = covariance(a, b);
  const portfolioVariance = weights[0] ** 2 * covA + weights[1] ** 2 * covB + 2 * weights[0] * weights[1] * covAB;
  const componentA = weights[0] * (weights[0] * covA + weights[1] * covAB) / portfolioVariance * 100;
  close(result.componentRisk[0].componentRiskPct, componentA);
}

// 6. Model registry: exercise timestamp, fingerprint, metric and fold-count gates.
// This test deliberately reflects the currently deployed manifest contract.
{
  const manifest = {
    modelId: "factor-alpha",
    version: "1.0.0",
    featureSchema: "features-v1",
    targetDefinition: "next-20d-excess-return",
    trainingStart: "2024-01-01T00:00:00.000Z",
    trainingEnd: "2024-06-30T00:00:00.000Z",
    createdAt: "2024-07-01T00:00:00.000Z",
    dataFingerprint: "sha256:" + "a".repeat(64),
    codeRevision: "abcdef1234567",
    metrics: { auc: 0.61, brier: 0.19, calibrationError: 0.035 },
    foldMetrics: [
      { windowStart: "2024-01-01T00:00:00.000Z", windowEnd: "2024-02-28T00:00:00.000Z", auc: 0.59, brier: 0.2, calibrationError: 0.04 },
      { windowStart: "2024-03-01T00:00:00.000Z", windowEnd: "2024-04-30T00:00:00.000Z", auc: 0.61, brier: 0.19, calibrationError: 0.035 },
      { windowStart: "2024-05-01T00:00:00.000Z", windowEnd: "2024-06-30T00:00:00.000Z", auc: 0.62, brier: 0.18, calibrationError: 0.03 },
    ],
    validationFolds: 3,
    monitoringThresholds: { maxAucDrop: 0.05, maxBrierIncrease: 0.03, maxCalibrationError: 0.08, maxFeatureDriftPsi: 0.25 },
  };
  assert.equal(validateModelManifest(manifest).eligible, true);
  assert.equal(validateModelManifest({ ...manifest, trainingStart: "2024-08-01T00:00:00.000Z" }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, metrics: { auc: 0.5 } }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, validationFolds: 1 }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, monitoringThresholds: { maxAucDrop: 0 } }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, dataFingerprint: "not-a-source-hash" }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, codeRevision: "release-latest" }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, metrics: {} }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, createdAt: "2099-01-01T00:00:00.000Z" }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, foldMetrics: manifest.foldMetrics.map((fold, index) => ({ ...fold, auc: [0.4, 0.45, 0.49][index] })) }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, foldMetrics: manifest.foldMetrics.map((fold, index) => index === 1 ? { ...fold, windowStart: "2024-02-15T00:00:00.000Z" } : fold) }).eligible, false);
  assert.equal(validateModelManifest({ ...manifest, foldMetrics: manifest.foldMetrics.map(fold => ({ windowStart: fold.windowStart, windowEnd: fold.windowEnd, auc: fold.auc })) }).eligible, false);
  const lineage = { targetDefinition: manifest.targetDefinition, trainingEnd: manifest.trainingEnd, createdAt: manifest.createdAt };
  const monitoring = { labelDefinition: manifest.targetDefinition, evaluationWindowStart: "2024-07-02T00:00:00.000Z", evaluationWindowEnd: "2024-08-01T00:00:00.000Z", sampleCount: 500, auc: 0.59, sourceFingerprint: "sha256:" + "b".repeat(64) };
  const fixedNow = Date.parse("2025-01-01T00:00:00.000Z");
  assert.equal(validateMonitoringSnapshot(lineage, monitoring, fixedNow).eligible, true);
  assert.equal(validateMonitoringSnapshot(lineage, { ...monitoring, labelDefinition: "wrong-target" }, fixedNow).eligible, false);
  assert.equal(validateMonitoringSnapshot(lineage, { ...monitoring, evaluationWindowStart: "2024-06-01T00:00:00.000Z" }, fixedNow).eligible, false);
  assert.equal(validateMonitoringSnapshot(lineage, { ...monitoring, sourceFingerprint: "not-a-hash" }, fixedNow).eligible, false);
  assert.equal(validateMonitoringSnapshot(lineage, { ...monitoring, sampleCount: 99 }, fixedNow).eligible, false);
  assert.equal(validateMonitoringSnapshot(lineage, { ...monitoring, evaluationWindowEnd: "2025-02-01T00:00:00.000Z" }, fixedNow).eligible, false);
}

// 7. Multi-asset infrastructure: normalize equivalent timezone timestamps,
// compare covariance/correlation on exact intersection and preserve undefined
// correlations as null rather than inventing a zero-correlation observation.
{
  const count = 180;
  const times = Array.from({ length: count }, (_, i) => new Date(Date.UTC(2024, 0, i + 1)).toISOString());
  const x = Array.from({ length: count }, (_, i) => Math.sin(i * 0.13) * 0.009 + Math.cos(i * 0.027) * 0.002);
  const y = Array.from({ length: count }, (_, i) => x[i] * 0.45 + Math.cos(i * 0.071) * 0.006);
  const rowsA = times.map((time, i) => ({ time, value: x[i] }));
  const rowsB = times.filter((_, i) => i % 10 !== 0).map(time => ({ time: time.replace("Z", "+00:00"), value: y[times.indexOf(time)] }));
  const result = calculateCrossAssetDependence([
    { symbol: "EQ", assetClass: "equity", baseCurrency: "USD", returns: rowsA },
    { symbol: "FI", assetClass: "fixed_income", baseCurrency: "USD", returns: rowsB },
  ], 252);
  const common = times.filter((_, i) => i % 10 !== 0);
  const commonX = common.map(time => x[times.indexOf(time)]);
  const commonY = common.map(time => y[times.indexOf(time)]);
  const covarianceXY = covariance(commonX, commonY);
  const expectedCorrelation = covarianceXY / Math.sqrt(sampleVariance(commonX) * sampleVariance(commonY));
  close(result.covarianceAnnualized[0][1], covarianceXY * 252);
  close(result.correlationMatrix[0][1]!, expectedCorrelation);
  assert.equal(result.commonObservations, 162);
  assert.equal(result.rollingCorrelations.short[0].observations, 60);
  assert.equal(result.rollingCorrelations.long[0].observations, 126);
  const flat = times.map(time => ({ time, value: 0 }));
  const zeroVariance = calculateCrossAssetDependence([
    { symbol: "EQ", assetClass: "equity", baseCurrency: "USD", returns: rowsA },
    { symbol: "CASH", assetClass: "fixed_income", baseCurrency: "USD", returns: flat },
  ], 252);
  assert.equal(zeroVariance.correlationMatrix[0][1], null);
  assert.equal(zeroVariance.undefinedCorrelationPairCount, 1);
}

// 8. Feature drift: independently recompute PSI from the returned reference/current
// bin shares, while retaining the platform's fixed-reference-bin convention.
{
  const reference = Array.from({ length: 200 }, (_, i) => i / 10);
  const current = Array.from({ length: 120 }, (_, i) => i / 10 + 30);
  const result = calculateFeatureDrift(reference, current, 10);
  const counts = (values: number[]) => {
    const bins = Array(result.bins).fill(0);
    for (const value of values) {
      let index = 0;
      while (index < result.referenceEdges.length && value > result.referenceEdges[index]) index++;
      bins[index]++;
    }
    return bins;
  };
  const referenceCounts = counts(reference), currentCounts = counts(current), smoothing = 0.5;
  const referenceShares = referenceCounts.map(value => (value + smoothing) / (reference.length + smoothing * result.bins));
  const currentShares = currentCounts.map(value => (value + smoothing) / (current.length + smoothing * result.bins));
  const expectedPsi = referenceShares.reduce((sum, share, index) => sum + (currentShares[index] - share) * Math.log(currentShares[index] / share), 0);
  for (let i = 0; i < result.bins; i++) {
    close(result.referenceShares[i], referenceShares[i]);
    close(result.currentShares[i], currentShares[i]);
  }
  close(result.populationStabilityIndex, expectedPsi);
  assert.ok(result.populationStabilityIndex > 0);
  assert.equal(result.referenceCount, reference.length);
  assert.equal(result.currentCount, current.length);
}

console.log("✓ Independent parity checks passed across the six quantitative capabilities, factor overlap and feature drift.");
