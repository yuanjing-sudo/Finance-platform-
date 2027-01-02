export interface RiskAssetInput {
  symbol: string;
  weight: number;
  returns: number[];
}
export interface PortfolioRiskConfig {
  periodsPerYear: number;
  covarianceShrinkage?: number;
  ewmaLambda?: number;
  varConfidence?: number;
  stressScenarios?: Array<{ name: string; assetShocks: Record<string, number> }>;
}
export interface PortfolioRiskResult {
  observations: number;
  grossExposure: number;
  netExposure: number;
  annualizedVolatilityPct: number;
  ewmaAnnualizedVolatilityPct: number;
  historicalVaRPct: number;
  historicalCVaRPct: number;
  diversificationRatio: number;
  covarianceShrinkage: number;
  assets: Array<{ symbol: string; weight: number; annualizedVolatilityPct: number; marginalRiskPct: number; componentRiskPct: number }>;
  correlationMatrix: { symbols: string[]; values: number[][] };
  covarianceAnnualized: { symbols: string[]; values: number[][] };
  stressResults: Array<{ name: string; portfolioReturnPct: number }>;
  warnings: string[];
}

const avg = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
const sampleVar = (x: number[]) => {
  if (x.length < 2) return 0;
  const m = avg(x);
  return x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1);
};
const quantile = (x: number[], p: number) => {
  const s = [...x].sort((a, b) => a - b);
  const at = (s.length - 1) * p, lo = Math.floor(at), hi = Math.ceil(at);
  return s[lo] + (s[hi] - s[lo]) * (at - lo);
};

export function calculatePortfolioRisk(assets: RiskAssetInput[], config: PortfolioRiskConfig): PortfolioRiskResult {
  if (!Array.isArray(assets) || assets.length < 1 || assets.length > 50) throw new Error("Supply between 1 and 50 assets.");
  const symbols = assets.map(a => a.symbol.trim().toUpperCase());
  if (symbols.some(s => !s) || new Set(symbols).size !== symbols.length) throw new Error("Asset symbols must be non-empty and unique.");
  if (!Number.isInteger(config.periodsPerYear) || config.periodsPerYear < 1 || config.periodsPerYear > 366) throw new Error("Invalid periodsPerYear.");
  const n = assets[0].returns.length;
  if (n < 30 || n > 5000 || assets.some(a => a.returns.length !== n || !Number.isFinite(a.weight) || a.returns.some(r => !Number.isFinite(r) || r <= -1))) throw new Error("All assets need aligned finite return histories of 30–5000 observations.");
  const gross = assets.reduce((s, a) => s + Math.abs(a.weight), 0);
  if (gross <= 0 || gross > 5) throw new Error("Gross exposure must be greater than zero and no more than 5x.");
  const shrink = config.covarianceShrinkage ?? 0.1;
  const lambda = config.ewmaLambda ?? 0.94;
  const confidence = config.varConfidence ?? 0.95;
  if (!Number.isFinite(shrink) || shrink < 0 || shrink > 1) throw new Error("covarianceShrinkage must be between 0 and 1.");
  if (!Number.isFinite(lambda) || lambda <= 0 || lambda >= 1) throw new Error("ewmaLambda must be between 0 and 1.");
  if (!Number.isFinite(confidence) || confidence <= 0.5 || confidence >= 1) throw new Error("varConfidence must be between 0.5 and 1.");

  const scenarios = config.stressScenarios ?? [];
  if (!Array.isArray(scenarios) || scenarios.length > 100) throw new Error("Supply no more than 100 stress scenarios.");
  const scenarioNames = new Set<string>();
  for (const scenario of scenarios) {
    if (!scenario || typeof scenario.name !== "string" || !scenario.name.trim() || scenario.name.length > 80 ||
        scenarioNames.has(scenario.name.trim().toLowerCase()) || !scenario.assetShocks ||
        typeof scenario.assetShocks !== "object" || Array.isArray(scenario.assetShocks)) {
      throw new Error("Stress scenarios require unique names and an asset-shock object.");
    }
    scenarioNames.add(scenario.name.trim().toLowerCase());
    const shockSymbols = new Set<string>();
    for (const [rawSymbol, shock] of Object.entries(scenario.assetShocks)) {
      const symbol = rawSymbol.trim().toUpperCase();
      if (!symbol || !symbols.includes(symbol) || shockSymbols.has(symbol) ||
          !Number.isFinite(shock) || shock < -1 || shock > 5) {
        throw new Error("Stress scenario contains an unknown asset or invalid shock.");
      }
      shockSymbols.add(symbol);
    }
  }

  const means = assets.map(a => avg(a.returns));
  const raw = assets.map((a, i) => assets.map((b, j) => {
    const cov = a.returns.reduce((s, x, t) => s + (x - means[i]) * (b.returns[t] - means[j]), 0) / (n - 1);
    return i === j ? cov : cov * (1 - shrink);
  }));
  const variances = assets.map((a, i) => sampleVar(a.returns));
  for (let i = 0; i < assets.length; i++) raw[i][i] = variances[i];

  const w = assets.map(a => a.weight);
  const covW = raw.map(row => row.reduce((s, c, j) => s + c * w[j], 0));
  const dailyVariance = w.reduce((s, wi, i) => s + wi * covW[i], 0);
  if (!(dailyVariance > 0)) throw new Error("Portfolio variance is not positive; inspect weights and input series.");
  const annualVol = Math.sqrt(dailyVariance * config.periodsPerYear);
  const portfolioReturns = Array.from({ length: n }, (_, t) => assets.reduce((s, a) => s + a.weight * a.returns[t], 0));
  const losses = portfolioReturns.map(r => -r).sort((a, b) => b - a);
  // Subtract a tiny tolerance so 40 × (1 − 0.95) does not round up from 2.000000000000001 to 3.
  const tailCount = Math.max(1, Math.ceil(n * (1 - confidence) - 1e-12));
  const historicalVaR = -quantile(portfolioReturns, 1 - confidence);
  const historicalCVaR = avg(losses.slice(0, tailCount));

  // Warm-start on the first 20 observations, then update only with new data.
  // The previous implementation seeded with full-sample variance and replayed
  // every observation, effectively double-counting the entire history.
  const ewmaWarmup = Math.min(20, n);
  let ewmaVariance = avg(portfolioReturns.slice(0, ewmaWarmup).map(r => r * r));
  for (let t = ewmaWarmup; t < n; t++) {
    const pr = portfolioReturns[t];
    ewmaVariance = lambda * ewmaVariance + (1 - lambda) * pr * pr;
  }
  const assetVols = variances.map(v => Math.sqrt(v * config.periodsPerYear));
  const weightedStandaloneVol = w.reduce((s, wi, i) => s + Math.abs(wi) * assetVols[i], 0);
  const marginal = covW.map(v => v / Math.sqrt(dailyVariance));
  const component = w.map((wi, i) => wi * marginal[i] / Math.sqrt(dailyVariance));
  const undefinedCorrelation = variances.some((variance) => variance === 0);
  // Correlation is mathematically undefined when either asset has zero variance.
  // Use a finite 0 placeholder for off-diagonal cells and surface the limitation.
  const correlation = raw.map((row, i) => row.map((v, j) => {
    if (i === j) return 1;
    const denominator = Math.sqrt(raw[i][i] * raw[j][j]);
    return denominator > 0 ? v / denominator : 0;
  }));
  const stressResults = scenarios.map(sc => {
    const normalizedShocks = new Map(Object.entries(sc.assetShocks).map(([symbol, shock]) => [symbol.trim().toUpperCase(), shock]));
    const shock = assets.reduce((s, a, i) => s + a.weight * (normalizedShocks.get(symbols[i]) ?? 0), 0);
    return { name: sc.name.trim(), portfolioReturnPct: shock * 100 };
  });
  const warnings = [
    "Covariance shrinkage is a configurable diagonal-target estimator, not a fitted Ledoit-Wolf estimator.",
    "EWMA volatility is a univariate portfolio-return recursion; it is not a full EWMA covariance forecast.",
    "Historical VaR/CVaR are sample estimates and can understate tail risk in short or regime-changing histories.",
    "Stress scenarios are deterministic user-supplied shocks, not forecasts.",
    ...(undefinedCorrelation ? ["Correlation involving a zero-variance asset is undefined; off-diagonal cells involving that asset are represented as 0."] : []),
  ];
  if (n < 60) warnings.push("Fewer than 60 observations: covariance and tail estimates may be unstable.");
  if (gross > 1.5) warnings.push("Gross exposure exceeds 1.5x; leverage amplifies model and estimation risk.");
  return {
    observations: n, grossExposure: gross, netExposure: w.reduce((s, v) => s + v, 0),
    annualizedVolatilityPct: annualVol * 100,
    ewmaAnnualizedVolatilityPct: Math.sqrt(ewmaVariance * config.periodsPerYear) * 100,
    historicalVaRPct: historicalVaR * 100, historicalCVaRPct: historicalCVaR * 100,
    diversificationRatio: annualVol > 0 ? weightedStandaloneVol / annualVol : 0,
    covarianceShrinkage: shrink,
    assets: assets.map((a, i) => ({ symbol: symbols[i], weight: w[i], annualizedVolatilityPct: assetVols[i] * 100, marginalRiskPct: marginal[i] / Math.sqrt(dailyVariance) * 100, componentRiskPct: component[i] * 100 })),
    correlationMatrix: { symbols, values: correlation },
    covarianceAnnualized: { symbols, values: raw.map(row => row.map(v => v * config.periodsPerYear)) },
    stressResults, warnings,
  };
}
