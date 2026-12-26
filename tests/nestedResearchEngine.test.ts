import assert from "node:assert/strict";
import { runEndToEndNestedResearch, type EndToEndNestedInput, type ResearchBar } from "../server/quant/nestedResearchEngine.ts";

const sessionDates: {openTime:string;closeTime:string}[]=[];
const cursor=new Date(Date.UTC(2024,0,1));
while(sessionDates.length<360){
  const day=cursor.getUTCDay();
  if(day!==0&&day!==6){
    const d=cursor.toISOString().slice(0,10);
    sessionDates.push({openTime:d+"T14:30:00.000Z",closeTime:d+"T21:00:00.000Z"});
  }
  cursor.setUTCDate(cursor.getUTCDate()+1);
}
function makeBars(symbol:string,drift:number,sourcePrefix:string):ResearchBar[]{
  let previous=80+symbol.length*7;
  return sessionDates.map((session,i)=>{
    const gap=Math.sin(i*.17+symbol.length)*.0015;
    const daily=drift+Math.sin(i*.13+symbol.length)*.0012+Math.cos(i*.037+symbol.length)*.0005;
    const open=previous*(1+gap);
    const close=previous*(1+daily);
    const high=Math.max(open,close)*1.003,low=Math.min(open,close)*.997;
    previous=close;
    return {
      sessionTime:session.closeTime,open,high,low,close,rawClose:close,volume:1_000_000,
      currency:"USD",adjustmentBasis:"TOTAL_RETURN_ADJUSTED_OHLC",
      adjustmentAsOf:session.openTime,openAvailableAt:session.openTime,openIngestedAt:session.openTime,
      closeAvailableAt:session.closeTime,closeIngestedAt:session.closeTime,
      source:"deterministic-fixture",sourceDatasetId:"daily-total-return-v1",
      sourceRecordId:sourcePrefix+"-"+i
    };
  });
}
const assets=Array.from({length:7},(_,i)=>{
  const symbol=i===6?"FUTURE":"ASSET"+i;
  return {
    permanentId:"PERM-"+symbol,symbol,sector:i%2?"Technology":"Industrials",currency:"USD",
    bars:makeBars(symbol,[.0009,.0006,.0004,.0002,.0001,-.0002,.003][i],"bar-"+symbol),
    memberships:[{
      effectiveFrom:sessionDates[0].openTime,effectiveTo:null,
      knownAt:i===6?"2026-01-01T00:00:00.000Z":sessionDates[0].closeTime,
      isMember:true,source:"fixture-universe",sourceRecordId:"membership-"+symbol
    }]
  };
});
const benchmark={symbol:"TESTBENCH",currency:"USD",bars:makeBars("BENCH",.00025,"benchmark")};
const candidates=[
  {id:"momentum-10",momentumLookback:10,volatilityLookback:10,topK:2,minimumMomentum:-.05,maximumWeight:.6,maximumGrossExposure:.8,rebalanceEvery:5,minimumAverageDollarVolume:100000},
  {id:"momentum-20",momentumLookback:20,volatilityLookback:15,topK:3,minimumMomentum:-.02,maximumWeight:.5,maximumGrossExposure:.9,rebalanceEvery:10,minimumAverageDollarVolume:100000},
  {id:"selective-15",momentumLookback:15,volatilityLookback:12,topK:2,minimumMomentum:.001,maximumWeight:.5,maximumGrossExposure:.7,rebalanceEvery:5,minimumAverageDollarVolume:100000}
];
const input:EndToEndNestedInput={
  sessions:sessionDates,assets,benchmark,candidates,
  outer:{trainWindow:160,testWindow:30,step:30,purge:5},
  inner:{minimumTrainingObservations:60,validationWindow:20,step:20},
  periodsPerYear:252,annualRiskFreeRate:.02,
  transactionCostBpsPerSide:2,slippageBpsPerSide:1,initialCapital:100000,
  maximumParticipationPct:10,impactCoefficient:.75,drawdownPenalty:.25
};
const result=runEndToEndNestedResearch(input);
assert.ok(result.foldCount>=3);
assert.equal(result.outOfSample.observations,result.foldCount*30);
assert.ok(result.outerFolds.every(f=>f.candidateRanking.length===3&&f.innerValidationWindows.length>=2));
assert.ok(result.outerFolds.every(f=>f.selectionScoreMargin===null||f.selectionScoreMargin>=-1e-10));
assert.ok(result.foldConsistency.normalizedCandidateSelectionEntropy>=0&&result.foldConsistency.normalizedCandidateSelectionEntropy<=1+1e-10);
assert.ok(result.foldConsistency.positiveExcessFoldSharePct>=0&&result.foldConsistency.positiveExcessFoldSharePct<=100);
assert.ok(Number.isFinite(result.foldConsistency.medianOuterFoldExcessReturnPct));
assert.ok(result.outerFolds.every(f=>Date.parse(f.testStart)>Date.parse(f.trainingEnd)));
assert.ok(result.outerFolds.every(f=>f.purgeStart&&f.purgeEnd));
assert.ok(result.outerFolds.every(f=>f.performance.observations===30));
assert.ok(result.outerFolds.slice(1).every((f,i)=>Math.abs(f.startingCapital-result.outerFolds[i].endingCapital)<1e-6));
assert.ok(result.outerFolds.every(f=>f.candidateRanking.every(c=>Number.isFinite(c.selectionScore))));
assert.ok(result.outOfSample.endingNav>0);
assert.ok(result.outOfSample.annualizedSortino===null||Number.isFinite(result.outOfSample.annualizedSortino));
assert.ok(Number.isFinite(result.outOfSample.ulcerIndexPct));
assert.ok(Number.isFinite(result.outOfSample.maxDrawdownDurationPeriods));
assert.ok(Number.isFinite(result.outOfSample.historicalExpectedShortfall95LossPct));
assert.ok(Number.isFinite(result.outOfSample.returnSkewness)||result.outOfSample.returnSkewness===null);
assert.ok(Number.isFinite(result.outOfSample.returnExcessKurtosis)||result.outOfSample.returnExcessKurtosis===null);
assert.ok(result.outerFolds.every(f=>Number.isFinite(f.performance.historicalVaR95LossPct)));
assert.ok(Math.abs(result.outOfSample.endingNav-result.outerFolds.at(-1)!.endingCapital/input.initialCapital)<1e-9);
assert.ok(result.outOfSample.totalEstimatedTradingCostPct>=0);
assert.ok(result.outOfSample.fillRatioPct!==null&&result.outOfSample.fillRatioPct<=100.000001);
assert.ok(result.outOfSample.maximumGrossExposurePctObserved<=100.000001);
assert.ok(result.outOfSample.maximumSingleNameWeightPctObserved<=100.000001);
assert.ok(result.outOfSample.maximumSectorExposurePctObserved<=100.000001);
assert.ok(result.outerFolds.every(f=>!f.heldSymbols.some(x=>x.symbol==="FUTURE")));
assert.equal(result.dataLineage.pointInTimeMembershipRequired,true);

// Perturbing the first outer test fold must change its OOS result, never its inner candidate ranking.
const perturbedOuterTest=structuredClone(input);
for(const asset of perturbedOuterTest.assets){
  const b=asset.bars[165];b.open*=1.5;
  b.high=Math.max(b.open,b.close)*1.003;b.low=Math.min(b.open,b.close)*.997;
}
const perturbedTestResult=runEndToEndNestedResearch(perturbedOuterTest);
assert.deepEqual(perturbedTestResult.outerFolds[0].candidateRanking,result.outerFolds[0].candidateRanking);
assert.notEqual(perturbedTestResult.outerFolds[0].performance.totalReturnPct,result.outerFolds[0].performance.totalReturnPct);

// Future observations after the last scored OOS session must not change prior results.
const lastOosIndex=315+30;
const futureChanged=structuredClone(input);
for(const asset of futureChanged.assets){
  for(let i=lastOosIndex;i<asset.bars.length;i++){
    const b=asset.bars[i];
    const scale=asset.symbol==="ASSET0"?3:.5;
    b.open*=scale;b.high*=scale;b.low*=scale;b.close*=scale;b.rawClose*=scale;b.volume*=2;
  }
}
const futureResult=runEndToEndNestedResearch(futureChanged);
assert.ok(Math.abs(futureResult.outOfSample.totalReturnPct-result.outOfSample.totalReturnPct)<1e-10);
assert.deepEqual(futureResult.outerFolds.map(f=>f.selectedCandidate),result.outerFolds.map(f=>f.selectedCandidate));

// A delayed prior close cannot be used to mark a held position at the next open; fail closed rather than forward-fill.
const delayedClose=structuredClone(input);
delayedClose.assets[0].bars[164].closeAvailableAt=sessionDates[166].openTime;
delayedClose.assets[0].bars[164].closeIngestedAt=sessionDates[166].openTime;
assert.throws(()=>runEndToEndNestedResearch(delayedClose),/Missing point-in-time prior close or executable open/);

// Capacity constraints create partial fills rather than silently assuming unlimited liquidity.
const capacityLimited=structuredClone(input);
capacityLimited.initialCapital=1e10;capacityLimited.maximumParticipationPct=1;
const capacityResult=runEndToEndNestedResearch(capacityLimited);
assert.ok(capacityResult.outOfSample.partialFillCount>0);
assert.ok((capacityResult.outOfSample.fillRatioPct??100)<100);

// Missing held-position bars are never silently forward-filled.
const missingHeldBar=structuredClone(input);
missingHeldBar.candidates=missingHeldBar.candidates.map((candidate,i)=>({...candidate,id:"missing-bar-"+i,minimumMomentum:-.95}));
for(const asset of missingHeldBar.assets)asset.bars=asset.bars.filter((_,i)=>i!==166);
assert.throws(()=>runEndToEndNestedResearch(missingHeldBar),/Missing point-in-time prior close or executable open/);
const invalidRawClose=structuredClone(input);
invalidRawClose.assets[0].bars[0].rawClose=0;
assert.throws(()=>runEndToEndNestedResearch(invalidRawClose),/OHLC, currency, lineage/);

// Reject pathological pure-engine workloads before allocating/simulating all folds.
const oversized=structuredClone(input);
oversized.assets=Array.from({length:100},(_,i)=>{
  const source=input.assets[i%input.assets.length];
  return {...structuredClone(source),permanentId:"BUDGET-"+i,symbol:"BUDGET"+i,
    bars:source.bars.map((b,j)=>({...b,sourceRecordId:"budget-"+i+"-"+j})),
    memberships:source.memberships.map(m=>({...m,sourceRecordId:"budget-membership-"+i}))};
});
oversized.candidates=Array.from({length:30},(_,i)=>({...input.candidates[i%input.candidates.length],
  id:"budget-candidate-"+i,momentumLookback:252,volatilityLookback:126,rebalanceEvery:1}));
oversized.outer={trainWindow:300,testWindow:20,step:20,purge:0};
oversized.inner={minimumTrainingObservations:254,validationWindow:15,step:15};
assert.throws(()=>runEndToEndNestedResearch(oversized),/exceeds the compute budget/);

// Reject future-available opening prices, duplicate vendor records and invalid portfolio inputs.
const lateOpen=structuredClone(input);
lateOpen.assets[0].bars[200].openAvailableAt="2030-01-01T00:00:00.000Z";
assert.throws(()=>runEndToEndNestedResearch(lateOpen),/point-in-time availability/);
const prematureClose=structuredClone(input);
prematureClose.assets[0].bars[0].closeAvailableAt=sessionDates[0].openTime;
prematureClose.assets[0].bars[0].closeIngestedAt=sessionDates[0].openTime;
assert.throws(()=>runEndToEndNestedResearch(prematureClose),/point-in-time availability/);
const duplicateRecord=structuredClone(input);
duplicateRecord.assets[1].bars[0].sourceRecordId=duplicateRecord.assets[0].bars[0].sourceRecordId;
assert.throws(()=>runEndToEndNestedResearch(duplicateRecord),/Duplicate source record identity/);
const mixedCurrency=structuredClone(input);
mixedCurrency.assets[0].currency="EUR";
assert.throws(()=>runEndToEndNestedResearch(mixedCurrency),/share one reporting currency/);
const badPurge=structuredClone(input);
badPurge.outer.purge=-1;
assert.throws(()=>runEndToEndNestedResearch(badPurge),/Invalid nested train\/test/);
const invalidCandidate=structuredClone(input);
invalidCandidate.candidates[0].maximumWeight=1.5;
assert.throws(()=>runEndToEndNestedResearch(invalidCandidate),/invalid strategy parameters/);
console.log("✓ End-to-end nested point-in-time research tests passed.");
