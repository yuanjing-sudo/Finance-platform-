import crypto from 'node:crypto';
import { isUsRegularSessionOpen, type LiveSetup } from './liveSetupScanner.ts';
import { buildLiveTechnicalModelFeatures, getLatestModelValidationRun, loadPITModelTrainingRows, saveModelValidationRun } from './pitFeatureStore.ts';
import { resolveSecurityPermanentId } from '../data/liveMarketService.ts';
import { runTreeEnsembleModels, type TreeEnsembleObservation } from './treeEnsembleRunner.ts';

export const LIVE_MODEL_FEATURE_SCHEMA = 'live-tech-v2';
export const LIVE_MODEL_TARGET = 'EXCESS_RETURN_POSITIVE_20D_V1';
const MIN_TRAINING_OBSERVATIONS = 500;
const MIN_TRAINING_DATES = 180;
const MIN_CLASS_OBSERVATIONS = 40;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MODEL_NAMES = ['random_forest', 'xgboost', 'catboost'] as const;
type ModelName = typeof MODEL_NAMES[number];

export interface LiveModelMetric {
  calibratedProbabilityPct: number | null;
  validationPassed: boolean;
  rocAuc: number | null;
  rocAucLower95: number | null;
  brierScore: number | null;
  baselineBrierScore: number | null;
  brierUpper95: number | null;
  calibrationError: number | null;
  validationReason: string;
  foldRocAucMean: number | null;
  foldRocAucStdDev: number | null;
  foldBrierMean: number | null;
  foldBrierStdDev: number | null;
}
export interface LiveSetupModelSignal {
  status: 'VALIDATED_CONSENSUS' | 'LIMITED_VALIDATION' | 'NO_MODEL_PASSES_VALIDATION' | 'INSUFFICIENT_HISTORY' | 'RUNTIME_UNAVAILABLE' | 'MODEL_FITTING';
  targetDefinitionVersion: string;
  probabilityOutperformSPY20dPct: number | null;
  researchRankScore: number | null;
  modelAgreement: 'AGREE_OUTPERFORM' | 'AGREE_UNDERPERFORM' | 'MIXED' | 'UNAVAILABLE';
  probabilityDispersionPp: number | null;
  validatedModels: number;
  models: Record<ModelName, LiveModelMetric>;
  validationRunId?: string;
}
export interface LiveModelResearchSummary {
  status: LiveSetupModelSignal['status'];
  featureSchemaVersion: string;
  targetDefinitionVersion: string;
  evaluatedAt: string;
  trainingObservations: number;
  distinctTrainingDates: number;
  positiveClassPct: number | null;
  validatedModels: number;
  validationRunId?: string;
  validationCutoff?: string;
  validationMatchesCurrentTraining?: boolean;
  warning?: string;
}
interface CachedAssessment {
  key: string;
  createdAt: number;
  summary: LiveModelResearchSummary;
  byPermanentId: Map<string, LiveSetupModelSignal>;
}
let cachedAssessment: CachedAssessment | null = null;
const inFlightAssessments = new Map<string, Promise<CachedAssessment>>();
let failedAssessment: { key: string; failedAt: number; reason: string } | null = null;

function stableHash(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function emptyMetric(reason: string): LiveModelMetric {
  return { calibratedProbabilityPct: null, validationPassed: false, rocAuc: null, rocAucLower95: null,
    brierScore: null, baselineBrierScore: null, brierUpper95: null, calibrationError: null, validationReason: reason,
    foldRocAucMean: null, foldRocAucStdDev: null, foldBrierMean: null, foldBrierStdDev: null };
}
function emptySignal(status: LiveSetupModelSignal['status'], reason: string): LiveSetupModelSignal {
  return {
    status, targetDefinitionVersion: LIVE_MODEL_TARGET, probabilityOutperformSPY20dPct: null,
    researchRankScore: null, modelAgreement: 'UNAVAILABLE', probabilityDispersionPp: null, validatedModels: 0,
    models: { random_forest: emptyMetric(reason), xgboost: emptyMetric(reason), catboost: emptyMetric(reason) },
  };
}
function applySignals(setups: LiveSetup[], assessment: CachedAssessment, permanentIdBySymbol: Map<string, string>): void {
  // Signals are keyed by permanent identifier, never ticker, so ticker changes do not
  // silently transfer an old model prediction to a different issuer.
  for (const setup of setups) {
    const permanentId = permanentIdBySymbol.get(setup.symbol);
    if (permanentId) setup.modelSignal = assessment.byPermanentId.get(permanentId) ?? emptySignal('NO_MODEL_PASSES_VALIDATION', 'No matching prediction was returned for this permanent security identity.');
    else setup.modelSignal = emptySignal('INSUFFICIENT_HISTORY', isUsRegularSessionOpen(setup.asOf) ? 'Model inference waits for a completed daily session; intraday partial candles are excluded to preserve the training feature contract.' : 'A reconciled SEC CIK permanent identifier is required for model inference.');
  }
}
async function buildPredictionRows(setups: LiveSetup[], marketRegime: string, asOf: string) {
  const rows: Array<TreeEnsembleObservation & { permanentId: string }> = [];
  const permanentIdBySymbol = new Map<string, string>();
  for (const setup of setups) {
    if (setup.dataQuality.identity !== 'SEC_CIK' || setup.dataQuality.status !== 'LIVE' || isUsRegularSessionOpen(setup.asOf)) continue;
    const identity = await resolveSecurityPermanentId(setup.symbol);
    if (identity.identity !== 'SEC_CIK' || !identity.permanentId) continue;
    permanentIdBySymbol.set(setup.symbol, identity.permanentId);
    rows.push({
      permanentId: identity.permanentId,
      symbol: setup.symbol,
      asOf,
      featureAvailableAt: asOf,
      features: buildLiveTechnicalModelFeatures(setup, marketRegime),
    });
  }
  return { rows, permanentIdBySymbol };
}
export function buildLiveModelSignals(
  inferenceResult: any, validationResult: any,
  predictionRows: Array<TreeEnsembleObservation & { permanentId: string }>,
  technicalScores: Map<string, number>, validationRunId: string,
) {
  const comparison = Array.isArray(validationResult?.comparison) ? validationResult.comparison : [];
  const validationByName = new Map<string, any>(comparison.map((item: any) => [item.model, item]));
  const predictions = Array.isArray(inferenceResult?.predictions) ? inferenceResult.predictions : [];
  const predictionById = new Map<string, any>();
  for (const row of predictions) if (typeof row.permanentId === 'string') predictionById.set(row.permanentId, row);
  const byPermanentId = new Map<string, LiveSetupModelSignal>();
  let validatedModels = 0;
  const positiveRatePct = Number(comparison[0]?.overallCalibratedMetrics?.positiveRatePct);
  const prevalence = Number.isFinite(positiveRatePct) ? Math.min(1, Math.max(0, positiveRatePct / 100)) : NaN;
  const baselineBrier = Number.isFinite(prevalence) ? prevalence * (1 - prevalence) : NaN;
  const validationByModel = {} as Record<ModelName, Omit<LiveModelMetric, 'calibratedProbabilityPct'>>;
  for (const name of MODEL_NAMES) {
    const item = validationByName.get(name) ?? {};
    const calibrated = item.overallCalibratedMetrics ?? {};
    const intervals = item.calibratedMetricConfidenceIntervals?.intervals ?? {};
    const foldStability = item.foldStability ?? {};
    const auc = Number(calibrated.rocAuc);
    const aucLower = Number(intervals.rocAuc?.lower95);
    const brier = Number(calibrated.brierScore);
    const brierUpper = Number(intervals.brierScore?.upper95);
    const ece = Number(calibrated.expectedCalibrationError10Bins);
    const checks = [
      Number.isFinite(auc) && auc > 0.52,
      Number.isFinite(aucLower) && aucLower > 0.5,
      Number.isFinite(brier) && Number.isFinite(baselineBrier) && brier < baselineBrier,
      Number.isFinite(brierUpper) && Number.isFinite(baselineBrier) && brierUpper < baselineBrier,
      Number.isFinite(ece) && ece <= 0.15,
      Number(foldStability.rocAuc?.foldsAvailable) >= 2,
      Number.isFinite(Number(foldStability.rocAuc?.standardDeviation)),
    ];
    const passed = checks.every(Boolean);
    const reason = passed ? 'Passed repeated purged walk-forward discrimination, calibration, fold-stability and date-block uncertainty gates.'
      : 'Did not pass every repeated walk-forward gate: ROC-AUC > 0.52, 95% lower AUC bound > 0.50, Brier and its 95% upper bound below prevalence baseline, ECE <= 0.15, and at least two stable OOS folds.';
    validationByModel[name] = {
      validationPassed: passed, rocAuc: Number.isFinite(auc) ? auc : null,
      rocAucLower95: Number.isFinite(aucLower) ? aucLower : null,
      brierScore: Number.isFinite(brier) ? brier : null,
      baselineBrierScore: Number.isFinite(baselineBrier) ? baselineBrier : null,
      brierUpper95: Number.isFinite(brierUpper) ? brierUpper : null,
      calibrationError: Number.isFinite(ece) ? ece : null, validationReason: reason,
      foldRocAucMean: Number.isFinite(Number(foldStability.rocAuc?.mean)) ? Number(foldStability.rocAuc.mean) : null,
      foldRocAucStdDev: Number.isFinite(Number(foldStability.rocAuc?.standardDeviation)) ? Number(foldStability.rocAuc.standardDeviation) : null,
      foldBrierMean: Number.isFinite(Number(foldStability.brierScore?.mean)) ? Number(foldStability.brierScore.mean) : null,
      foldBrierStdDev: Number.isFinite(Number(foldStability.brierScore?.standardDeviation)) ? Number(foldStability.brierScore.standardDeviation) : null,
    };
    if (passed) validatedModels++;
  }
  for (const prediction of predictionRows) {
    const row = predictionById.get(prediction.permanentId);
    const eligible = MODEL_NAMES.filter(name => validationByModel[name].validationPassed);
    const metrics = {} as Record<ModelName, LiveModelMetric>;
    for (const name of MODEL_NAMES) {
      const probability = Number(row?.models?.[name]?.calibratedProbability);
      metrics[name] = {
        calibratedProbabilityPct: Number.isFinite(probability) ? Number((probability * 100).toFixed(2)) : null,
        ...validationByModel[name],
      };
    }
    const eligiblePredictions = eligible.filter(name => Number.isFinite(Number(row?.models?.[name]?.calibratedProbability)));
    const probabilities = eligiblePredictions.map(name => Number(row.models[name].calibratedProbability));
    const consensus = probabilities.length ? probabilities.reduce((a, b) => a + b, 0) / probabilities.length : null;
    const dispersion = probabilities.length > 1 ? (Math.max(...probabilities) - Math.min(...probabilities)) * 100 : null;
    const allAbove = probabilities.length > 0 && probabilities.every(value => value >= 0.5);
    const allBelow = probabilities.length > 0 && probabilities.every(value => value < 0.5);
    const status: LiveSetupModelSignal['status'] = eligiblePredictions.length >= 2 ? 'VALIDATED_CONSENSUS'
      : eligiblePredictions.length === 1 ? 'LIMITED_VALIDATION' : 'NO_MODEL_PASSES_VALIDATION';
    const technicalScore = technicalScores.get(prediction.symbol) ?? 0;
    byPermanentId.set(prediction.permanentId, {
      status, targetDefinitionVersion: LIVE_MODEL_TARGET, validationRunId,
      probabilityOutperformSPY20dPct: consensus === null ? null : Number((consensus * 100).toFixed(2)),
      researchRankScore: eligiblePredictions.length >= 2 && consensus !== null
        ? Number((technicalScore * 0.8 + consensus * 100 * 0.2).toFixed(2)) : null,
      modelAgreement: probabilities.length < 2 ? 'UNAVAILABLE' : allAbove ? 'AGREE_OUTPERFORM' : allBelow ? 'AGREE_UNDERPERFORM' : 'MIXED',
      probabilityDispersionPp: dispersion === null ? null : Number(dispersion.toFixed(2)),
      validatedModels: eligiblePredictions.length, models: metrics,
    });
  }
  return { byPermanentId, validatedModels, positiveRatePct: Number.isFinite(positiveRatePct) ? positiveRatePct : null };
}
async function calculateAssessment(
  key: string, setups: LiveSetup[], training: Awaited<ReturnType<typeof loadPITModelTrainingRows>>,
  prediction: Array<TreeEnsembleObservation & { permanentId: string }>, evaluatedAt: string,
): Promise<CachedAssessment> {
  const cutoff = evaluatedAt;
  const dates = new Set(training.map(row => row.asOf.slice(0, 10)));
  const classCounts = training.reduce((counts, row) => { counts[row.target]++; return counts; }, { 0: 0, 1: 0 });
  let summary: LiveModelResearchSummary;
  let byPermanentId = new Map<string, LiveSetupModelSignal>();
  if (training.length < MIN_TRAINING_OBSERVATIONS || dates.size < MIN_TRAINING_DATES ||
      classCounts[0] < MIN_CLASS_OBSERVATIONS || classCounts[1] < MIN_CLASS_OBSERVATIONS || prediction.length === 0) {
    const reason = 'Requires at least 500 labelled observations, 60 UTC dates, 40 examples of each target class and one current CIK-reconciled prediction.';
    for (const row of prediction) byPermanentId.set(row.permanentId, emptySignal('INSUFFICIENT_HISTORY', reason));
    summary = {
      status: 'INSUFFICIENT_HISTORY', featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA,
      targetDefinitionVersion: LIVE_MODEL_TARGET, evaluatedAt, trainingObservations: training.length,
      distinctTrainingDates: dates.size, positiveClassPct: training.length ? classCounts[1] / training.length * 100 : null,
      validatedModels: 0, warning: reason,
    };
  } else {
    const result = await runTreeEnsembleModels({
      training, prediction, trainingCutoff: cutoff, seed: 20261226,
    }) as any;
    const scored = buildLiveModelSignals(result, prediction, new Map(setups.map(setup => [setup.symbol, setup.score])));
    byPermanentId = scored.byPermanentId;
    const status = scored.validatedModels >= 2 ? 'VALIDATED_CONSENSUS'
      : scored.validatedModels === 1 ? 'LIMITED_VALIDATION' : 'NO_MODEL_PASSES_VALIDATION';
    summary = {
      status, featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA, targetDefinitionVersion: LIVE_MODEL_TARGET,
      evaluatedAt, trainingObservations: training.length, distinctTrainingDates: dates.size,
      positiveClassPct: scored.positiveRatePct, validatedModels: scored.validatedModels,
      ...(scored.validatedModels < 2 ? { warning: 'Model probabilities are displayed for diagnostics, but no multi-model research-rank adjustment is applied because fewer than two model families passed all validation gates.' } : {}),
    };
  }
  return { key, createdAt: Date.now(), summary, byPermanentId };
}

export async function applyLiveModelResearch(setups: LiveSetup[], marketRegime: string): Promise<LiveModelResearchSummary> {
  const evaluatedAt = new Date().toISOString();
  try {
    const training = await loadPITModelTrainingRows({
      featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA, targetDefinitionVersion: LIVE_MODEL_TARGET,
      evaluationCutoff: evaluatedAt, limit: 10000,
    });
    const predictionBuild = await buildPredictionRows(setups, marketRegime, evaluatedAt);
    const prediction = predictionBuild.rows;
    const key = stableHash({
      training,
      prediction: prediction.map(row => ({
        permanentId: row.permanentId, symbol: row.symbol, features: row.features,
        technicalScore: setups.find(setup => setup.symbol === row.symbol)?.score ?? null,
      })),
    });
    const apply = (assessment: CachedAssessment) => applySignals(setups, assessment, predictionBuild.permanentIdBySymbol);
    if (cachedAssessment && cachedAssessment.key === key && Date.now() - cachedAssessment.createdAt < CACHE_TTL_MS) {
      apply(cachedAssessment);
      return cachedAssessment.summary;
    }
    if (failedAssessment?.key === key && Date.now() - failedAssessment.failedAt < 30 * 60 * 1000) {
      const reason = failedAssessment.reason;
      for (const setup of setups) setup.modelSignal = emptySignal('RUNTIME_UNAVAILABLE', reason);
      return {
        status: 'RUNTIME_UNAVAILABLE', featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA,
        targetDefinitionVersion: LIVE_MODEL_TARGET, evaluatedAt, trainingObservations: training.length,
        distinctTrainingDates: new Set(training.map(row => row.asOf.slice(0, 10))).size,
        positiveClassPct: training.length ? training.filter(row => row.target === 1).length / training.length * 100 : null,
        validatedModels: 0, warning: reason,
      };
    }
    const dates = new Set(training.map(row => row.asOf.slice(0, 10)));
    const classCounts = training.reduce((counts, row) => { counts[row.target]++; return counts; }, { 0: 0, 1: 0 });
    const enoughHistory = training.length >= MIN_TRAINING_OBSERVATIONS && dates.size >= MIN_TRAINING_DATES &&
      classCounts[0] >= MIN_CLASS_OBSERVATIONS && classCounts[1] >= MIN_CLASS_OBSERVATIONS && prediction.length > 0;
    if (!enoughHistory) {
      const assessment = await calculateAssessment(key, setups, training, prediction, evaluatedAt);
      cachedAssessment = assessment;
      apply(assessment);
      return assessment.summary;
    }
    const fittingReason = 'Historical model evaluation and three-family fitting are running in the background. The technical scanner remains available; validated probabilities will appear after the run completes.';
    const fittingSummary: LiveModelResearchSummary = {
      status: 'MODEL_FITTING', featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA,
      targetDefinitionVersion: LIVE_MODEL_TARGET, evaluatedAt, trainingObservations: training.length,
      distinctTrainingDates: dates.size, positiveClassPct: classCounts[1] / training.length * 100,
      validatedModels: 0, warning: fittingReason,
    };
    const existingRun = inFlightAssessments.get(key);
    const run = existingRun ?? calculateAssessment(key, setups, training, prediction, evaluatedAt);
    if (!existingRun) inFlightAssessments.set(key, run);
    void run.then(assessment => {
      cachedAssessment = assessment;
      failedAssessment = null;
      apply(assessment);
      Object.assign(fittingSummary, assessment.summary);
    }).catch(error => {
      const reason = error instanceof Error ? error.message : 'Tree-ensemble model fitting failed.';
      failedAssessment = { key, failedAt: Date.now(), reason };
      Object.assign(fittingSummary, {
        status: 'RUNTIME_UNAVAILABLE', warning: reason, validatedModels: 0,
      });
      for (const setup of setups) setup.modelSignal = emptySignal('RUNTIME_UNAVAILABLE', reason);
    }).finally(() => inFlightAssessments.delete(key));
    for (const setup of setups) setup.modelSignal = emptySignal('MODEL_FITTING', fittingReason);
    return fittingSummary;
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Tree-ensemble inference is unavailable.';
    const summary: LiveModelResearchSummary = {
      status: 'RUNTIME_UNAVAILABLE', featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA,
      targetDefinitionVersion: LIVE_MODEL_TARGET, evaluatedAt, trainingObservations: 0,
      distinctTrainingDates: 0, positiveClassPct: null, validatedModels: 0, warning: reason,
    };
    for (const setup of setups) setup.modelSignal = emptySignal('RUNTIME_UNAVAILABLE', reason);
    return summary;
  }
}
