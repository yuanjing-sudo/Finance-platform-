import assert from 'node:assert/strict';
import { backtestCompositeSetupSelection } from '../server/quant/compositeSelectionBacktest.ts';

const n=320;
const times=Array.from({length:n},(_,i)=>new Date(Date.UTC(2020,0,1+i)).toISOString());
const makeBars=(seed:number,drift:number):any[]=>{
 let p=80+seed*7;
 return times.map((time,i)=>{
  const prior=p;p*=1+drift+Math.sin(i*.13+seed)*.006+Math.sin(i*.037)*.003;
  const open=prior*(1+Math.sin(i*.21+seed)*.001);
  return {time,open,high:Math.max(open,p)*1.012,low:Math.min(open,p)*.988,close:p,volume:500000+(i%19)*14000+(i%31===0?350000:0)};
 });
};
const benchmarkBars=makeBars(0,.00025);
const securities=Array.from({length:6},(_,k)=>{
 const symbol='Q'+(k+1),bars=makeBars(k+1,.00015+k*.00004);
 const provenance={permanentId:'PERM-'+symbol,publishedAt:times[0],availableAt:times[0],ingestedAt:times[0],sourceVendor:'TEST_VENDOR',sourceRecordId:symbol+'-1'};
 return {
  symbol,bars,sectorBars:benchmarkBars.map(b=>({...b})),
  fundamentals:[{...provenance,fiscalPeriod:'FY2020-Q1',revision:1,revenueGrowthYoY:24+k,revenueAccelerationPp:4,
   epsGrowthYoY:18,grossMarginPct:58,operatingMarginPct:12,operatingMarginChangePp:2,fcfMarginPct:8,dilutionRisk:'LOW' as const}],
  valuations:[{...provenance,evToSales:7+k,forwardPE:28,peg:1.6}],
  earningsRevisions:[{...provenance,estimateChangePct:4,horizon:'NTM' as const}],
  guidanceEvents:[{...provenance,guidance:'RAISED' as const,evidence:'Test guidance update.'}],
  catalysts:[{...provenance,eventDate:times[250],importance:'MEDIUM' as const,status:'CONFIRMED' as const,evidence:'Test dated event.'}],
  priceAdjustment:'SPLIT_AND_DISTRIBUTION_ADJUSTED' as const,
  sourceVendor:'TEST_VENDOR',sourceDatasetId:'TEST_DAILY_V1',
 };
});
const universe=securities.map((s,k)=>({
 symbol:s.symbol,permanentId:'PERM-'+s.symbol,validFrom:times[0],publishedAt:times[0],ingestedAt:times[0],supersededAt:null,
 sourceVendor:'TEST_VENDOR',sourceRecordId:'UNIVERSE-'+s.symbol,validTo:k===0?times[250]:null,sector:k%2?'Technology':'Industrials',exchange:'NASDAQ',
 securityType:'COMMON_STOCK' as const,delistedAt:k===0?times[250]:null,finalSettlementPrice:k===0?145:null,
}));
const result=backtestCompositeSetupSelection({
 benchmarkBars,securities,universe,initialCapital:100000,topN:3,rebalanceEveryBars:20,
 transactionCostBpsPerSide:5,slippageBpsPerSide:5,maximumPositionWeight:.4,maximumSectorWeight:.4,minimumSetupScore:40,
 startIndex:180,endIndex:300,
});
assert.equal(result.methodology.model,'100-point composite Setup Spotting');
assert.equal(result.data.allPriceHistoriesAligned,true);
assert.equal(result.data.allPriceHistoriesAdjusted,true);
assert.ok(result.performance.finalNAV>0);
assert.ok(Number.isFinite(result.performance.benchmark.totalReturnPct));
assert.ok(Number.isFinite(result.performance.benchmark.excessReturnPct));
assert.ok(Number.isFinite(result.performance.benchmark.trackingErrorAnnualizedPct));
assert.ok(result.diagnostics.rebalanceCount>=5);
assert.ok(result.equityCurve.length===121);
assert.ok(result.diagnostics.rebalanceLog.every((x:any)=>Date.parse(x.executionDate)>Date.parse(x.signalDate)));
assert.ok(result.diagnostics.rebalanceLog.every((x:any)=>x.selected.length<=3));
assert.ok(result.diagnostics.rebalanceLog.every((x:any)=>Object.values(x.sectorTargetWeights).every((v:any)=>v<=40.0001)));
assert.ok(result.diagnostics.rebalanceLog.filter((x:any)=>x.signalDate>=times[250]).every((x:any)=>!x.selected.some((s:any)=>s.symbol==='Q1')));
assert.ok(result.scoreHistory.every((x:any)=>x.time<=times[300]));
assert.ok(result.diagnostics.warnings.some(x=>x.includes('survivorship-free')));
assert.throws(()=>backtestCompositeSetupSelection({...{benchmarkBars,securities,universe},securities:securities.map((s,k)=>k===0?{...s,priceAdjustment:'UNADJUSTED' as const}:s),startIndex:180,endIndex:300}));
const futureOnly={...securities[0],fundamentals:securities[0].fundamentals.map(f=>({...f,availableAt:times[310],publishedAt:times[310],ingestedAt:times[311]}))};
const versionedUniverse=universe.map(m=>m.symbol==='Q2'?{...m,supersededAt:times[310]}:m);
versionedUniverse.push({...universe[1],publishedAt:times[310],ingestedAt:times[311],supersededAt:null,sourceRecordId:'UNIVERSE-Q2-FUTURE'});
const noLookahead=backtestCompositeSetupSelection({benchmarkBars,securities:[futureOnly,...securities.slice(1)],universe:versionedUniverse,topN:3,startIndex:180,endIndex:220});
assert.ok(!noLookahead.scoreHistory.some((x:any)=>x.symbol===futureOnly.symbol));
assert.ok(noLookahead.scoreHistory.filter((x:any)=>x.symbol==='Q2').every((x:any)=>x.featureProvenance.universe==='PERM-Q2:TEST_VENDOR:UNIVERSE-Q2'));
assert.throws(()=>backtestCompositeSetupSelection({...{benchmarkBars,securities,universe},universe:[...universe,{...universe[0],id:undefined,validFrom:times[100]}],startIndex:180,endIndex:300}));
console.log('✓ Point-in-time composite scoring, survivorship-aware membership, top-N portfolio simulation, costs and no-look-ahead checks passed.');
