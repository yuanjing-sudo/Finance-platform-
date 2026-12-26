import assert from "node:assert/strict";
import {
  auditPointInTimeBars, discoverAlphaSignals, optimizeHierarchicalRiskParity,
  calculateBlackLitterman, evaluateProbabilityCalibration,
} from "../server/quant/institutionalResearch.ts";
import { fitGaussianHiddenMarkovModelMultiStart, fitGarch11, fitPeaksOverThresholdEVT } from "../server/quant/frontierModels.ts";

const iso=(day:number)=>new Date(Date.UTC(2024,0,day)).toISOString();
const pitRows=Array.from({length:3},(_,i)=>({
  permanentId:"PERM-"+i,symbol:"T"+i,sessionAt:iso(i+1),availableAt:iso(i+1),
  ingestedAt:iso(i+1),close:100+i,volume:1000,currency:"USD",source:"fixture",sourceRecordId:"record-"+i,
}));
const pit=auditPointInTimeBars(pitRows,iso(4));
assert.equal(pit.eligible,true);
assert.equal(pit.eligibleObservations,3);
const late=auditPointInTimeBars([{...pitRows[0],ingestedAt:iso(5)}],iso(4));
assert.equal(late.eligible,false);
assert.equal(late.lateObservationCount,1);
const duplicateAudit=auditPointInTimeBars([pitRows[0],{...pitRows[0]}],iso(4));
assert.equal(duplicateAudit.eligible,false);
assert.equal(duplicateAudit.eligibleObservations,1);
assert.equal(duplicateAudit.duplicateCount,2);
assert.equal(pit.assetCount,3);
const outOfOrderAudit=auditPointInTimeBars([
  {...pitRows[0],sessionAt:iso(3),availableAt:iso(3),ingestedAt:iso(3)},
  {...pitRows[0],sessionAt:iso(2),availableAt:iso(2),ingestedAt:iso(2),sourceRecordId:"earlier-record"},
],iso(4));
assert.equal(outOfOrderAudit.eligible,false);
assert.ok(outOfOrderAudit.errors.some(x=>x.includes("strictly chronological")));
const timezoneAudit=auditPointInTimeBars([{...pitRows[0],sessionAt:"2024-01-01T00:00:00"}],iso(4));
assert.equal(timezoneAudit.eligible,false);

const signalRows: Array<{decisionAt:string;scoreAvailableAt:string;labelAvailableAt:string;symbol:string;score:number;forwardReturn:number}> = [];
for(let d=1;d<=20;d++)for(let i=0;i<12;i++){
  const score=i/12;
  signalRows.push({decisionAt:iso(d),scoreAvailableAt:iso(d),labelAvailableAt:iso(d+1),symbol:"S"+i,score,forwardReturn:score*.02+(i%3)*.0001});
}
const alpha=discoverAlphaSignals({momentum:signalRows},{minimumCrossSection:10,quantileBuckets:3,hacLag:2,evaluationAsOf:iso(31)});
assert.equal(alpha.signals.length,1);
assert.equal(alpha.signals[0].crossSections,20);
assert.ok(alpha.signals[0].meanRankIC>.99);
assert.ok(alpha.signals[0].rankICInformationRatio===null||alpha.signals[0].rankICInformationRatio>0);
assert.equal(alpha.evaluationAsOf,iso(31));
assert.ok(alpha.signals[0].benjaminiHochbergQValue>=0&&alpha.signals[0].benjaminiHochbergQValue<=1);
assert.throws(()=>discoverAlphaSignals({bad:signalRows.map(r=>({...r,labelAvailableAt:r.decisionAt}))},{evaluationAsOf:iso(31)}),/look-ahead/);
assert.throws(()=>discoverAlphaSignals({immature:signalRows},{evaluationAsOf:iso(10)}),/immature/);

const rA=Array.from({length:100},(_,i)=>Math.sin(i*.31)*.01+Math.cos(i*.07)*.002);
const rB=Array.from({length:100},(_,i)=>Math.cos(i*.23)*.008+Math.sin(i*.11)*.001);
const hrp=optimizeHierarchicalRiskParity([{symbol:"A",returns:rA},{symbol:"B",returns:rB}],{maxWeight:.8});
assert.ok(Math.abs(hrp.weightSum-1)<1e-8);
assert.ok(hrp.weights.every(x=>x.weight>=0&&x.weight<=.8+1e-8));
assert.equal(hrp.componentRiskPct.length,2);
assert.ok(hrp.effectiveNumberOfAssets>=1&&hrp.effectiveNumberOfAssets<=2);
assert.ok(hrp.diversificationRatio!==null&&hrp.diversificationRatio>0);
assert.equal(hrp.shrinkage,.1);
assert.throws(()=>optimizeHierarchicalRiskParity([{symbol:"A",returns:rA},{symbol:"A",returns:rB}]),/uniquely named/);

const bl=calculateBlackLitterman([
  {symbol:"A",marketCapWeight:.6,returns:rA},
  {symbol:"B",marketCapWeight:.4,returns:rB},
],[{name:"A relative view",weights:[1,-1],expectedReturn:.02,confidenceVariance:.05}]);
assert.equal(bl.posteriorExpectedReturns.length,2);
assert.ok(bl.posteriorExpectedReturns.every(x=>Number.isFinite(x.annualizedPct)));
assert.ok(Number.isFinite(bl.views[0].posteriorViewResidualPct));
assert.equal(bl.shrinkage,.05);
assert.throws(()=>calculateBlackLitterman([{symbol:"A",marketCapWeight:.6,returns:rA},{symbol:"B",marketCapWeight:.4,returns:rB}],[{name:"empty",weights:[0,0],expectedReturn:0,confidenceVariance:.1}]),/Invalid market-cap prior/);
assert.ok(bl.unconstrainedImpliedWeights.every(x=>Number.isFinite(x.weight)));
const normalizedBLWeights=bl.illustrativeLongOnlyWeights.filter(x=>x.weight!==null);
assert.ok(normalizedBLWeights.length===0||Math.abs(normalizedBLWeights.reduce((s,x)=>s+x.weight!,0)-1)<1e-8);

const predictions=[...Array.from({length:100},(_,i)=>({probability:.25,outcome:(i<25?1:0) as 0|1})),...Array.from({length:100},(_,i)=>({probability:.75,outcome:(i<75?1:0) as 0|1}))];
const calibration=evaluateProbabilityCalibration(predictions,10);
assert.ok(calibration.auc>.7);
assert.ok(calibration.brierScore<.2);
assert.ok(calibration.expectedCalibrationError<1e-10);
assert.equal(calibration.reliability.length,10);
assert.ok(calibration.brierSkillScore!==null&&calibration.brierSkillScore>0);
assert.ok(calibration.reliability.some(x=>x.observedRateWilson95.lower!==null));
assert.equal(evaluateProbabilityCalibration(Array.from({length:100},()=>({probability:.5,outcome:1 as 0|1})).concat(Array.from({length:100},()=>({probability:.5,outcome:0 as 0|1}))),10).auc,.5);

const returns=Array.from({length:180},(_,i)=>({time:iso(i+1),return:Math.sin(i*.37)*.012+Math.cos(i*.13)*.004}));
const hmm=fitGaussianHiddenMarkovModelMultiStart(returns,{states:2,starts:2,maxIterations:40});
assert.equal(hmm.states.length,2);
assert.ok(Math.abs(hmm.filteredProbabilities.reduce((s,x)=>s+x,0)-1)<1e-8);
assert.ok(hmm.nextPeriodProbabilities.every(x=>x>=0&&x<=1));
assert.ok(hmm.states.every(x=>x.effectiveOccupancy>0));
assert.ok(hmm.multiStart.convergenceRatePct>=0&&hmm.multiStart.convergenceRatePct<=100);
const garch=fitGarch11(returns);
assert.ok(garch.forecastVolatilityNextPeriod>0);
assert.ok(garch.persistence<.999);
assert.equal(garch.residualAutocorrelation.length,10);
assert.equal(garch.squaredResidualAutocorrelation.length,10);
assert.ok(Number.isFinite(garch.squaredResidualLjungBoxQ10));
const evt=fitPeaksOverThresholdEVT(returns,{confidence:.99,thresholdQuantile:.8});
assert.ok(evt.exceedances>=30);
assert.ok(Number.isFinite(evt.valueAtRiskLoss));
assert.ok(evt.diagnostics.thresholdSensitivity.length>=2);
assert.ok(Number.isFinite(evt.empiricalValueAtRiskLoss));
console.log("✓ Institutional research extension tests passed.");
