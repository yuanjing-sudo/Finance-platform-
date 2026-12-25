export interface PeriodicReturn {
  time: string;
  /** Simple periodic return as a decimal: 0.01 means +1%. */
  return: number;
}

export interface PerformanceAnalyticsConfig {
  periodsPerYear: number;
  annualRiskFreeRate?: number;
  varConfidence?: number;
  minimumObservations?: number;
  hacLag?: number;
}

export interface PerformanceAnalytics {
  observations: number;
  start: string | null;
  end: string | null;
  totalReturnPct: number | null;
  annualizedReturnPct: number | null;
  annualizedVolatilityPct: number | null;
  sharpeRatio: number | null;
  hacSharpeRatio: number | null;
  sortinoRatio: number | null;
  maxDrawdownPct: number | null;
  calmarRatio: number | null;
  historicalVaRPct: number | null;
  historicalCVaRPct: number | null;
  bestPeriodPct: number | null;
  worstPeriodPct: number | null;
  positivePeriodPct: number | null;
  skewness: number | null;
  excessKurtosis: number | null;
  confidence: 'INSUFFICIENT_SAMPLE' | 'LOW' | 'MODERATE';
  warnings: string[];
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const sampleStd = (values: number[]) => {
  if (values.length < 2) return null;
  const avg = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1));
};

function neweyWestLongRunVariance(values: number[], lag: number): number {
  const centered = values.map((value) => value - mean(values));
  const n = centered.length;
  let variance = centered.reduce((sum, value) => sum + value * value, 0) / n;
  for (let offset = 1; offset <= lag; offset += 1) {
    let covariance = 0;
    for (let i = offset; i < n; i += 1) covariance += centered[i] * centered[i - offset];
    covariance /= n;
    const bartlettWeight = 1 - offset / (lag + 1);
    variance += 2 * bartlettWeight * covariance;
  }
  return Math.max(0, variance);
}

function quantile(sorted: number[], probability: number): number {
  if (sorted.length === 0) throw new Error('Cannot calculate quantile of empty sample');
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

/**
 * Performance statistics for a strictly chronological, non-overlapping
 * periodic portfolio return series. Returns are decimal, not percentage.
 * The caller is responsible for supplying a consistent frequency and
 * correctly constructed portfolio-level returns.
 */
export function calculatePerformanceAnalytics(
  input: PeriodicReturn[],
  config: PerformanceAnalyticsConfig,
): PerformanceAnalytics {
  const periodsPerYear = config.periodsPerYear;
  const minimum = config.minimumObservations ?? 30;
  const confidence = config.varConfidence ?? 0.95;
  const requestedHacLag = config.hacLag;
  if (!Number.isInteger(periodsPerYear) || periodsPerYear < 1 || periodsPerYear > 366) {
    throw new Error('periodsPerYear must be an integer between 1 and 366');
  }
  if (!Number.isInteger(minimum) || minimum < 2) throw new Error('minimumObservations must be at least 2');
  if (!(confidence > 0.5 && confidence < 1)) throw new Error('varConfidence must be between 0.5 and 1');
  if (requestedHacLag !== undefined && (!Number.isInteger(requestedHacLag) || requestedHacLag < 0 || requestedHacLag > 50)) throw new Error('hacLag must be an integer between 0 and 50');

  const rows = input.map((row) => {
    const time = Date.parse(row.time);
    if (!Number.isFinite(time)) throw new Error(`Invalid return timestamp: ${row.time}`);
    if (!Number.isFinite(row.return) || row.return <= -1) throw new Error('Returns must be finite and greater than -100%');
    return { time, return: row.return, label: row.time };
  }).sort((a, b) => a.time - b.time);

  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i].time === rows[i - 1].time) throw new Error('Duplicate return timestamps are not allowed');
  }

  const warnings: string[] = [];
  if (rows.length < minimum) warnings.push(`Only ${rows.length} observations; at least ${minimum} are required for the configured confidence threshold.`);
  if (rows.length < 60) warnings.push('Short sample: tail-risk and annualized statistics may be unstable.');
  if (rows.length === 0) {
    return {
      observations: 0, start: null, end: null, totalReturnPct: null, annualizedReturnPct: null,
      annualizedVolatilityPct: null, sharpeRatio: null, hacSharpeRatio: null, sortinoRatio: null, maxDrawdownPct: null,
      calmarRatio: null, historicalVaRPct: null, historicalCVaRPct: null, bestPeriodPct: null,
      worstPeriodPct: null, positivePeriodPct: null, skewness: null, excessKurtosis: null,
      confidence: 'INSUFFICIENT_SAMPLE', warnings: ['No return observations supplied.'],
    };
  }

  const values = rows.map((row) => row.return);
  const riskFreeAnnual = config.annualRiskFreeRate ?? 0;
  if (!Number.isFinite(riskFreeAnnual) || riskFreeAnnual <= -1) throw new Error('annualRiskFreeRate must be finite and greater than -100%');
  const riskFreePeriod = Math.pow(1 + riskFreeAnnual, 1 / periodsPerYear) - 1;
  const excess = values.map((value) => value - riskFreePeriod);
  const avgExcess = mean(excess);
  const volatility = sampleStd(values);
  const excessVolatility = sampleStd(excess);
  const hacLag = requestedHacLag ?? Math.min(values.length - 1, Math.floor(4 * Math.pow(values.length / 100, 2 / 9)));
  const hacVariance = neweyWestLongRunVariance(excess, hacLag);
  const downside = Math.sqrt(mean(excess.map((value) => Math.min(0, value) ** 2)));
  let equity = 1;
  let peak = 1;
  let maxDrawdown = 0;
  for (const value of values) {
    equity *= 1 + value;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.min(maxDrawdown, equity / peak - 1);
  }
  const annualizedReturn = equity > 0 ? Math.pow(equity, periodsPerYear / values.length) - 1 : null;
  const sorted = [...values].sort((a, b) => a - b);
  const tailProbability = 1 - confidence;
  const varReturn = quantile(sorted, tailProbability);
  const tail = sorted.filter((value) => value <= varReturn);
  const avg = mean(values);
  const std = volatility ?? 0;
  const standardized = values.map((value) => (value - avg) / (std || 1));
  const skewness = std > 0 ? mean(standardized.map((value) => value ** 3)) : null;
  const excessKurtosis = std > 0 ? mean(standardized.map((value) => value ** 4)) - 3 : null;
  const enough = values.length >= minimum;
  const annualVol = volatility === null ? null : volatility * Math.sqrt(periodsPerYear);
  const annualized = annualizedReturn === null ? null : annualizedReturn;
  const maxDdPct = maxDrawdown * 100;

  if (values.some((value) => Math.abs(value) > 0.25)) warnings.push('One or more period returns exceed 25%; verify corporate actions, pricing and portfolio aggregation.');
  if (rows.length > 1) {
    const gaps = rows.slice(1).map((row, i) => row.time - rows[i].time);
    const medianGap = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
    if (gaps.some((gap) => gap > medianGap * 2.5)) warnings.push('Irregular observation spacing detected; annualization may be inappropriate for this series.');
  }

  return {
    observations: values.length,
    start: rows[0].label,
    end: rows[rows.length - 1].label,
    totalReturnPct: (equity - 1) * 100,
    annualizedReturnPct: annualized === null ? null : annualized * 100,
    annualizedVolatilityPct: annualVol === null ? null : annualVol * 100,
    sharpeRatio: enough && excessVolatility && excessVolatility > 0 ? avgExcess / excessVolatility * Math.sqrt(periodsPerYear) : null,
    hacSharpeRatio: enough && hacVariance > 0 ? avgExcess / Math.sqrt(hacVariance) * Math.sqrt(periodsPerYear) : null,
    sortinoRatio: enough && downside > 0 ? avgExcess / downside * Math.sqrt(periodsPerYear) : null,
    maxDrawdownPct: maxDdPct,
    calmarRatio: enough && maxDrawdown < 0 && annualized !== null ? annualized / Math.abs(maxDrawdown) : null,
    historicalVaRPct: -varReturn * 100,
    historicalCVaRPct: -mean(tail) * 100,
    bestPeriodPct: Math.max(...values) * 100,
    worstPeriodPct: Math.min(...values) * 100,
    positivePeriodPct: values.filter((value) => value > 0).length / values.length * 100,
    skewness,
    excessKurtosis,
    confidence: !enough ? 'INSUFFICIENT_SAMPLE' : values.length < 60 ? 'LOW' : 'MODERATE',
    warnings,
  };
}
