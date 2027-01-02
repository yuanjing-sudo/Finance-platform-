import assert from "node:assert/strict";
import { runEndToEndNestedResearch, type EndToEndNestedInput, type ResearchBar } from "../server/quant/nestedResearchEngine.ts";
import { calculateSelectionInference } from "../server/quant/statisticalInference.ts";
import { analyzeIndependentMarketExperiments, buildResearchRobustness } from "../server/quant/researchRobustness.ts";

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
      sessionTime:session.closeTime,open,high,low,close,volume:1_000_000,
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
assert.ok(result.outerFolds.every(f=>Date.parse(f.testStart)>Date.parse(f.trainingEnd)));
assert.ok(result.outerFolds.every(f=>f.purgeStart&&f.purgeEnd));
assert.ok(result.outerFolds.every(f=>f.performance.observations===30));
assert.ok(result.outerFolds.every(f=>f.candidateRanking.every((c:{selectionScore:number})=>Number.isFinite(c.selectionScore))));
assert.ok(result.outOfSample.endingNav>0);
assert.ok(result.outOfSample.totalEstimatedTradingCostPct>=0);
assert.ok(result.outOfSample.fillRatioPct!==null&&result.outOfSample.fillRatioPct<=100.000001);
assert.ok(result.outerFolds.every(f=>!f.selectedSymbols.some((x:{symbol:string})=>x.symbol==="FUTURE")));
assert.equal(result.dataLineage.pointInTimeMembershipRequired,true);
assert.match(result.reproducibility.inputSha256,/^[a-f0-9]{64}$/);
assert.equal(result.reproducibility.deterministic,true);
assert.ok(result.computeBudget.estimatedTotalOperations>0);
assert.equal(result.reproducibility.engineVersion,"nested-research-v3");
assert.equal(result.crossMarketRobustness.status,"not_evaluated");
assert.equal(result.outOfSample.dailyReturns.length,result.outOfSample.benchmarkDailyReturns.length);
assert.equal(result.outOfSample.dailyReturns.length,result.outOfSample.observationCloseTimes.length);
assert.ok(result.robustness.walkForwardStability.folds.length>=3);
assert.ok(result.robustness.parameterSensitivity.momentumVolatilitySurface.length>0);
assert.ok(result.robustness.activeReturnBootstrap.available);
assert.equal(result.robustness.activeReturnBootstrap.foldBlockLengths.length,result.foldCount);
assert.match(result.robustness.activeReturnBootstrap.foldBoundaryTreatment,/no block crosses a fold boundary/);
assert.ok(result.robustness.regimeConditionedPerformance.every(x=>Number.isFinite(x.strategyMeanReturnPct)&&!('strategyTotalReturnPct' in x)));
const bootstrapCI=result.robustness.activeReturnBootstrap.confidenceInterval95Bps;
assert.ok(bootstrapCI!==null);
assert.ok(bootstrapCI![0]<=bootstrapCI![1]);
assert.ok(result.robustness.regimeConditionedPerformance.every(x=>x.observations>0));
assert.ok(result.dataLineage.sourceDatasetIds.length>0);
assert.ok(result.computeBudget.estimatedBootstrapOperations>0);
assert.equal(result.outerFolds.length,result.outerFolds.filter(f=>f.statisticalInference.whiteRealityCheck.bootstrapReplicates===500).length);
assert.ok(result.outerFolds.every(f=>f.statisticalInference.numberOfTrials===3));
assert.ok(result.outerFolds.every(f=>f.statisticalInference.pbo.partitions===70));
assert.ok(result.outerFolds.every(f=>f.statisticalInference.whiteRealityCheck.whiteRealityCheckPValue>=0&&f.statisticalInference.whiteRealityCheck.whiteRealityCheckPValue<=1));
const repeated=runEndToEndNestedResearch(structuredClone(input));
assert.equal(repeated.reproducibility.inputSha256,result.reproducibility.inputSha256);
assert.equal(repeated.outOfSample.totalReturnPct,result.outOfSample.totalReturnPct);
const changedInput=structuredClone(input);
changedInput.candidates[0].minimumMomentum+=.0001;
const changedResult=runEndToEndNestedResearch(changedInput);
assert.notEqual(changedResult.reproducibility.inputSha256,result.reproducibility.inputSha256);

// Future observations after the last scored OOS session must not change prior results.
const lastOosIndex=315+30;
const futureChanged=structuredClone(input);
for(const asset of futureChanged.assets){
  for(let i=lastOosIndex+1;i<asset.bars.length;i++){
    const b=asset.bars[i];
    const scale=asset.symbol==="ASSET0"?3:.5;
    b.open*=scale;b.high*=scale;b.low*=scale;b.close*=scale;
  }
}
const futureResult=runEndToEndNestedResearch(futureChanged);
assert.ok(Math.abs(futureResult.outOfSample.totalReturnPct-result.outOfSample.totalReturnPct)<1e-10);
assert.deepEqual(futureResult.outerFolds.map(f=>f.selectedCandidate),result.outerFolds.map(f=>f.selectedCandidate));

// A later-known constituent removal must not rewrite historical membership.
const futureMembershipRevision=structuredClone(input);
futureMembershipRevision.assets[0].memberships.push({
  effectiveFrom:sessionDates[0].openTime,effectiveTo:null,
  knownAt:"2026-01-01T00:00:00.000Z",isMember:false,
  source:"later-revision",sourceRecordId:"later-membership-revision"
});
const revisedMembershipResult=runEndToEndNestedResearch(futureMembershipRevision);
assert.equal(revisedMembershipResult.outOfSample.totalReturnPct,result.outOfSample.totalReturnPct);
assert.deepEqual(revisedMembershipResult.outerFolds.map(f=>f.selectedCandidate),result.outerFolds.map(f=>f.selectedCandidate));

// Capacity constraints create partial fills rather than silently assuming unlimited liquidity.
const capacityLimited=structuredClone(input);
capacityLimited.initialCapital=1e10;capacityLimited.maximumParticipationPct=1;
const capacityResult=runEndToEndNestedResearch(capacityLimited);
assert.ok(capacityResult.outOfSample.partialFillCount>0);
assert.ok((capacityResult.outOfSample.fillRatioPct??100)<100);

// Reject future-available opening prices, duplicate vendor records and invalid portfolio inputs.
const lateOpen=structuredClone(input);
lateOpen.assets[0].bars[200].openAvailableAt="2030-01-01T00:00:00.000Z";
assert.throws(()=>runEndToEndNestedResearch(lateOpen),/point-in-time availability/);
const duplicateRecord=structuredClone(input);
duplicateRecord.assets[1].bars[0].sourceRecordId=duplicateRecord.assets[0].bars[0].sourceRecordId;
assert.throws(()=>runEndToEndNestedResearch(duplicateRecord),/Duplicate source record identity/);
const mixedCurrency=structuredClone(input);
mixedCurrency.assets[0].currency="EUR";
assert.throws(()=>runEndToEndNestedResearch(mixedCurrency),/share one reporting currency/);
const excessiveWork=structuredClone(input);
excessiveWork.assets=Array.from({length:100},(_,i)=>{
  const asset=structuredClone(input.assets[i%input.assets.length]);
  asset.permanentId="BUDGET-"+i;asset.symbol="BUDGET"+i;
  asset.bars=asset.bars.map((bar,j)=>({...bar,sourceRecordId:"budget-"+i+"-"+j}));
  asset.memberships=asset.memberships.map((m,j)=>({...m,sourceRecordId:"budget-membership-"+i+"-"+j}));
  return asset;
});
excessiveWork.candidates=Array.from({length:30},(_,i)=>({...input.candidates[i%input.candidates.length],id:"budget-"+i}));
excessiveWork.outer={trainWindow:160,testWindow:20,step:20,purge:0};
excessiveWork.inner={minimumTrainingObservations:60,validationWindow:15,step:15};
assert.throws(()=>runEndToEndNestedResearch(excessiveWork),/compute budget/);
const badPurge=structuredClone(input);
badPurge.outer.purge=-1;
assert.throws(()=>runEndToEndNestedResearch(badPurge),/Invalid nested train\/test/);
const invalidCandidate=structuredClone(input);
invalidCandidate.candidates[0].maximumWeight=1.5;
assert.throws(()=>runEndToEndNestedResearch(invalidCandidate),/invalid strategy parameters/);
console.log("✓ End-to-end nested point-in-time research tests passed.");

const inferenceFixture=calculateSelectionInference({
  candidateReturns:{
    trend:Array.from({length:120},(_,i)=>.001+Math.sin(i*.31)*.004),
    noisy:Array.from({length:120},(_,i)=>Math.cos(i*.73)*.009),
    weak:Array.from({length:120},(_,i)=>-.0002+Math.sin(i*.17)*.003)
  },
  benchmarkReturns:Array.from({length:120},(_,i)=>.0001+Math.sin(i*.23)*.002),
  annualRiskFreeRate:.02,periodsPerYear:252,bootstrapReplicates:199,seed:12345
});
assert.equal(inferenceFixture.pbo.partitions,70);
assert.ok(inferenceFixture.pbo.probabilityOfBacktestOverfitting!==null);
assert.ok(inferenceFixture.deflatedSharpeRatio.deflatedSharpeProbability!==null);
assert.ok(inferenceFixture.whiteRealityCheck.whiteRealityCheckPValue>=0&&inferenceFixture.whiteRealityCheck.whiteRealityCheckPValue<=1);
const inferenceRepeat=calculateSelectionInference({
  candidateReturns:{
    trend:Array.from({length:120},(_,i)=>.001+Math.sin(i*.31)*.004),
    noisy:Array.from({length:120},(_,i)=>Math.cos(i*.73)*.009),
    weak:Array.from({length:120},(_,i)=>-.0002+Math.sin(i*.17)*.003)
  },
  benchmarkReturns:Array.from({length:120},(_,i)=>.0001+Math.sin(i*.23)*.002),
  annualRiskFreeRate:.02,periodsPerYear:252,bootstrapReplicates:199,seed:12345
});
assert.equal(inferenceRepeat.whiteRealityCheck.whiteRealityCheckPValue,inferenceFixture.whiteRealityCheck.whiteRealityCheckPValue);
assert.throws(()=>calculateSelectionInference({candidateReturns:{only:[.01]},benchmarkReturns:Array(30).fill(0),annualRiskFreeRate:.02,periodsPerYear:252}),/at least two/);

const candidateFamilySha256=result.reproducibility.candidateFamilySha256;
const marketExperiment=(marketId:string,source:string,shift:number)=>({
  marketId,currency:"USD",inputSha256:(marketId==="MKT_A"?"a":"b").repeat(64),
  candidateFamilySha256,sourceDatasetIds:[source],
  dailyReturns:Array.from({length:80},(_,i)=>.0004+Math.sin(i*.21+shift)*.004),
  benchmarkDailyReturns:Array.from({length:80},(_,i)=>.0001+Math.cos(i*.17+shift)*.002),
  periodsPerYear:252,annualRiskFreeRate:.02
});
const crossMarket=analyzeIndependentMarketExperiments([
  marketExperiment("MKT_A","dataset-us-1",0),
  marketExperiment("MKT_B","dataset-eu-1",.7)
]);
assert.equal(crossMarket.status,"evaluated");
assert.equal(crossMarket.marketCount,2);
assert.ok(crossMarket.positiveExcessMarketPct>=0&&crossMarket.positiveExcessMarketPct<=100);
assert.throws(()=>analyzeIndependentMarketExperiments([
  marketExperiment("MKT_A","same-dataset",0),
  marketExperiment("MKT_B","same-dataset",.7)
]),/overlap/);
assert.throws(()=>analyzeIndependentMarketExperiments([
  marketExperiment("MKT_A","dataset-a",0),
  {...marketExperiment("MKT_B","dataset-b",.7),candidateFamilySha256:"f".repeat(64)}
]),/identical candidate-family/);

const invalidRobustnessCandidate={...candidates[0],maximumWeight:1.5};
const dummyRobustnessFolds=[0,1].map(fold=>({
  fold,selectedCandidate:invalidRobustnessCandidate.id,strategyReturns:[.01],benchmarkReturns:[0],
  candidateRanking:[{candidateId:invalidRobustnessCandidate.id,selectionScore:0,worstDrawdownPct:0}],
}));
assert.throws(()=>buildResearchRobustness(dummyRobustnessFolds,[invalidRobustnessCandidate],252,.02,1),/invalid strategy parameters/);


const inferenceDates=Array.from({length:43},(_,i)=>i);
const inference=calculateSelectionInference({
  candidateReturns:{
    candidate_a:inferenceDates.map(i=>.0003+Math.sin(i*.17)*.001),
    candidate_b:inferenceDates.map(i=>.0001+Math.cos(i*.13)*.001),
  },
  benchmarkReturns:inferenceDates.map(i=>.00005+Math.sin(i*.11)*.0005),
  annualRiskFreeRate:.02,periodsPerYear:252,bootstrapReplicates:99,seed:123,
});
assert.equal(inference.pbo.partitions,70);
assert.ok(inference.pbo.blockLengths);
assert.equal(inference.pbo.blockLengths!.reduce((sum,value)=>sum+value,0),43);
assert.equal(inference.pbo.discardedTailObservations,0);
assert.throws(()=>calculateSelectionInference({
  candidateReturns:{candidate_a:[.01],candidate_b:null as unknown as number[]},
  benchmarkReturns:Array(30).fill(0),annualRiskFreeRate:.02,periodsPerYear:252,
}));
assert.throws(()=>calculateSelectionInference({
  candidateReturns:{candidate_a:Array(30).fill(.01),candidate_b:Array(30).fill(.02)},
  benchmarkReturns:Array(30).fill(0),annualRiskFreeRate:.02,periodsPerYear:252,seed:-1,
}));

assert.throws(()=>analyzeIndependentMarketExperiments([
  marketExperiment("MKT_A","dataset-a",0),
  {...marketExperiment("MKT_B","dataset-b",.7),dailyReturns:[...marketExperiment("MKT_B","dataset-b",.7).dailyReturns.slice(0,79),NaN]},
]),/aligned finite daily returns/);
assert.throws(()=>analyzeIndependentMarketExperiments([
  marketExperiment("MKT_A","dataset-a",0),
  marketExperiment("mkt_a","dataset-b",.7),
]),/valid identifiers/);
assert.throws(()=>analyzeIndependentMarketExperiments([
  marketExperiment("MKT_A","dataset-a",0),
  {...marketExperiment("MKT_B","dataset-b",.7),periodsPerYear:500},
]),/valid identifiers/);
