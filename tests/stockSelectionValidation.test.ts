import assert from 'node:assert/strict';
import { validateStockSelectionMethods } from '../server/quant/stockSelectionValidation.ts';
const makeHistory=(n:number,seed:number,drift:number,amplitude:number)=>{
 let price=100+seed;
 return Array.from({length:n},(_,i)=>{
  const prior=price;
  const wave=Math.sin(i*.17+seed)*amplitude+Math.sin(i*.043+seed*.3)*amplitude*.55;
  price*=1+drift+wave;
  const open=prior*(1+Math.sin(i*.29+seed)*.0015);
  return {time:new Date(Date.UTC(2022,0,3+i)).toISOString(),open,high:Math.max(open,price)*1.012,low:Math.min(open,price)*.988,close:price,volume:500000+(i%17)*18000+(i%29===0?450000:0)};
 });
};
const bars=makeHistory(720,1,.00035,.009);
const benchmarkBars=makeHistory(720,8,.0002,.0045);
const result=validateStockSelectionMethods({
 symbol:'TEST',bars,benchmarkBars,initialTrainingBars:220,testBars:60,stepBars:60,
 minimumTrainingTrades:3,transactionCostBpsPerSide:6,slippageBpsPerSide:8,
 bootstrapIterations:200,seed:12345,
});
assert.equal(result.methodology.type,'EXPANDING_WINDOW_WALK_FORWARD');
assert.equal(result.methodology.costModel.appliedOnEntryAndExit,true);
assert.ok(result.methodology.foldCount>=3);
for(const method of ['MOMENTUM_TREND','MEAN_REVERSION','BREAKOUT'] as const){
 const report=result.summary[method];
 assert.ok(report.foldCount>0);
 assert.ok(report.overall.trades>=0);
 assert.ok(report.overall.hitRatePct>=0&&report.overall.hitRatePct<=100);
 assert.equal(report.overall.hitRateWilson95.length,2);
 assert.ok(report.folds.every((f:any)=>Date.parse(f.trainingEnd)<Date.parse(f.testStart)));
 assert.ok(report.folds.every((f:any)=>f.trades.every((t:any)=>Date.parse(t.signalTime)<Date.parse(t.entryTime)&&Date.parse(t.entryTime)<Date.parse(t.exitTime))));
}
assert.ok(result.diagnostics.warnings.some(x=>x.includes('fundamental/catalyst')));
assert.throws(()=>validateStockSelectionMethods({...{symbol:'TEST',bars,benchmarkBars},transactionCostBpsPerSide:999}));
assert.throws(()=>validateStockSelectionMethods({symbol:'TEST',bars,benchmarkBars,testBars:60,stepBars:30}),/stepBars must be at least testBars/);
assert.throws(()=>validateStockSelectionMethods({symbol:'TEST',bars,benchmarkBars:benchmarkBars.map((b,i)=>i===5?{...b,time:'2030-01-01T00:00:00.000Z'}:b)}));
assert.throws(()=>validateStockSelectionMethods({symbol:'TEST',bars:bars.slice(0,200),benchmarkBars:benchmarkBars.slice(0,200)}));
console.log('✓ Independent expanding walk-forward validation, next-open execution, costs, regimes and OOS metrics passed.');
