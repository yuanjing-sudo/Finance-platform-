import assert from 'node:assert/strict';
import { buildTechnicalIndicatorReport } from '../server/engines/technicalIndicatorEngine.ts';
import type { OHLCVBar } from '../src/types/terminal.ts';

function makeBars(count: number, drift: number): OHLCVBar[] {
  const bars: OHLCVBar[] = [];
  let close = 100;
  for (let i = 0; i < count; i++) {
    const prior = close;
    close = Math.max(1, close * (1 + drift + Math.sin(i * 1.7) * 0.003));
    const open = prior;
    bars.push({
      time: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
      open,
      high: Math.max(open, close) * 1.008,
      low: Math.min(open, close) * 0.992,
      close,
      volume: 100000 + (i % 9) * 5000,
    });
  }
  return bars;
}

const rising = buildTechnicalIndicatorReport('UP', makeBars(240, 0.002));
assert.equal(rising.coverage, 'Full');
assert.equal(rising.timeframe, '1D');
assert.ok(rising.indicators.length >= 20);
assert.equal(rising.families.length, 4);
assert.ok(rising.overall.bullish + rising.overall.neutral + rising.overall.bearish + rising.overall.nonDirectional === rising.indicators.length);
assert.ok(rising.indicators.some(x => x.name === 'RSI 14'));
assert.ok(rising.indicators.some(x => x.name === 'ADX 14 / Direction'));
assert.ok(rising.indicators.some(x => x.name === 'Bollinger bandwidth 20,2'));
assert.equal(rising.indicators.find(x => x.name === 'ATR 14')?.bias, 'non_directional');
assert.ok(rising.families.every(x => x.score >= -100 && x.score <= 100));

const short = buildTechnicalIndicatorReport('SHORT', makeBars(20, 0.001));
assert.equal(short.coverage, 'Insufficient');
assert.equal(short.indicators.length, 0);
assert.equal(short.overall.assessment, 'Insufficient data');

const partial = buildTechnicalIndicatorReport('PARTIAL', makeBars(80, -0.001));
assert.equal(partial.coverage, 'Partial');
assert.ok(!partial.indicators.some(x => x.name === 'SMA 200 position'));
assert.ok(partial.indicators.every(x => Number.isFinite(Number(x.value)) || typeof x.value === 'string'));

console.log('Technical indicator engine tests passed.');
