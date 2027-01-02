/**
 * Portfolio-level path, tail, downside and benchmark-relative diagnostics.
 *
 * Inspired by the broad risk-measure coverage and estimator-style API in
 * skfolio. This implementation is original TypeScript; it does not vendor
 * or copy skfolio code. Returns must be aligned, chronological periodic
 * simple returns from a point-in-time research/backtest pipeline.
 */
export interface PortfolioRiskDiagnosticsInput {
  returns: number[];
  periodsPerYear: number;
  annualRiskFreeRate?: number;
  minimumAcceptableAnnualReturn?: number;
  confidence?: number;
  benchmarkReturns?: number[];
  bootstrapIterations?: number;
  seed?: number;
}

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const mean = (x: number[]) => x.reduce((sum, value) => sum + value, 0) / x.length;
const sampleStd = (x: number[]) => {
  if (x.length < 2) return 0;
  const m = mean(x);
  return Math.sqrt(x.reduce((sum, value) => sum + (value - m) ** 2, 0) / (x.length - 1));
};
const quantile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index), upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
};
const safeRatio = (numerator: number, denominator: number): number | null =>
  denominator > 1e-14 ? numerator / denominator : null;

function neweyWestMeanStandardError(values: number[]): number {
  const n = values.length;
  if (n < 3) return Number.POSITIVE_INFINITY;
  const centered = values.map(value => value - mean(values));
  const gamma0 = centered.reduce((sum, value) => sum + value * value, 0) / n;
  const lagCount = Math.min(n - 1, Math.floor(4 * Math.pow(n / 100, 2 / 9)));
  let longRunVariance = gamma0;
  for (let lag = 1; lag <= lagCount; lag++) {
    let covariance = 0;
    for (let i = lag; i < n; i++) covariance += centered[i] * centered[i - lag];
    covariance /= n;
    longRunVariance += 2 * (1 - lag / (lagCount + 1)) * covariance;
  }
  return Math.sqrt(Math.max(0, longRunVariance) / n);
}

function blockBootstrapMeanInterval(values: number[], periodsPerYear: number, iterations: number, seedInput: number) {
  if (values.length < 30) return {
    status: "INSUFFICIENT_SAMPLE" as const, blockLength: null, iterations: 0,
    lowerAnnualizedPct: null, upperAnnualizedPct: null, probabilityPositive: null,
  };
  let seed = seedInput >>> 0;
  if (!seed) seed = 0x9e3779b9;
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const n = values.length;
  const blockLength = Math.max(2, Math.min(n, Math.ceil(Math.pow(n, 1 / 3))));
  const blocksPerDraw = Math.ceil(n / blockLength);
  if (iterations * blocksPerDraw > 25_000_000) throw new Error("Bootstrap compute budget exceeded.");
  // Prefix sums make each circular block sum O(1), avoiding O(n * iterations)
  // work on the largest supported 100,000-observation input.
  const prefix = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + values[i];
  const samples: number[] = [];
  for (let draw = 0; draw < iterations; draw++) {
    let sum = 0, count = 0;
    while (count < n) {
      const start = Math.floor(random() * n);
      const take = Math.min(blockLength, n - count);
      const end = start + take;
      sum += end <= n
        ? prefix[end] - prefix[start]
        : (prefix[n] - prefix[start]) + prefix[end - n];
      count += take;
    }
    samples.push(sum / n);
  }
  return {
    status: "AVAILABLE" as const,
    blockLength,
    iterations,
    lowerAnnualizedPct: quantile(samples, 0.025) * periodsPerYear * 100,
    upperAnnualizedPct: quantile(samples, 0.975) * periodsPerYear * 100,
    probabilityPositive: samples.filter(value => value > 0).length / iterations,
  };
}

function drawdownDiagnostics(returns: number[], confidence: number) {
  let wealth = 1, peak = 1, maximumDrawdown = 0, currentDuration = 0, maximumDuration = 0;
  const drawdowns: number[] = [];
  let underwaterPeriods = 0;
  for (const value of returns) {
    wealth *= 1 + value;
    if (!finite(wealth) || wealth <= 0) throw new Error("Compounded wealth became non-finite or non-positive.");
    peak = Math.max(peak, wealth);
    const drawdown = Math.max(0, 1 - wealth / peak);
    drawdowns.push(drawdown);
    if (drawdown > 1e-12) {
      underwaterPeriods++;
      currentDuration++;
      maximumDuration = Math.max(maximumDuration, currentDuration);
    } else currentDuration = 0;
    maximumDrawdown = Math.max(maximumDrawdown, drawdown);
  }
  const sorted = [...drawdowns].sort((a, b) => a - b);
  const tailCount = Math.max(1, Math.ceil(returns.length * (1 - confidence) - 1e-12));
  const tailDrawdowns = sorted.slice(-tailCount);
  const meanDrawdown = mean(drawdowns);
  const ulcerIndex = Math.sqrt(mean(drawdowns.map(value => value * value)));
  return {
    maximumDrawdownPct: maximumDrawdown * 100,
    averageDrawdownPct: meanDrawdown * 100,
    ulcerIndexPct: ulcerIndex * 100,
    drawdownAtRiskPct: quantile(sorted, confidence) * 100,
    conditionalDrawdownAtRiskPct: mean(tailDrawdowns) * 100,
    maximumUnderwaterDuration: maximumDuration,
    underwaterPeriodPct: underwaterPeriods / returns.length * 100,
    terminalWealth: wealth,
  };
}

function distributionDiagnostics(returns: number[], minimumDailyReturn: number, confidence: number) {
  const m = mean(returns);
  const centered = returns.map(value => value - m);
  const variance = mean(centered.map(value => value * value));
  const std = Math.sqrt(variance);
  const skewness = std > 1e-14 ? mean(centered.map(value => value ** 3)) / std ** 3 : null;
  const excessKurtosis = std > 1e-14 ? mean(centered.map(value => value ** 4)) / std ** 4 - 3 : null;
  const losses = returns.map(value => -value);
  const varLoss = quantile(losses, confidence);
  const tailLosses = losses.filter(value => value >= varLoss);
  const excess = returns.map(value => value - minimumDailyReturn);
  const downside = excess.map(value => Math.min(0, value));
  const downsideDeviation = Math.sqrt(mean(downside.map(value => value * value)));
  const gainsAboveThreshold = excess.filter(value => value > 0).reduce((sum, value) => sum + value, 0);
  const lossesBelowThreshold = -excess.filter(value => value < 0).reduce((sum, value) => sum + value, 0);
  const positive = returns.filter(value => value > minimumDailyReturn);
  const negative = returns.filter(value => value < minimumDailyReturn);
  return {
    meanPeriodicReturnPct: m * 100,
    medianPeriodicReturnPct: quantile(returns, 0.5) * 100,
    bestPeriodPct: returns.reduce((best, value) => Math.max(best, value), -Infinity) * 100,
    worstPeriodPct: returns.reduce((worst, value) => Math.min(worst, value), Infinity) * 100,
    skewness,
    excessKurtosis,
    historicalVaRLossPct: Math.max(0, varLoss) * 100,
    historicalExpectedShortfallPct: Math.max(0, mean(tailLosses)) * 100,
    expectedShortfallTailCount: tailLosses.length,
    periodicDownsideDeviationPct: downsideDeviation * 100,
    omegaRatio: lossesBelowThreshold > 1e-14 ? gainsAboveThreshold / lossesBelowThreshold : null,
    gainLossRatio: positive.length && negative.length
      ? mean(positive.map(value => value - minimumDailyReturn)) / mean(negative.map(value => minimumDailyReturn - value))
      : null,
    positivePeriodPct: returns.filter(value => value > 0).length / returns.length * 100,
    thresholdPositivePeriodPct: positive.length / returns.length * 100,
  };
}

function benchmarkDiagnostics(returns: number[], benchmark: number[], dailyRiskFree: number, periods: number) {
  const active = returns.map((value, i) => value - benchmark[i]);
  const benchmarkMean = mean(benchmark);
  const returnMean = mean(returns);
  const benchmarkCentered = benchmark.map(value => value - benchmarkMean);
  const benchmarkVariance = mean(benchmarkCentered.map(value => value * value));
  const covariance = mean(returns.map((value, i) => (value - returnMean) * benchmarkCentered[i]));
  const beta = safeRatio(covariance, benchmarkVariance);
  const trackingError = sampleStd(active) * Math.sqrt(periods);
  const benchmarkExcess = benchmark.map(value => value - dailyRiskFree);
  const portfolioExcess = returns.map(value => value - dailyRiskFree);
  const up = benchmark.map((value, i) => ({ value, portfolio: returns[i] })).filter(row => row.value > 0);
  const down = benchmark.map((value, i) => ({ value, portfolio: returns[i] })).filter(row => row.value < 0);
  return {
    activeReturnAnnualizedPct: mean(active) * periods * 100,
    trackingErrorAnnualizedPct: trackingError * 100,
    informationRatio: safeRatio(mean(active) * Math.sqrt(periods), sampleStd(active)),
    beta,
    annualizedAlphaPct: beta === null ? null : (mean(portfolioExcess) - beta * mean(benchmarkExcess)) * periods * 100,
    upsideCapturePct: up.length && Math.abs(mean(up.map(row => row.value))) > 1e-14
      ? mean(up.map(row => row.portfolio)) / mean(up.map(row => row.value)) * 100 : null,
    downsideCapturePct: down.length && Math.abs(mean(down.map(row => row.value))) > 1e-14
      ? mean(down.map(row => row.portfolio)) / mean(down.map(row => row.value)) * 100 : null,
    pairedObservations: returns.length,
  };
}

export function calculatePortfolioRiskDiagnostics(input: PortfolioRiskDiagnosticsInput) {
  const {
    returns, periodsPerYear, annualRiskFreeRate = 0,
    minimumAcceptableAnnualReturn = 0, confidence = 0.95,
    benchmarkReturns, bootstrapIterations = 1000, seed = 20270101,
  } = input;
  if (!Array.isArray(returns) || returns.length < 30 || returns.length > 100000 ||
      returns.some(value => !finite(value) || value <= -1 || value > 100)) {
    throw new Error("Provide 30–100000 finite periodic returns greater than -100% and no greater than 10000%.");
  }
  if (!Number.isInteger(periodsPerYear) || periodsPerYear < 1 || periodsPerYear > 366 ||
      !finite(annualRiskFreeRate) || annualRiskFreeRate <= -1 || annualRiskFreeRate > 10 ||
      !finite(minimumAcceptableAnnualReturn) || minimumAcceptableAnnualReturn <= -1 || minimumAcceptableAnnualReturn > 10 ||
      !finite(confidence) || confidence < 0.8 || confidence >= 0.999 ||
      !Number.isInteger(bootstrapIterations) || bootstrapIterations < 100 || bootstrapIterations > 5000 ||
      !Number.isInteger(seed) || seed < 0 || seed > 2147483647) {
    throw new Error("Invalid portfolio risk diagnostic configuration.");
  }
  if (benchmarkReturns && (benchmarkReturns.length !== returns.length ||
      benchmarkReturns.some(value => !finite(value) || value <= -1 || value > 100))) {
    throw new Error("Benchmark returns must be finite and exactly aligned with portfolio returns.");
  }
  const dailyRiskFree = Math.pow(1 + annualRiskFreeRate, 1 / periodsPerYear) - 1;
  const dailyMinimum = Math.pow(1 + minimumAcceptableAnnualReturn, 1 / periodsPerYear) - 1;
  const excess = returns.map(value => value - dailyRiskFree);
  const volatility = sampleStd(returns);
  const excessVolatility = sampleStd(excess);
  const meanExcess = mean(excess);
  const downsideMinimum = returns.map(value => Math.min(0, value - dailyMinimum));
  const downsideDeviation = Math.sqrt(mean(downsideMinimum.map(value => value * value)));
  const annualizedReturn = mean(returns) * periodsPerYear;
  const geometricAnnualizedReturn = Math.pow(returns.reduce((wealth, value) => wealth * (1 + value), 1), periodsPerYear / returns.length) - 1;
  if (!finite(geometricAnnualizedReturn)) throw new Error("Annualized compounded return overflowed.");
  const distribution = distributionDiagnostics(returns, dailyMinimum, confidence);
  const drawdown = drawdownDiagnostics(returns, confidence);
  const bootstrap = blockBootstrapMeanInterval(excess, periodsPerYear, bootstrapIterations, seed);
  const result = {
    observations: returns.length,
    periodsPerYear,
    confidence,
    annualizedArithmeticReturnPct: annualizedReturn * 100,
    annualizedGeometricReturnPct: geometricAnnualizedReturn * 100,
    annualizedVolatilityPct: volatility * Math.sqrt(periodsPerYear) * 100,
    annualizedDownsideDeviationPct: downsideDeviation * Math.sqrt(periodsPerYear) * 100,
    annualizedExcessReturnPct: meanExcess * periodsPerYear * 100,
    sharpeRatio: safeRatio(meanExcess * Math.sqrt(periodsPerYear), excessVolatility),
    sortinoRatio: safeRatio(mean(returns.map(value => value - dailyMinimum)) * Math.sqrt(periodsPerYear), downsideDeviation),
    calmarRatio: safeRatio(geometricAnnualizedReturn, drawdown.maximumDrawdownPct / 100),
    distribution,
    drawdown,
    inference: {
      annualizedExcessReturnHacStandardErrorPct: neweyWestMeanStandardError(excess) * periodsPerYear * 100,
      movingBlockBootstrap95Pct: bootstrap,
      warnings: [
        "Bootstrap intervals use a circular moving-block bootstrap; the interval is conditional on this supplied return path and does not correct research-selection bias.",
        "Annualized arithmetic return is a scaled periodic mean; geometric return is compounded. Neither should be interpreted as a forecast.",
        "Empirical VaR, expected shortfall and drawdown tails are sample estimates and can understate unseen or regime-changing risks.",
      ],
    },
    benchmark: benchmarkReturns ? benchmarkDiagnostics(returns, benchmarkReturns, dailyRiskFree, periodsPerYear) : null,
    assumptions: {
      returnConvention: "Chronological, aligned periodic simple returns; no implicit missing-period filling.",
      annualization: "Arithmetic moments scale by periodsPerYear; compounded geometric return uses observed path length.",
      downsideThreshold: "Minimum acceptable annual return converted to periodic compound equivalent.",
      drawdownConvention: "Peak-to-trough drawdown on compounded wealth, including initial wealth of 1.",
    },
  };
  if (![result.annualizedArithmeticReturnPct, result.annualizedGeometricReturnPct,
    result.annualizedVolatilityPct, result.annualizedDownsideDeviationPct,
    result.annualizedExcessReturnPct, result.inference.annualizedExcessReturnHacStandardErrorPct,
    result.drawdown.maximumDrawdownPct, result.drawdown.conditionalDrawdownAtRiskPct].every(finite)) {
    throw new Error("Risk diagnostic output contains a non-finite aggregate.");
  }
  return result;
}
