import assert from 'node:assert/strict';
import { runWalkForwardEvaluation } from '../server/quant/walkForwardEvaluation.ts';

const rows = Array.from({ length: 10 }, (_, index) => ({
  id: String(index), symbol: 'ABC',
  featureAvailableAt: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
  labelAvailableAt: `2026-01-${String(index + 3).padStart(2, '0')}T00:00:00.000Z`,
  score: index % 2 ? 80 : 40,
  forwardReturnPct: index % 2 ? 5 : -2,
}));
const result = runWalkForwardEvaluation(rows, {
  trainSplitPct: 60, scoreThreshold: 70, transactionCostBps: 5, slippageBps: 5,
});
assert.equal(result.splitAt, '2026-01-07T00:00:00.000Z');
assert.equal(result.excludedForLabelLeakage, 2);
assert.equal(result.training.selectedObservations, 2);
assert.equal(result.testing.selectedObservations, 2);
assert.deepEqual(result.selectedTestIds, ['7', '9']);
assert.ok((result.testing.averageNetReturnPct ?? 0) > 4.7);
assert.equal(result.testing.sharpeEstimate, null);

assert.throws(() => runWalkForwardEvaluation(rows.slice(0, 3), {
  trainSplitPct: 60, scoreThreshold: 70, transactionCostBps: 0, slippageBps: 0,
}));
console.log('✓ Purged chronological walk-forward evaluation tests passed.');
