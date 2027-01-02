import assert from "node:assert/strict";
import { auditMarketData, runNestedWalkForward, verifySymmetricMatrix, calculateExtremeTailRisk, evaluateModelChallenger } from "../server/quant/qualityAssurance.ts";

const dates = (n:number) => Array.from({length:n},(_,i)=>new Date(Date.UTC(2023,0,1+i)).toISOString());
const marketRows = dates(120).map((time,i)=>({
  securityId:"US0378331005",ticker:"AAPL",time,availableAt:time,ingestedAt:time,
  open:100+i*.1,high:102+i*.1,low:99+i*.1,close:101+i*.1,adjustedClose:101+i*.1,
  volume:1000000,adjustmentAsOf:time,adjustmentBasis:"SPLIT_AND_DISTRIBUTION_ADJUSTED" as const,currency:"USD",source:"test-fixture",sourceDatasetId:"daily-v1",sourceRecordId:`bar-${i}`
}));
const dataAudit=auditMarketData(marketRows,"2024-01-01T00:00:00.000Z");
assert.equal(dataAudit.passed,true);
assert.equal(dataAudit.sourceLineage.uniqueSourceRecords,120);
const gapAudit=auditMarketData(marketRows,"2024-01-01T00:00:00.000Z",{"US0378331005":121});
assert.equal(gapAudit.passed,false);
assert.equal(gapAudit.counts.missingExpectedSessions,1);
const futureAudit=auditMarketData([{...marketRows[0],availableAt:"2025-01-01T00:00:00.000Z"}],"2024-01-01T00:00:00.000Z");
assert.equal(futureAudit.passed,false);
assert.equal(futureAudit.counts.pointInTimeViolations,1);
const staleAdjustment=auditMarketData([{...marketRows[0],adjustmentAsOf:"2025-01-01T00:00:00.000Z"}],"2024-01-01T00:00:00.000Z");
assert.equal(staleAdjustment.passed,false);
const splitOnly=auditMarketData([{...marketRows[0],adjustmentBasis:"SPLIT_ADJUSTED"}],"2024-01-01T00:00:00.000Z");
assert.equal(splitOnly.passed,false);
const duplicateAudit=auditMarketData([marketRows[0],marketRows[0]],"2024-01-01T00:00:00.000Z");
assert.equal(duplicateAudit.counts.duplicateBars,1);
assert.equal(duplicateAudit.counts.duplicateSourceRecords,1);
assert.equal(duplicateAudit.counts.invalidObservations,2);
const duplicateCoverage=auditMarketData([marketRows[0],marketRows[0]],"2024-01-01T00:00:00.000Z",{"US0378331005":2});
assert.equal(duplicateCoverage.counts.missingExpectedSessions,1);

const allDates=dates(320);
const candidates=[
 {id:"trend",returns:allDates.map((time,i)=>({time,value:i<120?0.0005+(i%5)*.0001:(i%2===0?0.001:-.0002)}))},
 {id:"reversal",returns:allDates.map((time,i)=>({time,value:i<120?0.0001:(i%2===0?-.0003:0.0002)}))}
];
const nested=runNestedWalkForward(candidates,{trainWindow:100,testWindow:30,step:30,purge:5,periodsPerYear:252,costBps:2,slippageBps:1});
assert.ok(nested.foldCount>=3);
assert.ok(nested.folds.every(f=>Date.parse(f.testStart)>Date.parse(f.trainEnd)));
assert.ok(nested.folds.every(f=>f.purgeObservations===5));
assert.equal(nested.outOfSampleObservations,nested.foldCount*30);
assert.equal(nested.foldWindows.length,nested.foldCount);
const mismatched=[...candidates];
mismatched[1]={...mismatched[1],returns:mismatched[1].returns.map((r,i)=>i===0?{...r,time:"2022-12-31T00:00:00.000Z"}:r)};
assert.throws(()=>runNestedWalkForward(mismatched,{trainWindow:100,testWindow:30,step:30,purge:5,periodsPerYear:252,costBps:2,slippageBps:1}));

const psd=verifySymmetricMatrix([[1,.5],[.5,1]]);
assert.equal(psd.positiveSemidefinite,true);
assert.ok(psd.minEigenvalue>0);
const analyticEigen=verifySymmetricMatrix([[2,1],[1,2]]);
assert.ok(Math.abs(analyticEigen.minEigenvalue-1)<1e-8);
assert.ok(Math.abs(analyticEigen.maxEigenvalue-3)<1e-8);
assert.ok(Math.abs((analyticEigen.conditionNumber??0)-3)<1e-8);
const nonPsd=verifySymmetricMatrix([[1,2],[2,1]]);
assert.equal(nonPsd.positiveSemidefinite,false);
assert.throws(()=>verifySymmetricMatrix([[1,2],[0,1]]));

const tailReturns=Array.from({length:600},(_,i)=>-(.001+(i%13)*.0002));
const tail=calculateExtremeTailRisk(tailReturns,.99,20);
assert.ok(tail.empiricalVaRPct>=0);
assert.ok(tail.exceedanceCount>0);
assert.equal(tail.observations,600);
const noLossTail=calculateExtremeTailRisk(Array.from({length:300},()=>.001),.99,20);
assert.equal(noLossTail.evtAvailable,false);
assert.equal(noLossTail.empiricalVaRPct,0);
const sparseTail=calculateExtremeTailRisk([...Array.from({length:230},()=>.001),...Array.from({length:20},()=>-.002)],.99,20);
assert.equal(sparseTail.evtAvailable,false);

const champion=dates(150).map((time,i)=>({time,value:Math.sin(i*.31)*.002}));
const challenger=champion.map(x=>({...x,value:x.value+.0002}));
const foldWindows=[{start:champion[0].time,end:champion[36].time},{start:champion[37].time,end:champion[73].time},{start:champion[74].time,end:champion[110].time},{start:champion[111].time,end:champion[149].time}];
const review=evaluateModelChallenger({championReturns:champion,challengerReturns:challenger,periodsPerYear:252,championMaxDrawdownPct:12,challengerMaxDrawdownPct:12.5,featureDriftPsi:.08,dataCompleteness:.999,foldWindows});
assert.equal(review.eligibleForIndependentReview,true);
assert.equal(review.decision,"REVIEW_REQUIRED_NOT_PROMOTED");
const losingReview=evaluateModelChallenger({championReturns:champion,challengerReturns:champion.map(x=>({...x,value:x.value-.0005})),periodsPerYear:252,championMaxDrawdownPct:12,challengerMaxDrawdownPct:12,featureDriftPsi:.08,dataCompleteness:.999,foldWindows});
assert.equal(losingReview.eligibleForIndependentReview,false);
assert.throws(()=>evaluateModelChallenger({championReturns:champion,challengerReturns:challenger,periodsPerYear:252,championMaxDrawdownPct:12,challengerMaxDrawdownPct:12,featureDriftPsi:.08,dataCompleteness:.999,foldWindows:[foldWindows[0],foldWindows[0],foldWindows[2],foldWindows[3]]}));
assert.throws(()=>evaluateModelChallenger({championReturns:champion,challengerReturns:challenger.map((x,i)=>i===0?{...x,time:"2022-12-31T00:00:00.000Z"}:x),periodsPerYear:252,championMaxDrawdownPct:12,challengerMaxDrawdownPct:12,featureDriftPsi:.08,dataCompleteness:.999,foldWindows}));
console.log("✓ Quantitative quality-assurance tests passed.");


// Deterministic Pareto(alpha=2) losses have a theoretical 99% quantile
// near 10% when scaled by 1%; the Hill extrapolation should agree in sample.
const paretoReturns=Array.from({length:2000},(_,i)=>-0.01/Math.sqrt(1-(i+0.5)/2000));
const paretoTail=calculateExtremeTailRisk(paretoReturns,.99,30);
assert.equal(paretoTail.evtAvailable,true);
assert.ok(paretoTail.peaksOverThresholdVaRPct!==null);
assert.ok(Math.abs(paretoTail.peaksOverThresholdVaRPct!-paretoTail.empiricalVaRPct)/paretoTail.empiricalVaRPct<0.08,
  'Hill-Pareto extrapolation should remain close to the known synthetic Pareto quantile');


// Cost-aware selection must rank candidates on net training returns, not gross
// returns. Explicit turnover overrides the conservative 100% default.
const costAwareCandidates=[
  {id:"gross-winner-high-turnover",returns:allDates.map((time,i)=>({time,value:.002+Math.sin(i*.31)*.0001,turnover:2}))},
  {id:"net-winner-low-turnover",returns:allDates.map((time,i)=>({time,value:.0015+Math.sin(i*.31)*.0001,turnover:0}))},
];
const costAware=runNestedWalkForward(costAwareCandidates,{trainWindow:100,testWindow:30,step:30,purge:5,periodsPerYear:252,costBps:10,slippageBps:5});
assert.ok(costAware.folds.every(f=>f.selectedCandidate==="net-winner-low-turnover"));
const turnoverHalf=runNestedWalkForward([
  {id:"candidate-a",returns:allDates.map((time,i)=>({time,value:.001+Math.sin(i*.31)*.0001,turnover:.5}))},
  {id:"candidate-b",returns:allDates.map((time,i)=>({time,value:.0005+Math.sin(i*.31)*.0001,turnover:.5}))},
],{trainWindow:100,testWindow:30,step:30,purge:5,periodsPerYear:252,costBps:10,slippageBps:5});
assert.ok(turnoverHalf.folds.every(f=>f.selectedCandidate==="candidate-a"));
const invalidTurnover=structuredClone(costAwareCandidates);
invalidTurnover[0].returns[0].turnover=11;
assert.throws(()=>runNestedWalkForward(invalidTurnover,{trainWindow:100,testWindow:30,step:30,purge:5,periodsPerYear:252,costBps:10,slippageBps:5}),/invalid returns, turnover/);
