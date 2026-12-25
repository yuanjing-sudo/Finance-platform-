import assert from 'node:assert/strict';
import { calculatePerformanceAnalytics } from '../server/quant/performanceAnalytics.ts';

const rows = Array.from({ length: 80 }, (_, index) => ({
  time: new Date(Date.UTC(2026, 0, 1 + index)).toISOString(),
  return: index % 5 === 0 ? -0.01 : 0.004,
}));
const result = calculatePerformanceAnalytics(rows, { periodsPerYear: 252, annualRiskFreeRate: 0.02, minimumObservations: 30 });
assert.equal(result.observations, 80);
assert.equal(result.confidence, 'MODERATE');
assert.ok(result.totalReturnPct !== null && result.totalReturnPct > 0);
assert.ok(result.annualizedVolatilityPct !== null && result.annualizedVolatilityPct > 0);
assert.ok(result.maxDrawdownPct !== null && result.maxDrawdownPct <= 0);
assert.ok(result.historicalCVaRPct !== null && result.historicalCVaRPct >= result.historicalVaRPct!);
assert.ok(result.sharpeRatio !== null);
assert.ok(result.hacSharpeRatio !== null);

const small = calculatePerformanceAnalytics(rows.slice(0, 5), { periodsPerYear: 252 });
assert.equal(small.sharpeRatio, null);
assert.equal(small.confidence, 'INSUFFICIENT_SAMPLE');
assert.throws(() => calculatePerformanceAnalytics([{ time: 'bad', return: 0.1 }], { periodsPerYear: 252 }));
assert.throws(() => calculatePerformanceAnalytics([{ time: rows[0].time, return: 0 }, { time: rows[0].time, return: 0 }], { periodsPerYear: 252 }));
assert.throws(() => calculatePerformanceAnalytics([{ time: rows[0].time, return: -1 }], { periodsPerYear: 252 }));
console.log('✓ Periodic performance and tail-risk analytics tests passed.');
