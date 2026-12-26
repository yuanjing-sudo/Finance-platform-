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
 if(assets.length<2||assets.length>40||new Set(assets.map(a=>a.symbol.toUpperCase())).size!==assets.length)throw new Error("Provide 2–40 uniquely named assets.");
 const n=assets[0].returns.length;if(n<60||assets.some(a=>a.returns.length!==n||a.returns.some(x=>!finite(x)||x<=-1)))throw new Error("Aligned finite return histories with at least 60 observations are required.");
 if(!Number.isInteger(opts.periodsPerYear)||opts.periodsPerYear<1||opts.periodsPerYear>366||!finite(opts.maxWeight)||opts.maxWeight<=0||opts.maxWeight>1||assets.length*opts.maxWeight<1)throw new Error("Infeasible portfolio constraints.");
 const caps=assets.map(a=>Math.min(opts.maxWeight,a.weightCap??1));if(caps.some(x=>x<=0)||caps.reduce((s,x)=>s+x,0)<1-1e-10)throw new Error("Weight caps cannot accommodate a fully invested portfolio.");
 const mu=assets.map(a=>mean(a.returns)),cov=assets.map((a,i)=>assets.map((b,j)=>a.returns.reduce((s,x,t)=>s+(x-mu[i])*(b.returns[t]-mu[j]),0)/(n-1)));
 // Projected-gradient maximization of mean return minus a conservative variance penalty.
 const maxDiag=Math.max(...cov.map((r,i)=>r[i]));const step=0.15/Math.max(1e-8,maxDiag*assets.length);
 let w=assets.map(()=>1/assets.length);
 const project=(v:number[])=>{let x=v.map((z,i)=>Math.max(0,Math.min(caps[i],z)));for(let k=0;k<200;k++){const sum=x.reduce((s,z)=>s+z,0);if(Math.abs(sum-1)<1e-10)break;const free=x.map((z,i)=>sum<1?z<caps[i]-1e-12:z>1e-12);const count=free.filter(Boolean).length;if(!count)throw new Error("Weight constraints are infeasible.");const delta=(1-sum)/count;x=x.map((z,i)=>free[i]?Math.max(0,Math.min(caps[i],z+delta)):z);}return x;};
 const riskAversion=25;
 for(let k=0;k<(opts.iterations??2500);k++){const grad=mu.map((m,i)=>m-riskAversion*2*cov[i].reduce((s,x,j)=>s+x*w[j],0));w=project(w.map((z,i)=>z+step*grad[i]));}
 const p=Array.from({length:n},(_,t)=>assets.reduce((s,a,i)=>s+w[i]*a.returns[t],0)),dailyVol=Math.sqrt(variance(p)),annVol=dailyVol*Math.sqrt(opts.periodsPerYear);
 const expected=assets.reduce((s,a,i)=>s+w[i]*mu[i],0)*opts.periodsPerYear;
 return {weights:assets.map((a,i)=>({symbol:a.symbol,assetClass:a.assetClass,weight:w[i],expectedReturnPct:mu[i]*opts.periodsPerYear*100,contributionPct:w[i]*mu[i]*opts.periodsPerYear*100})),expectedReturnPct:expected*100,annualizedVolatilityPct:annVol*100,sharpeAssumingZeroRiskFree:dailyVol?mean(p)/dailyVol*Math.sqrt(opts.periodsPerYear):null,observations:n,objective:"Long-only mean-variance heuristic; not a globally optimal or forward-looking allocation.",warnings:["Expected returns are historical arithmetic means and are highly estimation-sensitive.","This optimizer does not include taxes, liquidity, turnover, transaction costs, market impact or investor-specific constraints.","The optional targetVolatilityPct is informational only; no volatility target is enforced."]};
}

export function calculateAdvancedRisk(returns:number[],periodsPerYear:number,confidence=.975){
 if(returns.length<60||returns.length>10000||returns.some(x=>!finite(x)||x<=-1)||!Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366||!finite(confidence)||confidence<=.5||confidence>=1)throw new Error("Invalid risk series, annualization or confidence.");
 const sorted=[...returns].sort((a,b)=>a-b),q=quantile(returns,1-confidence),tail=sorted.filter(x=>x<=q),equity:number[]=[];let nav=1,peak=1,maxDd=0;
 for(const r of returns){nav*=1+r;peak=Math.max(peak,nav);maxDd=Math.min(maxDd,nav/peak-1);equity.push(nav);}
 const m=mean(returns),vol=Math.sqrt(variance(returns)),down=returns.filter(x=>x<0);
 return {observations:returns.length,confidence,annualizedVolatilityPct:vol*Math.sqrt(periodsPerYear)*100,historicalVaRPct:-q*100,historicalExpectedShortfallPct:-(tail.length?mean(tail):q)*100,maximumDrawdownPct:-maxDd*100,downsideDeviationPct:Math.sqrt(down.reduce((s,x)=>s+x*x,0)/returns.length)*Math.sqrt(periodsPerYear)*100,skewness:vol?mean(returns.map(x=>((x-m)/vol)**3)):null,kurtosisExcess:vol?mean(returns.map(x=>((x-m)/vol)**4))-3:null,warnings:["Historical tail metrics are empirical and may materially understate unobserved tail events.","Drawdown is path-dependent; returns must be in chronological order.","No liquidity, counterparty, funding, FX-basis or option convexity risk is inferred from a single return stream."]};
}

export interface ModelManifest { modelId:string; version:string; featureSchema:string; targetDefinition:string; trainingStart:string; trainingEnd:string; createdAt:string; dataFingerprint:string; codeRevision:string; metrics:{auc?:number;brier?:number;calibrationError?:number}; validationFolds:number; }
export function validateModelManifest(m:ModelManifest){
 const errors:string[]=[];for(const k of ["modelId","version","featureSchema","targetDefinition","dataFingerprint","codeRevision"] as const)if(!m[k]?.trim())errors.push(`Missing ${k}.`);
 const start=Date.parse(m.trainingStart),end=Date.parse(m.trainingEnd),created=Date.parse(m.createdAt);
 if(!finite(start)||!finite(end)||!finite(created)||start>=end||created<end)errors.push("Training and creation timestamps are inconsistent.");
 if(!Number.isInteger(m.validationFolds)||m.validationFolds<2)errors.push("At least two out-of-sample validation folds are required for registry eligibility.");
 for(const [k,v] of Object.entries(m.metrics))if(v!==undefined&&(!finite(v)||v<0||v>1))errors.push(`Metric ${k} must be within [0,1].`);
 if(m.metrics.auc!==undefined&&m.metrics.brier!==undefined&&m.metrics.calibrationError!==undefined&&m.metrics.auc<=.5)errors.push("AUC does not exceed chance-level discrimination.");
 return {eligible:errors.length===0,errors,canonicalManifest:errors.length?null:JSON.stringify(m),governance:["Immutable model/version and feature/target contracts required.","Persist evaluation cutoff, full fold metrics, package versions, seed schedule and training-data fingerprint before production promotion.","Promotion requires independent review, drift thresholds, rollback version and tenant-scoped access controls."]};
}

export interface MultiAssetSeries { symbol:string; assetClass:"equity"|"fixed_income"|"commodity"|"crypto"|"fx"|"real_estate"|"other"; baseCurrency:string; returns:ReturnRow[]; }
export function analyzeMultiAssetUniverse(assets:MultiAssetSeries[],periodsPerYear:number){
 if(assets.length<2||assets.length>40||new Set(assets.map(a=>a.symbol.toUpperCase())).size!==assets.length||!Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366||assets.some(a=>!/^[A-Z]{3}$/i.test(a.baseCurrency)))throw new Error("Provide 2–40 unique multi-asset series, valid base currencies and annualization.");
 const currency=assets[0].baseCurrency.toUpperCase();if(assets.some(a=>a.baseCurrency.toUpperCase()!==currency))throw new Error("Convert all asset returns to the same base currency before comparison.");
 const maps=assets.map(a=>{validateSeries(a.returns,30);return new Map(a.returns.map(r=>[r.time,r.value]));});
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
