import crypto from 'node:crypto';
import { isUsRegularSessionOpen, type LiveSetup } from './liveSetupScanner.ts';
import { buildLiveTechnicalModelFeatures, loadLatestSecFundamentalFeatures, getLatestModelValidationRun, loadPITModelTrainingRows, saveModelValidationRun } from './pitFeatureStore.ts';
import { resolveSecurityPermanentId } from '../data/liveMarketService.ts';
import { loadLatestFmpPITFeatures } from '../data/fmpPITIngestion.ts';
import { runTreeEnsembleModels, type TreeEnsembleObservation } from './treeEnsembleRunner.ts';
import { buildModelArenaWeights, type ModelArenaResult } from './modelArena.ts';

export const LIVE_MODEL_FEATURE_SCHEMA = 'live-tech-fundamental-v3';
export const LIVE_MODEL_TARGET = 'EXCESS_RETURN_POSITIVE_20D_V1';
const MIN_TRAINING_OBSERVATIONS = 500;
const MIN_TRAINING_DATES = 220;
const MIN_CLASS_OBSERVATIONS = 40;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MODEL_NAMES = ['random_forest', 'extra_trees', 'xgboost', 'catboost', 'lightgbm', 'hist_gradient_boosting', 'gradient_boosting', 'adaboost', 'logistic_ridge', 'logistic_elasticnet', 'svm_rbf', 'svm_linear', 'knn', 'mlp', 'gaussian_nb', 'ebm'] as const;
type ModelName = typeof MODEL_NAMES[number];

export interface LiveModelMetric {
  calibratedProbabilityPct: number | null;
  expectedExcessReturnPct: number | null;
  arenaWeightPct: number | null;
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
  expectedExcessReturn20dPct: number | null;
  independentReturnForecast20dPct: number | null;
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
  modelArena?: ModelArenaResult;
  returnRegression?: Record<string, unknown> | null;
  featureDrift?: LiveFeatureDriftSummary;
}
export interface LiveFeatureDriftSummary {
  status: 'LOW' | 'MODERATE' | 'MATERIAL' | 'UNAVAILABLE';
  folds: number;
  features: Record<string, {
    meanPsi: number;
    maximumPsi: number;
    materialShiftFolds: number;
    meanMissingRateDelta: number;
    status: 'LOW' | 'MODERATE' | 'MATERIAL';
  }>;
  materialShiftFeatureCount: number;
  moderateShiftFeatureCount: number;
}
interface CachedAssessment {
  key: string;
  createdAt: number;
  summary: LiveModelResearchSummary;
  byPermanentId: Map<string, LiveSetupModelSignal>;
}
const cachedAssessments = new Map<string, CachedAssessment>();
const inFlightAssessments = new Map<string, Promise<CachedAssessment>>();
const failedAssessments = new Map<string, { failedAt: number; reason: string }>();
export function summarizeFeatureDrift(validationResult: any): LiveFeatureDriftSummary {
  const foldDiagnostics = Array.isArray(validationResult?.foldDiagnostics) ? validationResult.foldDiagnostics : [];
  const byFeature = new Map<string, Array<{ psi: number; missingDelta: number; status: string }>>();
  for (const fold of foldDiagnostics) {
    const features = fold?.featureDistributionDrift?.features;
    if (!features || typeof features !== 'object') continue;
    for (const [name, item] of Object.entries(features) as Array<[string, any]>) {
      const psi = Number(item?.populationStabilityIndex);
      const missingDelta = Number(item?.missingRateDelta ?? 0);
      if (!Number.isFinite(psi)) continue;
      const values = byFeature.get(name) ?? [];
      values.push({ psi, missingDelta: Number.isFinite(missingDelta) ? missingDelta : 0, status: String(item?.status ?? '') });
      byFeature.set(name, values);
    }
  }
  const features: LiveFeatureDriftSummary['features'] = {};
  for (const [name, values] of byFeature) {
    const meanPsi = values.reduce((sum, item) => sum + item.psi, 0) / values.length;
    const maximumPsi = Math.max(...values.map(item => item.psi));
    const materialShiftFolds = values.filter(item => item.status === 'MATERIAL_SHIFT' || item.psi >= 0.25).length;
    const status = materialShiftFolds >= Math.ceil(values.length / 2) ? 'MATERIAL'
      : meanPsi >= 0.10 || maximumPsi >= 0.25 ? 'MODERATE' : 'LOW';
    features[name] = {
      meanPsi: Number(meanPsi.toFixed(6)),
      maximumPsi: Number(maximumPsi.toFixed(6)),
      materialShiftFolds,
      meanMissingRateDelta: Number((values.reduce((sum, item) => sum + item.missingDelta, 0) / values.length).toFixed(6)),
      status,
    };
  }
  const values = Object.values(features);
  const materialShiftFeatureCount = values.filter(item => item.status === 'MATERIAL').length;
  const moderateShiftFeatureCount = values.filter(item => item.status === 'MODERATE').length;
  return {
    status: !foldDiagnostics.length || !values.length ? 'UNAVAILABLE'
      : materialShiftFeatureCount ? 'MATERIAL' : moderateShiftFeatureCount ? 'MODERATE' : 'LOW',
    folds: foldDiagnostics.length,
    features,
    materialShiftFeatureCount,
    moderateShiftFeatureCount,
  };
}

function cacheAssessment(assessment: CachedAssessment) {
  cachedAssessments.set(assessment.key, assessment);
  if (cachedAssessments.size > 20) {
    const oldest = [...cachedAssessments.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)[0];
    if (oldest) cachedAssessments.delete(oldest[0]);
  }
}

function stableHash(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function isExactSnapshotValidationReport(
  run: any, currentTrainingFingerprint: string, now = Date.now(),
): boolean {
  if (!/^[a-f0-9]{64}$/i.test(currentTrainingFingerprint)) return false;
  const createdAt = Date.parse(String(run?.createdAt ?? ''));
  const ageMs = now - createdAt;
  let result: any;
  try {
    result = typeof run?.result === 'string' ? JSON.parse(run.result) : run?.result;
  } catch {
    return false;
  }
  const expectedNames = new Set<string>(MODEL_NAMES);
  const reportedNames = Array.isArray(result?.models) ? result.models : [];
  const comparisonNames = Array.isArray(result?.comparison)
    ? result.comparison.map((item: any) => item?.model) : [];
  const arenaModels = Array.isArray(result?.modelArena?.models) ? result.modelArena.models : [];
  const arenaNames = arenaModels.map((item: any) => item?.modelId);
  const exactModelSet = reportedNames.length === MODEL_NAMES.length &&
    comparisonNames.length === MODEL_NAMES.length &&
    arenaNames.length === MODEL_NAMES.length &&
    new Set(reportedNames).size === MODEL_NAMES.length &&
    new Set(comparisonNames).size === MODEL_NAMES.length &&
    new Set(arenaNames).size === MODEL_NAMES.length &&
    reportedNames.every((name: string) => expectedNames.has(name)) &&
    comparisonNames.every((name: string) => expectedNames.has(name)) &&
    arenaNames.every((name: string) => expectedNames.has(name)) &&
    arenaModels.every((item: any) => Number.isFinite(item?.weight) && item.weight >= 0 && item.weight <= 0.20 + 1e-9);
  return Number.isFinite(createdAt) && ageMs >= 0 && ageMs <= 14 * 24 * 60 * 60 * 1000 &&
    exactModelSet &&
    Array.isArray(result?.modelArena?.models) && result.modelArena.models.length === MODEL_NAMES.length &&
    result?.modelVersion === 'tree-ensemble-walk-forward-3.3.0' &&
    Number(result?.evaluation?.foldCount) >= 4 &&
    Array.isArray(result?.foldDiagnostics) && result.foldDiagnostics.length >= 4 &&
    result?.dataLineage?.targetDefinitionVersion === LIVE_MODEL_TARGET &&
    result?.dataLineage?.trainingArchiveSha256 === currentTrainingFingerprint;
}

function emptyMetric(reason: string): LiveModelMetric {
  return { calibratedProbabilityPct: null, expectedExcessReturnPct: null, arenaWeightPct: null, validationPassed: false, rocAuc: null, rocAucLower95: null,
    brierScore: null, baselineBrierScore: null, brierUpper95: null, calibrationError: null, validationReason: reason,
    foldRocAucMean: null, foldRocAucStdDev: null, foldBrierMean: null, foldBrierStdDev: null };
}
function emptySignal(status: LiveSetupModelSignal['status'], reason: string): LiveSetupModelSignal {
  return {
    status, targetDefinitionVersion: LIVE_MODEL_TARGET, probabilityOutperformSPY20dPct: null,
    expectedExcessReturn20dPct: null, independentReturnForecast20dPct: null, researchRankScore: null, modelAgreement: 'UNAVAILABLE', probabilityDispersionPp: null, validatedModels: 0,
    models: Object.fromEntries(MODEL_NAMES.map(name => [name, emptyMetric(reason)])) as Record<ModelName, LiveModelMetric>,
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
    const fundamentals = await loadLatestSecFundamentalFeatures(identity.permanentId, setup.price, asOf);
    const external = await loadLatestFmpPITFeatures(identity.permanentId, asOf);
    rows.push({
      permanentId: identity.permanentId,
      symbol: setup.symbol,
      asOf,
      featureAvailableAt: asOf,
      features: {
        ...buildLiveTechnicalModelFeatures(setup, marketRegime),
        ...fundamentals.features,
        ...external.features,
      },
    });
  }
  return { rows, permanentIdBySymbol };
}
export function buildLiveModelSignals(
  inferenceResult: any, validationResult: any,
  predictionRows: Array<TreeEnsembleObservation & { permanentId: string }>,
  technicalScores: Map<string, number>, validationRunId: string,
  arenaWeights?: Map<string, number> | null,
) {
  const comparison = Array.isArray(validationResult?.comparison) ? validationResult.comparison : [];
  const validationByName = new Map<string, any>(comparison.map((item: any) => [item.model, item]));
  const predictions = Array.isArray(inferenceResult?.predictions) ? inferenceResult.predictions : [];
  const predictionById = new Map<string, any>();
  for (const row of predictions) if (typeof row.permanentId === 'string') predictionById.set(row.permanentId, row);
  const byPermanentId = new Map<string, LiveSetupModelSignal>();
  let validatedModels = 0;
  const positiveRatePct = Number(comparison[0]?.overallCalibratedMetrics?.positiveRatePct);
  const prevalenceValid = Number.isFinite(positiveRatePct) && positiveRatePct > 0 && positiveRatePct < 100;
  const prevalence = prevalenceValid ? positiveRatePct / 100 : NaN;
  const baselineBrier = prevalenceValid ? prevalence * (1 - prevalence) : NaN;
  const validationByModel = {} as Record<ModelName, Omit<LiveModelMetric, 'calibratedProbabilityPct' | 'expectedExcessReturnPct' | 'arenaWeightPct'>>;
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
      prevalenceValid,
      Number.isFinite(auc) && auc > 0.52,
      Number.isFinite(aucLower) && aucLower > 0.5,
      Number.isFinite(brier) && Number.isFinite(baselineBrier) && brier < baselineBrier,
      Number.isFinite(brierUpper) && Number.isFinite(baselineBrier) && brierUpper < baselineBrier,
      Number.isFinite(ece) && ece <= 0.15,
      Number(foldStability.rocAuc?.foldsAvailable) >= 4,
      Number.isFinite(Number(foldStability.rocAuc?.standardDeviation)) && Number(foldStability.rocAuc.standardDeviation) <= 0.10,
      Number(foldStability.brierScore?.foldsAvailable) >= 4,
      Number.isFinite(Number(foldStability.brierScore?.standardDeviation)) && Number(foldStability.brierScore.standardDeviation) <= 0.05,
    ];
    const passed = checks.every(Boolean);
    const reason = passed ? 'Passed repeated purged walk-forward discrimination, calibration, fold-stability and date-block uncertainty gates.'
      : 'Did not pass every repeated walk-forward gate: ROC-AUC > 0.52, 95% lower AUC bound > 0.50, Brier and its 95% upper bound below prevalence baseline, ECE <= 0.15, and at least four OOS folds with ROC-AUC standard deviation <= 0.10 and Brier standard deviation <= 0.05.';
    const arenaWeight = arenaWeights ? Math.max(0, Number(arenaWeights.get(name) ?? 0)) : null;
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
    if (passed && (arenaWeights === undefined || arenaWeights === null || (arenaWeight ?? 0) > 0)) validatedModels++;
  }
  for (const prediction of predictionRows) {
    const row = predictionById.get(prediction.permanentId);
    const eligible = MODEL_NAMES.filter(name => validationByModel[name].validationPassed && (arenaWeights === undefined || arenaWeights === null || (arenaWeights.get(name) ?? 0) > 0));
    const metrics = {} as Record<ModelName, LiveModelMetric>;
    for (const name of MODEL_NAMES) {
      const probability = Number(row?.models?.[name]?.calibratedProbability);
      const expectedReturn = Number(row?.models?.[name]?.expectedReturn);
      const rawWeight = arenaWeights ? Math.max(0, Number(arenaWeights.get(name) ?? 0)) : null;
      metrics[name] = {
        calibratedProbabilityPct: Number.isFinite(probability) && probability >= 0 && probability <= 1
          ? Number((probability * 100).toFixed(2)) : null,
        expectedExcessReturnPct: Number.isFinite(expectedReturn) ? Number((expectedReturn * 100).toFixed(2)) : null,
        arenaWeightPct: rawWeight === null ? null : Number((rawWeight * 100).toFixed(2)),
        ...validationByModel[name],
      };
    }
    const eligiblePredictions = eligible.filter(name => {
      const probability = Number(row?.models?.[name]?.calibratedProbability);
      return Number.isFinite(probability) && probability >= 0 && probability <= 1;
    });
    const probabilities = eligiblePredictions.map(name => Number(row.models[name].calibratedProbability));
    const weights = eligiblePredictions.map(name => arenaWeights ? Math.max(0, Number(arenaWeights.get(name) ?? 0)) : 1);
    const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
    // Do not renormalize capped Arena weights after filtering. Unallocated weight
    // remains on the naive prevalence/zero-excess-return baselines, preserving
    // the 20% per-model cap in the final live consensus.
    const consensus = !probabilities.length || (arenaWeights && weightTotal <= 0) ? null
      : arenaWeights
        ? probabilities.reduce((sum, probability, index) => sum + probability * weights[index], 0) +
          Math.max(0, 1 - weightTotal) * prevalence
        : probabilities.reduce((sum, probability) => sum + probability, 0) / probabilities.length;
    const returnForecasts = eligiblePredictions.map(name => Number(row.models[name].expectedReturn));
    const returnForecastValid = returnForecasts.every(Number.isFinite);
    const expectedExcessReturn = returnForecasts.length && returnForecastValid && (!arenaWeights || weightTotal > 0)
      ? arenaWeights
        ? returnForecasts.reduce((sum, value, index) => sum + value * weights[index], 0)
        : returnForecasts.reduce((sum, value) => sum + value, 0) / returnForecasts.length
      : null;
    const dispersion = probabilities.length > 1 ? (Math.max(...probabilities) - Math.min(...probabilities)) * 100 : null;
    const allAbove = probabilities.length > 0 && probabilities.every(value => value >= 0.5);
    const allBelow = probabilities.length > 0 && probabilities.every(value => value < 0.5);
    const status: LiveSetupModelSignal['status'] = eligiblePredictions.length >= 2 ? 'VALIDATED_CONSENSUS'
      : eligiblePredictions.length === 1 ? 'LIMITED_VALIDATION' : 'NO_MODEL_PASSES_VALIDATION';
    const rawTechnicalScore = Number(technicalScores.get(prediction.symbol) ?? 0);
    const technicalScore = Number.isFinite(rawTechnicalScore)
      ? Math.min(100, Math.max(0, rawTechnicalScore)) : 0;
    byPermanentId.set(prediction.permanentId, {
      status, targetDefinitionVersion: LIVE_MODEL_TARGET, validationRunId,
      probabilityOutperformSPY20dPct: consensus === null ? null : Number((consensus * 100).toFixed(2)),
      expectedExcessReturn20dPct: expectedExcessReturn === null ? null : Number((expectedExcessReturn * 100).toFixed(2)),
      independentReturnForecast20dPct: typeof row?.independentReturnForecast === 'number' && Number.isFinite(row.independentReturnForecast)
        ? Number((row.independentReturnForecast * 100).toFixed(2)) : null,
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
  dataKey: string, tenantId: string, setups: LiveSetup[],
  training: Awaited<ReturnType<typeof loadPITModelTrainingRows>>,
  prediction: Array<TreeEnsembleObservation & { permanentId: string }>, evaluatedAt: string,
  latestValidationRun: any,
): Promise<CachedAssessment> {
  const cutoff = evaluatedAt;
  const dates = new Set(training.map(row => row.asOf.slice(0, 10)));
  const classCounts = training.reduce((counts, row) => { counts[row.target]++; return counts; }, { 0: 0, 1: 0 });
  let summary: LiveModelResearchSummary;
  let byPermanentId = new Map<string, LiveSetupModelSignal>();
  if (training.length < MIN_TRAINING_OBSERVATIONS || dates.size < MIN_TRAINING_DATES ||
      classCounts[0] < MIN_CLASS_OBSERVATIONS || classCounts[1] < MIN_CLASS_OBSERVATIONS || prediction.length === 0) {
    const reason = 'Repeated walk-forward validation requires at least 500 labelled observations, 220 UTC dates (to support four purged OOS windows), 40 examples of each class and one current completed-session CIK prediction.';
    for (const row of prediction) byPermanentId.set(row.permanentId, emptySignal('INSUFFICIENT_HISTORY', reason));
    summary = {
      status: 'INSUFFICIENT_HISTORY', featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA,
      targetDefinitionVersion: LIVE_MODEL_TARGET, evaluatedAt, trainingObservations: training.length,
      distinctTrainingDates: dates.size, positiveClassPct: training.length ? classCounts[1] / training.length * 100 : null,
      validatedModels: 0, warning: reason,
    };
    return { key: stableHash({ dataKey, validationRunId: latestValidationRun?.id ?? null }), createdAt: Date.now(), summary, byPermanentId };
  }

  // Fit the current-snapshot inference first so a persisted validation report is
  // reused only when its archive fingerprint is byte-for-byte identical.
  const inferenceResult = await runTreeEnsembleModels({
    mode: 'live_inference', training, prediction, trainingCutoff: cutoff, seed: 20261226,
  }) as any;
  const inferenceFingerprint = String(inferenceResult?.dataLineage?.trainingRowsSha256 ?? '');
  if (!/^[a-f0-9]{64}$/i.test(inferenceFingerprint)) {
    throw new Error('Live inference did not return a valid SHA-256 training archive fingerprint.');
  }
  let latestResult: any = null;
  try {
    latestResult = typeof latestValidationRun?.result === 'string'
      ? JSON.parse(latestValidationRun.result) : latestValidationRun?.result;
  } catch {
    latestResult = null;
  }
  const hasExactSnapshotReport = isExactSnapshotValidationReport(
    latestValidationRun, inferenceFingerprint,
  );
  let validationResult = hasExactSnapshotReport ? latestResult : null;
  let validationRunId = hasExactSnapshotReport ? String(latestValidationRun?.id ?? '') : '';
  let validationCutoff = hasExactSnapshotReport && latestValidationRun?.evaluationCutoff
    ? new Date(latestValidationRun.evaluationCutoff).toISOString() : '';
  if (!hasExactSnapshotReport) {
    validationResult = await runTreeEnsembleModels({
      mode: 'walk_forward', observations: training, evaluationCutoff: cutoff,
      targetDefinitionVersion: LIVE_MODEL_TARGET, minimumTrainingDates: 120,
      testWindowDates: 20, stepDates: 20, maximumFolds: 4, seed: 20261226,
    }) as any;
    validationCutoff = cutoff;
  }

  const validationFingerprint = String(validationResult?.dataLineage?.trainingArchiveSha256 ?? '');
  const validationMatchesCurrentTraining = Boolean(validationFingerprint && validationFingerprint === inferenceFingerprint);
  if (!validationMatchesCurrentTraining) {
    throw new Error('Walk-forward validation and live inference used different training archives; refusing to publish model consensus.');
  }
  const arenaPredictions: Array<{
    modelId: string; securityId: string; asOf: string; labelAvailableAt: string;
    probabilityUp: number; baselineProbability: number; expectedReturn: number; realizedUp: 0 | 1; realizedReturn: number;
  }> = [];
  for (const modelId of MODEL_NAMES) {
    const observations = Array.isArray(validationResult?.predictions?.[modelId])
      ? validationResult.predictions[modelId] : [];
    for (const observation of observations) {
      const probabilityUp = Number(observation.calibratedProbability);
      const baselineProbability = Number(observation.baselineProbability);
      const expectedReturn = Number(observation.expectedReturn);
      const realizedReturn = Number(observation.realizedReturn);
      if (typeof observation.permanentId !== 'string' ||
          !Number.isFinite(probabilityUp) || probabilityUp < 0 || probabilityUp > 1 ||
          !Number.isFinite(baselineProbability) || baselineProbability < 0 || baselineProbability > 1 ||
          !Number.isFinite(expectedReturn) || !Number.isFinite(realizedReturn) ||
          (observation.target !== 0 && observation.target !== 1) ||
          typeof observation.asOf !== 'string' || typeof observation.labelAvailableAt !== 'string') continue;
      arenaPredictions.push({
        modelId, securityId: observation.permanentId, asOf: observation.asOf,
        labelAvailableAt: observation.labelAvailableAt, probabilityUp, baselineProbability, expectedReturn,
        realizedUp: observation.target, realizedReturn,
      });
    }
  }
  const modelArena = buildModelArenaWeights(arenaPredictions, {
    evaluationCutoff: cutoff, minimumObservations: 80,
    recencyHalfLifeDays: 90, priorStrength: 30, maxWeight: 0.20,
  });
  if (!hasExactSnapshotReport) {
    // Persist the append-only OOS report and the exact Arena weights derived from it together.
    validationResult = { ...validationResult, modelArena };
    validationRunId = await saveModelValidationRun({
      tenantId, featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA,
      targetDefinitionVersion: LIVE_MODEL_TARGET, evaluationCutoff: cutoff,
      trainingFingerprint: validationFingerprint,
      result: validationResult as Record<string, unknown>,
    });
  }
  const arenaWeights = new Map(modelArena.models.map(model => [model.modelId, model.weight]));
  const scored = buildLiveModelSignals(
    inferenceResult, validationResult, prediction,
    new Map(setups.map(setup => [setup.symbol, setup.score])), validationRunId, arenaWeights,
  );
  byPermanentId = scored.byPermanentId;
  const status = scored.validatedModels >= 2 ? 'VALIDATED_CONSENSUS'
    : scored.validatedModels === 1 ? 'LIMITED_VALIDATION' : 'NO_MODEL_PASSES_VALIDATION';
  const warnings: string[] = [];
  if (scored.validatedModels < 2) warnings.push('Fewer than two model families passed both walk-forward validation and matured Model Arena skill gates; no blended research-rank adjustment is applied.');
  if (!modelArena.models.some(model => model.eligible && model.weight > 0)) warnings.push('Model Arena found no specialist with positive matured out-of-sample skill; model consensus is withheld.');
  if (modelArena.models.some(model => model.eligible && model.weight === 0)) warnings.push('One or more otherwise eligible specialists received zero weight under the 20% concentration cap.');
  const featureDrift = summarizeFeatureDrift(validationResult);
  if (featureDrift.status === 'MATERIAL') warnings.push('Point-in-time walk-forward feature drift is material for ' + featureDrift.materialShiftFeatureCount + ' feature(s); investigate source-vintage changes and consider retraining before relying on model consensus.');
  if (!validationMatchesCurrentTraining) warnings.push('The recent walk-forward report was generated from a different archive fingerprint; its reliability metrics are prior-period evidence, not an exact same-snapshot validation.');
  summary = {
    status, featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA, targetDefinitionVersion: LIVE_MODEL_TARGET,
    evaluatedAt, trainingObservations: training.length, distinctTrainingDates: dates.size,
    positiveClassPct: scored.positiveRatePct, validatedModels: scored.validatedModels,
    validationRunId, validationCutoff, validationMatchesCurrentTraining, modelArena,
    returnRegression: validationResult?.returnRegression ?? null,
    featureDrift,
    ...(warnings.length ? { warning: warnings.join(' ') } : {}),
  };
  return { key: stableHash({ dataKey, validationRunId }), createdAt: Date.now(), summary, byPermanentId };
}

export async function applyLiveModelResearch(
  setups: LiveSetup[], marketRegime: string, tenantId?: string, canRunModelResearch = false,
): Promise<LiveModelResearchSummary> {
  const evaluatedAt = new Date().toISOString();
  if (!tenantId || !canRunModelResearch) {
    const warning = !tenantId
      ? 'Sign in to use tenant-scoped repeated walk-forward model validation. The technical scanner remains available.'
      : 'Live ensemble model research is restricted to analyst and administrator roles. The technical scanner remains available.';
    for (const setup of setups) setup.modelSignal = emptySignal('INSUFFICIENT_HISTORY', warning);
    return {
      status: 'INSUFFICIENT_HISTORY', featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA,
      targetDefinitionVersion: LIVE_MODEL_TARGET, evaluatedAt, trainingObservations: 0,
      distinctTrainingDates: 0, positiveClassPct: null, validatedModels: 0, warning,
    };
  }
  try {
    const training = await loadPITModelTrainingRows({
      featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA, targetDefinitionVersion: LIVE_MODEL_TARGET,
      evaluationCutoff: evaluatedAt, limit: 10000,
    });
    const predictionBuild = await buildPredictionRows(setups, marketRegime, evaluatedAt);
    const prediction = predictionBuild.rows;
    const latestValidationRun = await getLatestModelValidationRun({
      tenantId, featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA, targetDefinitionVersion: LIVE_MODEL_TARGET,
    });
    const dataKey = stableHash({
      tenantId, training,
      prediction: prediction.map(row => ({
        permanentId: row.permanentId, symbol: row.symbol, features: row.features,
        technicalScore: setups.find(setup => setup.symbol === row.symbol)?.score ?? null,
      })),
    });
    const key = stableHash({ dataKey, validationRunId: latestValidationRun?.id ?? null });
    const apply = (assessment: CachedAssessment) => applySignals(setups, assessment, predictionBuild.permanentIdBySymbol);
    const cachedAssessment = cachedAssessments.get(key);
    if (cachedAssessment && Date.now() - cachedAssessment.createdAt < CACHE_TTL_MS) {
      apply(cachedAssessment);
      return cachedAssessment.summary;
    }
    const failedAssessment = failedAssessments.get(key);
    if (failedAssessment && Date.now() - failedAssessment.failedAt < 30 * 60 * 1000) {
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
      const assessment = await calculateAssessment(dataKey, tenantId, setups, training, prediction, evaluatedAt, latestValidationRun);
      cacheAssessment(assessment);
      apply(assessment);
      return assessment.summary;
    }
    const fittingReason = 'Repeated walk-forward validation and three-family inference are running in the background. The technical scanner remains available while this completes.';
    const fittingSummary: LiveModelResearchSummary = {
      status: 'MODEL_FITTING', featureSchemaVersion: LIVE_MODEL_FEATURE_SCHEMA,
      targetDefinitionVersion: LIVE_MODEL_TARGET, evaluatedAt, trainingObservations: training.length,
      distinctTrainingDates: dates.size, positiveClassPct: classCounts[1] / training.length * 100,
      validatedModels: 0, warning: fittingReason,
    };
    const flightKey = stableHash({ tenantId, dataKey });
    const existingRun = inFlightAssessments.get(flightKey);
    const run = existingRun ?? calculateAssessment(dataKey, tenantId, setups, training, prediction, evaluatedAt, latestValidationRun);
    if (!existingRun) inFlightAssessments.set(flightKey, run);
    void run.then(assessment => {
      cacheAssessment(assessment);
      failedAssessments.delete(key);
      apply(assessment);
      Object.assign(fittingSummary, assessment.summary);
    }).catch(error => {
      const reason = error instanceof Error ? error.message : 'Tree-ensemble model fitting failed.';
      failedAssessments.set(key, { failedAt: Date.now(), reason });
      Object.assign(fittingSummary, { status: 'RUNTIME_UNAVAILABLE', warning: reason, validatedModels: 0 });
      for (const setup of setups) setup.modelSignal = emptySignal('RUNTIME_UNAVAILABLE', reason);
    }).finally(() => inFlightAssessments.delete(flightKey));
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
