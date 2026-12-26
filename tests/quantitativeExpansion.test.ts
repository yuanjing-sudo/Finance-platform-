import assert from "node:assert/strict";
import {runRobustnessGrid,optimizeLongOnlyPortfolio,calculateAdvancedRisk,validateModelManifest,analyzeMultiAssetUniverse,analyzeFactorIndependence,analyzeFactorStructure,runBlockRobustness,optimizeRiskParity,calculatePortfolioStress,calculateFeatureDrift,calculateCrossAssetDependence} from "../server/quant/quantitativeExpansion.ts";
const rows=Array.from({length:120},(_,i)=>({time:new Date(Date.UTC(2024,0,1+i)).toISOString(),value:Math.sin(i*.2)*.01+.0005}));
const robust=runRobustnessGrid(rows,{costBps:[2,5],slippageBps:[1],windows:[60,120]});
assert.equal(robust.combinations,4);
const a=rows.map(x=>x.value),b=rows.map((x,i)=>x.value*.5+Math.cos(i*.17)*.004);
const opt=optimizeLongOnlyPortfolio([{symbol:"EQ",assetClass:"equity",returns:a},{symbol:"FI",assetClass:"fixed_income",returns:b}],{periodsPerYear:252,maxWeight:.8});
assert.ok(Math.abs(opt.weights.reduce((s,x)=>s+x.weight,0)-1)<1e-8);
assert.ok(opt.weights.every(x=>x.weight>=0&&x.weight<=.8+1e-8));
assert.ok(opt.optimizerDiagnostics.weightSumError<1e-8);
assert.ok(opt.optimizerDiagnostics.covarianceMinEigenvalue>=-1e-8);
const risk=calculateAdvancedRisk(a,252);assert.ok(risk.historicalExpectedShortfallPct>=risk.historicalVaRPct);
const manifest=validateModelManifest({modelId:"rf",version:"1",featureSchema:"v1",targetDefinition:"t1",trainingStart:"2024-01-01T00:00:00Z",trainingEnd:"2024-06-30T00:00:00Z",createdAt:"2024-07-01T00:00:00Z",dataFingerprint:"sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",codeRevision:"abcdef1",metrics:{auc:.61,brier:.2,calibrationError:.04},foldMetrics:[{windowStart:"2024-01-01T00:00:00.000Z",windowEnd:"2024-02-28T00:00:00.000Z",auc:.6,brier:.21,calibrationError:.04},{windowStart:"2024-03-01T00:00:00.000Z",windowEnd:"2024-04-30T00:00:00.000Z",auc:.6,brier:.21,calibrationError:.04},{windowStart:"2024-05-01T00:00:00.000Z",windowEnd:"2024-06-30T00:00:00.000Z",auc:.6,brier:.21,calibrationError:.04}],validationFolds:3});
assert.equal(manifest.eligible,true);
const multi=analyzeMultiAssetUniverse([{symbol:"EQ",assetClass:"equity",baseCurrency:"USD",returns:rows},{symbol:"FI",assetClass:"fixed_income",baseCurrency:"USD",returns:rows}],252);
assert.equal(multi.commonObservations,120);
const factors=analyzeFactorIndependence(rows.map((r,i)=>({time:r.time,factors:{market:r.value,quality:r.value*.8+Math.cos(i)*.01}})),["market","quality"]);
assert.equal(factors.pairs.length,1);
assert.throws(()=>analyzeMultiAssetUniverse([{symbol:"A",assetClass:"equity",baseCurrency:"USD",returns:rows},{symbol:"B",assetClass:"crypto",baseCurrency:"EUR",returns:rows}],252));
console.log("✓ Quantitative expansion tests passed.");

const structured=rows.map((r,i)=>({time:r.time,target:r.value*.7+Math.cos(i*.13)*.001,factors:{market:r.value,quality:r.value*.3+Math.sin(i*.11)*.002,lowVol:Math.cos(i*.07)}}));
const fs=analyzeFactorStructure(structured,["market","quality","lowVol"],{trainFraction:.7,ridge:.001});
assert.equal(fs.testObservations,36);assert.ok(fs.vif.every(x=>x.vif>=1));
const block=runBlockRobustness(rows,{costBps:3,slippageBps:2,blockLength:5,replicates:300,seed:42,annualization:252});
assert.equal(block.replicates,300);assert.equal(block.bootstrap95PctInterval.length,2);
const rp=optimizeRiskParity([{symbol:"EQ",assetClass:"equity",returns:a},{symbol:"FI",assetClass:"fixed_income",returns:b}],{periodsPerYear:252,maxWeight:.8,shrinkage:.25,iterations:500});
assert.ok(Math.abs(rp.weights.reduce((s,x)=>s+x.weight,0)-1)<1e-7);
assert.ok(rp.weights.every(x=>x.weight>=0&&x.weight<=.8+1e-7));
assert.ok(rp.optimizerDiagnostics.weightSumError<1e-7);
assert.ok(Number.isFinite(rp.optimizerDiagnostics.convergenceResidualPct));
const stress=calculatePortfolioStress([{symbol:"EQ",weight:.6,returns:a},{symbol:"FI",weight:.4,returns:b}],[{name:"rates-shock",shocks:{EQ:-.1,FI:-.03}}],252);
assert.ok(Math.abs(stress.scenarios[0].portfolioReturnPct-(-7.2))<1e-8);
assert.ok(stress.covarianceDiagnostics.minEigenvalue>=-1e-8);
const drift=calculateFeatureDrift(Array.from({length:200},(_,i)=>i),Array.from({length:100},(_,i)=>i+100),10);
assert.ok(drift.populationStabilityIndex>=0);
const dep=calculateCrossAssetDependence([{symbol:"EQ",assetClass:"equity",baseCurrency:"USD",returns:rows},{symbol:"FI",assetClass:"fixed_income",baseCurrency:"USD",returns:rows}],252);
assert.equal(dep.correlationMatrix.length,2);
const offsetRows=rows.map(r=>({...r,time:new Date(Date.parse(r.time)+3600000).toISOString().replace("Z","+01:00")}));
const offsetMulti=analyzeMultiAssetUniverse([
 {symbol:"UTC",assetClass:"equity",baseCurrency:"USD",returns:rows},
 {symbol:"OFFSET",assetClass:"equity",baseCurrency:"USD",returns:offsetRows}
],252);
assert.equal(offsetMulti.commonObservations,120);

console.log("✓ Quantitative expansion tests passed.");
