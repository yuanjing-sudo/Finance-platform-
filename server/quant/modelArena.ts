/**
 * Evidence-driven ensemble governance for heterogeneous forecasting models.
 *
 * This module scores matured, point-in-time predictions only. It does not
 * train models, manufacture labels, or authorize production promotion.
 */
export interface MaturedModelPrediction {
  modelId: string;
  securityId: string;
  asOf: string;
  labelAvailableAt: string;
  probabilityUp: number;
  baselineProbability: number;
  expectedReturn: number;
  realizedUp: 0 | 1;
  realizedReturn: number;
}
export interface ModelArenaConfig {
  evaluationCutoff: string;
  minimumObservations?: number;
  recencyHalfLifeDays?: number;
  priorStrength?: number;
  maxWeight?: number;
}
export interface ModelArenaScore {
  modelId: string;
  observations: number;
  distinctDates: number;
  effectiveObservations: number;
  brierScore: number;
  brierSkill: number;
  returnMae: number;
  returnMaeSkill: number;
  rawSkill: number;
  confidenceShrinkage: number;
  redundancyPenalty: number;
  allocationScore: number;
  skillLower95: number;
  skillUpper95: number;
  hacStandardError: number;
  uncertaintyAdjustedSkill: number;
  blockBootstrapIterations: number;
  blockLength: number;
  weight: number;
  eligible: boolean;
  reasons: string[];
}
export interface ModelArenaResult {
  evaluationCutoff: string;
  config: Required<Omit<ModelArenaConfig, "evaluationCutoff">>;
  models: ModelArenaScore[];
  pairwiseErrorCorrelations: Array<{ modelA: string; modelB: string; correlation: number; pairedObservations: number }>;
  warnings: string[];
}
type Parsed = MaturedModelPrediction & { time: number; labelTime: number };

function timestamp(value: string, field: string): number {
  if (typeof value !== "string" || !value.trim()) throw new Error(field + " must be a non-empty ISO-8601 timestamp.");
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || !/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) throw new Error(field + " must be a valid timezone-qualified timestamp.");
  return parsed;
}
function finite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(field + " must be finite.");
  return value;
}
function weightedMean(values: number[], weights: number[]): number {
  const denominator = weights.reduce((a, b) => a + b, 0);
  return denominator > 0 ? values.reduce((sum, value, i) => sum + value * weights[i], 0) / denominator : 0;
}
function effectiveSampleSize(weights: number[]): number {
  const sum = weights.reduce((a, b) => a + b, 0);
  const squares = weights.reduce((a, b) => a + b * b, 0);
  return squares > 0 ? sum * sum / squares : 0;
}
function correlation(a: number[], b: number[]): number | null {
  if (a.length !== b.length || a.length < 3) return null;
  const ma = a.reduce((x, y) => x + y, 0) / a.length;
  const mb = b.reduce((x, y) => x + y, 0) / b.length;
  let cov = 0, va = 0, vb = 0;
  for (let i = 0; i < a.length; i++) {
    const da = a[i] - ma, db = b[i] - mb;
    cov += da * db; va += da * da; vb += db * db;
  }
  return va > 0 && vb > 0 ? Math.max(-1, Math.min(1, cov / Math.sqrt(va * vb))) : null;
}

function hacStandardError(values: number[]): number {
  const n = values.length;
  if (n < 3) return Number.POSITIVE_INFINITY;
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  const centered = values.map(value => value - mean);
  const gamma0 = centered.reduce((sum, value) => sum + value * value, 0) / n;
  const maxLag = Math.min(n - 1, Math.max(19, Math.floor(4 * Math.pow(n / 100, 2 / 9))));
  let longRunVariance = gamma0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let covariance = 0;
    for (let i = lag; i < n; i++) covariance += centered[i] * centered[i - lag];
    covariance /= n;
    longRunVariance += 2 * (1 - lag / (maxLag + 1)) * covariance;
  }
  return Math.sqrt(Math.max(0, longRunVariance) / n);
}
function blockBootstrapInterval(values: number[], seedText: string, iterations = 500) {
  const n = values.length;
  if (n < 8) return { lower: Number.NEGATIVE_INFINITY, upper: Number.POSITIVE_INFINITY, blockLength: 0, iterations: 0 };
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i++) seed = Math.imul(seed ^ seedText.charCodeAt(i), 16777619) >>> 0;
  const random = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  // 20-session labels overlap for roughly 20 observations; blocks shorter than
  // the target horizon understate serial dependence in the Arena score series.
  const blockLength = Math.min(n, Math.max(20, Math.round(Math.pow(n, 1 / 3))));
  const samples: number[] = [];
  for (let draw = 0; draw < iterations; draw++) {
    let total = 0, count = 0;
    while (count < n) {
      const start = Math.floor(random() * n);
      for (let offset = 0; offset < blockLength && count < n; offset++) {
        total += values[(start + offset) % n]; count++;
      }
    }
    samples.push(total / n);
  }
  samples.sort((a, b) => a - b);
  return { lower: samples[Math.floor((iterations - 1) * 0.025)], upper: samples[Math.ceil((iterations - 1) * 0.975)], blockLength, iterations };
}

function applyWeightCap(scores: Map<string, number>, cap: number): Map<string, number> {
  const output = new Map<string, number>();
  const positive = [...scores].filter(([, score]) => Number.isFinite(score) && score > 0);
  if (!positive.length) return output;
  const total = positive.reduce((s, [, v]) => s + v, 0);
  let remaining = 1;
  let free = positive.map(([id, score]) => [id, score / total] as const);
  while (free.length && remaining > 1e-12) {
    const freeTotal = free.reduce((s, [, v]) => s + v, 0);
    const capped = free.filter(([, v]) => remaining * v / freeTotal > cap + 1e-12);
    if (!capped.length) {
      for (const [id, v] of free) output.set(id, (output.get(id) || 0) + remaining * v / freeTotal);
      remaining = 0;
      break;
    }
    for (const [id] of capped) { output.set(id, (output.get(id) || 0) + cap); remaining -= cap; }
    const ids = new Set(capped.map(([id]) => id));
    free = free.filter(([id]) => !ids.has(id));
    if (free.length) {
      const subtotal = free.reduce((s, [, v]) => s + v, 0);
      free = free.map(([id, v]) => [id, v / subtotal] as const);
    }
  }
  return output;
}

export function buildModelArenaWeights(
  input: MaturedModelPrediction[],
  config: ModelArenaConfig,
): ModelArenaResult {
  if (!Array.isArray(input)) throw new Error("Predictions must be an array.");
  const cutoff = timestamp(config.evaluationCutoff, "evaluationCutoff");
  const minimumObservations = config.minimumObservations ?? 30;
  const recencyHalfLifeDays = config.recencyHalfLifeDays ?? 90;
  const priorStrength = config.priorStrength ?? 30;
  const maxWeight = config.maxWeight ?? 0.20;
  if (!Number.isInteger(minimumObservations) || minimumObservations < 3) throw new Error("minimumObservations must be an integer of at least 3.");
  if (!Number.isFinite(recencyHalfLifeDays) || recencyHalfLifeDays <= 0) throw new Error("recencyHalfLifeDays must be positive.");
  if (!Number.isFinite(priorStrength) || priorStrength < 0) throw new Error("priorStrength must be non-negative.");
  if (!Number.isFinite(maxWeight) || maxWeight <= 0 || maxWeight > 1) throw new Error("maxWeight must be in (0, 1].");

  const seen = new Set<string>();
  const rows: Parsed[] = [];
  for (const raw of input) {
    if (!raw || typeof raw.modelId !== "string" || !raw.modelId.trim() || raw.modelId.length > 120) throw new Error("Every prediction requires a modelId of 1–120 characters.");
    if (typeof raw.securityId !== "string" || !raw.securityId.trim() || raw.securityId.length > 120) throw new Error("Every prediction requires a permanent securityId of 1–120 characters.");
    const time = timestamp(raw.asOf, "asOf");
    const labelTime = timestamp(raw.labelAvailableAt, "labelAvailableAt");
    if (labelTime <= time) throw new Error("labelAvailableAt must follow asOf.");
    if (labelTime > cutoff) continue; // Unmatured labels are never scored.
    if (time > cutoff) throw new Error("Prediction asOf cannot be after evaluationCutoff.");
    const probabilityUp = finite(raw.probabilityUp, "probabilityUp");
    const baselineProbability = finite(raw.baselineProbability, "baselineProbability");
    const expectedReturn = finite(raw.expectedReturn, "expectedReturn");
    const realizedReturn = finite(raw.realizedReturn, "realizedReturn");
    if (probabilityUp < 0 || probabilityUp > 1) throw new Error("probabilityUp must be in [0, 1].");
    if (baselineProbability < 0 || baselineProbability > 1) throw new Error("baselineProbability must be in [0, 1].");
    if (raw.realizedUp !== 0 && raw.realizedUp !== 1) throw new Error("realizedUp must be binary.");
    const key = raw.modelId + "|" + raw.securityId + "|" + new Date(time).toISOString();
    if (seen.has(key)) throw new Error("Duplicate modelId/securityId/asOf prediction: " + key);
    seen.add(key);
    rows.push({ ...raw, probabilityUp, baselineProbability, expectedReturn, realizedReturn, time, labelTime });
  }

  const byModel = new Map<string, Parsed[]>();
  for (const row of rows) byModel.set(row.modelId, [...(byModel.get(row.modelId) || []), row]);
  const warnings: string[] = [];
  const preliminary = new Map<string, Omit<ModelArenaScore, "redundancyPenalty" | "allocationScore" | "weight">>();
  const errors = new Map<string, Map<string, number>>();
  for (const [modelId, observations] of byModel) {
    observations.sort((a, b) => a.time - b.time);
    // One UTC date is one statistical unit. More securities improve the daily
    // cross-sectional estimate but cannot inflate the independent sample count.
    const byDate = new Map<string, Parsed[]>();
    for (const row of observations) {
      const date = new Date(row.time).toISOString().slice(0, 10);
      byDate.set(date, [...(byDate.get(date) || []), row]);
    }
    const daily = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, rowsForDate]) => {
      const brierLoss = rowsForDate.reduce((sum, row) => sum + (row.probabilityUp - row.realizedUp) ** 2, 0) / rowsForDate.length;
      const brierBaseline = rowsForDate.reduce((sum, row) => sum + (row.baselineProbability - row.realizedUp) ** 2, 0) / rowsForDate.length;
      const returnMae = rowsForDate.reduce((sum, row) => sum + Math.abs(row.expectedReturn - row.realizedReturn), 0) / rowsForDate.length;
      const returnBaseline = rowsForDate.reduce((sum, row) => sum + Math.abs(row.realizedReturn), 0) / rowsForDate.length;
      const time = Math.max(...rowsForDate.map(row => row.time));
      const dailyBrierSkill = brierBaseline > 1e-12 ? 1 - brierLoss / brierBaseline : 0;
      const dailyReturnSkill = returnBaseline > 1e-12 ? 1 - returnMae / returnBaseline : 0;
      return { date, time, brierLoss, brierBaseline, returnMae, returnBaseline,
        brierError: brierLoss - brierBaseline, dailySkill: 0.65 * dailyBrierSkill + 0.35 * dailyReturnSkill };
    });
    const weights = daily.map(row => Math.pow(0.5, (cutoff - row.time) / 86_400_000 / recencyHalfLifeDays));
    const brierScore = weightedMean(daily.map(row => row.brierLoss), weights);
    const brierBaseline = weightedMean(daily.map(row => row.brierBaseline), weights);
    const returnMae = weightedMean(daily.map(row => row.returnMae), weights);
    const returnBaseline = weightedMean(daily.map(row => row.returnBaseline), weights);
    const brierSkill = brierBaseline > 1e-12 ? 1 - brierScore / brierBaseline : 0;
    const returnMaeSkill = returnBaseline > 1e-12 ? 1 - returnMae / returnBaseline : 0;
    const rawSkill = 0.65 * Math.max(0, brierSkill) + 0.35 * Math.max(0, returnMaeSkill);
    const distinctDates = daily.length;
    const effectiveObservations = effectiveSampleSize(weights);
    const confidenceShrinkage = effectiveObservations / (effectiveObservations + priorStrength);
    const dailySkill = daily.map(row => row.dailySkill);
    const hacSe = hacStandardError(dailySkill);
    const bootstrap = blockBootstrapInterval(dailySkill, modelId + "|" + new Date(cutoff).toISOString());
    const skillLower95 = bootstrap.lower;
    const skillUpper95 = bootstrap.upper;
    const uncertaintyAdjustedSkill = Math.max(0, skillLower95);
    const eligible = distinctDates >= minimumObservations &&
      effectiveObservations >= Math.min(minimumObservations, distinctDates * 0.5) &&
      rawSkill > 0 && skillLower95 > 0;
    const reasons: string[] = [];
    if (distinctDates < minimumObservations) reasons.push("Insufficient distinct matured OOS dates; cross-sectional securities do not count as independent dates.");
    if (effectiveObservations < Math.min(minimumObservations, distinctDates * 0.5)) reasons.push("Insufficient effective date sample size after recency weighting.");
    if (rawSkill <= 0) reasons.push("No positive skill versus the declared naive baselines.");
    if (skillLower95 <= 0) reasons.push("The date-block bootstrap 95% lower bound does not establish positive combined skill.");
    preliminary.set(modelId, { modelId, observations: observations.length, distinctDates, effectiveObservations,
      brierScore, brierSkill, returnMae, returnMaeSkill, rawSkill, confidenceShrinkage,
      skillLower95, skillUpper95, hacStandardError: hacSe, uncertaintyAdjustedSkill,
      blockBootstrapIterations: bootstrap.iterations, blockLength: bootstrap.blockLength, eligible, reasons });
    errors.set(modelId, new Map(daily.map(row => [row.date, row.brierError])));
  }

  const ids = [...preliminary.keys()].sort();
  const pairwiseErrorCorrelations: ModelArenaResult["pairwiseErrorCorrelations"] = [];
  const redundancy = new Map(ids.map(id => [id, [] as number[]]));
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const common = [...errors.get(ids[i])!.keys()].filter(k => errors.get(ids[j])!.has(k)).sort();
    const corr = correlation(common.map(k => errors.get(ids[i])!.get(k)!), common.map(k => errors.get(ids[j])!.get(k)!));
    if (corr !== null) {
      pairwiseErrorCorrelations.push({ modelA: ids[i], modelB: ids[j], correlation: corr, pairedObservations: common.length });
      redundancy.get(ids[i])!.push(Math.max(0, corr));
      redundancy.get(ids[j])!.push(Math.max(0, corr));
    }
  }

  const adjusted = new Map<string, number>();
  for (const id of ids) {
    const p = preliminary.get(id)!;
    const averagePositiveErrorCorrelation = redundancy.get(id)!.length
      ? redundancy.get(id)!.reduce((a, b) => a + b, 0) / redundancy.get(id)!.length : 0;
    const redundancyPenalty = Math.max(0.10, 1 - averagePositiveErrorCorrelation);
    const allocationScore = p.eligible ? p.uncertaintyAdjustedSkill * p.confidenceShrinkage * redundancyPenalty : 0;
    adjusted.set(id, allocationScore);
  }
  const weightMap = applyWeightCap(adjusted, maxWeight);
  const models: ModelArenaScore[] = ids.map(id => {
    const p = preliminary.get(id)!;
    const averagePositiveErrorCorrelation = redundancy.get(id)!.length
      ? redundancy.get(id)!.reduce((a, b) => a + b, 0) / redundancy.get(id)!.length : 0;
    const redundancyPenalty = Math.max(0.10, 1 - averagePositiveErrorCorrelation);
    const allocationScore = adjusted.get(id)!;
    return { ...p, redundancyPenalty, allocationScore, weight: weightMap.get(id) || 0 };
  });
  if (!models.some(m => m.eligible)) warnings.push("No model met the minimum evidence, positive-skill and block-bootstrap uncertainty gates; ensemble weights remain zero.");
  warnings.push("Arena uncertainty uses circular moving blocks of at least 20 sessions and a Bartlett-kernel HAC standard error with at least 19 lags. This reflects the 20-session target overlap but does not eliminate serial dependence or guarantee valid inference under regime shifts.");
  if (models.some(m => m.eligible && m.weight === 0)) warnings.push("One or more eligible models received zero weight because of the configured concentration cap and score distribution.");
  return {
    evaluationCutoff: new Date(cutoff).toISOString(),
    config: { minimumObservations, recencyHalfLifeDays, priorStrength, maxWeight },
    models,
    pairwiseErrorCorrelations,
    warnings,
  };
}
