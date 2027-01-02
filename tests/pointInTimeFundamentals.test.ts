import assert from 'node:assert/strict';
import { selectPointInTimeFundamentals } from '../server/data/pointInTimeFundamentals.ts';

const observation = (overrides: Record<string, unknown> = {}) => ({
  ticker: 'ABC', metric: 'revenue', periodEnd: '2025-12-31T00:00:00.000Z',
  publishedAt: '2026-02-10T00:00:00.000Z', ingestedAt: '2026-02-10T00:01:00.000Z',
  source: 'SEC', value: 100, unit: 'USD_M', ...overrides,
});
const result = selectPointInTimeFundamentals([
  observation(),
  observation({ publishedAt: '2026-03-01T00:00:00.000Z', ingestedAt: '2026-03-01T00:01:00.000Z', value: 90 }),
  observation({ periodEnd: '2026-03-31T00:00:00.000Z', publishedAt: '2026-05-01T00:00:00.000Z', ingestedAt: '2026-05-01T00:01:00.000Z', value: 120 }),
], '2026-04-01T00:00:00.000Z', 'abc');

assert.equal(result.observations.length, 1);
assert.equal(result.observations[0].value, 90);
assert.equal(result.excludedFutureInformation, 1);
assert.equal(result.supersededVersions, 1);

const earlier = selectPointInTimeFundamentals([
  observation(),
  observation({ publishedAt: '2026-03-01T00:00:00.000Z', ingestedAt: '2026-03-01T00:01:00.000Z', value: 90 }),
], '2026-02-20T00:00:00.000Z');
assert.equal(earlier.observations[0].value, 100);
console.log('✓ Point-in-time availability and restatement tests passed.');


const malformed = selectPointInTimeFundamentals([
  observation(),
  observation({ publishedAt: '2026-02-31T00:00:00.000Z' }),
], '2026-02-20T00:00:00.000Z');
assert.equal(malformed.observations.length, 1);
assert.equal(malformed.rejectedRecords, 1);
assert.equal(malformed.rejectionExamples.length, 1);
assert.throws(() => selectPointInTimeFundamentals([], '2026-02-31T00:00:00.000Z'), /valid ISO-8601 timestamp/);
