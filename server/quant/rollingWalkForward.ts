import type { ResearchObservation } from './walkForwardEvaluation.ts';

export interface RollingWalkForwardConfig {
  minimumTrainingObservations: number;
  testWindowObservations: number;
  stepObservations?: number;
  scoreThreshold: number;
  transactionCostBps: number;
  slippageBps: number;
}

export interface WalkForwardFold {
  fold: number;
  trainStart: string;
  testStart: string;
  testEnd: string;
  trainingObservations: number;
  purgedTrainingObservations: number;
  testObservations: number;
  selectedTestObservations: number;
  hitRatePct: number | null;
  meanNetReturnPct: number | null;
  compoundedNetReturnPct: number | null;
}

export interface RollingWalkForwardResult {
  folds: WalkForwardFold[];
  outOfSampleObservations: number;
  aggregateHitRatePct: number | null;
  aggregateMeanNetReturnPct: number | null;
  aggregateCompoundedReturnPct: number | null;
  selectedObservationIds: string[];
  warnings: string[];
}

function timestamp(value: string): number {
  const result = Date.parse(value);
  if (!Number.isFinite(result)) throw new Error(`Invalid timestamp: ${value}`);
  return result;
}

/**
 * Expanding-window, non-overlapping test folds. Training rows are purged when
 * their forward label was not observable strictly before the test start.
 * This evaluates supplied scores; it does not fit or refit a predictive model.
 */
export function runRollingWalkForward(
  observations: ResearchObservation[],
  config: RollingWalkForwardConfig,
): RollingWalkForwardResult {
  const { minimumTrainingObservations, testWindowObservations, scoreThreshold, transactionCostBps, slippageBps } = config;
  const step = config.stepObservations ?? testWindowObservations;
  if (!Number.isInteger(minimumTrainingObservations) || minimumTrainingObservations < 10) throw new Error('minimumTrainingObservations must be at least 10');
  if (!Number.isInteger(testWindowObservations) || testWindowObservations < 2) throw new Error('testWindowObservations must be at least 2');
  if (!Number.isInteger(step) || step < testWindowObservations) throw new Error('stepObservations must be at least testWindowObservations to keep test folds non-overlapping');
  if (!Number.isFinite(scoreThreshold) || scoreThreshold < 0 || scoreThreshold > 100) throw new Error('scoreThreshold must be between 0 and 100');
  if (!Number.isFinite(transactionCostBps) || transactionCostBps < 0 || !Number.isFinite(slippageBps) || slippageBps < 0) throw new Error('Trading frictions must be finite and non-negative');

  const sorted = observations.slice().sort((a, b) => timestamp(a.featureAvailableAt) - timestamp(b.featureAvailableAt) || a.id.localeCompare(b.id));
  const seenIds = new Set<string>();
  for (const row of sorted) {
    if (!row.id || seenIds.has(row.id)) throw new Error('Observation IDs must be non-empty and unique');
    seenIds.add(row.id);
    if (!Number.isFinite(row.score) || row.score < 0 || row.score > 100 || !Number.isFinite(row.forwardReturnPct)) throw new Error('Observation score and forward return must be finite; score must be 0–100');
    if (timestamp(row.labelAvailableAt) < timestamp(row.featureAvailableAt)) throw new Error('Label cannot be available before its feature timestamp');
  }
  if (sorted.length < minimumTrainingObservations + testWindowObservations) {
    throw new Error('Insufficient observations for the requested training and test windows');
  }

  const folds: WalkForwardFold[] = [];
  const allSelected: string[] = [];
  const allNetReturns: number[] = [];
  let foldNumber = 0;

  for (let testStartIndex = minimumTrainingObservations; testStartIndex + testWindowObservations <= sorted.length; testStartIndex += step) {
    const testRows = sorted.slice(testStartIndex, testStartIndex + testWindowObservations);
    const testStartMs = timestamp(testRows[0].featureAvailableAt);
    const preTest = sorted.slice(0, testStartIndex);
    const trainRows = preTest.filter((row) => timestamp(row.labelAvailableAt) < testStartMs);
    const purged = preTest.length - trainRows.length;
    if (trainRows.length < minimumTrainingObservations) continue;

    const selected = testRows.filter((row) => row.score >= scoreThreshold);
    const frictionPct = (transactionCostBps + slippageBps) / 100;
    const netReturns = selected.map((row) => row.forwardReturnPct - frictionPct);
    const compounded = netReturns.reduce((equity, value) => equity * (1 + value / 100), 1);
    foldNumber += 1;
    folds.push({
      fold: foldNumber,
      trainStart: trainRows[0].featureAvailableAt,
      testStart: testRows[0].featureAvailableAt,
      testEnd: testRows[testRows.length - 1].featureAvailableAt,
      trainingObservations: trainRows.length,
      purgedTrainingObservations: purged,
      testObservations: testRows.length,
      selectedTestObservations: selected.length,
      hitRatePct: netReturns.length ? netReturns.filter((value) => value > 0).length / netReturns.length * 100 : null,
      meanNetReturnPct: netReturns.length ? netReturns.reduce((sum, value) => sum + value, 0) / netReturns.length : null,
      compoundedNetReturnPct: netReturns.length ? (compounded - 1) * 100 : null,
    });
    allSelected.push(...selected.map((row) => row.id));
    allNetReturns.push(...netReturns);
  }

  const totalEquity = allNetReturns.reduce((equity, value) => equity * (1 + value / 100), 1);
  const warnings = [
    'This evaluates precomputed scores; it does not retrain models inside each fold.',
    'The caller must guarantee point-in-time feature construction and survivorship-bias-free universes.',
    'Trade-level returns may overlap in calendar time; aggregate compounding assumes sequential reinvestment and is not a portfolio simulation.',
    'No Sharpe or annualized risk statistic is produced from irregular trade-level observations.',
  ];
  if (folds.length < 3) warnings.push('Fewer than three test folds; out-of-sample evidence is weak.');
  if (allNetReturns.length < 30) warnings.push('Fewer than 30 selected out-of-sample observations; inferential confidence is limited.');

  return {
    folds,
    outOfSampleObservations: allNetReturns.length,
    aggregateHitRatePct: allNetReturns.length ? allNetReturns.filter((value) => value > 0).length / allNetReturns.length * 100 : null,
    aggregateMeanNetReturnPct: allNetReturns.length ? allNetReturns.reduce((sum, value) => sum + value, 0) / allNetReturns.length : null,
    aggregateCompoundedReturnPct: allNetReturns.length ? (totalEquity - 1) * 100 : null,
    selectedObservationIds: allSelected,
    warnings,
  };
}
