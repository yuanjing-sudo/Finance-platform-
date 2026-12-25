import assert from 'node:assert/strict';
import { runRollingWalkForward } from '../server/quant/rollingWalkForward.ts';

const rows = Array.from({ length: 50 }, (_, index) => ({
  id: `obs-${index}`,
  symbol: 'ABC',
  featureAvailableAt: new Date(Date.UTC(2026, 0, 1 + index)).toISOString(),
  labelAvailableAt: new Date(Date.UTC(2026, 0, 3 + index)).toISOString(),
  score: index % 2 ? 80 : 40,
  forwardReturnPct: index % 2 ? 4 : -1,
}));
const result = runRollingWalkForward(rows, {
  minimumTrainingObservations: 15,
  testWindowObservations: 5,
  scoreThreshold: 70,
  transactionCostBps: 5,
  slippageBps: 5,
});
assert.ok(result.folds.length >= 5);
assert.equal(result.folds[0].purgedTrainingObservations, 2);
assert.equal(result.folds[0].trainingObservations, 18);
assert.ok(result.aggregateMeanNetReturnPct! > 3.8);
assert.ok(result.warnings.some((warning) => warning.includes('does not retrain')));
assert.throws(() => runRollingWalkForward(rows, { minimumTrainingObservations: 15, testWindowObservations: 5, stepObservations: 2, scoreThreshold: 70, transactionCostBps: 0, slippageBps: 0 }));
assert.throws(() => runRollingWalkForward(rows.slice(0, 10), {
  minimumTrainingObservations: 15, testWindowObservations: 5, scoreThreshold: 70, transactionCostBps: 0, slippageBps: 0,
}));
console.log('✓ Rolling walk-forward and purge tests passed.');
