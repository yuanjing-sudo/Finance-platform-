import { SPY_BARS } from '../data/marketData.ts';
import { getSecurityByTicker, getSecurityUniverse } from './quantEngine.ts';
import type { RawPositionState } from './portfolioEngine.ts';

// ---------- Small Linear Algebra Helpers ----------

function invertMatrix(matrix: number[][]): number[][] {
  const n = matrix.length;
  const aug = matrix.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(aug[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) {
      // Ridge stabilize singular pivot defensively
      aug[col][col] += 1e-8;
    } else if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let j = 0; j < 2 * n; j++) {
        aug[r][j] -= factor * aug[col][j];
      }
    }
  }

  return aug.map((row) => row.slice(n));
}

function matMul(A: number[][], B: number[][]): number[][] {
  const rows = A.length;
  const inner = B.length;
  const cols = B[0].length;
  const out = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < inner; k++) {
      const a = A[i][k];
      for (let j = 0; j < cols; j++) {
        out[i][j] += a * B[k][j];
      }
    }
  }
  return out;
}

/**
 * Cholesky decomposition of symmetric positive-definite matrix Sigma = L * L^T.
 * Applies minimal adaptive diagonal ridge if sample covariance is near-singular.
 */
export function choleskyDecompose(matrix: number[][]): { L: number[][]; ridgeAdded: number } {
  const n = matrix.length;
  let ridge = 0;

  for (let attempt = 0; attempt < 8; attempt++) {
    const L = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    let ok = true;

    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) {
        let sum = matrix[i][j] + (i === j ? ridge : 0);
        for (let k = 0; k < j; k++) {
          sum -= L[i][k] * L[j][k];
        }
        if (i === j) {
          if (sum <= 1e-14) {
            ok = false;
            break;
          }
          L[i][j] = Math.sqrt(sum);
        } else {
          L[i][j] = sum / L[j][j];
        }
      }
      if (!ok) break;
    }

    if (ok) return { L, ridgeAdded: ridge };
    ridge = ridge === 0 ? 1e-8 : ridge * 10;
  }

  // Absolute fallback: diagonal sqrt
  const L = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? Math.sqrt(Math.max(matrix[i][i], 1e-8)) : 0)),
  );
  return { L, ridgeAdded: ridge };
}

function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

function twoSidedPValue(tStat: number): number {
  if (!Number.isFinite(tStat)) return 1;
  return Math.max(0.0001, Math.min(1, 2 * (1 - normalCdf(Math.abs(tStat)))));
}

// Deterministic seeded Box-Muller PRNG for reproducible tests and interactive UI
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianPair(rand: () => number): [number, number] {
  const u1 = Math.max(1e-12, rand());
  const u2 = rand();
  const mag = Math.sqrt(-2 * Math.log(u1));
  return [mag * Math.cos(2 * Math.PI * u2), mag * Math.sin(2 * Math.PI * u2)];
}

// ---------- Return Series & Factor Proxy Construction ----------

function computeLogReturnsByDate(bars: Array<{ time: string; close: number }>): Map<string, number> {
  const sorted = [...bars].sort((a, b) => a.time.localeCompare(b.time));
  const out = new Map<string, number>();
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].close;
    const curr = sorted[i].close;
    if (prev > 0 && curr > 0) {
      out.set(sorted[i].time, Math.log(curr / prev));
    }
  }
  return out;
}

function averageFactorReturn(date: string, maps: Array<Map<string, number>>): number | null {
  let sum = 0;
  let count = 0;
  for (const m of maps) {
    const v = m.get(date);
    if (v !== undefined && Number.isFinite(v)) {
      sum += v;
      count++;
    }
  }
  return count > 0 ? sum / count : null;
}

// ---------- Public Types ----------

export interface FactorCoefficientRow {
  factor: string;
  label: string;
  beta: number;
  seOls: number;
  seHc0: number;
  seHac: number;
  seInflationRatio: number; // seHac / seOls
  tStatOls: number;
  tStatHac: number;
  pValueOls: number;
  pValueHac: number;
  significantHac5Pct: boolean;
}

export interface HacFactorRegressionResult {
  ticker: string;
  observations: number;
  bandwidthLags: number;
  kernel: 'Bartlett (Newey-West HAC)';
  rSquared: number;
  adjRSquared: number;
  annualizedAlphaPct: number;
  annualizedResidualVolPct: number;
  durbinWatson: number;
  lag1Autocorr: number;
  autocorrWarning: boolean;
  coefficients: FactorCoefficientRow[];
  methodologyNote: string;
}

export interface CorrelatedMonteCarloResult {
  horizonDays: number;
  paths: number;
  startNav: number;
  choleskyDimension: number;
  ridgeStabilization: number;
  tickers: string[];
  weightsPct: number[];
  correlationMatrix: number[][];
  correlated: {
    var95Dollar: number;
    var95Pct: number;
    var99Dollar: number;
    var99Pct: number;
    cvar95Dollar: number;
    cvar95Pct: number;
    expectedReturnPct: number;
    annualizedVolPct: number;
    medianTerminalNav: number;
    p5TerminalNav: number;
    p95TerminalNav: number;
  };
  independentBaseline: {
    var95Pct: number;
    cvar95Pct: number;
    annualizedVolPct: number;
  };
  correlationTailPenaltyPct: number; // Correlated VaR95 - Independent VaR95
  realizedSimulatedCorrSample: { pair: string; target: number; simulated: number }[];
  fanSeries: Array<{
    day: number;
    p5: number;
    p25: number;
    p50: number;
    p75: number;
    p95: number;
    independentP5: number;
  }>;
  methodologyNote: string;
}

// ---------- 1. Newey-West HAC Multi-Factor Regression ----------

export function runHacFactorRegression(
  y: number[],
  X: number[][],
  factorNames: Array<{ factor: string; label: string }>,
  explicitBandwidth?: number,
): {
  rSquared: number;
  adjRSquared: number;
  durbinWatson: number;
  lag1Autocorr: number;
  residualStd: number;
  bandwidthLags: number;
  coefficients: FactorCoefficientRow[];
} {
  const n = y.length;
  const k = X[0].length;
  if (n <= k + 4) {
    throw new Error(`Insufficient observations (${n}) for ${k}-parameter HAC regression.`);
  }

  // X^T X
  const XtX = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const Xty = new Array<number>(k).fill(0);
  for (let t = 0; t < n; t++) {
    for (let i = 0; i < k; i++) {
      Xty[i] += X[t][i] * y[t];
      for (let j = 0; j < k; j++) {
        XtX[i][j] += X[t][i] * X[t][j];
      }
    }
  }

  const XtXInv = invertMatrix(XtX);
  const beta = new Array<number>(k).fill(0);
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) beta[i] += XtXInv[i][j] * Xty[j];
  }

  // Residuals
  const resid = new Array<number>(n).fill(0);
  let rss = 0;
  let meanY = 0;
  for (let t = 0; t < n; t++) meanY += y[t];
  meanY /= n;

  let tss = 0;
  for (let t = 0; t < n; t++) {
    let fitted = 0;
    for (let j = 0; j < k; j++) fitted += X[t][j] * beta[j];
    const e = y[t] - fitted;
    resid[t] = e;
    rss += e * e;
    tss += (y[t] - meanY) * (y[t] - meanY);
  }

  const s2 = rss / (n - k);
  const rSquared = tss > 0 ? Math.max(0, 1 - rss / tss) : 0;
  const adjRSquared = 1 - ((1 - rSquared) * (n - 1)) / (n - k);

  // Durbin-Watson & lag-1 residual autocorrelation
  let diffSqSum = 0;
  let covLag1 = 0;
  for (let t = 1; t < n; t++) {
    const d = resid[t] - resid[t - 1];
    diffSqSum += d * d;
    covLag1 += resid[t] * resid[t - 1];
  }
  const durbinWatson = rss > 0 ? diffSqSum / rss : 2;
  const lag1Autocorr = rss > 0 ? covLag1 / rss : 0;

  // White HC0 meat matrix: S0 = sum(e_t^2 x_t x_t^T)
  const S0 = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let t = 0; t < n; t++) {
    const e2 = resid[t] * resid[t];
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) {
        S0[i][j] += e2 * X[t][i] * X[t][j];
      }
    }
  }

  const dofScale = n / Math.max(1, n - k); // finite-sample HC1/HAC small-sample adjustment
  const vHc0 = matMul(matMul(XtXInv, S0), XtXInv);

  // Newey-West HAC Bartlett kernel bandwidth: floor(4 * (n / 100)^(2/9))
  const L =
    explicitBandwidth !== undefined
      ? Math.max(0, Math.min(Math.floor(n / 4), explicitBandwidth))
      : Math.max(1, Math.floor(4 * Math.pow(n / 100, 2 / 9)));

  const omega = S0.map((row) => [...row]);
  for (let lag = 1; lag <= L; lag++) {
    const weight = 1 - lag / (L + 1);
    for (let t = lag; t < n; t++) {
      const ee = resid[t] * resid[t - lag];
      for (let i = 0; i < k; i++) {
        for (let j = 0; j < k; j++) {
          omega[i][j] += weight * ee * (X[t][i] * X[t - lag][j] + X[t - lag][i] * X[t][j]);
        }
      }
    }
  }

  const vHac = matMul(matMul(XtXInv, omega), XtXInv);

  const coefficients: FactorCoefficientRow[] = factorNames.map((fn, j) => {
    const seOls = Math.sqrt(Math.max(1e-18, s2 * XtXInv[j][j]));
    const seHc0 = Math.sqrt(Math.max(1e-18, vHc0[j][j] * dofScale));
    const seHac = Math.sqrt(Math.max(1e-18, vHac[j][j] * dofScale));
    const b = beta[j];
    const tOls = b / seOls;
    const tHac = b / seHac;
    const pHac = twoSidedPValue(tHac);
    return {
      factor: fn.factor,
      label: fn.label,
      beta: Number(b.toFixed(4)),
      seOls: Number(seOls.toFixed(5)),
      seHc0: Number(seHc0.toFixed(5)),
      seHac: Number(seHac.toFixed(5)),
      seInflationRatio: Number((seHac / Math.max(seOls, 1e-12)).toFixed(2)),
      tStatOls: Number(tOls.toFixed(2)),
      tStatHac: Number(tHac.toFixed(2)),
      pValueOls: Number(twoSidedPValue(tOls).toFixed(4)),
      pValueHac: Number(pHac.toFixed(4)),
      significantHac5Pct: pHac < 0.05,
    };
  });

  return {
    rSquared: Number(rSquared.toFixed(4)),
    adjRSquared: Number(adjRSquared.toFixed(4)),
    durbinWatson: Number(durbinWatson.toFixed(3)),
    lag1Autocorr: Number(lag1Autocorr.toFixed(3)),
    residualStd: Math.sqrt(s2),
    bandwidthLags: L,
    coefficients,
  };
}

export function computeSecurityFactorHac(ticker: string): HacFactorRegressionResult | null {
  const sec = getSecurityByTicker(ticker);
  if (!sec) return null;

  const universe = getSecurityUniverse();
  const returnMap = computeLogReturnsByDate(sec.bars);
  const spyMap = computeLogReturnsByDate(SPY_BARS);

  const pickMaps = (tickers: string[]) =>
    tickers
      .filter((t) => t !== sec.ticker)
      .map((t) => universe.find((u) => u.ticker === t))
      .filter((u): u is NonNullable<typeof u> => Boolean(u))
      .map((u) => computeLogReturnsByDate(u.bars));

  const growthMaps = pickMaps(['NVDA', 'MSFT', 'META', 'AVGO', 'CRWD']);
  const defensiveMaps = pickMaps(['LLY', 'JNJ', 'COST', 'PG', 'UNH']);
  const powerMaps = pickMaps(['VST', 'CEG', 'GE', 'ETN', 'VRT']);

  const y: number[] = [];
  const X: number[][] = [];

  for (const [date, rStock] of returnMap.entries()) {
    const rSpy = spyMap.get(date);
    const rGrowth = averageFactorReturn(date, growthMaps);
    const rDef = averageFactorReturn(date, defensiveMaps);
    const rPwr = averageFactorReturn(date, powerMaps);
    if (rSpy === undefined || rGrowth === null || rDef === null || rPwr === null) continue;
    y.push(rStock);
    X.push([1, rSpy, rGrowth - rSpy, rDef - rSpy, rPwr - rSpy]);
  }

  const res = runHacFactorRegression(y, X, [
    { factor: 'ALPHA', label: 'Daily Intercept (Alpha)' },
    { factor: 'MKT', label: 'Market Beta (SPY)' },
    { factor: 'GROWTH', label: 'Mega-Cap Tech/AI Spread' },
    { factor: 'DEFENSIVE', label: 'Quality / Defensive Spread' },
    { factor: 'INFRA', label: 'Power & Industrial Infra Spread' },
  ]);

  const alphaRow = res.coefficients[0];
  const annualizedAlphaPct = Number(((Math.exp(alphaRow.beta * 252) - 1) * 100).toFixed(2));
  const annualizedResidualVolPct = Number((res.residualStd * Math.sqrt(252) * 100).toFixed(2));

  return {
    ticker: sec.ticker,
    observations: y.length,
    bandwidthLags: res.bandwidthLags,
    kernel: 'Bartlett (Newey-West HAC)',
    rSquared: res.rSquared,
    adjRSquared: res.adjRSquared,
    annualizedAlphaPct,
    annualizedResidualVolPct,
    durbinWatson: res.durbinWatson,
    lag1Autocorr: res.lag1Autocorr,
    autocorrWarning: res.durbinWatson < 1.55 || res.durbinWatson > 2.45,
    coefficients: res.coefficients,
    methodologyNote:
      'Multi-factor OLS regression using heteroskedasticity- and autocorrelation-consistent (Newey-West Bartlett kernel) covariance with finite-sample DoF scaling, compared directly against classical OLS and White HC0 standard errors.',
  };
}

// ---------- 2. Multivariate Correlated-Asset GBM Monte Carlo (Cholesky) ----------

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function computeCorrelatedMonteCarlo(
  cash: number,
  positions: RawPositionState[],
  options: { horizonDays?: number; paths?: number; seed?: number } = {},
): CorrelatedMonteCarloResult {
  const horizonDays = Math.min(252, Math.max(10, Math.round(options.horizonDays ?? 63)));
  const paths = Math.min(2500, Math.max(250, Math.round(options.paths ?? 1000)));
  const seed = options.seed ?? 20261224;

  const active = positions
    .map((p) => {
      const sec = getSecurityByTicker(p.ticker);
      if (!sec || p.shares <= 0) return null;
      return {
        ticker: sec.ticker,
        marketValue: sec.price * p.shares,
        retMap: computeLogReturnsByDate(sec.bars),
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const invested = active.reduce((acc, a) => acc + a.marketValue, 0);
  const startNav = Math.max(1, cash + invested);

  if (active.length === 0) {
    return {
      horizonDays,
      paths,
      startNav,
      choleskyDimension: 0,
      ridgeStabilization: 0,
      tickers: [],
      weightsPct: [],
      correlationMatrix: [],
      correlated: {
        var95Dollar: 0,
        var95Pct: 0,
        var99Dollar: 0,
        var99Pct: 0,
        cvar95Dollar: 0,
        cvar95Pct: 0,
        expectedReturnPct: 0,
        annualizedVolPct: 0,
        medianTerminalNav: startNav,
        p5TerminalNav: startNav,
        p95TerminalNav: startNav,
      },
      independentBaseline: { var95Pct: 0, cvar95Pct: 0, annualizedVolPct: 0 },
      correlationTailPenaltyPct: 0,
      realizedSimulatedCorrSample: [],
      fanSeries: [],
      methodologyNote: 'No active equity positions to simulate.',
    };
  }

  // Intersect dates present across all holdings
  const firstDates = [...active[0].retMap.keys()].sort();
  const commonDates = firstDates.filter((d) => active.every((a) => a.retMap.has(d)));
  const nObs = Math.max(2, commonDates.length);
  const m = active.length;

  const means = new Array<number>(m).fill(0);
  const series = active.map((a, i) => {
    const arr = commonDates.map((d) => a.retMap.get(d) ?? 0);
    means[i] = arr.reduce((s, v) => s + v, 0) / nObs;
    return arr;
  });

  // Shrinkage-stabilized drift (damp historical sample mean 40% toward conservative 8% annual equity drift)
  const dailyPrior = Math.log(1.08) / 252;
  const mu = means.map((x) => 0.6 * x + 0.4 * dailyPrior);

  // Sample covariance matrix Sigma
  const cov = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  for (let i = 0; i < m; i++) {
    for (let j = i; j < m; j++) {
      let s = 0;
      for (let t = 0; t < nObs; t++) {
        s += (series[i][t] - means[i]) * (series[j][t] - means[j]);
      }
      const v = s / Math.max(1, nObs - 1);
      cov[i][j] = v;
      cov[j][i] = v;
    }
  }

  const stds = cov.map((row, i) => Math.sqrt(Math.max(row[i], 1e-10)));
  const corrMatrix = cov.map((row, i) =>
    row.map((val, j) => Number(Math.max(-1, Math.min(1, val / (stds[i] * stds[j]))).toFixed(3))),
  );

  // Cholesky factor L such that L L^T = Sigma
  const { L, ridgeAdded } = choleskyDecompose(cov);

  // Weights relative to total NAV (including cash buffer)
  const weights = active.map((a) => a.marketValue / startNav);
  const cashFrac = Math.max(0, cash / startNav);
  const driftAdj = mu.map((mVal, i) => mVal - 0.5 * cov[i][i]);

  // Simulate both correlated (L * z) and independent (diag * z) paths
  const rand = mulberry32(seed);
  const checkpoints = Array.from({ length: 10 }, (_, idx) =>
    Math.max(1, Math.round(((idx + 1) / 10) * horizonDays)),
  );
  const uniqueCheckpoints = [...new Set(checkpoints)];

  const corrBuckets = new Map<number, number[]>();
  const indBuckets = new Map<number, number[]>();
  for (const cp of uniqueCheckpoints) {
    corrBuckets.set(cp, []);
    indBuckets.set(cp, []);
  }

  const terminalCorrReturns: number[] = [];
  const terminalIndReturns: number[] = [];
  const terminalAssetLogRets: number[][] = Array.from({ length: m }, () => []);

  for (let p = 0; p < paths; p++) {
    const corrPrices = active.map((a) => a.marketValue);
    const indPrices = active.map((a) => a.marketValue);
    const cumLogRet = new Array<number>(m).fill(0);

    for (let d = 1; d <= horizonDays; d++) {
      const z: number[] = [];
      while (z.length < m) {
        const [g1, g2] = gaussianPair(rand);
        z.push(g1);
        if (z.length < m) z.push(g2);
      }

      for (let i = 0; i < m; i++) {
        let eps = 0;
        for (let k = 0; k <= i; k++) eps += L[i][k] * z[k];
        const stepCorr = driftAdj[i] + eps;
        const stepInd = driftAdj[i] + stds[i] * z[i];
        corrPrices[i] *= Math.exp(stepCorr);
        indPrices[i] *= Math.exp(stepInd);
        cumLogRet[i] += stepCorr;
      }

      if (corrBuckets.has(d)) {
        const navCorr = cash + corrPrices.reduce((s, v) => s + v, 0);
        const navInd = cash + indPrices.reduce((s, v) => s + v, 0);
        corrBuckets.get(d)!.push(navCorr);
        indBuckets.get(d)!.push(navInd);
      }
    }

    const finalCorr = cash + corrPrices.reduce((s, v) => s + v, 0);
    const finalInd = cash + indPrices.reduce((s, v) => s + v, 0);
    terminalCorrReturns.push((finalCorr - startNav) / startNav);
    terminalIndReturns.push((finalInd - startNav) / startNav);
    for (let i = 0; i < m; i++) terminalAssetLogRets[i].push(cumLogRet[i]);
  }

  terminalCorrReturns.sort((a, b) => a - b);
  terminalIndReturns.sort((a, b) => a - b);

  const p5Corr = percentile(terminalCorrReturns, 0.05);
  const p1Corr = percentile(terminalCorrReturns, 0.01);
  const tailSliceCorr = terminalCorrReturns.slice(0, Math.max(1, Math.floor(paths * 0.05)));
  const cvarCorr = tailSliceCorr.reduce((s, v) => s + v, 0) / tailSliceCorr.length;

  const p5Ind = percentile(terminalIndReturns, 0.05);
  const tailSliceInd = terminalIndReturns.slice(0, Math.max(1, Math.floor(paths * 0.05)));
  const cvarInd = tailSliceInd.reduce((s, v) => s + v, 0) / tailSliceInd.length;

  // Portfolio analytical annualized vol (correlated vs diagonal)
  let portVarCorr = 0;
  let portVarInd = 0;
  for (let i = 0; i < m; i++) {
    portVarInd += weights[i] * weights[i] * cov[i][i];
    for (let j = 0; j < m; j++) {
      portVarCorr += weights[i] * weights[j] * cov[i][j];
    }
  }

  const fanSeries = [
    {
      day: 0,
      p5: Math.round(startNav),
      p25: Math.round(startNav),
      p50: Math.round(startNav),
      p75: Math.round(startNav),
      p95: Math.round(startNav),
      independentP5: Math.round(startNav),
    },
    ...uniqueCheckpoints.map((cp) => {
      const sCorr = [...(corrBuckets.get(cp) ?? [])].sort((a, b) => a - b);
      const sInd = [...(indBuckets.get(cp) ?? [])].sort((a, b) => a - b);
      return {
        day: cp,
        p5: Math.round(percentile(sCorr, 0.05)),
        p25: Math.round(percentile(sCorr, 0.25)),
        p50: Math.round(percentile(sCorr, 0.5)),
        p75: Math.round(percentile(sCorr, 0.75)),
        p95: Math.round(percentile(sCorr, 0.95)),
        independentP5: Math.round(percentile(sInd, 0.05)),
      };
    }),
  ];

  // Validate realized simulated correlation on top 3 pairs
  const realizedSamples: { pair: string; target: number; simulated: number }[] = [];
  for (let i = 0; i < Math.min(m, 3); i++) {
    for (let j = i + 1; j < Math.min(m, 4); j++) {
      if (realizedSamples.length >= 3) break;
      const a = terminalAssetLogRets[i];
      const b = terminalAssetLogRets[j];
      const ma = a.reduce((s, v) => s + v, 0) / a.length;
      const mb = b.reduce((s, v) => s + v, 0) / b.length;
      let covAB = 0;
      let va = 0;
      let vb = 0;
      for (let t = 0; t < a.length; t++) {
        const da = a[t] - ma;
        const db = b[t] - mb;
        covAB += da * db;
        va += da * da;
        vb += db * db;
      }
      const simCorr = va > 0 && vb > 0 ? covAB / Math.sqrt(va * vb) : 0;
      realizedSamples.push({
        pair: `${active[i].ticker}/${active[j].ticker}`,
        target: corrMatrix[i][j],
        simulated: Number(simCorr.toFixed(3)),
      });
    }
  }

  const var95Pct = Number((Math.max(0, -p5Corr) * 100).toFixed(2));
  const indVar95Pct = Number((Math.max(0, -p5Ind) * 100).toFixed(2));
  const meanTerminal = terminalCorrReturns.reduce((s, v) => s + v, 0) / terminalCorrReturns.length;

  return {
    horizonDays,
    paths,
    startNav: Math.round(startNav),
    choleskyDimension: m,
    ridgeStabilization: ridgeAdded,
    tickers: active.map((a) => a.ticker),
    weightsPct: active.map((a) => Number(((a.marketValue / startNav) * 100).toFixed(1))),
    correlationMatrix: corrMatrix,
    correlated: {
      var95Dollar: Math.round(Math.max(0, -p5Corr) * startNav),
      var95Pct,
      var99Dollar: Math.round(Math.max(0, -p1Corr) * startNav),
      var99Pct: Number((Math.max(0, -p1Corr) * 100).toFixed(2)),
      cvar95Dollar: Math.round(Math.max(0, -cvarCorr) * startNav),
      cvar95Pct: Number((Math.max(0, -cvarCorr) * 100).toFixed(2)),
      expectedReturnPct: Number((meanTerminal * 100).toFixed(2)),
      annualizedVolPct: Number((Math.sqrt(Math.max(0, portVarCorr) * 252) * 100).toFixed(2)),
      medianTerminalNav: Math.round(startNav * (1 + percentile(terminalCorrReturns, 0.5))),
      p5TerminalNav: Math.round(startNav * (1 + p5Corr)),
      p95TerminalNav: Math.round(startNav * (1 + percentile(terminalCorrReturns, 0.95))),
    },
    independentBaseline: {
      var95Pct: indVar95Pct,
      cvar95Pct: Number((Math.max(0, -cvarInd) * 100).toFixed(2)),
      annualizedVolPct: Number((Math.sqrt(Math.max(0, portVarInd) * 252) * 100).toFixed(2)),
    },
    correlationTailPenaltyPct: Number((var95Pct - indVar95Pct).toFixed(2)),
    realizedSimulatedCorrSample: realizedSamples,
    fanSeries,
    methodologyNote: `Correlated ${m}-asset GBM simulation (${paths.toLocaleString()} paths, ${horizonDays} trading days, ${(cashFrac * 100).toFixed(1)}% cash buffer) via Cholesky factor L of the empirical ${nObs}-day log-return covariance matrix vs. diagonal independent baseline.`,
  };
}
