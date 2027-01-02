import assert from 'node:assert/strict';
import { reconcileOhlcvBatch } from '../server/data/normalizedOhlcv.ts';

const bar = (overrides: Record<string, unknown> = {}) => ({
  symbol: 'abc', provider: 'Feed-A', interval: '1d', time: '2026-01-01T00:00:00.000Z',
  currency: 'usd', open: 10, high: 12, low: 9, close: 11, volume: 100,
  observedAt: '2026-01-01T00:00:00.000Z', ingestedAt: '2026-01-01T00:01:00.000Z',
  ...overrides,
});

const result = reconcileOhlcvBatch([
  bar(),
  bar({ ingestedAt: '2026-01-01T00:02:00.000Z', close: 11.5, high: 12.5 }),
  bar({ time: '2026-01-04T00:00:00.000Z', observedAt: '2026-01-04T00:00:00.000Z', ingestedAt: '2026-01-04T00:01:00.000Z' }),
  bar({ high: 8 }),
  { ...bar(), symbol: 'bad symbol' },
]);
assert.equal(result.accepted.length, 2);
assert.equal(result.accepted[0].symbol, 'ABC');
assert.equal(result.accepted[0].close, 11.5);
assert.equal(result.duplicateCount, 1);
assert.equal(result.replacedRevisionCount, 1);
assert.equal(result.rejected.length, 2);
assert.equal(result.gaps.length, 1);
assert.match(result.gapBasis, /exchange sessions and holidays are not modeled/);
assert.equal(result.gaps[0].missingIntervals, 2);

const idempotent = reconcileOhlcvBatch([bar(), bar()]);
assert.equal(idempotent.accepted.length, 1);
assert.equal(idempotent.duplicateCount, 1);
console.log('✓ OHLCV normalization, validation, deduplication and gap tests passed.');


const invalidCalendar = reconcileOhlcvBatch([bar({ time: '2026-02-31T00:00:00.000Z' })]);
assert.equal(invalidCalendar.accepted.length, 0);
assert.equal(invalidCalendar.rejected.length, 1);
const missingTimezone = reconcileOhlcvBatch([bar({ time: '2026-01-01T00:00:00' })]);
assert.equal(missingTimezone.accepted.length, 0);
const futureBar = reconcileOhlcvBatch([bar({
  time: '2026-01-02T00:00:00.000Z',
  observedAt: '2026-01-01T00:00:00.000Z',
  ingestedAt: '2026-01-01T00:01:00.000Z',
})]);
assert.equal(futureBar.accepted.length, 0);
const conflictingLatest = reconcileOhlcvBatch([
  bar({ ingestedAt: '2026-01-01T00:02:00.000Z', close: 11.2 }),
  bar({ ingestedAt: '2026-01-01T00:02:00.000Z', close: 11.4 }),
]);
assert.equal(conflictingLatest.accepted.length, 0, 'conflicting same-time latest revisions must fail closed');
assert.equal(conflictingLatest.rejected.length, 2);
const currencyDistinct = reconcileOhlcvBatch([
  bar({ currency: 'USD' }),
  bar({ currency: 'EUR' }),
]);
assert.equal(currencyDistinct.accepted.length, 2, 'currency must participate in the natural key');
