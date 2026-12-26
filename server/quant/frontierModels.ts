/**
 * Frontier model suite.
 *
 * Deterministic, dependency-light implementations for:
 * - Gaussian hidden Markov regime models (Baum-Welch / scaled forward-backward).
 * - Gaussian QMLE GARCH(1,1) volatility forecasting.
 * - Peaks-over-threshold generalized Pareto tail extrapolation.
 *
 * These are research estimators, not trade instructions. Inputs must be clean,
 * chronological simple returns. All likelihood calculations are performed on
 * demeaned returns; volatility and tail outputs are expressed in return units.
 */
export type FrontierObservation = { time: string; return: number };
const EPS = 1e-12;
const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
const variance = (x: number[]) => {
  const m = mean(x);
  return x.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, x.length - 1);
};
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const normalPdf = (x: number, mu: number, sigma: number) =>
  Math.exp(-0.5 * ((x - mu) / sigma) ** 2) / (Math.sqrt(2 * Math.PI) * sigma);
const quantile = (values: number[], p: number) => {
  const a = [...values].sort((x, y) => x - y);
  const at = (a.length - 1) * p, lo = Math.floor(at), hi = Math.ceil(at);
  return a[lo] + (a[hi] - a[lo]) * (at - lo);
};
function validateObservations(rows: FrontierObservation[], minimum = 120) {
  if (!Array.isArray(rows) || rows.length < minimum || rows.length > 20000) {
    throw new Error(`Provide ${minimum}–20,000 chronological observations.`);
  }
  let previous = -Infinity;
  for (const row of rows) {
    const t = Date.parse(row.time);
    if (!Number.isFinite(t) || t <= previous || !Number.isFinite(row.return) || row.return <= -1 || row.return > 10) {
      throw new Error('Returns require unique increasing timestamps and finite simple returns in (-100%, 1,000%].');
    }
    previous = t;
  }
}
function normalize(values: number[]) {
  const total = values.reduce((s, v) => s + v, 0);
  if (!Number.isFinite(total) || total <= EPS) return values.map(() => 1 / values.length);
  return values.map(v => v / total);
}
function logSumExp(values: number[]) {
  const m = Math.max(...values);
  return m + Math.log(values.reduce((s, v) => s + Math.exp(v - m), 0) + EPS);
}

export interface HMMConfig { states?: number; maxIterations?: number; tolerance?: number; initializationSeed?: number; annualization?: number; }
export function fitGaussianHiddenMarkovModel(rows: FrontierObservation[], config: HMMConfig = {}) {
  validateObservations(rows);
  const k = config.states ?? 3, maxIterations = config.maxIterations ?? 250, tolerance = config.tolerance ?? 1e-7, annualization = config.annualization ?? 252;
  if (!Number.isInteger(k) || k < 2 || k > 4 || !Number.isInteger(maxIterations) || maxIterations < 10 || maxIterations > 1000 || !Number.isFinite(tolerance) || tolerance <= 0 || tolerance > .01 || !Number.isInteger(annualization) || annualization < 1 || annualization > 366) {
    throw new Error('HMM configuration requires 2–4 states, 10–1,000 iterations and a positive tolerance.');
  }
  const raw = rows.map(r => r.return), center = mean(raw), x = raw.map(v => v - center);
  const globalVar = Math.max(variance(x), 1e-8);
  let randomState = ((config.initializationSeed ?? 0) + 1) >>> 0;
  const random = () => { randomState = (1664525 * randomState + 1013904223) >>> 0; return randomState / 4294967296; };
  let means = Array.from({ length: k }, (_, i) => quantile(x, (i + .5) / k) + (random() - .5) * .35 * Math.sqrt(globalVar));
  let variances = Array.from({ length: k }, () => globalVar * (.65 + random() * .7));
  let initial = normalize(Array.from({ length: k }, () => .5 + random()));
  let transition = Array.from({ length: k }, (_, i) => { const persistence = .78 + random() * .17; return Array.from({ length: k }, (_, j) => i === j ? persistence : (1 - persistence) / (k - 1)); });
  const emission = () => x.map(v => means.map((m, s) => Math.max(normalPdf(v, m, Math.sqrt(Math.max(variances[s], 1e-10))), 1e-300)));
  let previousLL = -Infinity, logLikelihood = -Infinity, iterations = 0;
  const runForwardBackward = (emissions: number[][]) => {
    const n = x.length, alpha = Array.from({ length: n }, () => Array(k).fill(0));
    const scales = Array(n).fill(0);
    for (let s = 0; s < k; s++) alpha[0][s] = initial[s] * emissions[0][s];
    scales[0] = alpha[0].reduce((a: number, b: number) => a + b, 0) || EPS;
    for (let s = 0; s < k; s++) alpha[0][s] /= scales[0];
    for (let t = 1; t < n; t++) {
      for (let j = 0; j < k; j++) {
        let incoming = 0;
        for (let i = 0; i < k; i++) incoming += alpha[t - 1][i] * transition[i][j];
        alpha[t][j] = incoming * emissions[t][j];
      }
      scales[t] = alpha[t].reduce((a: number, b: number) => a + b, 0) || EPS;
      for (let j = 0; j < k; j++) alpha[t][j] /= scales[t];
    }
    const beta = Array.from({ length: n }, () => Array(k).fill(1));
    for (let t = n - 2; t >= 0; t--) {
      for (let i = 0; i < k; i++) {
        let value = 0;
        for (let j = 0; j < k; j++) value += transition[i][j] * emissions[t + 1][j] * beta[t + 1][j];
        beta[t][i] = value / scales[t + 1];
      }
    }
    const gamma = alpha.map((row, t) => normalize(row.map((v, s) => v * beta[t][s])));
    const xiSum = Array.from({ length: k }, () => Array(k).fill(0));
    for (let t = 0; t < n - 1; t++) {
      const terms: number[][] = Array.from({ length: k }, () => Array(k).fill(0));
      let total = 0;
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
        terms[i][j] = alpha[t][i] * transition[i][j] * emissions[t + 1][j] * beta[t + 1][j];
        total += terms[i][j];
      }
      if (total > EPS) for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) xiSum[i][j] += terms[i][j] / total;
    }
    return { alpha, gamma, xiSum, ll: scales.reduce((s: number, v: number) => s + Math.log(Math.max(v, EPS)), 0) };
  };
  for (iterations = 1; iterations <= maxIterations; iterations++) {
    const fb = runForwardBackward(emission());
    logLikelihood = fb.ll;
    initial = normalize(fb.gamma[0]);
    for (let i = 0; i < k; i++) {
      const rowTotal = fb.xiSum[i].reduce((s: number, v: number) => s + v, 0);
      transition[i] = rowTotal > EPS ? normalize(fb.xiSum[i]) : transition[i];
      const mass = fb.gamma.reduce((s: number, row: number[]) => s + row[i], 0);
      const weightedMean = fb.gamma.reduce((s: number, row: number[], t: number) => s + row[i] * x[t], 0) / Math.max(mass, EPS);
      means[i] = weightedMean;
      variances[i] = Math.max(fb.gamma.reduce((s: number, row: number[], t: number) => s + row[i] * (x[t] - weightedMean) ** 2, 0) / Math.max(mass, EPS), globalVar * 1e-5);
    }
    if (Number.isFinite(previousLL) && Math.abs(logLikelihood - previousLL) <= tolerance * (1 + Math.abs(previousLL))) break;
    previousLL = logLikelihood;
  }
  const final = runForwardBackward(emission());
  const order = Array.from({ length: k }, (_, i) => i).sort((a, b) => variances[a] - variances[b]);
  const sortedMeans = order.map(i => means[i] + center), sortedVars = order.map(i => variances[i]);
  const sortedTransition = order.map(i => order.map(j => transition[i][j]));
  const filtered = normalize(order.map(i => final.alpha[final.alpha.length - 1][i]));
  const predicted = normalize(order.map((i, oldIndex) => order.reduce((s, j, newIndex) => s + filtered[newIndex] * transition[i][j], 0)));
  const states = order.map((old, index) => ({
    state: index, effectiveOccupancy: final.gamma.reduce((s,row)=>s+row[old],0), label: index === 0 ? 'Low volatility' : index === k - 1 ? 'High volatility' : 'Intermediate volatility',
    meanReturnPerPeriod: sortedMeans[index], volatilityPerPeriod: Math.sqrt(sortedVars[index]),
    annualizedVolatility: Math.sqrt(sortedVars[index] * annualization),
    persistence: sortedTransition[index][index],
    expectedDurationPeriods: 1 / Math.max(1 - sortedTransition[index][index], 1e-6),
    filteredProbability: filtered[index], nextPeriodProbability: predicted[index],
  }));
  const parameterCount = (k - 1) + k * (k - 1) + 2 * k;
  return {
    model: 'Gaussian HMM', states, transitionMatrix: sortedTransition, filteredProbabilities: filtered,
    nextPeriodProbabilities: predicted, mostLikelyState: states[filtered.indexOf(Math.max(...filtered))].state,
    logLikelihood: final.ll, aic: -2 * final.ll + 2 * parameterCount,
    bic: -2 * final.ll + Math.log(rows.length) * parameterCount, parameterCount,
    observations: rows.length, iterations: Math.min(iterations, maxIterations), converged: iterations <= maxIterations,
    lastObservation: rows[rows.length - 1].time,
    diagnostics: { filteredStateEntropy: -filtered.reduce((s,p)=>s+(p>0?p*Math.log(p):0),0), effectiveOccupancyMinimum: Math.min(...states.map(s=>s.effectiveOccupancy)), stateCollapseWarning: states.some(s=>s.effectiveOccupancy<Math.max(5,rows.length*.01)), meanReversion: 'Gaussian emissions; state probabilities are conditional on the supplied sample.', labelOrder: 'States sorted by fitted volatility, not economic identity.', convergenceNote: 'EM can converge to local optima; rerun across initializations before model selection.' },
  };
}


/** Deterministic multi-start HMM fit; selects the converged candidate with the highest likelihood. */
export function fitGaussianHiddenMarkovModelMultiStart(rows: FrontierObservation[], config: HMMConfig & { starts?: number } = {}) {
  const starts = config.starts ?? 5;
  if (!Number.isInteger(starts) || starts < 2 || starts > 12) throw new Error('HMM multi-start count must be between 2 and 12.');
  const candidates = Array.from({ length: starts }, (_, seed) =>
    fitGaussianHiddenMarkovModel(rows, { ...config, initializationSeed: seed + (config.initializationSeed ?? 0) }),
  );
  const convergedIndices = candidates.map((candidate, index) => candidate.converged ? index : -1).filter(index => index >= 0);
  const selectionPool = convergedIndices.length ? convergedIndices : candidates.map((_, index) => index);
  const selectedIndex = selectionPool.reduce((best, index) =>
    candidates[index].logLikelihood > candidates[best].logLikelihood ? index : best, selectionPool[0]);
  const selected = candidates[selectedIndex];
  const likelihoods = candidates.map(x => x.logLikelihood);
  const convergedCount = convergedIndices.length;
  return {
    ...selected,
    multiStart: { starts, convergedCount, convergenceRatePct: convergedCount/starts*100, selectionBasis: convergedCount ? "highest likelihood among converged initializations" : "highest likelihood among non-converged initializations; do not treat as a stable fit", logLikelihoodRange: {
      minimum: Math.min(...likelihoods), maximum: Math.max(...likelihoods), spread: Math.max(...likelihoods) - Math.min(...likelihoods),
    }, candidateConvergence: candidates.map((x, index) => ({ initialization: index, converged: x.converged, iterations: x.iterations, logLikelihood: x.logLikelihood })) },
    diagnostics: { ...selected.diagnostics, initialization: 'Deterministic multi-start; highest in-sample likelihood selected. This reduces but does not eliminate local-optimum risk.', convergenceWarning: convergedCount===0 ? "No initialization converged; selected fit is provisional." : convergedCount<starts ? "Some initializations failed to converge; inspect fit stability." : null },
  };
}

export interface GarchConfig { annualization?: number; }
export function fitGarch11(rows: FrontierObservation[], config: GarchConfig = {}) {
  validateObservations(rows);
  const annualization = config.annualization ?? 252;
  if (!Number.isInteger(annualization) || annualization < 1 || annualization > 366) throw new Error('Annualization must be 1–366.');
  const raw = rows.map(r => r.return), mu = mean(raw), x = raw.map(v => v - mu), sampleVar = Math.max(variance(x), 1e-10);
  const evaluate = (alpha: number, beta: number, omega: number) => {
    if (alpha < .0001 || beta < 0 || alpha + beta >= .999 || !Number.isFinite(omega) || omega <= sampleVar * 1e-10 || omega > sampleVar * 10) {
      return { nll: Infinity, omega, h: [] as number[] };
    }
    const h = Array(x.length).fill(sampleVar);
    let nll = 0;
    for (let t = 1; t < x.length; t++) {
      h[t] = Math.max(omega + alpha * x[t - 1] ** 2 + beta * h[t - 1], 1e-12);
      nll += .5 * (Math.log(2 * Math.PI) + Math.log(h[t]) + x[t] ** 2 / h[t]);
    }
    return { nll, omega, h };
  };
  let best = { alpha: .08, beta: .88, ...evaluate(.08, .88, sampleVar * .04) };
  // Moment-matched coarse initialization, followed by direct optimization of omega, alpha and beta.
  for (let alpha = .01; alpha <= .30; alpha += .01) for (let beta = .00; beta <= .98; beta += .02) {
    if (alpha + beta >= .995) continue;
    const omega = sampleVar * (1 - alpha - beta);
    const fit = evaluate(alpha, beta, omega);
    if (fit.nll < best.nll) best = { alpha, beta, ...fit };
  }
  let stepA = .01, stepB = .01, logOmegaStep = .35;
  for (let pass = 0; pass < 12; pass++) {
    let improved = false;
    for (const [da, db, dLogOmega] of [[stepA,0,0],[-stepA,0,0],[0,stepB,0],[0,-stepB,0],[0,0,logOmegaStep],[0,0,-logOmegaStep]]) {
      const alpha = best.alpha + da, beta = best.beta + db, omega = best.omega * Math.exp(dLogOmega);
      const fit = evaluate(alpha, beta, omega);
      if (fit.nll < best.nll) { best = { alpha, beta, ...fit }; improved = true; }
    }
    if (!improved) { stepA *= .5; stepB *= .5; logOmegaStep *= .5; }
  }
  const lastH = best.h[best.h.length - 1];
  const nextVariance = best.omega + best.alpha * x[x.length - 1] ** 2 + best.beta * lastH;
  const persistence = best.alpha + best.beta;
  const halfLife = persistence > 0 && persistence < 1 ? Math.log(.5) / Math.log(persistence) : null;
  const z = x.map((v, i) => v / Math.sqrt(best.h[i]));
  const z2 = z.map(v => v * v);
  const autocorrelation=(values:number[],lag:number)=>{const m=mean(values),den=values.reduce((s,v)=>s+(v-m)**2,0);if(den<=EPS||values.length<=lag)return 0;let num=0;for(let i=lag;i<values.length;i++)num+=(values[i]-m)*(values[i-lag]-m);return num/den;};
  const residualAcf=Array.from({length:10},(_,i)=>({lag:i+1,acf:autocorrelation(z,i+1)}));
  const squaredResidualAcf=Array.from({length:10},(_,i)=>({lag:i+1,acf:autocorrelation(z2,i+1)}));
  const ljungBox=(acf:{lag:number;acf:number}[])=>acf.reduce((s,item)=>s+item.acf*item.acf/(z.length-item.lag),0)*z.length*(z.length+2);
  const residualQ=ljungBox(residualAcf),squaredResidualQ=ljungBox(squaredResidualAcf);
  const lag1=squaredResidualAcf[0].acf;
  const parameterCount = 4; // mean, omega, alpha and beta; the first observation is used for initialization.
  const likelihoodObservations = rows.length - 1;
  return {
    model: 'GARCH(1,1) Gaussian QMLE', meanReturnPerPeriod: mu,
    omega: best.omega, alpha: best.alpha, beta: best.beta, persistence,
    longRunVolatilityPerPeriod: Math.sqrt(best.omega / Math.max(1 - persistence, EPS)),
    forecastVarianceNextPeriod: nextVariance, forecastVolatilityNextPeriod: Math.sqrt(nextVariance),
    annualizedForecastVolatility: Math.sqrt(nextVariance * annualization),
    volatilityHalfLifePeriods: halfLife, negativeLogLikelihood: best.nll,
    aic: 2 * best.nll + 2 * parameterCount, bic: 2 * best.nll + Math.log(likelihoodObservations) * parameterCount, parameterCount, likelihoodObservations,
    standardizedResidualMean: mean(z), standardizedResidualVariance: variance(z),
    squaredResidualLag1Correlation: lag1, residualAutocorrelation: residualAcf, squaredResidualAutocorrelation: squaredResidualAcf, residualLjungBoxQ10: residualQ, squaredResidualLjungBoxQ10: squaredResidualQ, fittedLongRunVarianceToSampleVariance: (best.omega/Math.max(1-persistence,EPS))/sampleVar, observations: rows.length,
    diagnostics: {
      convergence: 'Constrained three-parameter grid initialization plus direct omega/alpha/beta coordinate refinement; not a global-optimum certificate.',
      residualCheck: Math.abs(lag1) > .15 || squaredResidualQ > 18.307 ? 'Residual volatility clustering may remain; inspect squared-residual ACF and Ljung–Box Q(10).' : 'No large lag-1 or Q(10) squared-residual diagnostic detected.',
      distribution: 'Gaussian QMLE; heavy tails can invalidate Gaussian tail probabilities. Pair with EVT or Student-t likelihood.',
    },
  };
}

export interface EVTConfig { confidence?: number; thresholdQuantile?: number; }
export function fitPeaksOverThresholdEVT(rows: FrontierObservation[], config: EVTConfig = {}) {
  validateObservations(rows);
  const confidence=config.confidence??.99,thresholdQuantile=config.thresholdQuantile??.90;
  if(!Number.isFinite(confidence)||confidence<=.90||confidence>=.9999||!Number.isFinite(thresholdQuantile)||thresholdQuantile<.80||thresholdQuantile>.97)
    throw new Error("EVT requires confidence in (0.90, 0.9999) and threshold quantile in [0.80, 0.97].");
  const losses=rows.map(r=>-r.return),threshold=quantile(losses,thresholdQuantile),excesses=losses.filter(v=>v>threshold).map(v=>v-threshold);
  if(excesses.length<30)throw new Error("At least 30 threshold exceedances are required; lower the threshold quantile or provide more history.");
  const estimate=(u:number,q:number)=>{
    const xs=losses.filter(v=>v>u).map(v=>v-u);if(xs.length<30)return null;
    const m=mean(xs),v=variance(xs);if(v<=EPS||m<=EPS)return null;
    const raw=.5*(1-(m*m)/v),shape=clamp(raw,-.45,.45),scale=Math.max(m*(1-shape),EPS);
    const ratio=(1-confidence)/(xs.length/losses.length);if(ratio>=1||ratio<=0)return null;
    const excess=Math.abs(shape)<1e-6?-scale*Math.log(ratio):scale/shape*(Math.pow(ratio,-shape)-1);
    return {threshold:u,thresholdQuantile:q,exceedances:xs.length,shape,unconstrainedShape:raw,scale,valueAtRiskLoss:u+excess};
  };
  const m=mean(excesses),v=variance(excesses);if(v<=EPS||m<=EPS)throw new Error("Tail exceedances have insufficient variation for a stable GPD estimate.");
  const shapeRaw=.5*(1-(m*m)/v),shape=clamp(shapeRaw,-.45,.45),scale=Math.max(m*(1-shape),EPS);
  const tailProbability=1-confidence,exceedanceRate=excesses.length/losses.length,ratio=tailProbability/exceedanceRate;
  if(ratio>=1||ratio<=0)throw new Error("Requested confidence lies below the fitted threshold exceedance probability.");
  const quantileExcess=Math.abs(shape)<1e-6?-scale*Math.log(ratio):scale/shape*(Math.pow(ratio,-shape)-1);
  const varLoss=threshold+quantileExcess,expectedShortfall=shape<1?varLoss+(scale+shape*quantileExcess)/(1-shape):null;
  const sensitivityQuantiles=[Math.max(.80,thresholdQuantile-.05),thresholdQuantile,Math.min(.97,thresholdQuantile+.03)];
  const thresholdSensitivity=sensitivityQuantiles.filter((q,i,a)=>a.indexOf(q)===i).map(q=>estimate(quantile(losses,q),q)).filter((x):x is NonNullable<typeof x>=>x!==null);
  const sensitivityVaRs=thresholdSensitivity.map(x=>x.valueAtRiskLoss);
  const sensitivitySpread=sensitivityVaRs.length>1?Math.max(...sensitivityVaRs)-Math.min(...sensitivityVaRs):null;
  const empiricalVaR=quantile(losses,confidence);
  return {
    model:"Peaks-over-threshold GPD (method of moments)",confidence,thresholdQuantile,lossThreshold:threshold,
    exceedances:excesses.length,exceedanceRate,shape,scale,valueAtRiskLoss:varLoss,expectedShortfallLoss:expectedShortfall,
    empiricalValueAtRiskLoss:empiricalVaR,evtMinusEmpiricalVaRPct:(varLoss-empiricalVaR)*100,observations:rows.length,
    diagnostics:{
      shapeUnconstrained:shapeRaw,shapeWasClamped:shape!==shapeRaw,
      estimator:"Method of moments, not maximum likelihood; estimates are sensitive to threshold selection.",
      thresholdSensitivity,thresholdVaRSpreadPct:sensitivitySpread===null?null:sensitivitySpread*100,
      thresholdSensitivityWarning:sensitivitySpread!==null&&Math.abs(varLoss)>EPS&&sensitivitySpread/Math.abs(varLoss)>.25,
      estimatorStability:"Compare exceedance counts, shape and extrapolated quantiles across thresholds; no single threshold is authoritative.",
      tailSupport:shape<0?"Finite upper endpoint implied by fitted GPD.":shape>0?"Heavy-tail extrapolation.":"Exponential-tail limit.",
      warning:"Tail estimates are unstable when exceedance count is small; the method-of-moments shape is clamped to keep fitted variance finite."
    },
    warnings:["Use multiple thresholds and rolling windows; a stable-looking in-sample fit does not establish future tail stability.",
      "The method-of-moments estimator is less statistically efficient than carefully constrained likelihood alternatives and can be biased in small samples.",
      "Expected shortfall and VaR extrapolations are diagnostics, not guaranteed loss bounds."]
  };
}

export function runFrontierModelSuite(rows: FrontierObservation[], config: {
  hmmStates?: number; garchAnnualization?: number; evtConfidence?: number; evtThresholdQuantile?: number;
} = {}) {
  validateObservations(rows);
  const hmm = fitGaussianHiddenMarkovModelMultiStart(rows, { states: config.hmmStates, starts: 5, annualization: config.garchAnnualization });
  const garch = fitGarch11(rows, { annualization: config.garchAnnualization });
  const evt = fitPeaksOverThresholdEVT(rows, { confidence: config.evtConfidence, thresholdQuantile: config.evtThresholdQuantile });
  return {
    generatedAt: new Date().toISOString(), sample: { observations: rows.length, start: rows[0].time, end: rows[rows.length - 1].time },
    models: { regime: hmm, volatility: garch, extremeTail: evt },
    modelGovernance: {
      status: 'RESEARCH_ONLY_NOT_VALIDATED_FOR_PRODUCTION',
      requiredBeforePromotion: ['multiple deterministic initializations for HMM', 'rolling out-of-sample log score and regime calibration', 'GARCH residual and distribution diagnostics', 'EVT threshold stability and tail backtesting', 'point-in-time data lineage and transaction-cost-aware decision backtest'],
      warning: 'Model fit statistics are in-sample diagnostics. They do not establish predictive edge or investment suitability.',
    },
  };
}
