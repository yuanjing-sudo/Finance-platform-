/**
 * Independent quality gates for the quantitative research platform.
 *
 * These routines are deterministic diagnostics. They deliberately fail closed on
 * invalid temporal, numerical, or provenance contracts and never label a model
 * production-approved automatically.
 */
export type QAObservation = {
  securityId: string; ticker: string; time: string; availableAt: string; ingestedAt: string; adjustmentAsOf: string;
  adjustmentBasis: 'SPLIT_AND_DISTRIBUTION_ADJUSTED' | 'SPLIT_ADJUSTED' | 'UNADJUSTED' | 'UNKNOWN';
  open: number; high: number; low: number; close: number; adjustedClose: number;
  volume: number; currency: string; source: string; sourceDatasetId: string; sourceRecordId: string;
};
const isFiniteNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const timestamp = (x: string) => {
  const n = Date.parse(x);
  return Number.isFinite(n) && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d{2}:\d{2})$/i.test(x) ? n : NaN;
};
const average = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
const sampleVariance = (x: number[]) => {
  if (x.length < 2) return 0;
  const m = average(x);
  return x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1);
};
const quantileSorted = (x: number[], p: number) => {
  const k = (x.length - 1) * p, lo = Math.floor(k), hi = Math.ceil(k);
  return x[lo] + (x[hi] - x[lo]) * (k - lo);
};

/** Validates OHLCV, permanent-ID, source and point-in-time availability contracts. */
export function auditMarketData(rows: QAObservation[], decisionAsOf: string, expectedSessionsBySecurity: Record<string, number> = {}) {
  const cutoff = timestamp(decisionAsOf);
  if (!Number.isFinite(cutoff) || !Array.isArray(rows) || rows.length === 0 || rows.length > 500000)
    throw new Error("A valid decision timestamp and 1–500,000 observations are required.");
  const errors: string[] = [], warnings: string[] = [], seen = new Map<string, number>(), sourceRecords = new Map<string, number>(), duplicateFirstIndexes = new Set<number>();
  const lastBySecurity = new Map<string, number>();
  const observedBySecurity = new Map<string, number>();
  let pointInTimeViolations = 0, malformedBars = 0, duplicateBars = 0, duplicateSourceRecords = 0;
  for (const [i, r] of rows.entries()) {
    const label = `${r.ticker || "?"}[${i}]`;
    const t = timestamp(r.time), available = timestamp(r.availableAt), ingested = timestamp(r.ingestedAt), adjusted = timestamp(r.adjustmentAsOf);
    if (!r.securityId?.trim() || !r.ticker?.trim() || !r.source?.trim() || !r.sourceDatasetId?.trim() || !r.sourceRecordId?.trim() || !/^[A-Z]{3}$/.test(r.currency) || !r.adjustmentBasis)
      errors.push(`${label}: missing permanent ID, ticker, source or ISO currency.`);
    const sourceKey = `${r.source}|${r.sourceDatasetId}|${r.sourceRecordId}`;
    const sourceFirstIndex = sourceRecords.get(sourceKey);
    if (sourceFirstIndex !== undefined) { duplicateSourceRecords++; duplicateFirstIndexes.add(sourceFirstIndex); errors.push(`${label}: duplicate vendor source-record identity.`); }
    else sourceRecords.set(sourceKey, i);
    const key = `${r.securityId}|${Number.isFinite(t) ? new Date(t).toISOString() : r.time}`;
    const firstSeenIndex = seen.get(key);
    if (firstSeenIndex !== undefined) { duplicateBars++; duplicateFirstIndexes.add(firstSeenIndex); errors.push(`${label}: duplicate security/session key.`); }
    else { seen.set(key, i); if (Number.isFinite(t)) observedBySecurity.set(r.securityId, (observedBySecurity.get(r.securityId) ?? 0) + 1); }
    if (![t, available, ingested, adjusted].every(Number.isFinite)) {
      malformedBars++; errors.push(`${label}: invalid timestamp; use timezone-qualified ISO-8601.`);
    } else {
      if (t > cutoff || available > cutoff || ingested > cutoff || adjusted > cutoff || available < t || ingested < available || adjusted < t) { pointInTimeViolations++; errors.push(`${label}: bar, availability, ingestion or adjustment vintage violates point-in-time ordering.`); }
      if (r.adjustmentBasis !== 'SPLIT_AND_DISTRIBUTION_ADJUSTED') errors.push(`${label}: total-return analysis requires split-and-distribution-adjusted prices.`);
      const prior = lastBySecurity.get(r.securityId);
      if (prior !== undefined && t <= prior) errors.push(`${label}: sessions are not strictly chronological for permanent security ID.`);
      lastBySecurity.set(r.securityId, t);
    }
    const nums = [r.open, r.high, r.low, r.close, r.adjustedClose, r.volume];
    if (nums.some(x => !isFiniteNumber(x)) || r.open <= 0 || r.high <= 0 || r.low <= 0 ||
        r.close <= 0 || r.adjustedClose <= 0 || r.volume < 0 ||
        r.high < Math.max(r.open, r.close, r.low) || r.low > Math.min(r.open, r.close)) {
      malformedBars++; errors.push(`${label}: invalid OHLCV or adjusted-close relationship.`);
    }
  }
  let missingExpectedSessions = 0;
  for (const [securityId, expected] of Object.entries(expectedSessionsBySecurity)) {
    const observed = observedBySecurity.get(securityId) ?? 0;
    if (!Number.isInteger(expected) || expected < observed || expected < 1) errors.push(`${securityId}: invalid expected-session count.`);
    else if (expected > observed) {
      missingExpectedSessions += expected - observed;
      errors.push(`${securityId}: ${expected - observed} expected sessions are missing.`);
    }
  }
  const expectedTotal = Object.values(expectedSessionsBySecurity).reduce((sum, x) => sum + (Number.isInteger(x) && x > 0 ? x : 0), 0);
  const invalidIndexes = new Set(errors.map(e => Number(e.match(/\[(\d+)\]/)?.[1])).filter(Number.isFinite));
  for (const i of duplicateFirstIndexes) invalidIndexes.add(i);
  if (Object.keys(expectedSessionsBySecurity).length === 0) warnings.push("Expected-session calendars were not supplied; missing-session completeness was not assessed.");
  else if ([...observedBySecurity.keys()].some(id => expectedSessionsBySecurity[id] === undefined)) warnings.push("Expected-session calendar coverage is incomplete for one or more observed securities.");
  if (rows.length < 100) warnings.push("Small sample: data-quality pass does not establish historical coverage.");
  if (rows.some(r => r.volume === 0)) warnings.push("Zero-volume sessions exist; assess halts, stale marks and illiquidity.");
  return {
    passed: errors.length === 0, observations: rows.length, errors, warnings,
    counts: { pointInTimeViolations, malformedBars, duplicateBars, duplicateSourceRecords, invalidObservations: invalidIndexes.size, missingExpectedSessions },
    coverage: { validObservationPct: 100 * (rows.length - invalidIndexes.size) / rows.length, expectedSessionCoveragePct: expectedTotal > 0 ? 100 * (expectedTotal - missingExpectedSessions) / expectedTotal : null },
    expectedSessionsBySecurity, sourceLineage: { vendors: [...new Set(rows.map(r=>r.source))].slice(0,50), vendorCount: new Set(rows.map(r=>r.source)).size, datasetIds: [...new Set(rows.map(r=>r.sourceDatasetId))].slice(0,100), datasetCount: new Set(rows.map(r=>r.sourceDatasetId)).size, uniqueSourceRecords: sourceRecords.size },
    policy: "No forward-fill, silent ticker-based identity joins, non-total-return-adjusted prices, or post-decision availability is permitted."
  };
}

export type CandidateReturnSeries = { id: string; returns: { time: string; value: number }[] };
/**
 * Expanding/rolling model-selection evaluation. Candidate selection is performed
 * on training rows only; a purge gap separates training from each test segment.
 * Candidate returns must themselves be generated by point-in-time, frozen rules.
 */
export function runNestedWalkForward(
  candidates: CandidateReturnSeries[],
  opts: { trainWindow: number; testWindow: number; step: number; purge: number; periodsPerYear: number; costBps: number; slippageBps: number }
) {
  if (candidates.length < 2 || candidates.length > 30 || new Set(candidates.map(x => x.id)).size !== candidates.length)
    throw new Error("Provide 2–30 uniquely identified candidate strategies.");
  const n = candidates[0].returns.length;
  if (!Number.isInteger(n) || n < 160 || candidates.some(c => c.returns.length !== n))
    throw new Error("Candidate return histories must be aligned and contain at least 160 observations.");
  const referenceTimes = candidates[0].returns.map(r => timestamp(r.time));
  for (const c of candidates) {
    let prior = -Infinity;
    for (const [i, r] of c.returns.entries()) {
      const t = timestamp(r.time);
      if (!Number.isFinite(t) || t <= prior || !isFiniteNumber(r.value) || r.value <= -1)
        throw new Error(`Candidate ${c.id} has invalid, non-chronological or non-finite returns.`);
      if (t !== referenceTimes[i]) throw new Error('Candidate return streams must share identical normalized timestamps.');
      prior = t;
    }
  }
  const { trainWindow, testWindow, step, purge, periodsPerYear, costBps, slippageBps } = opts;
  if (![trainWindow, testWindow, step, purge, periodsPerYear].every(Number.isInteger) ||
      trainWindow < 80 || testWindow < 10 || step < testWindow || purge < 0 ||
      trainWindow + purge + testWindow > n || periodsPerYear < 1 || periodsPerYear > 366 ||
      !isFiniteNumber(costBps) || costBps < 0 || costBps > 500 ||
      !isFiniteNumber(slippageBps) || slippageBps < 0 || slippageBps > 500)
    throw new Error("Invalid nested walk-forward windows, purge, annualization or cost assumptions.");
  const folds: any[] = [], aggregate: number[] = [];
  let trainEnd = trainWindow;
  while (trainEnd + purge + testWindow <= n) {
    const trainStart = Math.max(0, trainEnd - trainWindow);
    const testStart = trainEnd + purge, testEnd = testStart + testWindow;
    const scored = candidates.map(c => {
      const x = c.returns.slice(trainStart, trainEnd).map(r => r.value);
      const sd = Math.sqrt(sampleVariance(x));
      return { id: c.id, trainSharpe: sd > 0 ? average(x) / sd * Math.sqrt(periodsPerYear) : -Infinity };
    }).sort((a, b) => b.trainSharpe - a.trainSharpe);
    const selected = scored[0];
    const gross = candidates.find(c => c.id === selected.id)!.returns.slice(testStart, testEnd).map(r => r.value);
    const net = gross.map(r => r - 2 * (costBps + slippageBps) / 10000);
    if (net.some(r => !Number.isFinite(r) || r <= -1)) throw new Error('Transaction costs produce an invalid return at or below -100%.');
    const growth = net.reduce((v, r) => v * (1 + r), 1) - 1;
    aggregate.push(...net);
    folds.push({
      fold: folds.length + 1, selectedCandidate: selected.id, trainStart: candidates[0].returns[trainStart].time,
      trainEnd: candidates[0].returns[trainEnd - 1].time, testStart: candidates[0].returns[testStart].time,
      testEnd: candidates[0].returns[testEnd - 1].time, purgeObservations: purge,
      trainSharpe: selected.trainSharpe, testReturnPct: growth * 100,
      testMeanReturnPct: average(net) * 100, testVolatilityPct: Math.sqrt(sampleVariance(net)) * 100,
      testPositiveRatePct: net.filter(x => x > 0).length / net.length * 100
    });
    trainEnd += step;
  }
  if (folds.length < 3) throw new Error("At least three non-overlapping out-of-sample folds are required.");
  let nav = 1, peak = 1, maxDrawdown = 0;
  for (const r of aggregate) { nav *= 1 + r; peak = Math.max(peak, nav); maxDrawdown = Math.min(maxDrawdown, nav / peak - 1); }
  const vol = Math.sqrt(sampleVariance(aggregate));
  return {
    folds, foldWindows: folds.map(f => ({start:f.testStart,end:f.testEnd})), foldCount: folds.length, selectedCandidateCounts: candidates.map(c => ({ id: c.id, selections: folds.filter(f => f.selectedCandidate === c.id).length })),
    outOfSampleObservations: aggregate.length, compoundedNetReturnPct: (nav - 1) * 100,
    annualizedVolatilityPct: vol * Math.sqrt(periodsPerYear) * 100,
    annualizedSharpeZeroRf: vol > 0 ? average(aggregate) / vol * Math.sqrt(periodsPerYear) : null,
    maxDrawdownPct: -maxDrawdown * 100,
    assumptions: { trainWindow, testWindow, step, purge, costBps, slippageBps },
    warnings: [
      "Selection is train-only and test windows do not overlap. Purge is measured in observations, not calendar days.",
      "This evaluates supplied candidate return streams; it cannot repair look-ahead already embedded in how those streams were generated.",
      "No borrow, market impact, partial fills, capacity, taxes or portfolio-level cross-sectional competition is simulated."
    ]
  };
}

/** Jacobi eigenvalue diagnostic for a real symmetric matrix (small matrices only). */
export function verifySymmetricMatrix(matrix: number[][], tolerance = 1e-10) {
  const n = matrix.length;
  if (n < 1 || n > 50 || matrix.some(r => r.length !== n || r.some(x => !isFiniteNumber(x))) ||
      !isFiniteNumber(tolerance) || tolerance <= 0 || tolerance > 1e-3)
    throw new Error("Matrix must be finite, square (1–50) with a valid tolerance.");
  let asymmetry = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++)
    asymmetry = Math.max(asymmetry, Math.abs(matrix[i][j] - matrix[j][i]));
  if (asymmetry > tolerance) throw new Error("Matrix is not symmetric within tolerance.");
  const a = matrix.map(r => [...r]);
  let converged = false;
  for (let sweep = 0; sweep < 100 * n * n; sweep++) {
    let p = 0, q = 0, largest = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++)
      if (Math.abs(a[i][j]) > largest) { largest = Math.abs(a[i][j]); p = i; q = j; }
    if (largest <= tolerance) { converged = true; break; }
    const theta = .5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
    const c = Math.cos(theta), s = Math.sin(theta), app = a[p][p], aqq = a[q][q], apq = a[p][q];
    a[p][p] = c*c*app - 2*s*c*apq + s*s*aqq;
    a[q][q] = s*s*app + 2*s*c*apq + c*c*aqq;
    a[p][q] = a[q][p] = 0;
    for (let k = 0; k < n; k++) if (k !== p && k !== q) {
      const akp = a[k][p], akq = a[k][q];
      a[k][p] = a[p][k] = c*akp - s*akq;
      a[k][q] = a[q][k] = s*akp + c*akq;
    }
  }
  if (!converged) throw new Error("Jacobi eigenvalue routine did not converge within its iteration budget.");
  const eigenvalues = a.map((r, i) => r[i]).sort((x, y) => x - y);
  const scale = Math.max(1, ...eigenvalues.map(Math.abs));
  const minEigenvalue = eigenvalues[0], maxEigenvalue = eigenvalues[n - 1];
  return {
    symmetric: true, asymmetry, eigenvalues, minEigenvalue, maxEigenvalue,
    positiveSemidefinite: minEigenvalue >= -tolerance * scale,
    conditionNumber: minEigenvalue > tolerance * scale ? maxEigenvalue / minEigenvalue : null,
    warning: "Eigenvalue checks are numerical diagnostics; near-singular covariance estimates remain unstable."
  };
}

/**
 * Empirical VaR/ES plus a peaks-over-threshold Hill tail-index diagnostic.
 * EVT estimates are withheld unless the exceedance sample is large enough.
 */
export function calculateExtremeTailRisk(returns: number[], confidence = .99, minimumExceedances = 30) {
  if (returns.length < 250 || returns.length > 100000 || returns.some(x => !isFiniteNumber(x) || x <= -1) ||
      !isFiniteNumber(confidence) || confidence < .95 || confidence >= .999 ||
      !Number.isInteger(minimumExceedances) || minimumExceedances < 20 || minimumExceedances > 500)
    throw new Error("Extreme-tail analysis requires 250+ valid returns, confidence 95–99.9%, and 20–500 minimum exceedances.");
  const losses = returns.map(r => -r).filter(x => x > 0).sort((a, b) => a - b);
  if (losses.length === 0) return { observations: returns.length, lossObservations: 0, confidence, empiricalVaRPct: 0, empiricalExpectedShortfallPct: 0, thresholdPct: null, exceedanceCount: 0, hillTailIndex: null, peaksOverThresholdVaRPct: null, evtAvailable: false, warnings: ["No negative-return observations exist in the supplied sample; empirical loss tail and EVT cannot be estimated."] };
  const threshold = quantileSorted(losses, .9);
  const exceedances = losses.filter(x => x > threshold);
  const empiricalVaR = quantileSorted(losses, confidence);
  const tail = losses.filter(x => x >= empiricalVaR);
  const hill = exceedances.length >= minimumExceedances
    ? average(exceedances.map(x => Math.log(x / threshold))) : null;
  const tailIndex = hill !== null && hill > 0 ? 1 / hill : null;
  const beta = hill !== null ? average(exceedances.map(x => x - threshold)) : null;
  const ratio = exceedances.length / (losses.length * (1 - confidence));
  const evtCandidate = hill !== null && beta !== null && hill > 0 && ratio > 1
    ? threshold + beta / hill * (Math.pow(ratio, hill) - 1) : null;
  const evtVaR = evtCandidate !== null && Number.isFinite(evtCandidate) ? evtCandidate : null;
  return {
    observations: returns.length, lossObservations: losses.length, confidence,
    empiricalVaRPct: empiricalVaR * 100,
    empiricalExpectedShortfallPct: (tail.length ? average(tail) : empiricalVaR) * 100,
    thresholdPct: threshold * 100, exceedanceCount: exceedances.length,
    hillTailIndex: tailIndex, peaksOverThresholdVaRPct: evtVaR === null ? null : evtVaR * 100,
    evtAvailable: evtVaR !== null,
    warnings: [
      "Hill/POT estimates are highly threshold- and sample-sensitive; the estimate is diagnostic, not a reliable tail guarantee.",
      "Returns are treated as one-period portfolio returns. Overlapping horizons, volatility clustering and regime changes are not modelled.",
      "Use filtered EVT, threshold-stability plots and independent crisis validation before operational use.",
      ...(evtVaR === null ? ["EVT estimate withheld: too few exceedances or an unstable/non-finite tail extrapolation."] : [])
    ]
  };
}

/** Conservative challenger gate. It returns review eligibility, never automatic promotion. */
export function evaluateModelChallenger(input: {
  championReturns: { time: string; value: number }[]; challengerReturns: { time: string; value: number }[]; periodsPerYear: number;
  championMaxDrawdownPct: number; challengerMaxDrawdownPct: number;
  featureDriftPsi: number; dataCompleteness: number; foldWindows: { start: string; end: string }[];
}) {
  const n = input.championReturns.length;
  if (n < 100 || n > 10000 || input.challengerReturns.length !== n ||
      !Number.isInteger(input.periodsPerYear) || input.periodsPerYear < 1 || input.periodsPerYear > 366 ||
      [input.championMaxDrawdownPct, input.challengerMaxDrawdownPct, input.featureDriftPsi, input.dataCompleteness]
        .some(x => !isFiniteNumber(x)) || input.championMaxDrawdownPct < 0 || input.challengerMaxDrawdownPct < 0 ||
      input.featureDriftPsi < 0 || input.dataCompleteness < 0 || input.dataCompleteness > 1 ||
      !Array.isArray(input.foldWindows) || input.foldWindows.length > 100)
    throw new Error("Invalid paired OOS challenger evaluation inputs.");
  let priorFoldEnd = -Infinity;
  const foldIntervals: { start: number; end: number }[] = [];
  for (const fold of input.foldWindows) {
    const start = timestamp(fold.start), end = timestamp(fold.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || start <= priorFoldEnd)
      throw new Error("OOS fold windows must be timezone-qualified, chronological and non-overlapping.");
    priorFoldEnd = end;
    foldIntervals.push({start,end});
  }
  let prior = -Infinity;
  for (let i = 0; i < n; i++) {
    const ct = timestamp(input.championReturns[i].time), nt = timestamp(input.challengerReturns[i].time);
    if (!Number.isFinite(ct) || !Number.isFinite(nt) || ct <= prior || ct !== nt ||
        !isFiniteNumber(input.championReturns[i].value) || input.championReturns[i].value <= -1 ||
        !isFiniteNumber(input.challengerReturns[i].value) || input.challengerReturns[i].value <= -1)
      throw new Error("Champion and challenger returns must be finite, strictly chronological and exactly timestamp-aligned.");
    prior = ct;
  }
  if (foldIntervals.some(f => !input.championReturns.some(r => { const t=timestamp(r.time); return t>=f.start && t<=f.end; })) || input.championReturns.some(r => { const t=timestamp(r.time); return !foldIntervals.some(f=>t>=f.start&&t<=f.end); }))
    throw new Error('Every paired OOS return must belong to exactly one declared non-overlapping fold window.');
  const diff = input.challengerReturns.map((x, i) => x.value - input.championReturns[i].value);
  const foldSegments = foldIntervals.map(f => diff.filter((_,i)=>{const t=timestamp(input.championReturns[i].time);return t>=f.start&&t<=f.end;}));
  if (foldSegments.some(s => s.length < 10)) throw new Error('Each independent OOS fold must contain at least ten paired observations.');
  const meanDiff = average(diff), sdDiff = Math.sqrt(sampleVariance(diff));
  // Newey-West HAC variance of the mean. Autocovariances are accumulated
  // within each outer fold only; no artificial adjacency is introduced at fold boundaries.
  const hacBandwidth = Math.min(
    Math.max(0, Math.floor(4 * Math.pow(n / 100, 2 / 9))),
    Math.max(0, ...foldSegments.map(segment => segment.length - 1)),
  );
  const centeredSegments = foldSegments.map(segment => segment.map(value => value - meanDiff));
  let longRunVariance = centeredSegments.reduce((sum, segment) =>
    sum + segment.reduce((acc, value) => acc + value * value, 0), 0) / n;
  for (let lag = 1; lag <= hacBandwidth; lag++) {
    let covariance = 0;
    for (const segment of centeredSegments) {
      for (let i = lag; i < segment.length; i++) covariance += segment[i] * segment[i - lag];
    }
    covariance /= n;
    const bartlettWeight = 1 - lag / (hacBandwidth + 1);
    longRunVariance += 2 * bartlettWeight * covariance;
  }
  // Finite-sample correction; tiny negative estimates from round-off are floored at zero.
  longRunVariance = Math.max(0, longRunVariance) * n / (n - 1);
  const hacStandardError = Math.sqrt(longRunVariance / n);
  const hacStatistic = hacStandardError > 0 ? meanDiff / hacStandardError : meanDiff > 0 ? null : 0;
  const hacConfidenceInterval95 = [
    meanDiff - 1.959963984540054 * hacStandardError,
    meanDiff + 1.959963984540054 * hacStandardError,
  ];
  const foldDiagnostics = foldSegments.map((segment, index) => ({
    fold: index + 1,
    observations: segment.length,
    meanDifferenceBps: average(segment) * 10000,
    positiveObservationPct: segment.filter(value => value > 0).length / segment.length * 100,
    compoundedDifferencePct: (segment.reduce((nav, value) => nav * (1 + value), 1) - 1) * 100,
  }));
  let rngState = 0x6d2b79f5;
  const random = () => { rngState = Math.imul(rngState ^ (rngState >>> 15), rngState | 1); rngState ^= rngState + Math.imul(rngState ^ (rngState >>> 7), rngState | 61); return ((rngState ^ (rngState >>> 14)) >>> 0) / 4294967296; };
  const blockLength = Math.max(1, Math.min(Math.floor(Math.sqrt(n)), ...foldSegments.map(s=>s.length))), bootstrapMeans: number[] = [];
  for (let b = 0; b < 1000; b++) {
    const sample: number[] = [];
    for (const segment of foldSegments) {
      const foldSample: number[] = [];
      while (foldSample.length < segment.length) {
        const start = Math.floor(random() * (segment.length - blockLength + 1));
        for (let j = 0; j < blockLength && foldSample.length < segment.length; j++) foldSample.push(segment[start + j]);
      }
      sample.push(...foldSample);
    }
    bootstrapMeans.push(average(sample));
  }
  bootstrapMeans.sort((a,b)=>a-b);
  const bootstrapInterval = [bootstrapMeans[Math.floor(.025*(bootstrapMeans.length-1))],bootstrapMeans[Math.floor(.975*(bootstrapMeans.length-1))]];
  const nonInferiorityMargin = -0.0001;
  const checks = [
    { gate: "paired_oos_block_bootstrap_non_inferiority", passed: bootstrapInterval[0] >= nonInferiorityMargin, observed: bootstrapInterval[0] },
    { gate: "drawdown_not_materially_worse", passed: input.challengerMaxDrawdownPct <= input.championMaxDrawdownPct + 1, observed: input.challengerMaxDrawdownPct },
    { gate: "feature_drift_below_high", passed: input.featureDriftPsi < .25, observed: input.featureDriftPsi },
    { gate: "data_completeness_at_least_99pct", passed: input.dataCompleteness >= .99, observed: input.dataCompleteness },
    { gate: "at_least_three_independent_oos_folds", passed: input.foldWindows.length >= 3, observed: input.foldWindows.length }
  ];
  return {
    eligibleForIndependentReview: checks.every(x => x.passed), checks,
    pairedMeanReturnDifferenceBps: meanDiff * 10000,
    pairedDifferenceBootstrap95PctIntervalBps: bootstrapInterval.map(x=>x*10000),
    bootstrapBlockLength: blockLength, bootstrapReplicates: bootstrapMeans.length,
    nonInferiorityMarginBpsPerObservation: nonInferiorityMargin*10000,
    pairedHacInference: {
      method: "Newey-West HAC with Bartlett kernel",
      bandwidth: hacBandwidth,
      standardErrorBps: hacStandardError * 10000,
      zStatistic: hacStatistic,
      approximate95PctConfidenceIntervalBps: hacConfidenceInterval95.map(x=>x*10000),
      varianceEstimate: longRunVariance,
      foldBoundaryTreatment: "Autocovariances are computed within each declared outer OOS fold and never bridge fold boundaries.",
      caveat: "Normal critical values are asymptotic; with few folds, structural breaks or heavy tails this interval may be unreliable."
    },
    foldDiagnostics,
    positiveMeanFoldPct: foldDiagnostics.filter(fold => fold.meanDifferenceBps > 0).length / foldDiagnostics.length * 100,
    sampleCount: n, independentOosFolds: input.foldWindows.length, decision: checks.every(x => x.passed) ? "REVIEW_REQUIRED_NOT_PROMOTED" : "REJECT_OR_REMEDIATE",
    warnings: [
      "The paired moving-block bootstrap is conditional on supplied returns and does not remove selection bias; its non-inferiority margin is a governance heuristic.",
      "The HAC interval is an asymptotic dependence-robust diagnostic, not a finite-sample significance certificate or automatic approval.",
      "No automatic champion replacement occurs. Independent validation, governance approval, canary deployment and rollback testing are mandatory."
    ]
  };
}
