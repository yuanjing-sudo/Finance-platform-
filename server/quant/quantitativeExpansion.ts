import { verifySymmetricMatrix } from './qualityAssurance.ts';
import { validateMonitoringThresholds, type ModelMonitoringThresholds } from './modelMonitoring.ts';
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
/** Empirical lower-tail mean with fractional boundary-observation weighting. */
function lowerTailMean(values:number[],tailProbability:number){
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
export function optimizeLongOnlyPortfolio(assets:OptimizerAsset[],opts:{periodsPerYear:number;maxWeight:number;targetVolatilityPct?:number;iterations?:number}){
 if(assets.length<2||assets.length>40||new Set(assets.map(a=>a.symbol.toUpperCase())).size!==assets.length||assets.some(a=>!a.symbol.trim()||(a.weightCap!==undefined&&(!finite(a.weightCap)||a.weightCap<=0||a.weightCap>1))))throw new Error("Provide 2–40 uniquely named assets with valid per-asset caps.");
 const n=assets[0].returns.length;if(n<60||assets.some(a=>a.returns.length!==n||a.returns.some(x=>!finite(x)||x<=-1)))throw new Error("Aligned finite return histories with at least 60 observations are required.");
 if(!Number.isInteger(opts.periodsPerYear)||opts.periodsPerYear<1||opts.periodsPerYear>366||!finite(opts.maxWeight)||opts.maxWeight<=0||opts.maxWeight>1||assets.length*opts.maxWeight<1||(opts.iterations!==undefined&&(!Number.isInteger(opts.iterations)||opts.iterations<100||opts.iterations>10000))||(opts.targetVolatilityPct!==undefined&&(!finite(opts.targetVolatilityPct)||opts.targetVolatilityPct<=0)))throw new Error("Infeasible portfolio constraints or optimizer configuration.");
 const caps=assets.map(a=>Math.min(opts.maxWeight,a.weightCap??1));if(caps.some(x=>x<=0)||caps.reduce((s,x)=>s+x,0)<1-1e-10)throw new Error("Weight caps cannot accommodate a fully invested portfolio.");
 const mu=assets.map(a=>mean(a.returns)),cov=assets.map((a,i)=>assets.map((b,j)=>a.returns.reduce((s,x,t)=>s+(x-mu[i])*(b.returns[t]-mu[j]),0)/(n-1)));
 const covarianceDiagnostics=verifySymmetricMatrix(cov,1e-8);if(!covarianceDiagnostics.positiveSemidefinite)throw new Error("Estimated covariance matrix is not positive semidefinite.");
 // Projected-gradient maximization of mean return minus a conservative variance penalty.
 const maxDiag=Math.max(...cov.map((r,i)=>r[i]));const step=0.15/Math.max(1e-8,maxDiag*assets.length);
 let w=assets.map(()=>1/assets.length),iterationsRun=0,maxWeightDelta=Infinity;
 const project=(v:number[])=>{let x=v.map((z,i)=>Math.max(0,Math.min(caps[i],z)));for(let k=0;k<200;k++){const sum=x.reduce((s,z)=>s+z,0);if(Math.abs(sum-1)<1e-10)break;const free=x.map((z,i)=>sum<1?z<caps[i]-1e-12:z>1e-12);const count=free.filter(Boolean).length;if(!count)throw new Error("Weight constraints are infeasible.");const delta=(1-sum)/count;x=x.map((z,i)=>free[i]?Math.max(0,Math.min(caps[i],z+delta)):z);}return x;};
 const riskAversion=25;
 for(let k=0;k<(opts.iterations??2500);k++){const grad=mu.map((m,i)=>m-riskAversion*2*cov[i].reduce((s,x,j)=>s+x*w[j],0)),next=project(w.map((z,i)=>z+step*grad[i]));maxWeightDelta=Math.max(...next.map((x,i)=>Math.abs(x-w[i])));w=next;iterationsRun=k+1;if(maxWeightDelta<1e-10)break;}
 const p=Array.from({length:n},(_,t)=>assets.reduce((s,a,i)=>s+w[i]*a.returns[t],0)),dailyVol=Math.sqrt(variance(p)),annVol=dailyVol*Math.sqrt(opts.periodsPerYear);
 const expected=assets.reduce((s,a,i)=>s+w[i]*mu[i],0)*opts.periodsPerYear;
 return {weights:assets.map((a,i)=>({symbol:a.symbol,assetClass:a.assetClass,weight:w[i],expectedReturnPct:mu[i]*opts.periodsPerYear*100,contributionPct:w[i]*mu[i]*opts.periodsPerYear*100})),expectedReturnPct:expected*100,annualizedVolatilityPct:annVol*100,sharpeAssumingZeroRiskFree:dailyVol?mean(p)/dailyVol*Math.sqrt(opts.periodsPerYear):null,observations:n,objective:"Long-only mean-variance heuristic; not a globally optimal or forward-looking allocation.",optimizerDiagnostics:{iterationsRun,maxWeightDelta,converged:maxWeightDelta<1e-10,covarianceMinEigenvalue:covarianceDiagnostics.minEigenvalue,covarianceConditionNumber:covarianceDiagnostics.conditionNumber,weightSumError:Math.abs(w.reduce((s,x)=>s+x,0)-1)},warnings:["Expected returns are historical arithmetic means and are highly estimation-sensitive.","This optimizer does not include taxes, liquidity, turnover, transaction costs, market impact or investor-specific constraints.",...(maxWeightDelta>=1e-10?["Projected-gradient iterations did not meet the strict weight-change convergence tolerance."]:[]),...(covarianceDiagnostics.conditionNumber===null?["Covariance estimate is singular or poorly conditioned; allocation stability is not established."]:[]),"The optional targetVolatilityPct is informational only; no volatility target is enforced."]};
}

export function calculateAdvancedRisk(returns:number[],periodsPerYear:number,confidence=.975){
 if(returns.length<60||returns.length>10000||returns.some(x=>!finite(x)||x<=-1)||!Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366||!finite(confidence)||confidence<=.5||confidence>=1)throw new Error("Invalid risk series, annualization or confidence.");
 const tailProbability=1-confidence,q=quantile(returns,tailProbability),es=lowerTailMean(returns,tailProbability);let nav=1,peak=1,maxDd=0;
 for(const r of returns){nav*=1+r;peak=Math.max(peak,nav);maxDd=Math.min(maxDd,nav/peak-1);}
 const m=mean(returns),vol=Math.sqrt(variance(returns)),down=returns.filter(x=>x<0);
 return {observations:returns.length,confidence,empiricalTailProbabilityPct:tailProbability*100,empiricalTailEquivalentObservations:tailProbability*returns.length,annualizedVolatilityPct:vol*Math.sqrt(periodsPerYear)*100,historicalVaRPct:-q*100,historicalExpectedShortfallPct:-es*100,maximumDrawdownPct:-maxDd*100,downsideDeviationPct:Math.sqrt(down.reduce((s,x)=>s+x*x,0)/returns.length)*Math.sqrt(periodsPerYear)*100,skewness:vol?mean(returns.map(x=>((x-m)/vol)**3)):null,kurtosisExcess:vol?mean(returns.map(x=>((x-m)/vol)**4))-3:null,warnings:["Historical tail metrics are empirical, not forecasts. Expected shortfall uses fractional weighting when the requested tail contains a non-integer number of observations.","Drawdown is path-dependent; returns must be in chronological order.","No liquidity, counterparty, funding, FX-basis or option convexity risk is inferred from a single return stream."]};
}

export interface ModelFoldMetrics { windowStart:string; windowEnd:string; auc?:number; brier?:number; calibrationError?:number; }
export interface ModelManifest { modelId:string; version:string; featureSchema:string; targetDefinition:string; trainingStart:string; trainingEnd:string; createdAt:string; dataFingerprint:string; codeRevision:string; metrics:{auc?:number;brier?:number;calibrationError?:number}; foldMetrics:ModelFoldMetrics[]; validationFolds:number; monitoringThresholds?:ModelMonitoringThresholds; }
export function validateModelManifest(m:ModelManifest,now=Date.now()){
 const errors:string[]=[];
 for(const k of ["modelId","version","featureSchema","targetDefinition","dataFingerprint","codeRevision"] as const)if(typeof m[k]!=="string"||!m[k].trim())errors.push(`Missing ${k}.`);
 const start=Date.parse(m.trainingStart),end=Date.parse(m.trainingEnd),created=Date.parse(m.createdAt);
 if(!finite(start)||!finite(end)||!finite(created)||start>=end||created<end)errors.push("Training and creation timestamps are inconsistent.");
 if(finite(created)&&created>now)errors.push("Model creation timestamp cannot be in the future.");
 if(!/^sha256:[a-f0-9]{64}$/i.test(m.dataFingerprint))errors.push("Data fingerprint must be a SHA-256 digest in sha256:<64 hex characters> form.");
 if(!/^[a-f0-9]{7,64}$/i.test(m.codeRevision))errors.push("Code revision must be a 7–64 character hexadecimal Git commit identifier.");
 if(!Number.isInteger(m.validationFolds)||m.validationFolds<3||m.validationFolds>20)errors.push("Three to twenty out-of-sample validation folds are required for registry eligibility.");
 if(m.monitoringThresholds!==undefined&&!validateMonitoringThresholds(m.monitoringThresholds))errors.push("Monitoring thresholds must contain at least one positive finite, metric-specific threshold within its permitted range.");
 const metrics=m.metrics??{},folds=Array.isArray(m.foldMetrics)?m.foldMetrics:[];
 if(!Object.values(metrics).some(v=>v!==undefined))errors.push("At least one measured aggregate evaluation metric is required.");
 if(folds.length<3||folds.length>20||folds.length!==m.validationFolds)errors.push("Persisted fold metrics must contain 3–20 entries and match validationFolds exactly.");
 for(const [key,value] of Object.entries(metrics))if(value!==undefined&&(!finite(value)||value<0||value>1))errors.push(`Aggregate metric ${key} must be within [0,1].`);
 let previousFoldEnd=-Infinity;
 for(let i=0;i<folds.length;i++){
  const fold=folds[i]??{},foldStart=Date.parse(fold.windowStart),foldEnd=Date.parse(fold.windowEnd);
  if(!finite(foldStart)||!finite(foldEnd)||foldStart>=foldEnd||foldStart<start||foldEnd>end)errors.push(`Fold ${i+1} has an invalid window or falls outside the model training/evaluation history.`);
  if(finite(foldStart)&&foldStart<previousFoldEnd)errors.push(`Fold ${i+1} overlaps or precedes the prior validation fold.`);
  if(finite(foldEnd))previousFoldEnd=foldEnd;
  if(fold.auc===undefined&&fold.brier===undefined&&fold.calibrationError===undefined)errors.push(`Fold ${i+1} contains no measured metric.`);
  for(const key of ["auc","brier","calibrationError"] as const){const value=fold[key];if(value!==undefined&&(!finite(value)||value<0||value>1))errors.push(`Fold ${i+1} metric ${key} must be within [0,1].`);}
 }
 for(const key of ["auc","brier","calibrationError"] as const)if(metrics[key]!==undefined&&folds.some(fold=>fold[key]===undefined))errors.push(`Every validation fold must include ${key} when it is reported in aggregate metrics.`);
 const aucFolds=folds.map(fold=>fold.auc).filter((value):value is number=>value!==undefined);
 if(metrics.auc!==undefined&&metrics.auc<=.5)errors.push("Aggregate AUC does not exceed chance-level discrimination.");
 if(aucFolds.length>=3&&quantile(aucFolds,.5)<=.5)errors.push("Median out-of-sample fold AUC does not exceed chance-level discrimination.");
 const summarize=(key:"auc"|"brier"|"calibrationError")=>{const values=folds.map(fold=>fold[key]).filter((value):value is number=>value!==undefined);return {foldCount:values.length,mean:values.length?mean(values):null,median:values.length?quantile(values,.5):null,minimum:values.length?Math.min(...values):null,maximum:values.length?Math.max(...values):null};};
 const foldMetricSummary={foldCount:folds.length,auc:summarize("auc"),brier:summarize("brier"),calibrationError:summarize("calibrationError"),positiveAucFoldSharePct:aucFolds.length?aucFolds.filter(value=>value>.5).length/aucFolds.length*100:null};
 return {eligible:errors.length===0,errors,foldMetricSummary,canonicalManifest:errors.length?null:JSON.stringify(m),governance:["Immutable model/version and feature/target contracts required.","At least three persisted fold-level out-of-sample metric records, aggregate metrics and a source-verifiable SHA-256 training-data fingerprint are required.","Persist fold-level metrics, package versions, seed schedule, target/feature contracts and evaluation cutoffs before production promotion.","Promotion requires independent review, drift thresholds, rollback version and tenant-scoped access controls."]};
}

export interface MonitoringSnapshotInput {labelDefinition:string;evaluationWindowStart:string;evaluationWindowEnd:string;sampleCount:number;sourceFingerprint:string;auc?:number|null;brier?:number|null;calibrationError?:number|null;featureDriftScore?:number|null;}
export interface RegisteredModelLineage {targetDefinition:string;trainingEnd:string;createdAt:string;}
/** Validates monitoring observations against the registered model's target and temporal lineage. */
export function validateMonitoringSnapshot(model:RegisteredModelLineage,snapshot:MonitoringSnapshotInput,now=Date.now()){
 const errors:string[]=[];
 const start=Date.parse(snapshot.evaluationWindowStart),end=Date.parse(snapshot.evaluationWindowEnd),trainingEnd=Date.parse(model.trainingEnd),created=Date.parse(model.createdAt);
 if(!finite(start)||!finite(end)||start>=end)errors.push("Monitoring window timestamps are invalid or reversed.");
 if(!finite(trainingEnd)||!finite(created))errors.push("Registered model lineage timestamps are invalid.");
 if(snapshot.labelDefinition!==model.targetDefinition)errors.push("Monitoring label definition does not match the registered target definition.");
 if(finite(start)&&finite(trainingEnd)&&start<trainingEnd)errors.push("Monitoring window overlaps the model training period.");
 if(finite(start)&&finite(created)&&start<created)errors.push("Monitoring window begins before this model version was created.");
 if(finite(end)&&end>now)errors.push("Monitoring window cannot end in the future.");
 if(!Number.isInteger(snapshot.sampleCount)||snapshot.sampleCount<100)errors.push("Monitoring sample count must be at least 100 observations.");
 if(!/^sha256:[a-f0-9]{64}$/i.test(snapshot.sourceFingerprint))errors.push("Monitoring source fingerprint must be a SHA-256 digest.");
 const metricValues=[snapshot.auc,snapshot.brier,snapshot.calibrationError,snapshot.featureDriftScore];
 if(!metricValues.some(value=>value!==undefined&&value!==null))errors.push("At least one measured performance or drift metric is required.");
 for(const [name,value] of [["AUC",snapshot.auc],["Brier",snapshot.brier],["calibration error",snapshot.calibrationError]] as const)if(value!==undefined&&value!==null&&(!finite(value)||value<0||value>1))errors.push(`${name} must be within [0,1].`);
 if(snapshot.featureDriftScore!==undefined&&snapshot.featureDriftScore!==null&&(!finite(snapshot.featureDriftScore)||snapshot.featureDriftScore<0))errors.push("Feature drift score must be finite and non-negative.");
 return {eligible:errors.length===0,errors};
}

export interface MultiAssetSeries { symbol:string; assetClass:"equity"|"fixed_income"|"commodity"|"crypto"|"fx"|"real_estate"|"other"; baseCurrency:string; returns:ReturnRow[]; }
export function analyzeMultiAssetUniverse(assets:MultiAssetSeries[],periodsPerYear:number){
 if(assets.length<2||assets.length>40||new Set(assets.map(a=>a.symbol.toUpperCase())).size!==assets.length||!Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366||assets.some(a=>!/^[A-Z]{3}$/i.test(a.baseCurrency)))throw new Error("Provide 2–40 unique multi-asset series, valid base currencies and annualization.");
 const currency=assets[0].baseCurrency.toUpperCase();if(assets.some(a=>a.baseCurrency.toUpperCase()!==currency))throw new Error("Convert all asset returns to the same base currency before comparison.");
 const maps=assets.map(a=>{validateSeries(a.returns,30);const m=new Map<string,number>();for(const r of a.returns){const key=new Date(r.time).toISOString();if(m.has(key))throw new Error('Duplicate normalized timestamp after timezone conversion.');m.set(key,r.value);}return m;});
 const common=[...maps[0].keys()].filter(t=>maps.every(m=>m.has(t))).sort();if(common.length<30)throw new Error("At least 30 common timestamps are required; do not forward-fill missing returns.");
 const series=assets.map((a,i)=>{const x=common.map(t=>maps[i].get(t)!);return {symbol:a.symbol,assetClass:a.assetClass,observations:x.length,totalReturnPct:(x.reduce((s,r)=>s*(1+r),1)-1)*100,annualizedVolatilityPct:Math.sqrt(variance(x))*Math.sqrt(periodsPerYear)*100,meanReturnPct:mean(x)*periodsPerYear*100};});
 return {baseCurrency:currency,commonObservations:common.length,start:common[0],end:common.at(-1),assets:series,assetClassSummary:[...new Set(assets.map(a=>a.assetClass))].map(c=>({assetClass:c,count:series.filter(x=>x.assetClass===c).length,meanAnnualizedVolatilityPct:mean(series.filter(x=>x.assetClass===c).map(x=>x.annualizedVolatilityPct))})),warnings:["Only exact common timestamps are used; missing periods are not forward-filled.","All returns must already include asset-specific corporate actions, distributions and FX conversion into the declared base currency.","Different asset-class calendars and stale/non-synchronous marks can distort cross-asset correlations; inspect timestamp conventions."]};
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
 const n=columns[0]?.length??0;if(!n||columns.length===0||n<2||columns.some(x=>x.length!==n||x.some(v=>!finite(v))))throw new Error("Covariance inputs must contain at least two finite aligned observations.");
 const m=columns.map(mean);
 return columns.map((x,i)=>columns.map((y,j)=>x.reduce((s,v,k)=>s+(v-m[i])*(y[k]-m[j]),0)/(n-1)));
}
function normaliseWeights(w:number[]){const s=w.reduce((a,b)=>a+b,0);if(!finite(s)||Math.abs(s)<1e-12)throw new Error("Cannot normalize weights.");return w.map(x=>x/s);}
function seededRandom(seed:number){let x=seed>>>0;return()=>{x=(1664525*x+1013904223)>>>0;return x/4294967296;};}

/** Factor redundancy beyond pairwise correlation: VIF via regularized Gram inversion and incremental nested OOS R². */
export function analyzeFactorStructure(rows:Array<{time:string;target:number;factors:Record<string,number>}>,factorNames:string[],opts:{trainFraction?:number;ridge?:number}={}){
 if(rows.length<80||factorNames.length<2||factorNames.length>12||new Set(factorNames).size!==factorNames.length)throw new Error("Factor structure requires 80+ observations and 2–12 unique factors.");
 let prior=-Infinity;for(const r of rows){const t=Date.parse(r.time);if(!finite(t)||t<=prior||!finite(r.target)||r.target<=-1)throw new Error("Factor observations must be chronological with valid targets.");prior=t;for(const f of factorNames)if(!finite(r.factors[f]))throw new Error("Missing/non-finite factor value.");}
 const cols=factorNames.map(f=>rows.map(r=>r.factors[f])),m=cols.map(mean),sd=cols.map(variance).map(Math.sqrt);
 if(sd.some(x=>x<1e-10))throw new Error("Constant factor series cannot be assessed.");
 const z=cols.map((x,i)=>x.map(v=>(v-m[i])/sd[i])),corr=covarianceMatrix(z);
 const ridge=opts.ridge??1e-6;if(!finite(ridge)||ridge<0||ridge>1)throw new Error("Invalid ridge regularization.");
 const solve=(A:number[][],b:number[])=>{const n=b.length,M=A.map((r,i)=>[...r,b[i]]);for(let k=0;k<n;k++){let p=k;for(let i=k+1;i<n;i++)if(Math.abs(M[i][k])>Math.abs(M[p][k]))p=i;if(Math.abs(M[p][k])<1e-12)throw new Error("Singular factor design.");[M[k],M[p]]=[M[p],M[k]];const d=M[k][k];for(let j=k;j<=n;j++)M[k][j]/=d;for(let i=0;i<n;i++)if(i!==k){const q=M[i][k];for(let j=k;j<=n;j++)M[i][j]-=q*M[k][j];}}return M.map(r=>r[n]);};
 const vif=factorNames.map((name,i)=>{const others=z.filter((_,j)=>j!==i),gram=covarianceMatrix(others),cross=others.map(x=>x.reduce((s,v,k)=>s+v*z[i][k],0)/(rows.length-1));for(let j=0;j<gram.length;j++)gram[j][j]+=ridge;const beta=solve(gram,cross),r2=Math.max(0,Math.min(.999999, beta.reduce((s,v,j)=>s+v*cross[j],0)));return {factor:name,vif:1/(1-r2),rSquaredWithOthers:r2};});
 const split=Math.floor(rows.length*(opts.trainFraction??.7));if(split<40||rows.length-split<20)throw new Error("Insufficient chronological train/test observations.");
 const fit=(indices:number[],names:string[])=>{const y=indices.map(i=>rows[i].target),ym=mean(y);if(names.length===0)return {predict:(_i:number)=>ym};const xm=names.map(n=>mean(indices.map(i=>rows[i].factors[n]))),xs=names.map((n,j)=>indices.map(i=>(rows[i].factors[n]-xm[j]))),gram=covarianceMatrix(xs);for(let j=0;j<names.length;j++)gram[j][j]+=ridge;const cross=xs.map(col=>col.reduce((s,v,k)=>s+v*(y[k]-ym),0)/(y.length-1)),beta=solve(gram,cross);return {predict:(i:number)=>ym+names.reduce((s,n,j)=>s+beta[j]*(rows[i].factors[n]-xm[j]),0)};};
 const train=Array.from({length:split},(_,i)=>i),test=Array.from({length:rows.length-split},(_,i)=>i+split),base=fit(train,[] as string[]); // intercept-only baseline
 const full=fit(train,factorNames),baseSse=test.reduce((s,i)=>s+(rows[i].target-base.predict(i))**2,0),fullSse=test.reduce((s,i)=>s+(rows[i].target-full.predict(i))**2,0);
 return {observations:rows.length,trainObservations:split,testObservations:test.length,correlationMatrix:corr,vif,highVif:vif.filter(x=>x.vif>5),incrementalOutOfSampleR2:baseSse>0?1-fullSse/baseSse:null,baselineOosMSE:baseSse/test.length,factorModelOosMSE:fullSse/test.length,warning:"Single chronological holdout is diagnostic only. Use repeated nested walk-forward, HAC errors and multiple-testing correction before claims of factor efficacy."};
}

/** Block-bootstrap strategy uncertainty under correlated returns and configurable implementation costs. */
export function runBlockRobustness(rows:ReturnRow[],opts:{costBps:number;slippageBps:number;blockLength:number;replicates:number;seed:number;annualization:number}){
 validateSeries(rows,80);if(!finite(opts.costBps)||opts.costBps<0||!finite(opts.slippageBps)||opts.slippageBps<0||!Number.isInteger(opts.blockLength)||opts.blockLength<1||opts.blockLength>Math.floor(rows.length/2)||!Number.isInteger(opts.replicates)||opts.replicates<200||opts.replicates>10000||!Number.isInteger(opts.seed)||!Number.isInteger(opts.annualization)||opts.annualization<1)throw new Error("Invalid block robustness configuration.");
 const net=rows.map(r=>r.value-2*(opts.costBps+opts.slippageBps)/10000),rng=seededRandom(opts.seed),stats:number[]=[];
 for(let b=0;b<opts.replicates;b++){const sample:number[]=[];while(sample.length<net.length){const start=Math.floor(rng()*(net.length-opts.blockLength+1));for(let j=0;j<opts.blockLength&&sample.length<net.length;j++)sample.push(net[start+j]);}stats.push(sample.reduce((s,x)=>s+Math.log1p(x),0));}
 stats.sort((a,b)=>a-b);const q=(p:number)=>stats[Math.floor((stats.length-1)*p)],actual=net.reduce((s,x)=>s+Math.log1p(x),0);
 return {observations:rows.length,netTotalReturnPct:(Math.expm1(actual))*100,bootstrapMedianTotalReturnPct:Math.expm1(q(.5))*100,bootstrap95PctInterval:[Math.expm1(q(.025))*100,Math.expm1(q(.975))*100],probabilityPositiveBootstrapPct:stats.filter(x=>x>0).length/stats.length*100,blockLength:opts.blockLength,replicates:opts.replicates,seed:opts.seed,annualizedLogGrowthPct:actual/rows.length*opts.annualization*100,warning:"Bootstrap resamples the supplied strategy return stream; it does not account for parameter-selection bias or re-run signal generation."};
}

/** Covariance shrinkage, equal-risk-contribution iterative allocation and portfolio risk contributions. */
export function optimizeRiskParity(assets:OptimizerAsset[],opts:{periodsPerYear:number;maxWeight:number;shrinkage:number;iterations?:number}){
 if(assets.length<2||assets.length>30||new Set(assets.map(a=>a.symbol.toUpperCase())).size!==assets.length||!Number.isInteger(opts.periodsPerYear)||opts.periodsPerYear<1||opts.periodsPerYear>366||!finite(opts.maxWeight)||opts.maxWeight<=0||opts.maxWeight>1||!finite(opts.shrinkage)||opts.shrinkage<0||opts.shrinkage>1|| (opts.iterations!==undefined&&(!Number.isInteger(opts.iterations)||opts.iterations<100||opts.iterations>10000)))throw new Error("Invalid risk-parity configuration.");
 const n=assets[0].returns.length;
 if(n<80||assets.some(a=>a.returns.length!==n||a.returns.some(x=>!finite(x)||x<=-1)||(a.weightCap!==undefined&&(!finite(a.weightCap)||a.weightCap<=0||a.weightCap>1))))throw new Error("Risk parity requires 80+ aligned finite observations and valid caps.");
 const cols=assets.map(a=>a.returns),raw=covarianceMatrix(cols),diag=raw.map((r,i)=>r[i]);
 if(diag.some(x=>x<=1e-12))throw new Error("Zero-variance assets cannot receive a meaningful risk-parity allocation.");
 const cov=raw.map((r,i)=>r.map((v,j)=>opts.shrinkage*v+(i===j?(1-opts.shrinkage)*diag[i]:0)));
 const covarianceDiagnostics=verifySymmetricMatrix(cov,1e-8);
 if(!covarianceDiagnostics.positiveSemidefinite||covarianceDiagnostics.conditionNumber===null)throw new Error("Shrunk covariance matrix is non-PSD or numerically singular; increase shrinkage or repair inputs.");
 const caps=assets.map(a=>Math.min(opts.maxWeight,a.weightCap??1));
 if(caps.some(x=>x<=0)||caps.reduce((s,x)=>s+x,0)<1-1e-9)throw new Error("Weight caps are infeasible.");
 let w=normaliseWeights(diag.map(x=>1/Math.sqrt(x))),iterationsRun=0,convergenceResidualPct=Infinity;
 const project=(v:number[])=>{let x=v.map((z,i)=>Math.max(0,Math.min(caps[i],z)));for(let k=0;k<300;k++){const d=1-x.reduce((s,z)=>s+z,0);if(Math.abs(d)<1e-10)break;const free=x.map((z,i)=>d>0?z<caps[i]-1e-12:z>1e-12),count=free.filter(Boolean).length;if(!count)throw new Error("Infeasible risk-parity caps.");x=x.map((z,i)=>free[i]?Math.max(0,Math.min(caps[i],z+d/count)):z);}return x;};
 const maxIterations=opts.iterations??3000;
 for(let k=0;k<maxIterations;k++){
   const marginal=cov.map(r=>r.reduce((s,v,j)=>s+v*w[j],0)),rc=w.map((v,i)=>v*marginal[i]),target=rc.reduce((s,x)=>s+x,0)/assets.length;
   const next=project(w.map((v,i)=>v*Math.sqrt(target/Math.max(rc[i],1e-14))));
   w=next;iterationsRun=k+1;
   const nextMarginal=cov.map(r=>r.reduce((s,v,j)=>s+v*w[j],0)),nextRc=w.map((v,i)=>v*nextMarginal[i]),total=nextRc.reduce((s,x)=>s+x,0);
   convergenceResidualPct=total>0?Math.max(...nextRc.map(x=>Math.abs(100*x/total-100/assets.length))):Infinity;
   if(convergenceResidualPct<.05)break;
 }
 const pv=cov.map((r,i)=>r.reduce((s,v,j)=>s+v*w[j],0)),varianceP=w.reduce((s,v,i)=>s+v*pv[i],0),risk=Math.sqrt(Math.max(0,varianceP));
 return {
   weights:assets.map((a,i)=>({symbol:a.symbol,weight:w[i],riskContributionPct:varianceP?100*w[i]*pv[i]/varianceP:0,assetClass:a.assetClass})),
   annualizedVolatilityPct:risk*Math.sqrt(opts.periodsPerYear)*100,covarianceShrinkage:opts.shrinkage,
   riskContributionDispersion:Math.sqrt(variance(w.map((v,i)=>varianceP?v*pv[i]/varianceP:0))),
   optimizerDiagnostics:{iterationsRun,convergenceResidualPct,converged:convergenceResidualPct<.05,covarianceMinEigenvalue:covarianceDiagnostics.minEigenvalue,covarianceConditionNumber:covarianceDiagnostics.conditionNumber,weightSumError:Math.abs(w.reduce((s,x)=>s+x,0)-1)},
   warnings:["Risk parity is a covariance-based allocation, not a return forecast. Estimation error, liquidity and turnover remain material.",...(convergenceResidualPct>=.05?["Equal-risk-contribution residual remains above tolerance; inspect binding caps and do not interpret as converged risk parity."]:[])]
 };
}

/** Parametric Gaussian and empirical historical stress with marginal/component risk. */
export function calculatePortfolioStress(assets:Array<{symbol:string;weight:number;returns:number[]}>,scenarios:Array<{name:string;shocks:Record<string,number>}>,periodsPerYear:number){
 if(assets.length<1||assets.length>40||new Set(assets.map(a=>a.symbol.toUpperCase())).size!==assets.length||!Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366||assets.some(a=>!finite(a.weight)||a.weight<0||a.weight>1||a.returns.length<60||a.returns.some(x=>!finite(x)||x<=-1))||Math.abs(assets.reduce((s,a)=>s+a.weight,0)-1)>1e-6)throw new Error("Invalid fully-invested portfolio stress inputs.");
 const n=assets[0].returns.length;if(assets.some(a=>a.returns.length!==n))throw new Error("Stress inputs must be aligned.");
 const cols=assets.map(a=>a.returns),cov=covarianceMatrix(cols),covarianceDiagnostics=verifySymmetricMatrix(cov,1e-8),mu=cols.map(mean),p=Array.from({length:n},(_,t)=>assets.reduce((s,a,i)=>s+a.weight*a.returns[t],0)),m=mean(p),sd=Math.sqrt(variance(p)),z=1.959963984540054,varianceP=assets.reduce((s,a,i)=>s+assets[i].weight*cov[i].reduce((q,v,j)=>q+v*assets[j].weight,0),0);
 if(!covarianceDiagnostics.positiveSemidefinite)throw new Error('Portfolio covariance matrix is not positive semidefinite.');
 const components=assets.map((a,i)=>{const marginal=cov[i].reduce((s,v,j)=>s+v*assets[j].weight,0);return {symbol:a.symbol,weight:a.weight,marginalVariance:marginal,componentVariance:a.weight*marginal,componentRiskPct:varianceP?100*a.weight*marginal/varianceP:0};});
 const stress=scenarios.map(sc=>{const shock=assets.reduce((s,a)=>s+a.weight*(sc.shocks[a.symbol]??0),0);return {name:sc.name,portfolioReturnPct:shock*100,lossPct:-shock*100,unmappedSymbols:assets.filter(a=>sc.shocks[a.symbol]===undefined).map(a=>a.symbol),unknownShockSymbols:Object.keys(sc.shocks).filter(symbol=>!assets.some(a=>a.symbol===symbol))};});
 return {observations:n,covarianceDiagnostics:{minEigenvalue:covarianceDiagnostics.minEigenvalue,conditionNumber:covarianceDiagnostics.conditionNumber},annualizedVolatilityPct:sd*Math.sqrt(periodsPerYear)*100,gaussian95OnePeriodVaRPct:(1.644853627*sd-m)*100,gaussian99OnePeriodVaRPct:(2.326347874*sd-m)*100,componentRisk:components,scenarios:stress,portfolioMeanPct:m*100,warnings:["Gaussian VaR assumes a normal one-period distribution and may understate fat tails.","Stress shocks are user-specified instantaneous return shocks; they do not model path, liquidity or cross-market feedback.","Missing scenario shocks are treated as zero and explicitly reported."]};
}

/** Population stability index for binned feature drift; bins are fixed from reference quantiles. */
export function calculateFeatureDrift(reference:number[],current:number[],bins=10){
 if(reference.length<100||current.length<50||reference.some(x=>!finite(x))||current.some(x=>!finite(x))||!Number.isInteger(bins)||bins<4||bins>20)throw new Error("Drift analysis requires 100 reference, 50 current observations and 4–20 bins.");
 const sorted=[...reference].sort((a,b)=>a-b),edges=Array.from({length:bins-1},(_,i)=>quantile(sorted,(i+1)/bins)),counts=(values:number[])=>{const c=Array(bins).fill(0);for(const x of values){let i=0;while(i<edges.length&&x>edges[i])i++;c[i]++;}return c;},a=counts(reference),b=counts(current),eps=.5,pa=a.map(x=>(x+eps)/(reference.length+eps*bins)),pb=b.map(x=>(x+eps)/(current.length+eps*bins)),psi=pa.reduce((s,p,i)=>s+(pb[i]-p)*Math.log(pb[i]/p),0);
 return {populationStabilityIndex:psi,referenceCount:reference.length,currentCount:current.length,bins,referenceEdges:edges,referenceShares:pa,currentShares:pb,severity:psi<.1?"LOW":psi<.25?"MODERATE":"HIGH",warning:"PSI is a screening statistic sensitive to binning and sample size; investigate feature-level causes and label performance before retraining."};
}

/** Multi-asset covariance/correlation and risk contribution using synchronized total-return series. */
export function calculateCrossAssetDependence(assets:MultiAssetSeries[],periodsPerYear:number){
 const base=analyzeMultiAssetUniverse(assets,periodsPerYear),maps=assets.map(a=>new Map(a.returns.map(r=>[new Date(r.time).toISOString(),r.value]))),times=[...maps[0].keys()].filter(t=>maps.every(m=>m.has(t))).sort(),cols=maps.map(m=>times.map(t=>m.get(t)!)),cov=covarianceMatrix(cols),sd=cov.map((r,i)=>Math.sqrt(Math.max(0,r[i])));
 const corr=cov.map((row,i)=>row.map((value,j)=>{const denominator=sd[i]*sd[j];return denominator>1e-14?value/denominator:null;}));
 const pairs=assets.flatMap((a,i)=>assets.slice(i+1).map((b,k)=>({assetA:a.symbol,assetB:b.symbol,correlation:corr[i][i+1+k]})));
 const rolling=(window:number)=>times.length<window?[]:assets.flatMap((a,i)=>assets.slice(i+1).map((b,k)=>{
  const sample=cols.map(column=>column.slice(-window)),matrix=covarianceMatrix([sample[i],sample[i+1+k]]),left=Math.sqrt(Math.max(0,matrix[0][0])),right=Math.sqrt(Math.max(0,matrix[1][1])),denominator=left*right;
  return {assetA:a.symbol,assetB:b.symbol,observations:window,correlation:denominator>1e-14?matrix[0][1]/denominator:null};
 }));
 const undefinedCorrelationPairCount=pairs.filter(x=>x.correlation===null).length;
 return {...base,covarianceAnnualized:cov.map(row=>row.map(value=>value*periodsPerYear)),correlationMatrix:corr,highCorrelationPairs:pairs.filter(x=>x.correlation!==null&&Math.abs(x.correlation)>=.7),rollingCorrelations:{short:rolling(60),long:rolling(126)},undefinedCorrelationPairCount,warnings:[...base.warnings,"Cross-asset correlations are conditional on the common timestamp sample and can rise sharply during crises.",...(undefinedCorrelationPairCount?["Correlation is undefined for zero-variance assets; those matrix entries are null, not zero."]:[])]};
}
