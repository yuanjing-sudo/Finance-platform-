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
assert.ok(rising.overall.bullish + rising.overall.neutral + rising.overall.bearish + rising.overall.nonDirectional + rising.overall.unavailable === rising.indicators.length);
assert.ok(rising.indicators.some(x => x.name === 'RSI 14'));
assert.ok(rising.indicators.some(x => x.name === 'ADX 14 / DMI'));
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


function makeFlatBars(count: number): OHLCVBar[] {
  return Array.from({ length: count }, (_, i) => ({
    time: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
    open: 100, high: 100, low: 100, close: 100, volume: 0,
  }));
}

const flat = buildTechnicalIndicatorReport('FLAT', makeFlatBars(240));
assert.equal(flat.coverage, 'Full');
assert.equal(flat.indicators.find(x => x.name === 'RSI 14')?.value, 50);
assert.equal(flat.indicators.find(x => x.name === 'MFI 14')?.value, 'N/A');
assert.equal(flat.indicators.find(x => x.name === 'MFI 14')?.bias, 'unavailable');
assert.equal(flat.indicators.find(x => x.name === 'Bollinger %B 20,2')?.value, 0.5);
assert.equal(flat.indicators.find(x => x.name === 'Donchian 20 position')?.value, 0.5);
assert.equal(flat.indicators.find(x => x.name === 'Relative volume 1D')?.value, 'N/A');
assert.equal(flat.indicators.find(x => x.name === '20-session VWAP position')?.value, 'N/A');
assert.equal(flat.indicators.find(x => x.name === 'Chaikin Money Flow 20')?.bias, 'unavailable');
assert.ok(flat.indicators.every(x => typeof x.value === 'string' || Number.isFinite(x.value)));

const unsorted = makeBars(60, 0.001);
const duplicate = { ...unsorted[10], close: unsorted[10].close * 1.01, high: unsorted[10].high * 1.02 };
const normalized = buildTechnicalIndicatorReport('ORDER', [...unsorted].reverse().concat(duplicate));
assert.equal(normalized.barCount, 59);
assert.equal(normalized.asOf, unsorted[59].time);
assert.ok(normalized.indicators.every(x => typeof x.value === 'string' || Number.isFinite(x.value)));

const malformed = buildTechnicalIndicatorReport('BAD', [
  ...makeBars(35, 0),
  { ...makeBars(1, 0)[0], time: 'bad-bar', low: 105, high: 100 },
  { ...makeBars(1, 0)[0], time: 'not-a-date' },
]);
assert.equal(malformed.barCount, 35);


const monotonic = Array.from({ length: 80 }, (_, i) => ({
  time: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
  open: 50 + i, high: 51 + i, low: 49 + i, close: 50.5 + i, volume: 1000 + i,
}));
const monotonicReport = buildTechnicalIndicatorReport('MONO', monotonic);
const aroon = monotonicReport.indicators.find(x => x.name === 'Aroon Up − Down');
assert.equal(aroon?.value, 96);
assert.equal(aroon?.bias, 'bullish');

console.log('Technical indicator engine tests passed.');
