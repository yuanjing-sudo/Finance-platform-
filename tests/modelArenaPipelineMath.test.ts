import assert from 'node:assert/strict';
import { buildArenaPanel, type ArenaSeriesInput } from '../server/quant/modelArenaPipelineMath.ts';
import type { OHLCVBar } from '../src/types/terminal.ts';

const dates=Array.from({length:520},(_,i)=>new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10));
const benchmarkBars:OHLCVBar[]=dates.map((time,i)=>{
 const open=100+i*.08,close=open+Math.sin(i/11)*1.4;
 return {time,open,high:Math.max(open,close)*1.01,low:Math.min(open,close)*.99,close,volume:2_000_000};
});
const securities:ArenaSeriesInput[]=Array.from({length:24},(_,asset)=>{
 const sector=asset%3===0?'Technology':asset%3===1?'Healthcare':'Industrials';
 const bars=dates.map((time,i)=>{
  const drift=(.00015+(asset%5)*.000025)*i;
  const cyclical=Math.sin(i/(8+asset%7)+asset*.2)*.035+Math.cos(i/29+asset)*.018;
  const close=40+asset*3+Math.max(-.35,drift+cyclical)*40;
  return {time,open:close*.999,high:close*1.012,low:close*.988,close,volume:500_000+asset*20_000+Math.round(80_000*Math.sin(i/9)**2)};
 });
 return {symbol:'S'+asset,sector,bars};
});
const panel=buildArenaPanel({securities,benchmarkBars,horizonDays:20,now:new Date('2026-12-26T00:00:00.000Z'),maxCohorts:24});
assert.equal(panel.availableInstruments,24);
assert.ok(panel.asOf.endsWith('T23:59:59.000Z'),'daily forecast timestamp must be after the completed close');
assert.equal(panel.currentInputs.length,24);
assert.ok(panel.trainingRows.length>=100);
assert.ok(panel.trainingCohorts>=5);
const selectedDates=[...new Set(panel.trainingRows.map(r=>r.asOf))].sort();
assert.ok(selectedDates.every((date,i)=>i===0||Date.parse(date)-Date.parse(selectedDates[i-1])>=20*86_400_000),'historical training cohorts must be separated by the full forward-label horizon');
assert.ok(panel.trainingRows.every(r=>Date.parse(r.asOf)<Date.parse(r.labelAvailableAt)&&Date.parse(r.labelAvailableAt)<Date.parse(panel.asOf)));
assert.ok(panel.trainingRows.every(r=>r.asOf.endsWith('T23:59:59.000Z')&&r.labelAvailableAt.endsWith('T23:59:59.000Z')));
assert.ok(panel.trainingRows.every(r=>Number.isFinite(r.targetExcessReturnPct)));
const input=panel.currentInputs[0];
assert.equal(input.peerFeatures?.length,23);
assert.ok(Number.isFinite(input.features.peer_residual_z));
assert.ok(Number.isFinite(input.features.sector_strength));
assert.ok(Number.isFinite(input.features.beta));
assert.ok(!('profitability' in input.features)&&!('quality_score' in input.features),'price-only panel must not fabricate accounting fundamentals');
const history=panel.targetHistoryByInstrument.get(input.instrument)!;
assert.ok(history.length>=120,'two-year panel should provide matured history for the regime and time-series specialists');
assert.ok(history.every((row,i)=>Date.parse(row.labelAvailableAt)<Date.parse(panel.asOf)&&(i===0||Date.parse(row.asOf)>Date.parse(history[i-1].asOf))));
assert.ok(panel.warnings.some(w=>w.toLowerCase().includes('survivorship')));
console.log('Alpha Arena point-in-time pipeline panel tests passed.');


// Invalid source data must fail closed instead of silently selecting the last
// duplicate bar or coercing malformed volume/OHLC values into model features.
const duplicateBarInput=structuredClone({securities,benchmarkBars});
duplicateBarInput.securities[0].bars.push({...duplicateBarInput.securities[0].bars[0]});
assert.throws(()=>buildArenaPanel({securities:duplicateBarInput.securities,benchmarkBars,horizonDays:20,now:new Date('2026-12-26T00:00:00.000Z')}),/duplicate daily bars/);
const malformedBarInput=structuredClone({securities,benchmarkBars});
malformedBarInput.securities[0].bars[0].volume=-1;
assert.throws(()=>buildArenaPanel({securities:malformedBarInput.securities,benchmarkBars,horizonDays:20,now:new Date('2026-12-26T00:00:00.000Z')}),/invalid OHLCV bar/);
assert.throws(()=>buildArenaPanel({securities,benchmarkBars,horizonDays:0,now:new Date('2026-12-26T00:00:00.000Z')}),/horizonDays must be an integer/);
assert.throws(()=>buildArenaPanel({securities,benchmarkBars,horizonDays:20,maxCohorts:2,now:new Date('2026-12-26T00:00:00.000Z')}),/maxCohorts must be an integer/);
const duplicateSecurity=[...securities,{...securities[0],bars:[...securities[0].bars]}];
assert.throws(()=>buildArenaPanel({securities:duplicateSecurity,benchmarkBars,horizonDays:20,now:new Date('2026-12-26T00:00:00.000Z')}),/Security symbols must be non-empty and unique/);
console.log('Alpha Arena invalid-input and duplicate-bar rejection tests passed.');


const invalidCalendarInput=structuredClone({securities,benchmarkBars});
invalidCalendarInput.securities[0].bars[0].time='2024-02-31';
assert.throws(()=>buildArenaPanel({securities:invalidCalendarInput.securities,benchmarkBars,horizonDays:20,now:new Date('2026-12-26T00:00:00.000Z')}),/invalid daily bar date/);
const inconsistentOhlcInput=structuredClone({securities,benchmarkBars});
inconsistentOhlcInput.securities[0].bars[0].high=inconsistentOhlcInput.securities[0].bars[0].low*.5;
assert.throws(()=>buildArenaPanel({securities:inconsistentOhlcInput.securities,benchmarkBars,horizonDays:20,now:new Date('2026-12-26T00:00:00.000Z')}),/invalid OHLCV bar/);
