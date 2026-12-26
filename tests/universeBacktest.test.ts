import assert from 'node:assert/strict';
import { runUniverseBacktest } from '../server/quant/universeBacktest.ts';
const dates=(n:number)=>Array.from({length:n},(_,i)=>new Date(Date.UTC(2022,0,1+i)).toISOString());
function bars(n:number,rate:number){return dates(n).map((time,i)=>{const close=100*Math.pow(1+rate,i);return {time,open:close*.999,high:close*1.01,low:close*.99,close,volume:100000};});}
const benchmark=bars(140,.0003);
const assets=[
  {symbol:'AAA',sector:'Technology',bars:bars(140,.001)},
  {symbol:'BBB',sector:'Technology',bars:bars(140,.0005)},
  {symbol:'CCC',sector:'Healthcare',bars:bars(140,.0001)},
];
const single=runUniverseBacktest({scope:'SECURITY',symbol:'AAA',assets,benchmarkBars:benchmark});
assert.equal(single.universe.length,1);
assert.equal(single.universe[0].weightPct,100);
assert.ok(single.metrics.totalReturnPct!>0);
assert.ok(single.metrics.outOfSample.observations>0);
const portfolio=runUniverseBacktest({scope:'PORTFOLIO',symbols:['AAA','CCC'],assets,benchmarkBars:benchmark,weights:{AAA:.7,CCC:.3}});
assert.equal(portfolio.universe.length,2);
assert.ok(Math.abs(portfolio.universe.find(x=>x.symbol==='AAA')!.weightPct-70)<1e-8);
assert.throws(()=>runUniverseBacktest({scope:'PORTFOLIO',symbols:['AAA','CCC'],assets,benchmarkBars:benchmark,weights:{AAA:.7}}),/every selected constituent/);
const sector=runUniverseBacktest({scope:'SECTOR',sector:'Technology',assets,benchmarkBars:benchmark});
assert.equal(sector.universe.length,2);
assert.equal(sector.constituentPerformance.length,2);
assert.ok(sector.integrity.warnings.some(x=>x.includes('survivorship')));
assert.ok(Array.isArray(sector.regimeAnalysis.episodes));
assert.ok(sector.regimeAnalysis.summary.every((x:any)=>!('totalReturnPct' in x))); // Disjoint episodes are not compounded into a fake regime equity curve.
const sectorWithEtf=runUniverseBacktest({scope:'SECTOR',sector:'Technology',assets,benchmarkBars:benchmark,sectorBenchmarkBars:bars(140,.0007)});
assert.ok(sectorWithEtf.metrics.sectorBenchmarkTotalReturnPct!>0);
assert.ok(sectorWithEtf.equityCurve.every(x=>typeof x.sectorBenchmark==='number'));
assert.ok(sectorWithEtf.integrity.checks.some(x=>x.includes('Sector ETF benchmark')));
assert.throws(()=>runUniverseBacktest({scope:'SECTOR',sector:'Energy',assets,benchmarkBars:benchmark}),/No supplied securities/);
const duplicateSession=bars(140,.0001);duplicateSession[10]={...duplicateSession[10]!,time:new Date(Date.parse(duplicateSession[9]!.time)+12*60*60*1000).toISOString()};
assert.throws(()=>runUniverseBacktest({scope:'SECURITY',symbol:'DUP',assets:[{symbol:'DUP',sector:'Technology',bars:duplicateSession}],benchmarkBars:benchmark}),/duplicate-session/);
// Verify overnight gaps are earned by positions held from the previous close,
// while the first rebalance occurs at the first next-session open.
const gapBars=bars(140,0).map((b,i)=>i===2?{...b,open:110,high:111,low:109,close:110}:b);
const gapResult=runUniverseBacktest({scope:'SECURITY',symbol:'GAP',assets:[{symbol:'GAP',sector:'Technology',bars:gapBars}],benchmarkBars:benchmark});
assert.ok(gapResult.equityCurve[1]!.equity>gapResult.equityCurve[0]!.equity*1.08,'Held position should capture the second-session overnight gap.');
console.log('universe backtest tests passed');
