import assert from 'node:assert/strict';
import { analyzeStockSelection, rankStockSelectionUniverse, type SelectionCandidate } from '../server/quant/stockSelection.ts';
const bars=(seed:number,drift:number)=>{let p=70+seed;return Array.from({length:150},(_,i)=>{const prior=p;p*=1+drift+Math.sin(i*.31+seed)*.003;return{time:new Date(Date.UTC(2025,0,1+i)).toISOString(),open:prior,high:Math.max(prior,p)*1.006,low:Math.min(prior,p)*.994,close:p,volume:100000+(i%9)*2500+(i>130?30000:0)};});};
const candidate=(i:number):SelectionCandidate=>({
 symbol:'Q'+i,bars:bars(i+1,.001+(i%3)*.0002),benchmarkBars:bars(20,.0003),sectorBars:bars(30,.0005),
 fundamentals:{revenueGrowthYoY:28,revenueAccelerationPp:4,epsGrowthYoY:22,grossMarginPct:55,operatingMarginPct:18,operatingMarginChangePp:2,fcfMarginPct:8,earningsRevision30dPct:5,guidance:'RAISED',dilutionRisk:'LOW',evToSales:8,forwardPE:32,peg:1.6},
 avgDollarVolume20d:25_000_000,catalyst:{daysAway:18,importance:'HIGH',evidence:'Issuer-confirmed product event'},marketRegimeScore:68,riskReward:{upsidePct:18,downsidePct:8},
 dataQuality:{pointInTimeFundamentals:true,corporateActionAdjustedBars:true,source:'test fixture',asOf:'2026-12-25T10:00:00.000Z'},
});
const analyzed=Array.from({length:6},(_,i)=>analyzeStockSelection(candidate(i)));
for(const x of analyzed){
 assert.ok(x.setupSpotting.score>=0&&x.setupSpotting.score<=100);
 assert.equal(Object.keys(x.methods).length,3);
 assert.ok(['MOMENTUM_TREND','MEAN_REVERSION','BREAKOUT'].every(k=>x.methods[k as keyof typeof x.methods].score>=0));
 assert.ok(x.earlyMove.score>=0&&x.earlyMove.score<=100);
 assert.ok(x.setupSpotting.components.reduce((s,c)=>s+c.maximum,0)===100);
}
const ranked=rankStockSelectionUniverse(analyzed);
assert.equal(ranked.bySetupScore.length,6);
assert.equal(ranked.byMethod.MOMENTUM_TREND[0].rank,1);
assert.equal(ranked.byEarlyMove[0].rank,1);
assert.throws(()=>analyzeStockSelection({...candidate(1),bars:[]}));
assert.throws(()=>rankStockSelectionUniverse(analyzed.slice(0,4)));
assert.throws(()=>rankStockSelectionUniverse([...analyzed,analyzed[0]]));
console.log('✓ Three-method stock selection, setup spotting, early-move detection and independent ranking tests passed.');
