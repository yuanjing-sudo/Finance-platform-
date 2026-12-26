import assert from 'node:assert/strict';
import { buildTechnicalIndicatorReport } from '../server/engines/technicalIndicatorEngine.ts';
import type { OHLCVBar } from '../src/types/terminal.ts';

function bars(count = 260): OHLCVBar[] {
  return Array.from({ length: count }, (_, i) => {
    const close = 80 + i * 0.18 + Math.sin(i * 0.37) * 1.7 + Math.cos(i * 0.11) * 0.6;
    return {
      time: new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10),
      open: close - 0.2,
      high: close + 1.1 + (i % 3) * 0.05,
      low: close - 1.0 - (i % 4) * 0.04,
      close,
      volume: 500_000 + (i % 17) * 13_000,
    };
  });
}

function value(report: ReturnType<typeof buildTechnicalIndicatorReport>, name: string): number {
  const found = report.indicators.find((x) => x.name === name);
  assert.ok(found, `Missing indicator: ${name}`);
  assert.equal(typeof found.value, 'number', `Expected numeric ${name}, got ${found.value}`);
  return found.value as number;
}

function near(actual: number, expected: number, tolerance: number, label: string) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} ± ${tolerance}, received ${actual}`);
}

const source = bars();
const baseline = buildTechnicalIndicatorReport('VALIDATION', source);
assert.equal(baseline.coverage, 'Full');
assert.ok(baseline.indicators.length >= 20);

// Metamorphic property: order of distinct observations cannot change the result.
const reversed = buildTechnicalIndicatorReport('VALIDATION', [...source].reverse());
assert.deepEqual(reversed, baseline);

// Metamorphic property: multiplying all prices by a positive constant preserves
// dimensionless oscillators and percentage indicators, while scaling price units.
const factor = 7.25;
const priceScaled = buildTechnicalIndicatorReport('VALIDATION', source.map((x) => ({
  ...x, open: x.open * factor, high: x.high * factor,
  low: x.low * factor, close: x.close * factor,
})));
for (const name of ['RSI 14', 'Stochastic %K 14', 'Williams %R 14',
  'CCI 20', 'ROC 12', 'MFI 14', 'Bollinger %B 20,2',
  'Bollinger bandwidth 20,2', 'Chaikin Money Flow 20']) {
  near(value(priceScaled, name), value(baseline, name), 0.02, `price-scale invariance: ${name}`);
}
near(value(priceScaled, 'ATR 14'), value(baseline, 'ATR 14') * factor, 0.01, 'ATR price scaling');

// Metamorphic property: uniform volume scaling must not alter volume ratios,
// money-flow ratios, or the price location relative to rolling VWAP.
const volumeScaled = buildTechnicalIndicatorReport('VALIDATION', source.map((x) => ({
  ...x, volume: x.volume * 4.5,
})));
for (const name of ['MFI 14', 'Chaikin Money Flow 20', 'Relative volume 1D']) {
  near(value(volumeScaled, name), value(baseline, name), 0.02, `volume-scale invariance: ${name}`);
}
near(value(volumeScaled, '20-session VWAP position'), value(baseline, '20-session VWAP position'), 0.01, 'VWAP volume scaling');

// Data integrity: duplicate timestamps are excluded rather than arbitrarily
// selecting whichever duplicate happened to arrive last.
const withDuplicate = [...source, { ...source[100], close: source[100].close * 1.5 }];
const deduplicated = buildTechnicalIndicatorReport('VALIDATION', withDuplicate);
assert.equal(deduplicated.barCount, source.length - 1);
assert.equal(deduplicated.asOf, baseline.asOf);

// Every output must be finite or explicitly unavailable; no NaN/Infinity may
// leak into a JSON API payload or consensus score.
for (const report of [baseline, reversed, priceScaled, volumeScaled, deduplicated]) {
  for (const indicator of report.indicators) {
    if (typeof indicator.value === 'number') assert.ok(Number.isFinite(indicator.value));
  }
  assert.ok(Number.isFinite(report.overall.score));
  assert.ok(report.overall.score >= -100 && report.overall.score <= 100);
  const countTotal = report.overall.bullish + report.overall.neutral
    + report.overall.bearish + report.overall.nonDirectional;
  assert.equal(countTotal, report.indicators.length);
}

// Golden edge case: a strictly rising sequence has RSI=100 and a constant
// true range of 2. This independently checks the Wilder seed/recursion result.
const rising: OHLCVBar[] = Array.from({ length: 80 }, (_, i) => {
  const close = 50 + i;
  return {
    time: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10),
    open: close - 0.25, high: close + 1, low: close - 1, close, volume: 1000 + i,
  };
});
const risingReport = buildTechnicalIndicatorReport('RISING', rising);
near(value(risingReport, 'RSI 14'), 100, 0.001, 'monotonic RSI golden vector');
near(value(risingReport, 'ATR 14'), 2, 0.001, 'constant true-range ATR golden vector');
near(value(risingReport, 'Aroon Up − Down'), 96, 0.001, 'symmetric rising Aroon golden vector');

console.log('Technical indicator validation framework passed.');
