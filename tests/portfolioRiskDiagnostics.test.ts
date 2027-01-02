import assert from "node:assert/strict";
import { calculatePortfolioRiskDiagnostics } from "../server/quant/portfolioRiskDiagnostics.ts";

const benchmark = Array.from({ length: 252 }, (_, i) =>
  0.00025 + Math.sin(i * 0.19) * 0.006 + (i % 47 === 0 ? -0.025 : 0),
);
const portfolio = benchmark.map((value, i) =>
  0.0001 + 1.15 * value + Math.cos(i * 0.37) * 0.002 + (i % 71 === 0 ? -0.035 : 0),
);
const result = calculatePortfolioRiskDiagnostics({
  returns: portfolio,
  benchmarkReturns: benchmark,
  periodsPerYear: 252,
  annualRiskFreeRate: 0.03,
  minimumAcceptableAnnualReturn: 0.02,
  confidence: 0.95,
  bootstrapIterations: 500,
  seed: 42,
});

assert.equal(result.observations, 252);
assert.ok(result.annualizedVolatilityPct > 0);
assert.ok(result.annualizedDownsideDeviationPct > 0);
assert.ok(Number.isFinite(result.sharpeRatio));
assert.ok(Number.isFinite(result.sortinoRatio));
assert.ok(result.drawdown.maximumDrawdownPct > 0);
assert.ok(result.drawdown.conditionalDrawdownAtRiskPct >= result.drawdown.drawdownAtRiskPct);
assert.ok(result.distribution.historicalExpectedShortfallPct >= result.distribution.historicalVaRLossPct);
assert.ok(result.drawdown.maximumUnderwaterDuration > 0);
assert.ok(result.drawdown.ulcerIndexPct > 0);
assert.equal(result.benchmark?.pairedObservations, portfolio.length);
assert.ok((result.benchmark?.beta ?? 0) > 0.8);
assert.ok(result.inference.movingBlockBootstrap95Pct.lowerAnnualizedPct! <=
  result.inference.movingBlockBootstrap95Pct.upperAnnualizedPct!);

const repeated = calculatePortfolioRiskDiagnostics({
  returns: portfolio, benchmarkReturns: benchmark, periodsPerYear: 252,
  annualRiskFreeRate: 0.03, minimumAcceptableAnnualReturn: 0.02,
  bootstrapIterations: 500, seed: 42,
});
assert.deepEqual(
  repeated.inference.movingBlockBootstrap95Pct,
  result.inference.movingBlockBootstrap95Pct,
);

// Same multiset and compounded return, different path: drawdown must be path-dependent.
const alternating = Array.from({ length: 15 }, () => [0.01, -0.009]).flat();
const lossesFirst = [...Array(15).fill(-0.009), ...Array(15).fill(0.01)];
const ordered = calculatePortfolioRiskDiagnostics({ returns: alternating, periodsPerYear: 252, bootstrapIterations: 100 });
const reversed = calculatePortfolioRiskDiagnostics({ returns: lossesFirst, periodsPerYear: 252, bootstrapIterations: 100 });
assert.ok(Math.abs(ordered.annualizedGeometricReturnPct - reversed.annualizedGeometricReturnPct) < 1e-10);
assert.ok(reversed.drawdown.maximumDrawdownPct > ordered.drawdown.maximumDrawdownPct);

// Degenerate zero-return series should yield explicit null ratios, not NaN/Infinity.
const flat = calculatePortfolioRiskDiagnostics({
  returns: Array(30).fill(0), benchmarkReturns: Array(30).fill(0),
  periodsPerYear: 252, bootstrapIterations: 100,
});
assert.equal(flat.sharpeRatio, null);
assert.equal(flat.sortinoRatio, null);
assert.equal(flat.benchmark?.beta, null);
assert.equal(flat.drawdown.maximumDrawdownPct, 0);
assert.equal(flat.inference.movingBlockBootstrap95Pct.probabilityPositive, 0);

assert.throws(() => calculatePortfolioRiskDiagnostics({ returns: Array(29).fill(0.001), periodsPerYear: 252 }));
assert.throws(() => calculatePortfolioRiskDiagnostics({
  returns: Array(30).fill(0.001), benchmarkReturns: Array(29).fill(0.001), periodsPerYear: 252,
}));
assert.throws(() => calculatePortfolioRiskDiagnostics({
  returns: [...Array(29).fill(0.001), -1], periodsPerYear: 252,
}));
assert.throws(() => calculatePortfolioRiskDiagnostics({
  returns: Array(30).fill(0.001), periodsPerYear: 252, bootstrapIterations: 99,
}));

console.log("Portfolio risk diagnostics tests passed.");


const largePath = Array.from({ length: 20_000 }, (_, i) => 0.001 * Math.sin(i * 0.07) - 0.0002);
const largeBootstrap = calculatePortfolioRiskDiagnostics({
  returns: largePath, periodsPerYear: 252, bootstrapIterations: 5_000, seed: 19,
});
assert.equal(largeBootstrap.inference.movingBlockBootstrap95Pct.iterations, 5_000);
assert.ok(Number.isFinite(largeBootstrap.inference.movingBlockBootstrap95Pct.lowerAnnualizedPct));
assert.ok(Number.isFinite(largeBootstrap.inference.movingBlockBootstrap95Pct.upperAnnualizedPct));
