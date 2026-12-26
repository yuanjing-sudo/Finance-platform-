/**
 * Quantitative research expansion: robustness, constrained portfolio construction,
 * tail-risk diagnostics, model governance contracts and multi-asset normalization.
 * All functions are deterministic and fail closed on incomplete/invalid inputs.
 */
export type ReturnRow = { time: string; value: number };
const finite = (x: number) => Number.isFinite(x);
const mean = (x: number[]) => x.reduce((s,v)=>s+v,0)/x.length;
const variance = (x:number[]) => { const m=mean(x); return x.length>1?x.reduce((s,v)=>s+(v-m)**2,0)/(x.length-1):0; };
const quantile = (x:number[],p:number) => { const a=[...x].sort((u,v)=>u-v),i=(a.length-1)*p,l=Math.floor(i),h=Math.ceil(i);return a[l]+(a[h]-a[l])*(i-l); };
/** Exact empirical lower-tail mean with fractional boundary weighting. */
function lowerTailMean(values:number[], tailProbability:number){
 if(!values.length||!finite(tailProbability)||tailProbability<=0||tailProbability>1)throw new Error("Invalid empirical tail request.");
 const sorted=[...values].sort((a,b)=>a-b),mass=tailProbability*sorted.length,whole=Math.floor(mass),fraction=mass-whole;
 let total=0;for(let i=0;i<whole;i++)total+=sorted[i];
 if(fraction>1e-12&&whole<sorted.length)total+=fraction*sorted[whole];
 return total/mass;
}
function validateSeries(rows:ReturnRow[],min=30){if(!Array.isArray(rows)||rows.length<min)throw new Error(`At least ${min} observations are required.`);let prior=-Infinity;for(const r of rows){const t=Date.parse(r.time);if(!finite(t)||!finite(r.value)||r.value<=-1||t<=prior)throw new Error("Returns must be finite, greater than -100%, unique and strictly chronological.");prior=t;}}

export interface RobustnessConfig { costBps:number[]; slippageBps:number[]; windows:number[]; regimes?:Record<string,string>; }
export function runRobustnessGrid(rows:ReturnRow[],config:RobustnessConfig){
 validateSeries(rows,60);
 const costs=config.costBps,slips=config.slippageBps,windows=config.windows;
 if(!costs.length||!slips.length||!windows.length||costs.length*slips.length*windows.length>100||[...costs,...slips].some(x=>!finite(x)||x<0||x>500)||windows.some(x=>!Number.isInteger(x)||x<20||x>rows.length))throw new Error("Invalid robustness grid or excessive combinations.");
 const cells:any[]=[];
 for(const w of windows)for(const c of costs)for(const s of slips){
   const sample=rows.slice(-w).map(r=>r.value-(2*(c+s)/10000));
   const avg=mean(sample),vol=Math.sqrt(variance(sample)),growth=sample.reduce((a,r)=>a*(1+r),1)-1;
   cells.push({window:w,costBpsPerSide:c,slippageBpsPerSide:s,observations:w,totalReturnPct:growth*100,meanReturnPct:avg*100,volatilityPct:vol*100,positiveRatePct:sample.filter(x=>x>0).length/w*100});
 }
 const profitable=cells.filter(x=>x.totalReturnPct>0).length;
 const regimes=config.regimes?[...new Set(Object.values(config.regimes))].map(tag=>{const x=rows.filter(r=>config.regimes?.[r.time]===tag).map(r=>r.value);return{name:tag,observations:x.length,meanReturnPct:x.length?mean(x)*100:null};}):[];
 return {combinations:cells.length,profitableCombinations:profitable,profitableSharePct:profitable/cells.length*100,cells,regimeDiagnostics:regimes,warnings:["This grid tests supplied return streams; it does not independently regenerate signals or re-run parameter selection.","No probability of future profitability is implied. Include benchmark, cash, delisted assets and realistic turnover before interpreting results."]};
}

export interface OptimizerAsset { symbol:string; assetClass:string; weightCap?:number; returns:number[]; }
export function optimizeLongOnlyPortfolio(assets:OptimizerAsset[],opts:{periodsPerYear:number;maxWeight:number;riskAversion?:number;covarianceShrinkage?:number;expectedReturnShrinkage?:number;annualRiskFreeRate?:number;iterations?:number;tolerance?:number}){
 if(assets.length<2||assets.length>40||new Set(assets.map(a=>a.symbol.trim().toUpperCase())).size!==assets.length||assets.some(a=>!a.symbol.trim()))throw new Error("Provide 2–40 uniquely named assets.");
 const n=assets[0].returns.length;
 if(n<60||assets.some(a=>a.returns.length!==n||a.returns.some(x=>!finite(x)||x<=-1)))throw new Error("Aligned finite return histories with at least 60 observations are required.");
 const riskAversion=opts.riskAversion??25,covarianceShrinkage=opts.covarianceShrinkage??.15,expectedReturnShrinkage=opts.expectedReturnShrinkage??.25,riskFree=opts.annualRiskFreeRate??0,iterations=opts.iterations??5000,tolerance=opts.tolerance??1e-9;
 if(!Number.isInteger(opts.periodsPerYear)||opts.periodsPerYear<1||opts.periodsPerYear>366||!finite(opts.maxWeight)||opts.maxWeight<=0||opts.maxWeight>1||assets.length*opts.maxWeight<1||!finite(riskAversion)||riskAversion<=0||riskAversion>1e6||!finite(covarianceShrinkage)||covarianceShrinkage<0||covarianceShrinkage>1||!finite(expectedReturnShrinkage)||expectedReturnShrinkage<0||expectedReturnShrinkage>1||!finite(riskFree)||riskFree<=-1||riskFree>1||!Number.isInteger(iterations)||iterations<100||iterations>20000||!finite(tolerance)||tolerance<=0||tolerance>.01)throw new Error("Invalid mean-variance optimization configuration.");
 const caps=assets.map(a=>Math.min(opts.maxWeight,a.weightCap??1));if(caps.some(x=>!finite(x)||x<=0||x>1)||caps.reduce((sum,x)=>sum+x,0)<1-1e-10)throw new Error("Weight caps cannot accommodate a fully invested portfolio.");
 const columns=assets.map(a=>a.returns),raw=covarianceMatrix(columns),diag=raw.map((row,i)=>row[i]);
 const cov=raw.map((row,i)=>row.map((value,j)=>(1-covarianceShrinkage)*value+(i===j?covarianceShrinkage*diag[i]:0)));
 const rawMeans=columns.map(mean),grandMean=mean(rawMeans),mu=rawMeans.map(x=>(1-expectedReturnShrinkage)*x+expectedReturnShrinkage*grandMean);
 // Exact Euclidean projection onto the capped simplex {w: sum(w)=1, 0<=w_i<=cap_i}.
 const project=(values:number[])=>{let lo=Math.min(...values.map((v,i)=>v-caps[i])),hi=Math.max(...values);for(let k=0;k<100;k++){const tau=(lo+hi)/2,sum=values.reduce((total,v,i)=>total+Math.max(0,Math.min(caps[i],v-tau)),0);if(sum>1)lo=tau;else hi=tau;}const out=values.map((v,i)=>Math.max(0,Math.min(caps[i],v-(lo+hi)/2)));const total=out.reduce((a,b)=>a+b,0);if(!finite(total)||Math.abs(total-1)>1e-7)throw new Error("Capped-simplex projection failed to satisfy the fully-invested constraint.");return out;};
 const rowBound=Math.max(...cov.map(row=>row.reduce((sum,value)=>sum+Math.abs(value),0))),lipschitz=riskAversion*rowBound,initialStep=lipschitz>1e-14?1/lipschitz:1;
 const objective=(w:number[])=>w.reduce((sum,value,i)=>sum+value*mu[i],0)-.5*riskAversion*w.reduce((sum,value,i)=>sum+value*cov[i].reduce((q,v,j)=>q+v*w[j],0),0);
 let w=project(assets.map(()=>1/assets.length)),value=objective(w),converged=false,iterationsUsed=0,maxWeightChange=Infinity,acceptedStep=initialStep;
 for(let k=0;k<iterations;k++){
  const gradient=mu.map((m,i)=>m-riskAversion*cov[i].reduce((sum,v,j)=>sum+v*w[j],0));
  let step=acceptedStep,candidate:number[]=[],candidateValue=-Infinity,accepted=false;
  for(let trial=0;trial<40;trial++){candidate=project(w.map((v,i)=>v+step*gradient[i]));candidateValue=objective(candidate);if(candidateValue>=value-1e-14){accepted=true;break;}step*=.5;}
  if(!accepted)break;
  maxWeightChange=Math.max(...candidate.map((v,i)=>Math.abs(v-w[i])));
  const improvement=candidateValue-value;w=candidate;value=candidateValue;iterationsUsed=k+1;
  acceptedStep=Math.min(initialStep,step*1.25);
  if(maxWeightChange<tolerance&&Math.abs(improvement)<tolerance){converged=true;break;}
 }
 const portfolio=Array.from({length:n},(_,t)=>assets.reduce((sum,a,i)=>sum+w[i]*a.returns[t],0)),dailyVol=Math.sqrt(variance(portfolio)),expected=mu.reduce((sum,m,i)=>sum+w[i]*m,0)*opts.periodsPerYear,varianceP=w.reduce((sum,v,i)=>sum+v*cov[i].reduce((q,x,j)=>q+x*w[j],0),0),estimatedVol=Math.sqrt(Math.max(0,varianceP)),annVol=estimatedVol*Math.sqrt(opts.periodsPerYear),realizedAnnVol=dailyVol*Math.sqrt(opts.periodsPerYear);
 const riskContributions=assets.map((a,i)=>({symbol:a.symbol,componentVariance:varianceP?w[i]*cov[i].reduce((sum,v,j)=>sum+v*w[j],0)/varianceP:0,componentRiskPct:varianceP?100*w[i]*cov[i].reduce((sum,v,j)=>sum+v*w[j],0)/varianceP:0}));
 const equalWeights=assets.map(()=>1/assets.length),equalVariance=equalWeights.reduce((sum,v,i)=>sum+v*cov[i].reduce((q,x,j)=>q+x*equalWeights[j],0),0),equalVol=Math.sqrt(Math.max(0,equalVariance))*Math.sqrt(opts.periodsPerYear),equalReturns=Array.from({length:n},(_,t)=>assets.reduce((sum,a)=>sum+a.returns[t]/assets.length,0)),realizedEqualVol=Math.sqrt(variance(equalReturns))*Math.sqrt(opts.periodsPerYear);
 const hhi=w.reduce((sum,x)=>sum+x*x,0);
 return {weights:assets.map((a,i)=>({symbol:a.symbol,assetClass:a.assetClass,weight:w[i],expectedReturnPct:mu[i]*opts.periodsPerYear*100,contributionPct:w[i]*mu[i]*opts.periodsPerYear*100,cap:caps[i]})),riskContributions,expectedReturnPct:expected*100,annualizedVolatilityPct:annVol*100,realizedSampleAnnualizedVolatilityPct:realizedAnnVol*100,equalWeightAnnualizedVolatilityPct:equalVol*100,equalWeightRealizedSampleAnnualizedVolatilityPct:realizedEqualVol*100,sharpeAssumingRiskFree:annVol?(expected-riskFree)/annVol:null,realizedSampleSharpeAssumingRiskFree:realizedAnnVol?(avg(portfolio)*opts.periodsPerYear-riskFree)/realizedAnnVol:null,objectiveValue:value,converged,iterationsUsed,maxWeightChange,covarianceShrinkage,expectedReturnShrinkage,riskAversion,concentration:{herfindahlIndex:hhi,effectiveNumberOfPositions:1/hhi,largestWeight:Math.max(...w)},observations:n,objective:"Constrained long-only mean-variance utility with a capped-simplex projection and monotone backtracking; expected returns are shrunk toward the cross-sectional mean.",warnings:[...(converged?[]:["The projected-gradient solver did not satisfy both weight and objective convergence tolerances; treat the allocation as an unfinished numerical solution."]),"Expected returns are historical arithmetic means shrunk toward the cross-sectional mean and remain highly estimation-sensitive.","Covariance shrinkage is conventional: 0 retains sample covariance; 1 uses its diagonal target.","This optimizer is in-sample and does not forecast performance or establish a globally optimal forward-looking allocation.","No taxes, liquidity, turnover, transaction costs, market impact, FX hedging or investor-specific liabilities are modeled."]};
}

export function calculateAdvancedRisk(returns:number[],periodsPerYear:number,confidence=.975){
 if(returns.length<60||returns.length>10000||returns.some(x=>!finite(x)||x<=-1)||!Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366||!finite(confidence)||confidence<=.5||confidence>=1)throw new Error("Invalid risk series, annualization or confidence.");
 const sorted=[...returns].sort((a,b)=>a-b),tailProbability=1-confidence,q=quantile(returns,tailProbability),es=lowerTailMean(returns,tailProbability);
 let nav=1,peak=1,maxDd=0,underwater=0,maxUnderwater=0,sumSquaredDrawdown=0;
 for(const r of returns){nav*=1+r;peak=Math.max(peak,nav);const dd=nav/peak-1;maxDd=Math.min(maxDd,dd);if(dd< -1e-12){underwater++;maxUnderwater=Math.max(maxUnderwater,underwater);}else underwater=0;sumSquaredDrawdown+=dd*dd;}
 const m=mean(returns),vol=Math.sqrt(variance(returns)),downside=Math.sqrt(returns.reduce((s,x)=>s+Math.min(x,0)**2,0)/returns.length);
 const skew=vol?mean(returns.map(x=>((x-m)/vol)**3)):null,kurt=vol?mean(returns.map(x=>((x-m)/vol)**4))-3:null;
 const geometricLogGrowth=returns.reduce((s,x)=>s+Math.log1p(x),0)/returns.length*periodsPerYear;
 const geometricAnnualizedReturnPct=geometricLogGrowth<700?Math.expm1(geometricLogGrowth)*100:null;
 const worst=sorted.slice(0,Math.min(5,sorted.length));
 return {observations:returns.length,confidence,annualizedArithmeticReturnPct:m*periodsPerYear*100,geometricAnnualizedReturnPct,annualizedVolatilityPct:vol*Math.sqrt(periodsPerYear)*100,historicalVaRPct:-q*100,historicalExpectedShortfallPct:-es*100,empiricalTailProbabilityPct:tailProbability*100,empiricalTailEquivalentObservations:tailProbability*returns.length,maximumDrawdownPct:-maxDd*100,maximumUnderwaterPeriods:maxUnderwater,ulcerIndexPct:Math.sqrt(sumSquaredDrawdown/returns.length)*100,downsideDeviationPct:downside*Math.sqrt(periodsPerYear)*100,sortinoAssumingZeroRiskFree:downside?m/downside*Math.sqrt(periodsPerYear):null,skewness:skew,kurtosisExcess:kurt,worstObservationsPct:worst.map(x=>x*100),positiveObservationRatePct:returns.filter(x=>x>0).length/returns.length*100,observedBestReturnPct:Math.max(...returns)*100,observedWorstReturnPct:Math.min(...returns)*100,warnings:["Historical VaR and expected shortfall are empirical, not forecasts; fractional tail weighting is used when the requested tail contains a non-integer number of observations.","Drawdown and underwater duration require strictly chronological returns; the supplied array order is treated as time order.","Annualized arithmetic return is not compounded CAGR; geometric annualized return is also reported.","Sortino uses a zero periodic minimum acceptable return; choose an economically appropriate hurdle before interpreting it.","No liquidity, counterparty, funding, FX-basis, optionality, gap, intraday or valuation-staleness risk is inferred from a single return stream."]};
}

export interface ModelManifest { modelId:string; version:string; featureSchema:string; targetDefinition:string; trainingStart:string; trainingEnd:string; createdAt:string; dataFingerprint:string; codeRevision:string; metrics:{auc?:number;brier?:number;calibrationError?:number}; foldMetrics:Array<{evaluationWindowStart:string;evaluationWindowEnd:string;sampleCount:number;auc?:number;brier?:number;calibrationError?:number}>; validationFolds:number; }
export function validateModelManifest(m:ModelManifest,now=Date.now()){
 const errors:string[]=[];
 for(const k of ["modelId","version","featureSchema","targetDefinition","dataFingerprint","codeRevision"] as const)if(!m[k]?.trim())errors.push(`Missing ${k}.`);
 const start=Date.parse(m.trainingStart),end=Date.parse(m.trainingEnd),created=Date.parse(m.createdAt);
 if(!finite(start)||!finite(end)||!finite(created)||start>=end||created<end)errors.push("Training and creation timestamps are inconsistent.");
 if(finite(created)&&created>now)errors.push("Model creation timestamp cannot be in the future.");
 if(!/^sha256:[a-f0-9]{64}$/i.test(m.dataFingerprint))errors.push("Data fingerprint must be a SHA-256 digest in sha256:<64 hex characters> form.");
 if(!/^[a-f0-9]{7,64}$/i.test(m.codeRevision))errors.push("Code revision must be a 7–64 character hexadecimal commit identifier.");
 if(!Number.isInteger(m.validationFolds)||m.validationFolds<3||m.validationFolds>20)errors.push("Three to twenty out-of-sample validation folds are required for registry eligibility.");
 const metrics=m.metrics??{},folds=Array.isArray(m.foldMetrics)?m.foldMetrics:[];
 if(!Object.values(metrics).some(v=>v!==undefined))errors.push("At least one measured aggregate evaluation metric is required.");
 if(folds.length<3||folds.length>20||folds.length!==m.validationFolds)errors.push("Persisted fold metrics must contain 3–20 entries and match validationFolds exactly.");
 for(const [k,v] of Object.entries(metrics))if(v!==undefined&&(!finite(v)||v<0||v>1))errors.push(`Aggregate metric ${k} must be within [0,1].`);
 let priorFoldEnd=end;
 for(let i=0;i<folds.length;i++){
  const fold=folds[i],foldStart=Date.parse(fold.evaluationWindowStart),foldEnd=Date.parse(fold.evaluationWindowEnd);
  if(!finite(foldStart)||!finite(foldEnd)||foldEnd<=foldStart||foldStart<end||foldStart<priorFoldEnd||foldEnd>created)errors.push(`Fold ${i+1} must be a non-overlapping out-of-sample window after training and before model creation.`);
  if(!Number.isInteger(fold.sampleCount)||fold.sampleCount<1)errors.push(`Fold ${i+1} requires a positive sampleCount.`);
  if(!["evaluationWindowStart","evaluationWindowEnd","sampleCount"].some(k=>(fold as any)[k]===undefined)&&!["auc","brier","calibrationError"].some(k=>(fold as any)[k]!==undefined))errors.push(`Fold ${i+1} contains no measured metric.`);
  for(const key of ["auc","brier","calibrationError"] as const){const v=fold[key];if(v!==undefined&&(!finite(v)||v<0||v>1))errors.push(`Fold ${i+1} metric ${key} must be within [0,1].`);}
  if(finite(foldEnd))priorFoldEnd=foldEnd;
 }
 for(const key of ["auc","brier","calibrationError"] as const){
  if(metrics[key]!==undefined&&folds.some(f=>f[key]===undefined))errors.push(`Every validation fold must include ${key} when it is reported in aggregate metrics.`);
 }
 const aucFolds=folds.map(f=>f.auc).filter((v):v is number=>v!==undefined);
 if(metrics.auc!==undefined&&metrics.auc<=.5)errors.push("Aggregate AUC does not exceed chance-level discrimination.");
 if(aucFolds.length>=3&&quantile(aucFolds,.5)<=.5)errors.push("Median out-of-sample fold AUC does not exceed chance-level discrimination.");
 const summarize=(key:"auc"|"brier"|"calibrationError")=>{const values=folds.map(f=>f[key]).filter((v):v is number=>v!==undefined);return {foldCount:values.length,mean:values.length?mean(values):null,median:values.length?quantile(values,.5):null,minimum:values.length?Math.min(...values):null,maximum:values.length?Math.max(...values):null};};
 const foldMetricSummary={foldCount:folds.length,auc:summarize("auc"),brier:summarize("brier"),calibrationError:summarize("calibrationError"),positiveAucFoldSharePct:aucFolds.length?aucFolds.filter(x=>x>.5).length/aucFolds.length*100:null};
 return {eligible:errors.length===0,errors,foldMetricSummary,canonicalManifest:errors.length?null:JSON.stringify(m),governance:["Immutable model/version and feature/target contracts required.","At least three persisted fold-level out-of-sample metric records, aggregate metrics and a source-verifiable SHA-256 training-data fingerprint are required.","Persist fold-level metrics, package versions, seed schedule, target/feature contracts and evaluation cutoffs before production promotion.","Promotion requires independent review, drift thresholds, rollback version and tenant-scoped access controls."]};
}

export interface MonitoringSnapshotInput {labelDefinition:string;evaluationWindowStart:string;evaluationWindowEnd:string;sampleCount:number;auc?:number|null;brier?:number|null;calibrationError?:number|null;featureDriftScore?:number|null;}
export interface RegisteredModelLineage {targetDefinition:string;trainingEnd:string;createdAt:string;}
/** Pure governance gate shared by API and independent tests; persistence adds tenant/FK/unique constraints. */
export function validateMonitoringSnapshot(model:RegisteredModelLineage,snapshot:MonitoringSnapshotInput,now=Date.now()){
 const errors:string[]=[];
 const start=Date.parse(snapshot.evaluationWindowStart),end=Date.parse(snapshot.evaluationWindowEnd),trainingEnd=Date.parse(model.trainingEnd),created=Date.parse(model.createdAt);
 if(!finite(start)||!finite(end)||start>=end)errors.push("Monitoring window timestamps are invalid or reversed.");
 if(!finite(trainingEnd)||!finite(created))errors.push("Registered model lineage timestamps are invalid.");
 if(snapshot.labelDefinition!==model.targetDefinition)errors.push("Monitoring label definition does not match the registered target definition.");
 if(finite(start)&&finite(trainingEnd)&&start<trainingEnd)errors.push("Monitoring window overlaps the model training period.");
 if(finite(start)&&finite(created)&&start<created)errors.push("Monitoring window begins before this model version was created.");
 if(finite(end)&&end>now)errors.push("Monitoring window cannot end in the future.");
 if(!Number.isInteger(snapshot.sampleCount)||snapshot.sampleCount<1)errors.push("Monitoring sample count must be a positive integer.");
 const metrics=[snapshot.auc,snapshot.brier,snapshot.calibrationError,snapshot.featureDriftScore];
 if(!metrics.some(v=>v!==undefined&&v!==null))errors.push("At least one measured performance or drift metric is required.");
 for(const [name,value] of [["AUC",snapshot.auc],["Brier",snapshot.brier],["calibration error",snapshot.calibrationError]] as const)if(value!==undefined&&value!==null&&(!finite(value)||value<0||value>1))errors.push(`${name} must be within [0,1].`);
 if(snapshot.featureDriftScore!==undefined&&snapshot.featureDriftScore!==null&&(!finite(snapshot.featureDriftScore)||snapshot.featureDriftScore<0))errors.push("Feature drift score must be finite and non-negative.");
 return {eligible:errors.length===0,errors};
}

export interface MultiAssetSeries { symbol:string; assetClass:"equity"|"fixed_income"|"commodity"|"crypto"|"fx"|"real_estate"|"other"; baseCurrency:string; returns:ReturnRow[]; }
export function analyzeMultiAssetUniverse(assets:MultiAssetSeries[],periodsPerYear:number){
 if(assets.length<2||assets.length>40||new Set(assets.map(a=>a.symbol.trim().toUpperCase())).size!==assets.length||assets.some(a=>!a.symbol.trim()||!/^[A-Z]{3}$/i.test(a.baseCurrency))||!Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366)throw new Error("Provide 2–40 unique multi-asset series, valid base currencies and annualization.");
 const currency=assets[0].baseCurrency.toUpperCase();if(assets.some(a=>a.baseCurrency.toUpperCase()!==currency))throw new Error("Convert all asset returns to the same base currency before comparison.");
 const maps=assets.map(a=>{validateSeries(a.returns,30);return new Map(a.returns.map(r=>[new Date(r.time).toISOString(),r.value]));});
 const common=[...maps[0].keys()].filter(t=>maps.every(m=>m.has(t))).sort();if(common.length<30)throw new Error("At least 30 common timestamps are required; do not forward-fill missing returns.");
 const series=assets.map((a,i)=>{const x=common.map(t=>maps[i].get(t)!);return {symbol:a.symbol,assetClass:a.assetClass,observations:x.length,totalReturnPct:(x.reduce((sum,r)=>sum*(1+r),1)-1)*100,returnBasis:"exact common-timestamp intersection",annualizedVolatilityPct:Math.sqrt(variance(x))*Math.sqrt(periodsPerYear)*100,meanReturnPct:mean(x)*periodsPerYear*100,commonSampleStart:common[0],commonSampleEnd:common.at(-1)};});
 const intervals=common.slice(1).map((t,i)=>(Date.parse(t)-Date.parse(common[i]))/86400000),sortedIntervals=[...intervals].sort((a,b)=>a-b),medianGapDays=sortedIntervals.length?quantile(sortedIntervals,.5):null,maxGapDays=sortedIntervals.length?Math.max(...sortedIntervals):null;
 const coverage=assets.map(a=>({symbol:a.symbol,availableObservations:a.returns.length,matchedObservations:common.length,coveragePct:common.length/a.returns.length*100}));
 const warnings=["Only exact common timestamps are used; missing periods are not forward-filled.","All returns must already include asset-specific corporate actions, distributions and FX conversion into the declared base currency.","Per-asset total return, volatility and mean return are calculated on the common timestamp intersection, not each asset's full native history.","Annualization assumes each common observation is one period; irregular timestamp gaps and mixed market calendars can invalidate that assumption.","Different asset-class calendars and stale/non-synchronous marks can distort cross-asset correlations; inspect timestamp conventions.",...(coverage.some(x=>x.coveragePct<80)?["At least one asset has less than 80% common-sample coverage; investigate missingness before interpreting cross-asset statistics."]:[])];
 return {baseCurrency:currency,commonObservations:common.length,start:common[0],end:common.at(-1),assets:series,coverage,calendarDiagnostics:{medianCommonTimestampGapDays:medianGapDays,maximumCommonTimestampGapDays:maxGapDays,intervalCount:intervals.length,periodsPerYearAssumption:periodsPerYear},assetClassSummary:[...new Set(assets.map(a=>a.assetClass))].map(c=>({assetClass:c,count:series.filter(x=>x.assetClass===c).length,meanAnnualizedVolatilityPct:mean(series.filter(x=>x.assetClass===c).map(x=>x.annualizedVolatilityPct))})),warnings};
}

export function analyzeFactorIndependence(rows:Array<{time:string;factors:Record<string,number>}>,factorNames:string[]){
 if(factorNames.length<2||factorNames.length>12||rows.length<30||new Set(factorNames).size!==factorNames.length)throw new Error("At least two unique factors and 30 observations are required.");
 let prior=-Infinity;for(const r of rows){const t=Date.parse(r.time);if(!finite(t)||t<=prior)throw new Error("Factor observations must be unique and chronological.");prior=t;for(const f of factorNames)if(!finite(r.factors[f]))throw new Error(`Missing factor observation: ${f}`);}
 const cols=factorNames.map(f=>rows.map(r=>r.factors[f])),means=cols.map(mean),sd=cols.map((x,i)=>Math.sqrt(variance(x)));
 if(sd.some(x=>x<1e-12))throw new Error("Constant factors cannot be assessed for independence.");
 const corr=cols.map((x,i)=>cols.map((y,j)=>x.reduce((s,v,k)=>s+((v-means[i])/sd[i])*((y[k]-means[j])/sd[j]),0)/(rows.length-1)));
 const pairs:any[]=[];for(let i=0;i<factorNames.length;i++)for(let j=i+1;j<factorNames.length;j++)pairs.push({factorA:factorNames[i],factorB:factorNames[j],correlation:corr[i][j],absoluteCorrelation:Math.abs(corr[i][j]),flag:Math.abs(corr[i][j])>=.8?"HIGH_OVERLAP":Math.abs(corr[i][j])>=.6?"MODERATE_OVERLAP":"LOW_LINEAR_OVERLAP"});
 return {observations:rows.length,factors:factorNames,correlationMatrix:corr,pairs,highOverlapPairs:pairs.filter(p=>p.flag==="HIGH_OVERLAP").length,warnings:["Pairwise correlation detects only linear overlap; low correlation does not establish independent economic sources of return.","Use orthogonalized or economically distinct factor definitions and test incremental out-of-sample explanatory power; do not infer causality."]};
}


/** Advanced research primitives added in expansion v2. */
function covarianceMatrix(columns:number[][]):number[][] {
 const n=columns[0]?.length??0;if(!n||columns.some(x=>x.length!==n))throw new Error("Covariance inputs must be non-empty and aligned.");
 const m=columns.map(mean);
 return columns.map((x,i)=>columns.map((y,j)=>x.reduce((s,v,k)=>s+(v-m[i])*(y[k]-m[j]),0)/(n-1)));
}
function normaliseWeights(w:number[]){const s=w.reduce((a,b)=>a+b,0);if(!finite(s)||Math.abs(s)<1e-12)throw new Error("Cannot normalize weights.");return w.map(x=>x/s);}
function seededRandom(seed:number){let x=seed>>>0;return()=>{x=(1664525*x+1013904223)>>>0;return x/4294967296;};}

/** Factor redundancy beyond pairwise correlation: VIF via regularized Gram inversion and incremental nested OOS R². */
export function analyzeFactorStructure(rows:Array<{time:string;featureAvailableAt:string;labelAvailableAt:string;target:number;factors:Record<string,number>}>,factorNames:string[],opts:{trainFraction?:number;ridge?:number}={}){
 if(rows.length<80||factorNames.length<2||factorNames.length>12||new Set(factorNames.map(x=>x.trim().toLowerCase())).size!==factorNames.length||factorNames.some(x=>!x.trim()))throw new Error("Factor structure requires 80+ observations and 2–12 unique factors.");
 let prior=-Infinity;
 const now=Date.now();
 for(const r of rows){const t=Date.parse(r.time),featureTime=Date.parse(r.featureAvailableAt),labelTime=Date.parse(r.labelAvailableAt);if(!finite(t)||t<=prior||!finite(featureTime)||featureTime>t||!finite(labelTime)||labelTime<=t||labelTime>now||!finite(r.target)||r.target<=-1)throw new Error("Factor rows require chronological timestamps, features available by the observation time, and labels already available strictly after the feature time.");prior=t;for(const f of factorNames)if(!finite(r.factors[f]))throw new Error("Missing/non-finite factor value.");}
 const trainFraction=opts.trainFraction??.6;
 if(!finite(trainFraction)||trainFraction<.5||trainFraction>.75)throw new Error("trainFraction must be in [0.5, 0.75] so that multiple out-of-sample folds remain.");
 const initialTrain=Math.floor(rows.length*trainFraction),remaining=rows.length-initialTrain,foldCount=Math.min(5,Math.floor(remaining/10)),foldSize=Math.floor(remaining/foldCount);
 if(initialTrain<40||foldCount<2||foldSize<10)throw new Error("Insufficient observations for at least two expanding walk-forward folds.");
 const firstTestStart=Date.parse(rows[initialTrain].time),firstTrainingIndices=Array.from({length:initialTrain},(_,i)=>i).filter(i=>Date.parse(rows[i].labelAvailableAt)<firstTestStart);
 if(firstTrainingIndices.length<40)throw new Error("Label-availability purging leaves fewer than 40 initial training observations.");
 // Redundancy diagnostics use only the first purged training sample, never the OOS test blocks.
 const cols=factorNames.map(f=>firstTrainingIndices.map(i=>rows[i].factors[f])),m=cols.map(mean),sd=cols.map(variance).map(Math.sqrt);
 if(sd.some(x=>x<1e-10))throw new Error("A factor is constant in the first purged training sample.");
 const z=cols.map((x,i)=>x.map(v=>(v-m[i])/sd[i])),corr=covarianceMatrix(z);
 const ridge=opts.ridge??1e-6;if(!finite(ridge)||ridge<0||ridge>1)throw new Error("Invalid ridge regularization.");
 const solve=(A:number[][],b:number[])=>{const n=b.length,M=A.map((r,i)=>[...r,b[i]]);for(let k=0;k<n;k++){let p=k;for(let i=k+1;i<n;i++)if(Math.abs(M[i][k])>Math.abs(M[p][k]))p=i;if(Math.abs(M[p][k])<1e-12)throw new Error("Singular factor design; increase ridge regularization or remove redundant factors.");[M[k],M[p]]=[M[p],M[k]];const d=M[k][k];for(let j=k;j<=n;j++)M[k][j]/=d;for(let i=0;i<n;i++)if(i!==k){const q=M[i][k];for(let j=k;j<=n;j++)M[i][j]-=q*M[k][j];}}return M.map(r=>r[n]);};
 const vif=factorNames.map((name,i)=>{const others=z.filter((_,j)=>j!==i),gram=covarianceMatrix(others),cross=others.map(x=>x.reduce((a,v,k)=>a+v*z[i][k],0)/(firstTrainingIndices.length-1));for(let j=0;j<gram.length;j++)gram[j][j]+=Math.max(ridge,1e-10);const beta=solve(gram,cross),r2=Math.max(0,Math.min(.999999,beta.reduce((a,v,j)=>a+v*cross[j],0)));return {factor:name,vif:1/(1-r2),rSquaredWithOthers:r2};});
 const fit=(indices:number[],names:string[])=>{
   const y=indices.map(i=>rows[i].target),ym=mean(y);
   if(names.length===0)return {predict:(_i:number)=>ym};
   const xm=names.map(n=>mean(indices.map(i=>rows[i].factors[n])));
   const xsd=names.map((n,j)=>Math.sqrt(variance(indices.map(i=>rows[i].factors[n]))));
   if(xsd.some(v=>!finite(v)||v<1e-12))throw new Error("A factor becomes constant in a training fold; revise the feature or validation design.");
   // Standardize using training-fold statistics only. This makes ridge scale-invariant
   // and prevents test-period information leaking into preprocessing.
   const xs=names.map((n,j)=>indices.map(i=>(rows[i].factors[n]-xm[j])/xsd[j]));
   const gram=covarianceMatrix(xs);for(let j=0;j<names.length;j++)gram[j][j]+=Math.max(ridge,1e-10);
   const cross=xs.map(col=>col.reduce((a,v,k)=>a+v*(y[k]-ym),0)/(y.length-1)),beta=solve(gram,cross);
   return {predict:(i:number)=>ym+names.reduce((a,n,j)=>a+beta[j]*(rows[i].factors[n]-xm[j])/xsd[j],0)};
 };
 const folds:any[]=[],factorSse=Object.fromEntries(factorNames.map(n=>[n,{full:0,reduced:0}])) as Record<string,{full:number;reduced:number}>,factorFoldScores=Object.fromEntries(factorNames.map(n=>[n,[]])) as Record<string,Array<number|null>>;
 let baselineSse=0,fullSse=0,observed=0;
 for(let f=0;f<foldCount;f++){
   const start=initialTrain+f*foldSize,end=f===foldCount-1?rows.length:Math.min(rows.length,start+foldSize);
   const testStart=Date.parse(rows[start].time),candidateTrain=Array.from({length:start},(_,i)=>i),train=candidateTrain.filter(i=>Date.parse(rows[i].labelAvailableAt)<testStart),test=Array.from({length:end-start},(_,i)=>start+i);
   if(train.length<40)throw new Error("Label-availability purging leaves fewer than 40 training observations; increase history or shorten the forward-label horizon.");
   if(test.length<1)continue;
   const base=fit(train,[]),full=fit(train,factorNames);
   const bSse=test.reduce((a,i)=>a+(rows[i].target-base.predict(i))**2,0),fSse=test.reduce((a,i)=>a+(rows[i].target-full.predict(i))**2,0);
   baselineSse+=bSse;fullSse+=fSse;observed+=test.length;
   const foldFactorScores:Record<string,number|null>={};
   for(const name of factorNames){const reduced=fit(train,factorNames.filter(x=>x!==name)),reducedSse=test.reduce((a,i)=>a+(rows[i].target-reduced.predict(i))**2,0);factorSse[name].full+=fSse;factorSse[name].reduced+=reducedSse;const score=reducedSse>0?1-fSse/reducedSse:null;factorFoldScores[name].push(score);foldFactorScores[name]=score;}
   folds.push({fold:f+1,trainingObservations:train.length,candidateTrainingObservations:start,purgedTrainingObservations:start-train.length,testObservations:test.length,baselineMSE:bSse/test.length,fullModelMSE:fSse/test.length,incrementalOosR2:bSse>0?1-fSse/bSse:null,factorIncrementalOosR2:foldFactorScores});
 }
 const factorIncremental=factorNames.map(f=>{const scores=factorFoldScores[f].filter((x):x is number=>x!==null);return {factor:f,incrementalOosR2Conditional:factorSse[f].reduced>0?1-factorSse[f].full/factorSse[f].reduced:null,foldScores:factorFoldScores[f],positiveFoldSharePct:scores.length?scores.filter(x=>x>0).length/scores.length*100:null,interpretation:factorSse[f].reduced>factorSse[f].full?"IMPROVES_OOS_FIT":"NO_OOS_IMPROVEMENT"};});
 const foldScores=folds.map(x=>x.incrementalOosR2).filter((x:number|null)=>x!==null) as number[];
 return {observations:rows.length,candidateTrainObservations:initialTrain,trainObservations:folds[0]?.trainingObservations??0,totalPurgedTrainingObservations:folds.reduce((sum,x)=>sum+x.purgedTrainingObservations,0),testObservations:observed,folds,foldCount:folds.length,correlationMatrix:factorNames.map((_,i)=>corr[i]),vif,highVif:vif.filter(x=>x.vif>5),incrementalOutOfSampleR2:baselineSse>0?1-fullSse/baselineSse:null,foldsWithPositiveIncrementalR2:foldScores.filter(x=>x>0).length,foldStabilityPct:foldScores.length?foldScores.filter(x=>x>0).length/foldScores.length*100:null,factorIncrementalOosR2:factorIncremental,baselineOosMSE:observed?baselineSse/observed:null,factorModelOosMSE:observed?fullSse/observed:null,methodology:"Expanding-window chronological validation with label-availability purging; each fold trains only on prior observations whose labels were available before the test block begins. Correlation and VIF are calculated on the first purged training sample only.",warnings:["This is a small-sample ridge-regression diagnostic, not causal attribution or a complete factor-pricing model.","Training rows are purged until their labels are available strictly before each test block; the newest observations with unavailable forward labels are rejected rather than scored.","Repeated model/factor selection can create data-snooping bias; use nested research trials, HAC inference and multiplicity control.","A single target definition and one universe do not establish persistent economic independence."]};
}

/** Block-bootstrap strategy uncertainty under correlated returns and configurable implementation costs. */
export function runBlockRobustness(rows:ReturnRow[],opts:{costBps:number;slippageBps:number;blockLength:number;replicates:number;seed:number;annualization:number;turnover?:number[];annualRiskFreeRate?:number}){
 validateSeries(rows,80);
 const riskFree=opts.annualRiskFreeRate??0;
 if(!finite(opts.costBps)||opts.costBps<0||opts.costBps>500||!finite(opts.slippageBps)||opts.slippageBps<0||opts.slippageBps>500||!Number.isInteger(opts.blockLength)||opts.blockLength<1||opts.blockLength>Math.floor(rows.length/2)||!Number.isInteger(opts.replicates)||opts.replicates<200||opts.replicates>10000||!Number.isInteger(opts.seed)||opts.seed<0||!Number.isInteger(opts.annualization)||opts.annualization<1||opts.annualization>366||!finite(riskFree)||riskFree<=-1||riskFree>1)throw new Error("Invalid block robustness configuration.");
 if(opts.turnover&&(opts.turnover.length!==rows.length||opts.turnover.some(x=>!finite(x)||x<0||x>10)))throw new Error("Turnover must contain one finite [0,10] one-way turnover multiple per observation.");
 const net=rows.map((r,i)=>r.value-(opts.turnover?opts.turnover[i]:2)*(opts.costBps+opts.slippageBps)/10000);
 if(net.some(x=>x<=-1))throw new Error("Implementation costs imply a return at or below -100%; inspect turnover and cost units.");
 const rng=seededRandom(opts.seed),totalLogs:number[]=[],sharpes:number[]=[],drawdowns:number[]=[];
 const maxDrawdown=(sample:number[])=>{let nav=1,peak=1,dd=0;for(const r of sample){nav*=1+r;peak=Math.max(peak,nav);dd=Math.min(dd,nav/peak-1);}return -dd*100;};
 const sharpe=(sample:number[])=>{const vol=Math.sqrt(variance(sample));return vol?(mean(sample)-riskFree/opts.annualization)/vol*Math.sqrt(opts.annualization):null;};
 for(let b=0;b<opts.replicates;b++){
  const sample:number[]=[];while(sample.length<net.length){const start=Math.floor(rng()*(net.length-opts.blockLength+1));for(let j=0;j<opts.blockLength&&sample.length<net.length;j++)sample.push(net[start+j]);}
  totalLogs.push(sample.reduce((a,x)=>a+Math.log1p(x),0));const sr=sharpe(sample);sharpes.push(sr??0);drawdowns.push(maxDrawdown(sample));
 }
 totalLogs.sort((a,b)=>a-b);sharpes.sort((a,b)=>a-b);drawdowns.sort((a,b)=>a-b);
 const actual=net.reduce((a,x)=>a+Math.log1p(x),0),actualDd=maxDrawdown(net),actualSharpe=sharpe(net);
 return {observations:rows.length,netTotalReturnPct:Math.expm1(actual)*100,bootstrapMedianTotalReturnPct:Math.expm1(quantile(totalLogs,.5))*100,bootstrap95PctInterval:[Math.expm1(quantile(totalLogs,.025))*100,Math.expm1(quantile(totalLogs,.975))*100],probabilityPositiveBootstrapPct:totalLogs.filter(x=>x>0).length/totalLogs.length*100,realizedAnnualizedSharpe:actualSharpe,bootstrapSharpeMedian:quantile(sharpes,.5),bootstrapSharpe95PctInterval:[quantile(sharpes,.025),quantile(sharpes,.975)],realizedMaximumDrawdownPct:actualDd,bootstrapMaximumDrawdown95Pct:quantile(drawdowns,.95),blockLength:opts.blockLength,replicates:opts.replicates,seed:opts.seed,annualRiskFreeRate:riskFree,annualizedLogGrowthPct:actual/rows.length*opts.annualization*100,costModel:opts.turnover?"one-way turnover × (commission + slippage) bps":"conservative two-sided round-trip cost charged each observation",warnings:["Bootstrap distributions describe resampled historical paths, not the probability of future profitability.","The supplied strategy return series is not regenerated; parameter-selection bias and unobserved market regimes remain outside this calculation.","Turnover units must be one-way portfolio turnover multiples per period; absent turnover, a full round-trip cost is charged each period.","Sharpe ratios use the supplied annual risk-free rate converted to a per-observation arithmetic hurdle; verify that the annualization matches the return sampling frequency."]};
}

export function optimizeRiskParity(assets:OptimizerAsset[],opts:{periodsPerYear:number;maxWeight:number;shrinkage:number;iterations?:number}){
 if(assets.length<2||assets.length>30||new Set(assets.map(a=>a.symbol.trim().toUpperCase())).size!==assets.length||assets.some(a=>!a.symbol.trim()))throw new Error("Risk parity requires 2–30 uniquely named assets.");
 if(!Number.isInteger(opts.periodsPerYear)||opts.periodsPerYear<1||opts.periodsPerYear>366||!finite(opts.maxWeight)||opts.maxWeight<=0||opts.maxWeight>1||!finite(opts.shrinkage)||opts.shrinkage<0||opts.shrinkage>1||!Number.isInteger(opts.iterations??3000)||(opts.iterations??3000)<100||(opts.iterations??3000)>10000)throw new Error("Invalid risk-parity configuration.");
 const n=assets[0].returns.length;if(n<80||assets.some(a=>a.returns.length!==n||a.returns.some(x=>!finite(x)||x<=-1)))throw new Error("Risk parity requires 80+ aligned finite observations.");
 const cols=assets.map(a=>a.returns),raw=covarianceMatrix(cols),diag=raw.map((r,i)=>r[i]);
 if(diag.some(v=>!finite(v)||v<=1e-14))throw new Error("Risk parity is undefined for zero-variance or numerically constant assets; remove or separately model cash-like assets.");
 const cov=raw.map((r,i)=>r.map((v,j)=>(1-opts.shrinkage)*v+(i===j?opts.shrinkage*diag[i]:0)));
 const caps=assets.map(a=>Math.min(opts.maxWeight,a.weightCap??1));
 if(caps.some(x=>!finite(x)||x<=0||x>1)||caps.reduce((a,x)=>a+x,0)<1-1e-9)throw new Error("Weight caps are infeasible.");
 const project=(v:number[])=>{let x=v.map((z,i)=>Math.max(0,Math.min(caps[i],z)));for(let k=0;k<1000;k++){const d=1-x.reduce((a,z)=>a+z,0);if(Math.abs(d)<1e-11)return x;const free=x.map((z,i)=>d>0?z<caps[i]-1e-12:z>1e-12),count=free.filter(Boolean).length;if(!count)break;const delta=d/count;x=x.map((z,i)=>free[i]?Math.max(0,Math.min(caps[i],z+delta)):z);}throw new Error("Weight projection did not converge under supplied caps.");};
 let w=project(normaliseWeights(diag.map(x=>1/Math.sqrt(x)))),iterationsUsed=0,converged=false,maxRiskShareError=Infinity;
 for(let k=0;k<(opts.iterations??3000);k++){
   const marginal=cov.map((r)=>r.reduce((a,v,j)=>a+v*w[j],0)),rc=w.map((v,i)=>v*marginal[i]),total=rc.reduce((a,x)=>a+x,0);
   if(!finite(total)||total<=1e-16||rc.some(x=>!finite(x)||x<=1e-16))throw new Error("Equal-risk-contribution solution is infeasible for this covariance structure; inspect negative correlations and constraints.");
   const shares=rc.map(x=>x/total),target=1/assets.length;
   maxRiskShareError=Math.max(...shares.map(x=>Math.abs(x-target)));
   iterationsUsed=k+1;if(maxRiskShareError<1e-6){converged=true;break;}
   w=project(w.map((v,i)=>v*Math.sqrt(target/Math.max(shares[i],1e-14))));
 }
 const pv=cov.map(r=>r.reduce((a,v,j)=>a+v*w[j],0)),varianceP=w.reduce((a,v,i)=>a+v*pv[i],0),risk=Math.sqrt(Math.max(0,varianceP));
 const riskShares=w.map((v,i)=>varianceP?v*pv[i]/varianceP:0),targetShare=1/assets.length;
 maxRiskShareError=Math.max(...riskShares.map(x=>Math.abs(x-targetShare)));
 converged=maxRiskShareError<1e-6;
 const equalWeights=assets.map(()=>1/assets.length),equalVariance=equalWeights.reduce((a,v,i)=>a+v*equalWeights.reduce((q,x,j)=>q+x*cov[i][j],0),0);
 const hhi=w.reduce((a,x)=>a+x*x,0);
 return {weights:assets.map((a,i)=>({symbol:a.symbol,assetClass:a.assetClass,weight:w[i],riskContributionPct:riskShares[i]*100,cap:caps[i]})),annualizedVolatilityPct:risk*Math.sqrt(opts.periodsPerYear)*100,equalWeightAnnualizedVolatilityPct:Math.sqrt(Math.max(0,equalVariance))*Math.sqrt(opts.periodsPerYear)*100,covarianceShrinkage:opts.shrinkage,riskContributionDispersion:Math.sqrt(variance(riskShares)),maxAbsoluteRiskShareError:maxRiskShareError*100,targetRiskSharePct:targetShare*100,iterationsUsed,converged,concentration:{herfindahlIndex:hhi,effectiveNumberOfPositions:1/hhi,largestWeight:Math.max(...w)},observations:n,diagnostics:{covarianceEstimator:"sample covariance shrunk toward its diagonal",objective:"equal risk contribution subject to long-only fully-invested weight caps",annualization:opts.periodsPerYear},warnings:[...(converged?[]:["The iterative solver did not reach the 1e-6 maximum risk-share error tolerance; do not treat weights as a converged ERC solution."]), "Risk parity is not return optimization and does not forecast performance.", "No transaction costs, taxes, market impact, turnover, liquidity, currency hedging or liability constraints are modeled.", "Daily/weekly sampling and stale cross-asset marks can materially distort covariance and risk contributions."]};
}

/** Parametric Gaussian and empirical historical stress with marginal/component risk. */
export function calculatePortfolioStress(assets:Array<{symbol:string;weight:number;returns:number[]}>,scenarios:Array<{name:string;shocks:Record<string,number>}>,periodsPerYear:number){
 if(assets.length<1||assets.length>40||new Set(assets.map(a=>a.symbol.trim().toUpperCase())).size!==assets.length||assets.some(a=>!a.symbol.trim()||!finite(a.weight)||a.weight<0||a.weight>1||a.returns.length<60||a.returns.some(x=>!finite(x)||x<=-1))||Math.abs(assets.reduce((s,a)=>s+a.weight,0)-1)>1e-6||!Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366)throw new Error("Invalid fully-invested portfolio stress inputs.");
 if(scenarios.length>50||new Set(scenarios.map(x=>x.name.trim().toLowerCase())).size!==scenarios.length||scenarios.some(x=>!x.name.trim()||Object.values(x.shocks).some(v=>!finite(v)||v<=-1||v>=10)))throw new Error("Scenario names must be unique and shocks must be finite returns greater than -100%.");
 const n=assets[0].returns.length;if(assets.some(a=>a.returns.length!==n))throw new Error("Stress inputs must be aligned.");
 const cols=assets.map(a=>a.returns),cov=covarianceMatrix(cols),p=Array.from({length:n},(_,t)=>assets.reduce((s,a,i)=>s+a.weight*a.returns[t],0)),m=mean(p),sd=Math.sqrt(variance(p)),sorted=[...p].sort((a,b)=>a-b),q95=quantile(p,.05),q99=quantile(p,.01);
 const varianceP=assets.reduce((s,a,i)=>s+a.weight*cov[i].reduce((q,v,j)=>q+v*assets[j].weight,0),0);
 const components=assets.map((a,i)=>{const marginal=cov[i].reduce((s,v,j)=>s+v*assets[j].weight,0);return {symbol:a.symbol,weight:a.weight,marginalVariance:marginal,componentVariance:a.weight*marginal,componentRiskPct:varianceP?100*a.weight*marginal/varianceP:0};});
 const stress=scenarios.map(sc=>{const shock=assets.reduce((s,a)=>s+a.weight*(sc.shocks[a.symbol]??0),0);return {name:sc.name,portfolioReturnPct:shock*100,lossPct:-shock*100,unmappedSymbols:assets.filter(a=>sc.shocks[a.symbol]===undefined).map(a=>a.symbol),unknownShockSymbols:Object.keys(sc.shocks).filter(k=>!assets.some(a=>a.symbol===k))};});
 let nav=1,peak=1,maxDd=0;for(const r of p){nav*=1+r;peak=Math.max(peak,nav);maxDd=Math.min(maxDd,nav/peak-1);}
 const hhi=assets.reduce((s,a)=>s+a.weight*a.weight,0);
 return {observations:n,annualizedVolatilityPct:sd*Math.sqrt(periodsPerYear)*100,historical95OnePeriodVaRPct:-q95*100,historical95ExpectedShortfallPct:-lowerTailMean(p,.05)*100,historical99OnePeriodVaRPct:-q99*100,historical99ExpectedShortfallPct:-lowerTailMean(p,.01)*100,gaussian95OnePeriodVaRPct:(1.644853627*sd-m)*100,gaussian99OnePeriodVaRPct:(2.326347874*sd-m)*100,maximumDrawdownPct:-maxDd*100,componentRisk:components,scenarios:stress,portfolioMeanPct:m*100,concentration:{herfindahlIndex:hhi,effectiveNumberOfPositions:hhi?1/hhi:null},warnings:["Gaussian VaR assumes a normal one-period distribution and may understate fat tails; historical tails are sample-limited.","Stress shocks are user-specified instantaneous simple-return shocks; they do not model path, liquidity, volatility feedback or cross-market contagion.","Missing scenario shocks are treated as zero and explicitly reported; unknown shock keys are also returned for correction.","Component variance contributions can be negative under hedging covariance and should not be interpreted as standalone asset risk."]};
}

/** Population stability index for binned feature drift; bins are fixed from reference quantiles. */
export function calculateFeatureDrift(reference:number[],current:number[],bins=10){
 if(reference.length<100||current.length<50||reference.some(x=>!finite(x))||current.some(x=>!finite(x))||!Number.isInteger(bins)||bins<4||bins>20)throw new Error("Drift analysis requires 100 reference, 50 current observations and 4–20 bins.");
 const sorted=[...reference].sort((a,b)=>a-b),rawEdges=Array.from({length:bins-1},(_,i)=>quantile(sorted,(i+1)/bins)),edges=[...new Set(rawEdges)];
 // Constant/near-constant reference distributions need an explicit split; otherwise PSI
 // can misleadingly report zero drift because every quantile boundary is identical.
 const refMin=sorted[0],refMax=sorted[sorted.length-1],scale=Math.max(1,Math.abs(refMin),Math.abs(refMax));
 const constantReference=refMax-refMin<=1e-12*scale;
 const effectiveEdges=constantReference?[refMin]:edges;
 const counts=(values:number[])=>{const c=Array(effectiveEdges.length+1).fill(0);for(const x of values){let i=0;while(i<effectiveEdges.length&&x>effectiveEdges[i])i++;c[i]++;}return c;};
 const a=counts(reference),b=counts(current),eps=.5,pa=a.map(x=>(x+eps)/(reference.length+eps*a.length)),pb=b.map(x=>(x+eps)/(current.length+eps*b.length));
 const psi=pa.reduce((sum,p,i)=>sum+(pb[i]-p)*Math.log(pb[i]/p),0);
 const midpoint=pa.map((p,i)=>(p+pb[i])/2),jsd=.5*pa.reduce((sum,p,i)=>sum+p*Math.log(p/midpoint[i]),0)+.5*pb.reduce((sum,p,i)=>sum+pb[i]*Math.log(pb[i]/midpoint[i]),0);
 const combined=[...new Set([...reference,...current])].sort((x,y)=>x-y);
 let ks=0;for(const value of combined){const fr=reference.filter(x=>x<=value).length/reference.length,fc=current.filter(x=>x<=value).length/current.length;ks=Math.max(ks,Math.abs(fr-fc));}
 const refMean=mean(reference),curMean=mean(current),refSd=Math.sqrt(variance(reference)),curSd=Math.sqrt(variance(current));
 return {populationStabilityIndex:psi,jensenShannonDivergence:jsd,kolmogorovSmirnovStatistic:ks,referenceMean:refMean,currentMean:curMean,meanShiftInReferenceStdDev:refSd?(curMean-refMean)/refSd:null,referenceStdDev:refSd,currentStdDev:curSd,currentToReferenceStdRatio:refSd?curSd/refSd:null,referenceCount:reference.length,currentCount:current.length,requestedBins:bins,effectiveBins:a.length,referenceEdges:effectiveEdges,referenceShares:pa,currentShares:pb,severity:psi<.1?"LOW":psi<.25?"MODERATE":"HIGH",warnings:["PSI severity thresholds are screening conventions, not statistical significance tests.","Quantile boundaries are fixed from the reference sample; tied reference quantiles reduce the effective bin count.","KS and divergence statistics are sensitive to sample size and dependence; use time-aware tests for serially correlated features.","A feature shift does not establish model-performance degradation; inspect label availability, calibration and outcome metrics."]};
}

export function calculateCrossAssetDependence(assets:MultiAssetSeries[],periodsPerYear:number){
 const base=analyzeMultiAssetUniverse(assets,periodsPerYear),maps=assets.map(a=>new Map(a.returns.map(r=>[new Date(r.time).toISOString(),r.value]))),times=[...maps[0].keys()].filter(t=>maps.every(m=>m.has(t))).sort(),cols=maps.map(m=>times.map(t=>m.get(t)!)),cov=covarianceMatrix(cols),sd=cov.map((r,i)=>Math.sqrt(Math.max(0,r[i])));
 // Correlation is undefined, not zero, for constant/near-constant series.
 const corr:(number|null)[][]=cov.map((r,i)=>r.map((v,j)=>sd[i]>1e-14&&sd[j]>1e-14?v/(sd[i]*sd[j]):null));
 const pairs=assets.flatMap((a,i)=>assets.slice(i+1).map((b,k)=>({assetA:a.symbol,assetB:b.symbol,correlation:corr[i][i+1+k]})));
 const rolling=(window:number)=>pairs.map(pair=>{const i=assets.findIndex(a=>a.symbol===pair.assetA),j=assets.findIndex(a=>a.symbol===pair.assetB);if(times.length<window)return {...pair,window,observations:0,rollingCorrelation:null};const x=cols[i].slice(-window),y=cols[j].slice(-window),mx=mean(x),my=mean(y),sx=Math.sqrt(variance(x)),sy=Math.sqrt(variance(y));return {...pair,window,observations:window,rollingCorrelation:sx>1e-14&&sy>1e-14?x.reduce((sum,v,k)=>sum+(v-mx)*(y[k]-my),0)/((window-1)*sx*sy):null};});
 const validPairs=pairs.filter(x=>x.correlation!==null) as Array<{assetA:string;assetB:string;correlation:number}>;
 const coverage=assets.map(a=>({symbol:a.symbol,matchedObservations:times.length,availableObservations:a.returns.length,coveragePct:times.length/a.returns.length*100}));
 return {...base,covarianceAnnualized:cov.map(r=>r.map(v=>v*periodsPerYear)),correlationMatrix:corr,highCorrelationPairs:validPairs.filter(x=>Math.abs(x.correlation)>=.7),rollingCorrelations:{short:rolling(60),long:rolling(126)},diversificationDiagnostics:{averageAbsoluteCorrelation:validPairs.length?mean(validPairs.map(x=>Math.abs(x.correlation))):null,highCorrelationPairCount:validPairs.filter(x=>Math.abs(x.correlation)>=.7).length,undefinedCorrelationPairCount:pairs.length-validPairs.length,commonTimestampCoveragePct:coverage},warnings:[...base.warnings,"Only exact common timestamps are used; missing observations are not forward-filled.","All returns must already include asset-specific corporate actions, distributions and FX conversion into the declared base currency.","Correlation is undefined for zero-variance series and is returned as null rather than a misleading zero.","Cross-asset correlations are conditional on the common timestamp sample and can rise sharply during crises.","Rolling correlations use the latest 60 and 126 common observations; short histories return null rather than silently shortening the requested window."]};
}
