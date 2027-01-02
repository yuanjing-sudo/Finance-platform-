import assert from 'node:assert/strict';
import { buildTechnicalIndicatorReport } from '../server/engines/technicalIndicatorEngine.ts';
import type { OHLCVBar } from '../src/types/terminal.ts';
import { calculatePerformanceAnalytics } from '../server/quant/performanceAnalytics.ts';
import { calculatePortfolioRisk } from '../server/quant/portfolioRisk.ts';
import { runHacFactorRegression } from '../server/engines/factorEconometricsEngine.ts';
import { runBayesianLinearRegression } from '../server/quant/bayesianRegression.ts';
import { runBlockBootstrapMonteCarlo } from '../server/quant/monteCarlo.ts';
import { computeStrategyDiagnostics, rankCrossSectionalResearch } from '../server/quant/strategyResearch.ts';

const closeEnough = (actual: number, expected: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const sampleVariance = (xs: number[]) => {
  const m = mean(xs);
  return xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1);
};
const quantile = (xs: number[], p: number) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const at = (sorted.length - 1) * p, lo = Math.floor(at), hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
};

// Independent OHLCV fixture and reference calculations. These routines deliberately
// do not import or reuse the production engine's internal indicator helpers.
function makeBars(count: number): OHLCVBar[] {
  const bars: OHLCVBar[] = [];
  let previous = 100;
  for (let i = 0; i < count; i++) {
    const close = 100 + i * 0.37 + Math.sin(i * 0.43) * 2.2;
    const open = previous + Math.cos(i * 0.27) * 0.25;
    bars.push({
      time: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
      open,
      high: Math.max(open, close) + 0.8 + (i % 4) * 0.11,
      low: Math.min(open, close) - 0.6 - (i % 3) * 0.13,
      close,
      volume: 100_000 + (i % 11) * 3_700,
    });
    previous = close;
  }
  return bars;
}
function referenceTrueRanges(bars: OHLCVBar[]): number[] {
  return bars.map((bar, i) => i === 0
    ? bar.high - bar.low
    : Math.max(bar.high - bar.low, Math.abs(bar.high - bars[i - 1].close), Math.abs(bar.low - bars[i - 1].close)));
}
function referenceWilder(values: number[], period: number): number {
  let value = mean(values.slice(0, period));
  for (let i = period; i < values.length; i++) value = ((period - 1) * value + values[i]) / period;
  return value;
}
function referenceEma(values: number[], period: number): number[] {
  const result = Array(values.length).fill(Number.NaN);
  if (values.length < period) return result;
  let value = mean(values.slice(0, period));
  result[period - 1] = value;
  const alpha = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    value = values[i] * alpha + value * (1 - alpha);
    result[i] = value;
  }
  return result;
}
function referenceRsi(closes: number[], period: number): number {
  const changes = closes.slice(1).map((x, i) => x - closes[i]);
  const gains = changes.map(x => Math.max(0, x));
  const losses = changes.map(x => Math.max(0, -x));
  const avgGain = referenceWilder(gains, period);
  const avgLoss = referenceWilder(losses, period);
  return avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
}

const bars = makeBars(64);
const report = buildTechnicalIndicatorReport('REF', bars);
const indicator = (name: string) => {
  const found = report.indicators.find(row => row.name === name);
  assert.ok(found, `missing indicator ${name}`);
  assert.equal(typeof found.value, 'number', `${name} should be numeric for the reference fixture`);
  return found.value as number;
};
const tr = referenceTrueRanges(bars);
const expectedAtr14 = referenceWilder(tr, 14);
closeEnough(indicator('ATR 14'), Number(expectedAtr14.toFixed(3)), 1e-12);
const expectedAtr20 = referenceWilder(tr, 20);
const expectedEma20 = referenceEma(bars.map(x => x.close), 20).at(-1)!;
const expectedKeltner = bars.at(-1)!.close > expectedEma20 + 2 * expectedAtr20
  ? 'Above upper' : bars.at(-1)!.close < expectedEma20 - 2 * expectedAtr20 ? 'Below lower' : 'Inside channel';
assert.equal(report.indicators.find(x => x.name === 'Keltner channel position')?.value, expectedKeltner);
const closes = bars.map(x => x.close);
const expectedRsi = referenceRsi(closes, 14);
closeEnough(indicator('RSI 14'), Number(expectedRsi.toFixed(3)), 1e-12);
const expectedSma20 = mean(closes.slice(-20));
closeEnough(indicator('SMA 20 position'), Number((closes.at(-1)! - expectedSma20).toFixed(3)), 1e-12);

// Independently verify portfolio return analytics, including compounding, sample
// volatility, annualisation, drawdown, interpolated historical VaR and CVaR.
const returns = Array.from({ length: 40 }, (_, i) => ((i * 7) % 13 - 6) / 1000 + (i % 9 === 0 ? -0.012 : 0.001));
const dates = returns.map((_, i) => ({ time: new Date(Date.UTC(2025, 0, 1 + i)).toISOString(), return: returns[i] }));
const perf = calculatePerformanceAnalytics(dates, { periodsPerYear: 252, minimumObservations: 2, annualRiskFreeRate: 0, hacLag: 0, varConfidence: 0.95 });
let equity = 1, peak = 1, drawdown = 0;
for (const r of returns) {
  equity *= 1 + r;
  peak = Math.max(peak, equity);
  drawdown = Math.min(drawdown, equity / peak - 1);
}
const expectedVol = Math.sqrt(sampleVariance(returns)) * Math.sqrt(252) * 100;
const expectedSharpe = mean(returns) / Math.sqrt(sampleVariance(returns)) * Math.sqrt(252);
const sortedReturns = [...returns].sort((a, b) => a - b);
const varReturn = quantile(sortedReturns, 0.05);
const tailReturns = sortedReturns.filter(x => x <= varReturn);
closeEnough(perf.totalReturnPct!, (equity - 1) * 100);
closeEnough(perf.annualizedVolatilityPct!, expectedVol);
closeEnough(perf.sharpeRatio!, expectedSharpe);
closeEnough(perf.hacSharpeRatio!, mean(returns) / Math.sqrt(returns.reduce((s, x) => s + (x - mean(returns)) ** 2, 0) / returns.length) * Math.sqrt(252));
closeEnough(perf.maxDrawdownPct!, drawdown * 100);
closeEnough(perf.historicalVaRPct!, -varReturn * 100);
closeEnough(perf.historicalCVaRPct!, -mean(tailReturns) * 100);

// Independently calculate a two-asset covariance portfolio. Include a constant
// return stream to ensure undefined correlations never leak NaN into API output.
const a = Array.from({ length: 40 }, (_, i) => (i % 7 - 3) * 0.003 + (i % 11 === 0 ? 0.008 : 0));
const b = Array.from({ length: 40 }, (_, i) => a[i] * 0.55 + (i % 5 - 2) * 0.002);
const flat = Array(40).fill(0);
const assets = [
  { symbol: 'AAA', weight: 0.5, returns: a },
  { symbol: 'BBB', weight: 0.4, returns: b },
  { symbol: 'CASH', weight: 0.1, returns: flat },
];
const risk = calculatePortfolioRisk(assets, { periodsPerYear: 252, covarianceShrinkage: 0, ewmaLambda: 0.94, varConfidence: 0.95 });
const cov = (x: number[], y: number[]) => {
  const mx = mean(x), my = mean(y);
  return x.reduce((s, value, i) => s + (value - mx) * (y[i] - my), 0) / (x.length - 1);
};
const covMatrix = [[cov(a, a), cov(a, b), cov(a, flat)], [cov(b, a), cov(b, b), cov(b, flat)], [cov(flat, a), cov(flat, b), cov(flat, flat)]];
const weights = [0.5, 0.4, 0.1];
let portfolioVariance = 0;
for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) portfolioVariance += weights[i] * weights[j] * covMatrix[i][j];
const expectedPortfolioVolPct = Math.sqrt(portfolioVariance * 252) * 100;
closeEnough(risk.annualizedVolatilityPct, expectedPortfolioVolPct);
assert.ok(risk.correlationMatrix.values.flat().every(Number.isFinite));
assert.equal(risk.correlationMatrix.values[0][2], 0);
assert.ok(risk.warnings.some(x => x.includes('zero-variance asset')));

const portfolioSeries = a.map((value, i) => 0.5 * value + 0.4 * b[i] + 0.1 * flat[i]);
const portfolioLosses = portfolioSeries.map(value => -value).sort((x, y) => y - x);
const tailCount = Math.max(1, Math.ceil(portfolioSeries.length * 0.05));
const portfolioSorted = [...portfolioSeries].sort((x, y) => x - y);
closeEnough(risk.historicalVaRPct, -quantile(portfolioSorted, 0.05) * 100);
closeEnough(risk.historicalCVaRPct, mean(portfolioLosses.slice(0, tailCount)) * 100);
const ewmaWarmup = Math.min(20, portfolioSeries.length);
let ewmaVariance = portfolioSeries.slice(0, ewmaWarmup).reduce((sum, value) => sum + value * value, 0) / ewmaWarmup;
for (let i = ewmaWarmup; i < portfolioSeries.length; i++) {
  ewmaVariance = 0.94 * ewmaVariance + 0.06 * portfolioSeries[i] * portfolioSeries[i];
}
closeEnough(risk.ewmaAnnualizedVolatilityPct, Math.sqrt(ewmaVariance * 252) * 100);
closeEnough(risk.correlationMatrix.values[0][1], cov(a, b) / Math.sqrt(cov(a, a) * cov(b, b)));

const componentTotal = risk.assets.reduce((s, asset) => s + asset.componentRiskPct, 0);
closeEnough(componentTotal, 100, 1e-7);
const expectedStress = 0.5 * -0.2 + 0.4 * -0.1 + 0.1 * 0;
const stressed = calculatePortfolioRisk(assets, {
  periodsPerYear: 252,
  covarianceShrinkage: 0,
  stressScenarios: [{ name: 'risk-off', assetShocks: { AAA: -0.2, BBB: -0.1, CASH: 0 } }],
});
closeEnough(stressed.stressResults[0].portfolioReturnPct, expectedStress * 100);


  
// Independent OLS + Newey-West HAC reference calculation for an intercept and
// one regressor. This checks the coefficient, residual variance and Bartlett
// long-run covariance sandwich rather than merely checking that the API returns.
const regressionX = Array.from({ length: 60 }, (_, i) => -2 + i * 0.071);
const regressionY = regressionX.map((x, i) => 1.35 + 0.72 * x + 0.18 * Math.sin(i * 0.73) + 0.04 * Math.cos(i * 0.17));
const regressionDesign = regressionX.map(x => [1, x]);
const regression = runHacFactorRegression(
  regressionY,
  regressionDesign,
  [{ factor: 'alpha', label: 'Intercept' }, { factor: 'market', label: 'Market' }],
  3,
);
const nObs = regressionY.length;
const sumX = regressionX.reduce((s, x) => s + x, 0);
const sumXX = regressionX.reduce((s, x) => s + x * x, 0);
const determinant = nObs * sumXX - sumX * sumX;
const inverse = [[sumXX / determinant, -sumX / determinant], [-sumX / determinant, nObs / determinant]];
const sumY = regressionY.reduce((s, y) => s + y, 0);
const sumXY = regressionX.reduce((s, x, i) => s + x * regressionY[i], 0);
const betaRef = [
  inverse[0][0] * sumY + inverse[0][1] * sumXY,
  inverse[1][0] * sumY + inverse[1][1] * sumXY,
];
const residuals = regressionY.map((y, i) => y - betaRef[0] - betaRef[1] * regressionX[i]);
const rss = residuals.reduce((s, e) => s + e * e, 0);
const yBar = mean(regressionY);
const tss = regressionY.reduce((s, y) => s + (y - yBar) ** 2, 0);
const s2 = rss / (nObs - 2);
const meat = Array.from({ length: 2 }, () => [0, 0]);
for (let t = 0; t < nObs; t++) {
  const x = [1, regressionX[t]];
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) meat[i][j] += residuals[t] ** 2 * x[i] * x[j];
}
const omega = meat.map(row => [...row]);
for (let lag = 1; lag <= 3; lag++) {
  const bartlett = 1 - lag / 4;
  for (let t = lag; t < nObs; t++) {
    const xt = [1, regressionX[t]], xp = [1, regressionX[t - lag]];
    const cross = residuals[t] * residuals[t - lag] * bartlett;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      omega[i][j] += cross * (xt[i] * xp[j] + xp[i] * xt[j]);
    }
  }
}
const multiply2 = (left: number[][], right: number[][]) => left.map(row => right[0].map((_, j) => row.reduce((s, value, k) => s + value * right[k][j], 0)));
const hacCov = multiply2(multiply2(inverse, omega), inverse).map(row => row.map(value => value * nObs / (nObs - 2)));
const market = regression.coefficients[1];
closeEnough(market.beta, Number(betaRef[1].toFixed(4)), 1e-12);
closeEnough(regression.rSquared, Number(Math.max(0, 1 - rss / tss).toFixed(4)), 1e-12);
closeEnough(market.seOls, Number(Math.sqrt(s2 * inverse[1][1]).toFixed(5)), 1e-12);
closeEnough(market.seHac, Number(Math.sqrt(hacCov[1][1]).toFixed(5)), 1e-12);
closeEnough(market.tStatHac, Number((betaRef[1] / Math.sqrt(hacCov[1][1])).toFixed(2)), 1e-12);


  
// Closed-form conjugate Bayesian linear regression reference (one feature,
// intercept, isotropic Normal prior, inverse-Gamma variance prior).
const bayesRows = Array.from({ length: 40 }, (_, i) => ({
  time: new Date(Date.UTC(2025, 0, 1 + i)).toISOString(),
  target: 0.8 + 1.4 * (i / 10 - 2) + 0.15 * Math.sin(i * 0.61),
  features: { x: i / 10 - 2 },
}));
const bayesPriorVariance = 100;
const bayesPriorAlpha = 2;
const bayesPriorBeta = 1;
const bayes = runBayesianLinearRegression(bayesRows, {
  features: ['x'],
  priorVariance: bayesPriorVariance,
  priorAlpha: bayesPriorAlpha,
  priorBeta: bayesPriorBeta,
});
const designRows = bayesRows.map(row => [1, row.features.x]);
const targets = bayesRows.map(row => row.target);
const precision = [[0, 0], [0, 0]];
const xty = [0, 0];
let yty = 0;
for (let i = 0; i < designRows.length; i++) {
  yty += targets[i] ** 2;
  for (let j = 0; j < 2; j++) {
    xty[j] += designRows[i][j] * targets[i];
    for (let k = 0; k < 2; k++) precision[j][k] += designRows[i][j] * designRows[i][k];
  }
}
precision[0][0] += 1 / bayesPriorVariance;
precision[1][1] += 1 / bayesPriorVariance;
const det = precision[0][0] * precision[1][1] - precision[0][1] * precision[1][0];
const precisionInverse = [
  [precision[1][1] / det, -precision[0][1] / det],
  [-precision[1][0] / det, precision[0][0] / det],
];
const posteriorMean = precisionInverse.map(row => row[0] * xty[0] + row[1] * xty[1]);
const quadratic = posteriorMean[0] * (precision[0][0] * posteriorMean[0] + precision[0][1] * posteriorMean[1])
  + posteriorMean[1] * (precision[1][0] * posteriorMean[0] + precision[1][1] * posteriorMean[1]);
const posteriorAlpha = bayesPriorAlpha + targets.length / 2;
const posteriorBeta = bayesPriorBeta + 0.5 * (yty - quadratic);
const posteriorVariance = posteriorBeta / (posteriorAlpha - 1);
closeEnough(bayes.coefficients[0].posteriorMean, posteriorMean[0]);
closeEnough(bayes.coefficients[1].posteriorMean, posteriorMean[1]);
closeEnough(bayes.posteriorResidualVariance, posteriorVariance);
closeEnough(bayes.coefficients[1].posteriorStdError, Math.sqrt(posteriorVariance * precisionInverse[1][1]));
  
// Independent deterministic circular moving-block bootstrap reference. The
// seeded PRNG and resampling loop are reimplemented locally for a small fixture.
function referenceLcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const bootstrapReturns = Array.from({ length: 40 }, (_, i) => (i % 9 - 4) * 0.002 + (i % 13 === 0 ? -0.015 : 0.001));
const bootstrapConfig = { horizonObservations: 15, paths: 120, blockLength: 3, seed: 12345, drawdownThresholdPct: 8 };
const bootstrap = runBlockBootstrapMonteCarlo(bootstrapReturns, bootstrapConfig);
const rand = referenceLcg(bootstrapConfig.seed);
const terminalValues: number[] = [];
const maxDrawdowns: number[] = [];
let drawdownHits = 0;
for (let path = 0; path < bootstrapConfig.paths; path++) {
  let value = 1, highWater = 1, worstDrawdown = 0, hit = false, step = 0;
  while (step < bootstrapConfig.horizonObservations) {
    const start = Math.floor(rand() * bootstrapReturns.length);
    for (let offset = 0; offset < bootstrapConfig.blockLength && step < bootstrapConfig.horizonObservations; offset++) {
      value *= 1 + bootstrapReturns[(start + offset) % bootstrapReturns.length];
      step++;
      highWater = Math.max(highWater, value);
      const drawdown = value / highWater - 1;
      worstDrawdown = Math.min(worstDrawdown, drawdown);
      if (drawdown <= -bootstrapConfig.drawdownThresholdPct / 100) hit = true;
    }
  }
  terminalValues.push(value);
  maxDrawdowns.push(worstDrawdown * 100);
  if (hit) drawdownHits++;
}
closeEnough(bootstrap.finalValueQuantiles.p5, quantile(terminalValues, 0.05));
closeEnough(bootstrap.finalValueQuantiles.p50, quantile(terminalValues, 0.5));
closeEnough(bootstrap.maxDrawdownQuantilesPct.p50, quantile(maxDrawdowns, 0.5));
closeEnough(bootstrap.probabilityPositivePct, terminalValues.filter(value => value > 1).length / bootstrapConfig.paths * 100);
closeEnough(bootstrap.probabilityDrawdownPct, drawdownHits / bootstrapConfig.paths * 100);


  
// Independent strategy-diagnostic formula check. This deliberately documents
// the module's simple-average RSI / ATR conventions separately from the
// Wilder-smoothed technical-indicator page.
const strategyBars = Array.from({ length: 90 }, (_, i) => {
  const close = 80 + i * 0.24 + Math.sin(i * 0.31) * 1.7;
  const previous = i === 0 ? close - 0.2 : 80 + (i - 1) * 0.24 + Math.sin((i - 1) * 0.31) * 1.7;
  const open = previous;
  return {
    time: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
    open,
    high: Math.max(open, close) + 0.9 + (i % 3) * 0.1,
    low: Math.min(open, close) - 0.7 - (i % 4) * 0.08,
    close,
    volume: 20_000 + (i % 9) * 1_300,
  };
});
const strategy = computeStrategyDiagnostics('STRAT', strategyBars);
const strategyCloses = strategyBars.map(x => x.close);
const strategyVolumes = strategyBars.map(x => x.volume);
const strategyLast = strategyBars.at(-1)!;
const strategyReturns = strategyCloses.slice(1).map((value, i) => value / strategyCloses[i] - 1);
const strategyGains = strategyCloses.slice(-14).map((value, i) => value - strategyCloses[strategyCloses.length - 14 + i - 1]).filter(x => x > 0);
const strategyLosses = strategyCloses.slice(-14).map((value, i) => value - strategyCloses[strategyCloses.length - 14 + i - 1]).filter(x => x < 0).map(x => -x);
const simpleAvgGain = strategyGains.reduce((s, x) => s + x, 0) / 14;
const simpleAvgLoss = strategyLosses.reduce((s, x) => s + x, 0) / 14;
const strategyRsi = simpleAvgLoss === 0 ? 100 : 100 - 100 / (1 + simpleAvgGain / simpleAvgLoss);
const strategyTr = strategyBars.slice(-14).map((bar, i) => {
  const index = strategyBars.length - 14 + i;
  const priorClose = strategyBars[index - 1].close;
  return Math.max(bar.high - bar.low, Math.abs(bar.high - priorClose), Math.abs(bar.low - priorClose));
});
const strategyAtr = mean(strategyTr);
const strategyVol = Math.sqrt(sampleVariance(strategyReturns.slice(-20))) * Math.sqrt(252) * 100;
const strategyMean20 = mean(strategyCloses.slice(-20));
const strategyStd20 = Math.sqrt(sampleVariance(strategyCloses.slice(-20)));
const strategyZ = (strategyLast.close - strategyMean20) / strategyStd20;
const strategyAvgVol = mean(strategyVolumes.slice(-21, -1));
const strategyRelVol = strategyLast.volume / strategyAvgVol;
const strategyPriorHigh = Math.max(...strategyBars.slice(-21, -1).map(x => x.high));
closeEnough(strategy.momentum20Pct, (strategyLast.close / strategyCloses.at(-21)! - 1) * 100);
closeEnough(strategy.momentum60Pct, (strategyLast.close / strategyCloses.at(-61)! - 1) * 100);
closeEnough(strategy.rsi14, strategyRsi);
closeEnough(strategy.atr14Pct, strategyAtr / strategyLast.close * 100);
closeEnough(strategy.realizedVol20AnnualPct, strategyVol);
closeEnough(strategy.bollingerZScore, strategyZ);
closeEnough(strategy.relativeVolume20, strategyRelVol);
closeEnough(strategy.breakoutScore, Math.max(-100, Math.min(100, (strategyLast.close / strategyPriorHigh - 1) * 500 + (strategyRelVol - 1) * 22 + (strategyLast.close > strategyPriorHigh ? 20 : 0))));
  
const rankRows = Array.from({ length: 7 }, (_, i) => ({
  ...strategy,
  symbol: `R${i}`,
  momentum20Pct: -4 + i * 1.7,
  momentum60Pct: -8 + i * 2.2,
  relativeVolume20: 0.7 + i * 0.13,
  realizedVol20AnnualPct: 18 + i * 2.5,
  drawdownFromHigh60Pct: -22 + i * 1.2,
}));
const ranked = rankCrossSectionalResearch(rankRows);
const sampleSd = (values: number[]) => Math.sqrt(sampleVariance(values));
const rankKeys = ['momentum20Pct', 'momentum60Pct', 'relativeVolume20', 'realizedVol20AnnualPct', 'drawdownFromHigh60Pct'] as const;
const rankWeights = [0.35, 0.3, 0.2, -0.1, -0.05];
const rankMean = rankKeys.map(key => mean(rankRows.map(row => row[key])));
const rankSd = rankKeys.map(key => sampleSd(rankRows.map(row => row[key])));
const independentRanks = rankRows.map(row => ({
  symbol: row.symbol,
  score: rankKeys.reduce((sum, key, i) => sum + rankWeights[i] * (row[key] - rankMean[i]) / rankSd[i], 0),
})).sort((a, b) => b.score - a.score);
assert.deepEqual(ranked.map(row => row.symbol), independentRanks.map(row => row.symbol));
for (let i = 0; i < ranked.length; i++) closeEnough(ranked[i].compositeZScore, independentRanks[i].score);

console.log('Independent quantitative reference-parity checks passed (technical indicators, strategy diagnostics/ranking, performance analytics, portfolio risk, OLS/Newey-West HAC, Bayesian regression and block-bootstrap Monte Carlo).');
