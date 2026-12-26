import assert from "node:assert/strict";
import {
  analyzeFactorStructure, runBlockRobustness, optimizeRiskParity, optimizeLongOnlyPortfolio,
  calculateAdvancedRisk, calculatePortfolioStress, calculateFeatureDrift,
  calculateCrossAssetDependence, validateModelManifest, validateMonitoringSnapshot,
} from "../server/quant/quantitativeExpansion.ts";

const close = (actual:number, expected:number, tolerance=1e-8) => {
  assert.ok(Number.isFinite(actual), `expected finite value, received ${actual}`);
  assert.ok(Math.abs(actual-expected) <= tolerance*Math.max(1,Math.abs(expected)), `expected ${expected}, received ${actual}`);
};
const avg=(x:number[])=>x.reduce((s,v)=>s+v,0)/x.length;
const sampleVar=(x:number[])=>{const m=avg(x);return x.reduce((s,v)=>s+(v-m)**2,0)/(x.length-1);};
const quantileRef=(values:number[],p:number)=>{const x=[...values].sort((a,b)=>a-b),at=(x.length-1)*p,lo=Math.floor(at),hi=Math.ceil(at);return x[lo]+(x[hi]-x[lo])*(at-lo);};
const covarianceRef=(x:number[],y:number[])=>{const mx=avg(x),my=avg(y);return x.reduce((s,v,i)=>s+(v-mx)*(y[i]-my),0)/(x.length-1);};
const lowerTailRef=(values:number[],p:number)=>{const x=[...values].sort((a,b)=>a-b),mass=p*x.length,whole=Math.floor(mass),fraction=mass-whole;let total=0;for(let i=0;i<whole;i++)total+=x[i];if(fraction>1e-12)total+=fraction*x[whole];return total/mass;};
function solveRef(matrix:number[][],rhs:number[]){
 const a=matrix.map((row,i)=>[...row,rhs[i]]),n=rhs.length;
 for(let k=0;k<n;k++){let pivot=k;for(let i=k+1;i<n;i++)if(Math.abs(a[i][k])>Math.abs(a[pivot][k]))pivot=i;assert.ok(Math.abs(a[pivot][k])>1e-14);[a[k],a[pivot]]=[a[pivot],a[k]];const d=a[k][k];for(let j=k;j<=n;j++)a[k][j]/=d;for(let i=0;i<n;i++)if(i!==k){const z=a[i][k];for(let j=k;j<=n;j++)a[i][j]-=z*a[k][j];}}
 return a.map(row=>row[n]);
}

// 1) FACTOR INDEPENDENCE — independent fold-by-fold ridge reference.
// The reference implementation is separately written here: training-only
// standardization, explicit normal equations, and independently accumulated SSE.
{
 const n=200,times=Array.from({length:n},(_,i)=>new Date(Date.UTC(2024,0,1+i)).toISOString());
 const x1=Array.from({length:n},(_,i)=>Math.sin(i*.137)*.012+Math.cos(i*.031)*.004);
 const x2=Array.from({length:n},(_,i)=>Math.cos(i*.083)*17+Math.sin(i*.019)*5);
 const y=x1.map((v,i)=>.0004+0.62*v-0.00019*x2[i]+Math.sin(i*.43)*.0011);
 const rows=times.map((time,i)=>({time,featureAvailableAt:time,labelAvailableAt:new Date(Date.parse(time)+20*86400000).toISOString(),target:y[i],factors:{micro:x1[i],macro:x2[i]}}));
 const actual=analyzeFactorStructure(rows,["micro","macro"],{trainFraction:.6,ridge:.001});
 let baseSse=0,fullSse=0;const foldReference:number[]=[];
 for(let fold=0;fold<5;fold++){
  const trainEnd=120+fold*16,testEnd=fold===4?200:trainEnd+16;
  const testStart=Date.parse(times[trainEnd]),train=Array.from({length:trainEnd},(_,i)=>i).filter(i=>Date.parse(rows[i].labelAvailableAt)<testStart),test=Array.from({length:testEnd-trainEnd},(_,i)=>trainEnd+i);
  const ym=avg(train.map(i=>y[i]));
  const xm=[avg(train.map(i=>x1[i])),avg(train.map(i=>x2[i]))];
  const sd=[Math.sqrt(sampleVar(train.map(i=>x1[i]))),Math.sqrt(sampleVar(train.map(i=>x2[i])))];
  const z=train.map(i=>[(x1[i]-xm[0])/sd[0],(x2[i]-xm[1])/sd[1]]);
  const g=[[0,0],[0,0]],c=[0,0];
  for(let i=0;i<train.length;i++)for(let a=0;a<2;a++){c[a]+=z[i][a]*(y[train[i]]-ym)/(train.length-1);for(let b=0;b<2;b++)g[a][b]+=z[i][a]*z[i][b]/(train.length-1);}
  g[0][0]+=.001;g[1][1]+=.001;
  const beta=solveRef(g,c);
  let b=0,f=0;
  for(const i of test){const e0=y[i]-ym,e1=y[i]-(ym+beta[0]*(x1[i]-xm[0])/sd[0]+beta[1]*(x2[i]-xm[1])/sd[1]);b+=e0*e0;f+=e1*e1;}
  baseSse+=b;fullSse+=f;foldReference.push(1-f/b);
  close(actual.folds[fold].baselineMSE,b/test.length);
  close(actual.folds[fold].fullModelMSE,f/test.length);
  close(actual.folds[fold].incrementalOosR2,1-f/b);
 }
 close(actual.incrementalOutOfSampleR2!,1-fullSse/baseSse);
 assert.equal(actual.foldCount,5);
 assert.equal(actual.testObservations,80);
  assert.equal(actual.folds[0].purgedTrainingObservations,20);
 assert.equal(actual.factorIncrementalOosR2.length,2);
 assert.throws(()=>analyzeFactorStructure(rows.slice(0,70),["micro","macro"]));
 assert.throws(()=>analyzeFactorStructure(rows,["micro","macro"],{trainFraction:.9}));
}

// 2) ROBUSTNESS — independent seeded block resampling and exact cost/risk-free arithmetic.
{
 const n=100,rows=Array.from({length:n},(_,i)=>({time:new Date(Date.UTC(2025,0,1+i)).toISOString(),value:Math.sin(i*.29)*.009+Math.cos(i*.071)*.002-.0001}));
 const turnover=Array.from({length:n},(_,i)=>i%7===0?1.5:.4),costBps=2,slippageBps=1,annualization=252,rf=.025,block=4,paths=240,seed=9876;
 const net=rows.map((r,i)=>r.value-turnover[i]*(costBps+slippageBps)/10000);
 const lcg=()=>{let state=seed>>>0;return()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};};
 const random=lcg(),logs:number[]=[],sharpes:number[]=[],dds:number[]=[];
 const drawdown=(values:number[])=>{let nav=1,peak=1,worst=0;for(const r of values){nav*=1+r;peak=Math.max(peak,nav);worst=Math.min(worst,nav/peak-1);}return -worst*100;};
 for(let p=0;p<paths;p++){const sample:number[]=[];while(sample.length<n){const start=Math.floor(random()*(n-block+1));for(let j=0;j<block&&sample.length<n;j++)sample.push(net[start+j]);}
  logs.push(sample.reduce((s,x)=>s+Math.log1p(x),0));const vol=Math.sqrt(sampleVar(sample));sharpes.push(vol?(avg(sample)-rf/annualization)/vol*Math.sqrt(annualization):0);dds.push(drawdown(sample));}
 const actual=runBlockRobustness(rows,{costBps,slippageBps,turnover,blockLength:block,replicates:paths,seed,annualization,annualRiskFreeRate:rf});
 logs.sort((a,b)=>a-b);sharpes.sort((a,b)=>a-b);dds.sort((a,b)=>a-b);
 const actualLog=net.reduce((s,x)=>s+Math.log1p(x),0);
 close(actual.netTotalReturnPct,Math.expm1(actualLog)*100);
 close(actual.bootstrapMedianTotalReturnPct,Math.expm1(quantileRef(logs,.5))*100);
 close(actual.bootstrap95PctInterval[0],Math.expm1(quantileRef(logs,.025))*100);
 close(actual.bootstrap95PctInterval[1],Math.expm1(quantileRef(logs,.975))*100);
 close(actual.bootstrapSharpeMedian,quantileRef(sharpes,.5));
 close(actual.bootstrapMaximumDrawdown95Pct,quantileRef(dds,.95));
 close(actual.realizedMaximumDrawdownPct,drawdown(net));
 close(actual.realizedAnnualizedSharpe!,(avg(net)-rf/annualization)/Math.sqrt(sampleVar(net))*Math.sqrt(annualization));
 assert.equal(actual.seed,seed);
 assert.throws(()=>runBlockRobustness(rows,{costBps,slippageBps,turnover:turnover.slice(1),blockLength:block,replicates:paths,seed,annualization}));
}

// 3) PORTFOLIO OPTIMIZATION — independently reconstruct covariance and component risk.
// Shrinkage=0 must retain raw sample covariance; shrinkage=1 must fully shrink to the diagonal target.
{
 const n=180,a=Array.from({length:n},(_,i)=>.0002+Math.sin(i*.17)*.012+Math.cos(i*.037)*.002);
 const b=Array.from({length:n},(_,i)=>-.0001+Math.sin(i*.17)*.004+Math.cos(i*.091)*.009);
 const c=Array.from({length:n},(_,i)=>.00005+Math.cos(i*.21)*.006+Math.sin(i*.047)*.003);
 const assets=[{symbol:"A",assetClass:"equity",returns:a},{symbol:"B",assetClass:"fixed_income",returns:b},{symbol:"C",assetClass:"commodity",returns:c}];
 const diagonal=optimizeRiskParity(assets,{periodsPerYear:252,maxWeight:.8,shrinkage:1,iterations:5000});
 const sd=[a,b,c].map(x=>Math.sqrt(sampleVar(x))),inv=sd.map(x=>1/x),expected=inv.map(x=>x/inv.reduce((s,v)=>s+v,0));
 for(let i=0;i<3;i++)close(diagonal.weights[i].weight,expected[i],2e-5);
 assert.ok(diagonal.converged);
 const raw=optimizeRiskParity(assets,{periodsPerYear:252,maxWeight:.8,shrinkage:0,iterations:8000});
 const cols=[a,b,c],means=cols.map(avg),cov=cols.map((x,i)=>cols.map((y,j)=>x.reduce((s,v,k)=>s+(v-means[i])*(y[k]-means[j]),0)/(n-1)));
 const w=raw.weights.map(x=>x.weight),marginal=cov.map((row,i)=>row.reduce((s,v,j)=>s+v*w[j],0)),portVar=w.reduce((s,x,i)=>s+x*marginal[i],0);
 for(let i=0;i<3;i++)close(raw.weights[i].riskContributionPct,w[i]*marginal[i]/portVar*100,1e-7);
 close(w.reduce((s,x)=>s+x,0),1);
 assert.ok(raw.maxAbsoluteRiskShareError>=0);
 assert.equal(raw.converged,raw.maxAbsoluteRiskShareError<1e-4);
 assert.throws(()=>optimizeRiskParity([{symbol:"A",assetClass:"equity",returns:a},{symbol:"ZERO",assetClass:"cash",returns:Array(n).fill(0)}],{periodsPerYear:252,maxWeight:.8,shrinkage:.2}));
}

// Mean-variance optimizer: independently reconstruct its shrunk expected-return
// vector, covariance objective, simplex feasibility and component-risk arithmetic.
{
 const n=180,a=Array.from({length:n},(_,i)=>.0003+Math.sin(i*.19)*.01+Math.cos(i*.037)*.002);
 const b=Array.from({length:n},(_,i)=>.0001+Math.sin(i*.19)*.004+Math.cos(i*.091)*.008);
 const c=Array.from({length:n},(_,i)=>-.0001+Math.cos(i*.21)*.006+Math.sin(i*.047)*.003);
 const assets=[{symbol:"A",assetClass:"equity",returns:a,weightCap:.65},{symbol:"B",assetClass:"fixed_income",returns:b,weightCap:.65},{symbol:"C",assetClass:"commodity",returns:c,weightCap:.65}];
 const riskAversion=15,covarianceShrinkage=.2,expectedReturnShrinkage=.3,periods=252;
 const result=optimizeLongOnlyPortfolio(assets,{periodsPerYear:periods,maxWeight:.65,riskAversion,covarianceShrinkage,expectedReturnShrinkage,iterations:10000,tolerance:1e-8});
 const columns=[a,b,c],rawMeans=columns.map(avg),grand=avg(rawMeans),mu=rawMeans.map(x=>(1-expectedReturnShrinkage)*x+expectedReturnShrinkage*grand);
 const rawCov=columns.map((x,i)=>columns.map((y,j)=>covarianceRef(x,y)));
 const cov=rawCov.map((row,i)=>row.map((v,j)=>(1-covarianceShrinkage)*v+(i===j?covarianceShrinkage*rawCov[i][i]:0)));
 const w=result.weights.map(x=>x.weight),expectedObjective=w.reduce((sum,value,i)=>sum+value*mu[i],0)-.5*riskAversion*w.reduce((sum,value,i)=>sum+value*cov[i].reduce((q,v,j)=>q+v*w[j],0),0);
 close(w.reduce((sum,value)=>sum+value,0),1);
 assert.ok(w.every(x=>x>=0&&x<=.65+1e-8));
 close(result.objectiveValue,expectedObjective,1e-7);
 close(result.expectedReturnPct,mu.reduce((sum,value,i)=>sum+w[i]*value,0)*periods*100);
 const estimatedVariance=w.reduce((sum,value,i)=>sum+value*cov[i].reduce((q,v,j)=>q+v*w[j],0),0);
 close(result.annualizedVolatilityPct,Math.sqrt(estimatedVariance)*Math.sqrt(periods)*100);
 const equalVariance=[1/3,1/3,1/3].reduce((sum,value,i)=>sum+value*cov[i].reduce((q,v,j)=>q+v/3,0),0);
 close(result.equalWeightAnnualizedVolatilityPct,Math.sqrt(equalVariance)*Math.sqrt(periods)*100);
 close(result.riskContributions.reduce((sum,x)=>sum+x.componentRiskPct,0),100,1e-6);
 assert.ok(result.converged);
}

// 4) RISK — independent VaR, fractional expected shortfall, downside deviation and drawdown.
{
 const r=Array.from({length:101},(_,i)=>Math.sin(i*.37)*.012+Math.cos(i*.091)*.003+(i%17===0?-.025:0));
 const confidence=.95,periods=252,sorted=[...r].sort((x,y)=>x-y),varReturn=quantileRef(r,1-confidence),esReturn=lowerTailRef(r,1-confidence);
 const metrics=calculateAdvancedRisk(r,periods,confidence);
 close(metrics.historicalVaRPct,-varReturn*100);
 close(metrics.historicalExpectedShortfallPct,-esReturn*100);
 const downside=Math.sqrt(r.reduce((s,x)=>s+Math.min(x,0)**2,0)/r.length);
 close(metrics.downsideDeviationPct,downside*Math.sqrt(periods)*100);
 let nav=1,peak=1,worst=0;for(const x of r){nav*=1+x;peak=Math.max(peak,nav);worst=Math.min(worst,nav/peak-1);}
 close(metrics.maximumDrawdownPct,-worst*100);
 const geometric=Math.expm1(r.reduce((s,x)=>s+Math.log1p(x),0)/r.length*periods)*100;
 close(metrics.geometricAnnualizedReturnPct!,geometric);
 assert.ok(metrics.historicalExpectedShortfallPct>=metrics.historicalVaRPct);
 assert.equal(metrics.empiricalTailEquivalentObservations,5.05);
}

// Additional portfolio stress reference: weighted portfolio path, covariance
// component contributions, scenario arithmetic, and exact fractional ES.
{
 const n=101,a=Array.from({length:n},(_,i)=>Math.sin(i*.23)*.011+(i%19===0?-.018:0));
 const b=Array.from({length:n},(_,i)=>Math.cos(i*.17)*.006+Math.sin(i*.04)*.002);
 const w=[.65,.35],portfolio=a.map((x,i)=>w[0]*x+w[1]*b[i]);
 const stress=calculatePortfolioStress([
  {symbol:"EQ",weight:w[0],returns:a},{symbol:"FI",weight:w[1],returns:b},
 ],[{name:"risk-off",shocks:{EQ:-.2,FI:-.07}}],252);
 close(stress.scenarios[0].portfolioReturnPct,(w[0]*-.2+w[1]*-.07)*100);
 close(stress.historical95ExpectedShortfallPct,-lowerTailRef(portfolio,.05)*100);
 const va=covarianceRef(a,a),vb=covarianceRef(b,b),cab=covarianceRef(a,b);
 const portVariance=w[0]*w[0]*va+w[1]*w[1]*vb+2*w[0]*w[1]*cab;
 const componentA=w[0]*(w[0]*va+w[1]*cab)/portVariance*100;
 close(stress.componentRisk[0].componentRiskPct,componentA);
 assert.deepEqual(stress.scenarios[0].unknownShockSymbols,[]);
 assert.deepEqual(stress.scenarios[0].unmappedSymbols,[]);
}

// 5) MODEL GOVERNANCE — manifest lineage and monitoring rules are pure and independently testable.
{
 const manifest={modelId:"alpha-v1",version:"1.0.0",featureSchema:"features-v3",targetDefinition:"next-20d-excess-return",trainingStart:"2024-01-01T00:00:00.000Z",trainingEnd:"2024-01-31T00:00:00.000Z",createdAt:"2024-07-01T00:00:00.000Z",dataFingerprint:"sha256:"+"a".repeat(64),codeRevision:"abcdef1234567890",metrics:{auc:.61,brier:.19,calibrationError:.035},foldMetrics:[{evaluationWindowStart:"2024-02-01T00:00:00.000Z",evaluationWindowEnd:"2024-02-29T00:00:00.000Z",sampleCount:100,auc:.58,brier:.2,calibrationError:.04},{evaluationWindowStart:"2024-03-01T00:00:00.000Z",evaluationWindowEnd:"2024-03-31T00:00:00.000Z",sampleCount:100,auc:.59,brier:.198,calibrationError:.039},{evaluationWindowStart:"2024-04-01T00:00:00.000Z",evaluationWindowEnd:"2024-04-30T00:00:00.000Z",sampleCount:100,auc:.60,brier:.196,calibrationError:.038},{evaluationWindowStart:"2024-05-01T00:00:00.000Z",evaluationWindowEnd:"2024-05-31T00:00:00.000Z",sampleCount:100,auc:.61,brier:.194,calibrationError:.037},{evaluationWindowStart:"2024-06-01T00:00:00.000Z",evaluationWindowEnd:"2024-06-30T00:00:00.000Z",sampleCount:100,auc:.62,brier:.192,calibrationError:.036}],validationFolds:5};
 assert.equal(validateModelManifest(manifest,Date.parse("2025-01-01T00:00:00.000Z")).eligible,true);
 assert.equal(validateModelManifest({...manifest,dataFingerprint:"not-a-real-hash"},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
 assert.equal(validateModelManifest({...manifest,metrics:{auc:.5}},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
 assert.equal(validateModelManifest({...manifest,validationFolds:2},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
 const overlapping=[...manifest.foldMetrics];overlapping[1]={...overlapping[1],evaluationWindowStart:"2024-02-15T00:00:00.000Z"};
 assert.equal(validateModelManifest({...manifest,foldMetrics:overlapping},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
 const postCreation=[...manifest.foldMetrics];postCreation[4]={...postCreation[4],evaluationWindowEnd:"2024-07-02T00:00:00.000Z"};
 assert.equal(validateModelManifest({...manifest,foldMetrics:postCreation},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
 const noSamples=[...manifest.foldMetrics];noSamples[0]={...noSamples[0],sampleCount:0};
 assert.equal(validateModelManifest({...manifest,foldMetrics:noSamples},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
 const model={targetDefinition:manifest.targetDefinition,trainingEnd:manifest.trainingEnd,createdAt:manifest.createdAt};
 const snapshot={labelDefinition:manifest.targetDefinition,evaluationWindowStart:"2024-09-01T00:00:00.000Z",evaluationWindowEnd:"2024-10-01T00:00:00.000Z",sampleCount:500,auc:.59,sourceFingerprint:"sha256:"+"b".repeat(64)};
 assert.equal(validateMonitoringSnapshot(model,snapshot,Date.parse("2025-01-01T00:00:00.000Z")).eligible,true);
 assert.equal(validateMonitoringSnapshot(model,{...snapshot,labelDefinition:"wrong"},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
 assert.equal(validateMonitoringSnapshot(model,{...snapshot,evaluationWindowStart:"2024-07-01T00:00:00.000Z"},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
 assert.equal(validateMonitoringSnapshot(model,{...snapshot,evaluationWindowEnd:"2025-02-01T00:00:00.000Z"},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
 assert.equal(validateMonitoringSnapshot(model,{...snapshot,auc:undefined},Date.parse("2025-01-01T00:00:00.000Z")).eligible,false);
}

// 6) MULTI-ASSET — timestamp normalization, exact intersection, covariance,
// correlations, and rolling windows checked against independent formulas.
{
 const n=200,allTimes=Array.from({length:n},(_,i)=>new Date(Date.UTC(2024,0,1+i)).toISOString());
 const x=Array.from({length:n},(_,i)=>Math.sin(i*.13)*.009+Math.cos(i*.027)*.002);
 const y=Array.from({length:n},(_,i)=>x[i]*.45+Math.cos(i*.071)*.006);
 const rowsA=allTimes.map((time,i)=>({time,value:x[i]}));
 const rowsB=allTimes.filter((_,i)=>i%10!==0).map(time=>({time:time.replace("Z","+00:00"),value:y[allTimes.indexOf(time)]}));
 const result=calculateCrossAssetDependence([
  {symbol:"EQ",assetClass:"equity",baseCurrency:"USD",returns:rowsA},
  {symbol:"FI",assetClass:"fixed_income",baseCurrency:"USD",returns:rowsB},
 ],252);
 const common=allTimes.filter((_,i)=>i%10!==0),cx=common.map(t=>x[allTimes.indexOf(t)]),cy=common.map(t=>y[allTimes.indexOf(t)]);
 const covariance=covarianceRef(cx,cy),corr=covariance/Math.sqrt(sampleVar(cx)*sampleVar(cy));
 close(result.covarianceAnnualized[0][1],covariance*252);
 close(result.correlationMatrix[0][1]!,corr);
 assert.equal(result.commonObservations,180);
 assert.equal(result.rollingCorrelations.short[0].observations,60);
 assert.equal(result.rollingCorrelations.long[0].observations,126);
 const x60=cx.slice(-60),y60=cy.slice(-60),corr60=covarianceRef(x60,y60)/Math.sqrt(sampleVar(x60)*sampleVar(y60));
 close(result.rollingCorrelations.short[0].rollingCorrelation!,corr60);
 const zero=allTimes.map(time=>({time,value:0}));
 const undefinedCorr=calculateCrossAssetDependence([
  {symbol:"EQ",assetClass:"equity",baseCurrency:"USD",returns:rowsA},
  {symbol:"CASH",assetClass:"fixed_income",baseCurrency:"USD",returns:zero},
 ],252);
 assert.equal(undefinedCorr.correlationMatrix[0][1],null);
 assert.equal(undefinedCorr.diversificationDiagnostics.undefinedCorrelationPairCount,1);
 assert.throws(()=>calculateCrossAssetDependence([
  {symbol:"EQ",assetClass:"equity",baseCurrency:"USD",returns:rowsA},
  {symbol:"CRYPTO",assetClass:"crypto",baseCurrency:"EUR",returns:rowsB},
 ],252));
}

// Feature drift: independent PSI and KS checks, including a degenerate reference.
{
 const reference=Array.from({length:200},(_,i)=>i/10),current=Array.from({length:120},(_,i)=>i/10+30);
 const drift=calculateFeatureDrift(reference,current,10);
 const p=drift.referenceShares,q=drift.currentShares;
 const psi=p.reduce((s,v,i)=>s+(q[i]-v)*Math.log(q[i]/v),0);
 close(drift.populationStabilityIndex,psi);
 const support=[...new Set([...reference,...current])].sort((a,b)=>a-b);
 const ks=Math.max(...support.map(value=>Math.abs(reference.filter(x=>x<=value).length/reference.length-current.filter(x=>x<=value).length/current.length)));
 close(drift.kolmogorovSmirnovStatistic,ks);
 assert.ok(drift.kolmogorovSmirnovStatistic>0.9);
 const constant=calculateFeatureDrift(Array(120).fill(0),Array(60).fill(1),10);
 assert.equal(constant.effectiveBins,2);
 assert.ok(constant.populationStabilityIndex>0.1);
}

console.log("✓ Independent reference validation passed across all six quantitative capabilities plus feature drift.");
