import assert from "node:assert/strict";
import {
  auditPointInTimeDataset,buildPurgedWalkForwardFolds,evaluateCrossSectionalAlpha,
  decomposePortfolioRisk,diagnoseMarketRegimes,evaluateProbabilisticModel,
  analyzeSynchronousMultiAsset,runIntegratedResearch,
} from "../server/quant/researchPlatform.ts";

const iso=(i:number)=>new Date(Date.UTC(2025,0,1+i)).toISOString();
const pit=[
 {symbol:"AAA",field:"close",observationTime:iso(0),availableAt:iso(0),value:100,source:"vendor-a",currency:"USD",adjustmentBasis:"split-adjusted"},
 {symbol:"BBB",field:"close",observationTime:iso(0),availableAt:iso(0),value:50,source:"vendor-b",currency:"USD",adjustmentBasis:"split-adjusted"},
];
const audit=auditPointInTimeDataset(pit,iso(1));
assert.equal(audit.eligible,true);
assert.equal(audit.sourceCoverage,2);
assert.equal(audit.usableRows,2);
assert.equal(auditPointInTimeDataset([{...pit[0],availableAt:iso(2)}],iso(1)).eligible,false);
assert.equal(auditPointInTimeDataset([pit[0],pit[0]],iso(1)).duplicateKeys,1);

const times=Array.from({length:220},(_,i)=>iso(i));
const folds=buildPurgedWalkForwardFolds(times,{trainSize:100,validationSize:30,testSize:30,stepSize:20,purgeBars:2,embargoBars:2});
assert.ok(folds.folds.length>=3);
assert.ok(folds.coveragePct<=100);
assert.ok(folds.uniqueTestBars>0);
for(const f of folds.folds){
 assert.ok(f.trainEnd<=f.validationStart-2);
 assert.ok(f.validationEnd<=f.testStart-2);
 assert.ok(f.trainEnd<=f.validationStart);
}

const alpha=Array.from({length:25},(_,d)=>Array.from({length:6},(_,s)=>({
 time:iso(d),symbol:"S"+s,signal:s,forwardReturn:(s-2.5)*.01+(d%2)*.001
}))).flat();
const alphaResult=evaluateCrossSectionalAlpha(alpha);
assert.equal(alphaResult.validCrossSections,25);
assert.throws(()=>evaluateCrossSectionalAlpha([...alpha,{...alpha[0]}]),/duplicate symbol\/timestamp/);
assert.ok(alphaResult.meanRankInformationCoefficient>.99);

const returnsA=Array.from({length:80},(_,i)=>Math.sin(i/5)*.01+(i%3)*.001);
const returnsB=returnsA.map((x,i)=>x*.5+Math.cos(i/7)*.002);
const portfolio=decomposePortfolioRisk([{symbol:"A",weight:.6,timestamps:times.slice(0,80),returns:returnsA},{symbol:"B",weight:.4,timestamps:times.slice(0,80),returns:returnsB}],252);
assert.ok(portfolio.annualizedVolatilityPct>0);
assert.ok(portfolio.contributionSumError<1e-12);
assert.ok(Math.abs(portfolio.contributions.reduce((s,x)=>s+x.volatilityContributionSharePct!,0)-100)<1e-8);

const regimes=diagnoseMarketRegimes(Array.from({length:90},(_,i)=>({time:iso(i),return:i<45?-.002:.003})),15);
assert.equal(regimes.classification.length,90);
assert.ok(Object.keys(regimes.regimeCounts).length>=2);

const model=evaluateProbabilisticModel(Array.from({length:100},(_,i)=>({probability:i/100,label:(i>=50?1:0) as 0|1})),10);
assert.ok(model.auc!==null&&model.auc>.99);
assert.ok(model.brier<.1);
assert.equal(model.calibration.length,10);

const multi=analyzeSynchronousMultiAsset([
 {symbol:"A",assetClass:"equity",observations:times.slice(0,80).map((time,i)=>({time,value:returnsA[i]}))},
 {symbol:"B",assetClass:"bond",observations:times.slice(10,80).map((time,i)=>({time,value:returnsB[i+10]}))}
],30);
assert.equal(multi.commonObservationCount,70);
assert.equal(multi.correlationMatrix.length,2);
assert.throws(()=>analyzeSynchronousMultiAsset([
 {symbol:"A",assetClass:"equity",observations:[{time:iso(0),value:.01}]},
 {symbol:"B",assetClass:"bond",observations:[{time:iso(1),value:.01}]}
],10),/Insufficient exact timestamp overlap/);

const integrated=runIntegratedResearch({
 asOf:iso(300),pointInTimeRows:pit,timestamps:times,alphaObservations:alpha,
 portfolioAssets:[{symbol:"A",weight:.6,timestamps:times.slice(0,80),returns:returnsA},{symbol:"B",weight:.4,timestamps:times.slice(0,80),returns:returnsB}],
 periodsPerYear:252,regimeReturns:times.slice(0,90).map((time,i)=>({time,return:returnsA[i]})),
 modelPredictions:Array.from({length:100},(_,i)=>({probability:i/100,label:(i>=50?1:0) as 0|1})),
 multiAssetSeries:[
  {symbol:"A",assetClass:"equity",observations:times.slice(0,80).map((time,i)=>({time,value:returnsA[i]}))},
  {symbol:"B",assetClass:"bond",observations:times.slice(0,80).map((time,i)=>({time,value:returnsB[i]}))}
 ]
});
assert.equal(integrated.status,"COMPLETED_DIAGNOSTICS_NOT_INVESTMENT_ADVICE");
assert.equal(integrated.qualityGates.pointInTime,true);
assert.equal(integrated.qualityGates.alphaSample,true);
assert.ok(integrated.components.folds.folds.length>0);
assert.throws(()=>runIntegratedResearch({...({
 asOf:iso(1),pointInTimeRows:[{...pit[0],availableAt:iso(2)}],timestamps:times,alphaObservations:alpha,
 portfolioAssets:[{symbol:"A",weight:.6,timestamps:times.slice(0,80),returns:returnsA},{symbol:"B",weight:.4,timestamps:times.slice(0,80),returns:returnsB}],
 periodsPerYear:252,regimeReturns:times.slice(0,90).map((time,i)=>({time,return:returnsA[i]})),
 modelPredictions:Array.from({length:100},(_,i)=>({probability:i/100,label:(i>=50?1:0) as 0|1})),
 multiAssetSeries:[
  {symbol:"A",assetClass:"equity",observations:times.slice(0,80).map((time,i)=>({time,value:returnsA[i]}))},
  {symbol:"B",assetClass:"bond",observations:times.slice(0,80).map((time,i)=>({time,value:returnsB[i]}))}
 ]})}),/blocked by point-in-time data quality gates/);

console.log("✓ Eight-pillar research platform: PIT lineage, purged walk-forward, alpha, portfolio decomposition, regimes, calibration, multi-asset alignment and orchestration passed.");
