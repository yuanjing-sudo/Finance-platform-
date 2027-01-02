import { estimateFixedFrictionBps } from './executionCostModel.ts';

export interface ResearchObservation {
  id: string;
  symbol: string;
  featureAvailableAt: string;
  labelAvailableAt: string;
  score: number;
  forwardReturnPct: number;
}

export interface WalkForwardConfig {
  trainSplitPct: number;
  scoreThreshold: number;
  transactionCostBps: number;
  slippageBps: number;
}

export interface EvaluationMetrics {
  observations: number;
  selectedObservations: number;
  winRatePct: number | null;
  averageNetReturnPct: number | null;
  compoundedReturnPct: number | null;
  maxDrawdownPct: number | null;
  sharpeEstimate: null;
}

export interface WalkForwardResult {
  splitAt: string;
  training: EvaluationMetrics;
  testing: EvaluationMetrics;
  excludedForLabelLeakage: number;
  selectedTestIds: string[];
  limitations: string[];
}

function validDate(value: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid timestamp: ${value}`);
  return parsed;
}

function metrics(rows: ResearchObservation[], config: WalkForwardConfig): EvaluationMetrics {
  const selected = rows.filter((row) => row.score >= config.scoreThreshold);
  if (selected.length === 0) {
    return { observations: rows.length, selectedObservations: 0, winRatePct: null, averageNetReturnPct: null, compoundedReturnPct: null, maxDrawdownPct: null, sharpeEstimate: null };
  }
  const frictionPct = estimateFixedFrictionBps(config.transactionCostBps, config.slippageBps) / 100;
  const returns = selected.map((row) => row.forwardReturnPct - frictionPct);
  let equity = 1;
  let peak = 1;
  let maxDrawdown = 0;
  for (const value of returns) {
    equity *= 1 + value / 100;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.min(maxDrawdown, (equity / peak - 1) * 100);
  }
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  return {
    observations: rows.length,
    selectedObservations: selected.length,
    winRatePct: returns.filter((value) => value > 0).length / returns.length * 100,
    averageNetReturnPct: mean,
    compoundedReturnPct: (equity - 1) * 100,
    maxDrawdownPct: maxDrawdown,
    // These are event/trade returns, not a verified periodic portfolio NAV series.
    // Annualized Sharpe would be statistically invalid here.
    sharpeEstimate: null,
  };
}

/**
 * Chronological holdout evaluation with a purged training boundary.
 * Training labels must have become observable strictly before the first
 * test feature timestamp, preventing overlapping forward labels from leaking.
 * Scores are assumed to have been generated using features available at
 * featureAvailableAt; this function cannot verify upstream feature lineage.
 */
export function runWalkForwardEvaluation(
  observations: ResearchObservation[],
  config: WalkForwardConfig,
): WalkForwardResult {
  if (!Number.isFinite(config.trainSplitPct) || config.trainSplitPct < 40 || config.trainSplitPct > 85) {
    throw new Error('trainSplitPct must be between 40 and 85');
  }
  if (!Number.isFinite(config.scoreThreshold) || config.scoreThreshold < 0 || config.scoreThreshold > 100) {
    throw new Error('scoreThreshold must be between 0 and 100');
  }
  if (config.transactionCostBps < 0 || config.slippageBps < 0) throw new Error('Trading frictions cannot be negative');

  const valid = observations.filter((row) =>
    row.id.length > 0 && row.symbol.length > 0 &&
    Number.isFinite(row.score) && row.score >= 0 && row.score <= 100 &&
    Number.isFinite(row.forwardReturnPct) &&
    validDate(row.labelAvailableAt) >= validDate(row.featureAvailableAt)
  ).slice().sort((a, b) =>
    validDate(a.featureAvailableAt) - validDate(b.featureAvailableAt) || a.id.localeCompare(b.id)
  );
  if (valid.length < 4) throw new Error('At least four valid chronological observations are required');

  const splitIndex = Math.min(valid.length - 1, Math.max(2, Math.floor(valid.length * config.trainSplitPct / 100)));
  const testRows = valid.slice(splitIndex);
  const splitAt = testRows[0].featureAvailableAt;
  const splitMs = validDate(splitAt);
  const preSplit = valid.slice(0, splitIndex);
  const trainingRows = preSplit.filter((row) => validDate(row.labelAvailableAt) < splitMs);
  const excludedForLabelLeakage = preSplit.length - trainingRows.length;

  return {
    splitAt,
    training: metrics(trainingRows, config),
    testing: metrics(testRows, config),
    excludedForLabelLeakage,
    selectedTestIds: testRows.filter((row) => row.score >= config.scoreThreshold).map((row) => row.id),
    limitations: [
      'This is a single chronological holdout, not a multi-fold rolling-origin study.',
      'Input scores must be generated from point-in-time features; feature lineage is not independently audited.',
      'Overlapping trades and portfolio capital constraints are not modeled.',
      'Sharpe is intentionally not calculated from irregular trade-level returns; use periodic portfolio NAV returns for risk-adjusted performance statistics.',
    ],
  };
}
