export type ResearchPoint = { date: string; close: number; volume?: number; availableAt?: string };
export type ResearchAsset = { symbol: string; assetClass: 'equity'|'etf'|'fx'|'rates'|'commodity'|'crypto'|'option'; currency: string; corporateActionAdjusted: boolean; points: ResearchPoint[] };
export type ResearchDataset = { datasetId: string; source: string; asOf: string; universeAsOf: string; includeDelisted: boolean; assets: ResearchAsset[]; benchmark?: string; modelEvaluation?: { predictions:number[]; actuals:number[]; referenceFeatures?:number[][]; currentFeatures?:number[][] } };
type ReturnRow = { date: string; value: number };
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const mean = (x:number[]) => x.length ? x.reduce((a,b)=>a+b,0)/x.length : 0;
const variance = (x:number[]) => x.length > 1 ? x.reduce((s,v)=>s+(v-mean(x))**2,0)/(x.length-1) : 0;
const stdev = (x:number[]) => Math.sqrt(Math.max(0,variance(x)));
const quantile = (x:number[],p:number) => { if(!x.length) return 0; const a=[...x].sort((u,v)=>u-v); const h=(a.length-1)*p; const i=Math.floor(h); return a[i]+(a[Math.min(i+1,a.length-1)]-a[i])*(h-i); };
const corr = (a:number[],b:number[]) => { const n=Math.min(a.length,b.length); if(n<3) return null; const x=a.slice(-n),y=b.slice(-n),sx=stdev(x),sy=stdev(y); return sx<1e-12||sy<1e-12?null:x.reduce((s,v,i)=>s+(v-mean(x))*(y[i]-mean(y)),0)/((n-1)*sx*sy); };
const iso = (s:string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
function assert(condition:unknown,message:string): asserts condition { if(!condition) throw new Error(message); }
export function validateResearchDataset(ds:ResearchDataset) {
 assert(ds && typeof ds.datasetId==='string' && ds.datasetId.trim().length>=3,'datasetId is required.');
 assert(typeof ds.source==='string' && ds.source.trim().length>0,'A named data source is required.');
 assert(iso(ds.asOf) && iso(ds.universeAsOf),'asOf and universeAsOf must be ISO calendar dates.');
 assert(ds.universeAsOf<=ds.asOf,'Universe membership cannot be dated after the research as-of date.');
 assert(Array.isArray(ds.assets) && ds.assets.length>=2 && ds.assets.length<=250,'Supply 2–250 assets.');
 const symbols=new Set<string>();let total=0,missingVolume=0,late=0;
 for(const asset of ds.assets){
  assert(/^[A-Z0-9.^/_-]{1,24}$/.test(asset.symbol),'Invalid asset symbol.');
  assert(!symbols.has(asset.symbol),'Duplicate asset '+asset.symbol+'.');symbols.add(asset.symbol);
  assert(['equity','etf','fx','rates','commodity','crypto','option'].includes(asset.assetClass),'Unsupported asset class.');
  assert(typeof asset.currency==='string' && asset.currency.length===3,'Each asset requires a three-letter currency.');
  assert(asset.corporateActionAdjusted===true,'Corporate-action-adjusted prices are required for comparable return analysis.');
  assert(Array.isArray(asset.points) && asset.points.length>=40,'Each asset needs at least 40 observations.');
  let previous='';
  for(const p of asset.points){total++;assert(iso(p.date)&&p.date<=ds.asOf,'Observation date is invalid or later than dataset as-of.');assert(p.date>previous,'Dates for '+asset.symbol+' must be strictly increasing and unique.');previous=p.date;assert(finite(p.close)&&p.close>0,'Invalid close for '+asset.symbol+' on '+p.date+'.');if(p.volume===undefined)missingVolume++;else assert(finite(p.volume)&&p.volume>=0,'Invalid volume for '+asset.symbol+'.');if(p.availableAt){assert(iso(p.availableAt),'availableAt must be an ISO date.');if(p.availableAt>p.date)late++;}}
 }
 assert(late===0,late+' observations were not available on their stated observation date; point-in-time leakage detected.');
 return {datasetId:ds.datasetId,source:ds.source,asOf:ds.asOf,assetCount:ds.assets.length,observations:total,missingVolumeObservations:missingVolume,pointInTimeViolations:late,survivorshipBiasControl:ds.includeDelisted?'delisted constituents included':'NOT VERIFIED — delisted constituents absent',corporateActions:'adjusted prices asserted by producer',limitations:['The engine validates supplied provenance claims; it cannot independently authenticate a vendor or reconstruct missing delisted securities.','Cross-currency returns are not FX-hedged; supply converted series before comparing unlike currencies.']};
}
export function returnsFor(asset:ResearchAsset):ReturnRow[]{const out:ReturnRow[]=[];for(let i=1;i<asset.points.length;i++){const p=asset.points[i],prev=asset.points[i-1];out.push({date:p.date,value:p.close/prev.close-1});}return out;}
function aligned(ds:ResearchDataset){const prices=ds.assets.map(a=>new Map(a.points.map(p=>[p.date,p.close])));const commonDates=[...prices[0].keys()].filter(d=>prices.every(m=>m.has(d)));const dates=commonDates.slice(1);const values=prices.map(m=>dates.map((d,i)=>m.get(d)!/m.get(commonDates[i])!-1));return {dates,values};}
function rank(xs:number[]){const idx=xs.map((v,i)=>({v,i})).sort((a,b)=>a.v-b.v),out=new Array<number>(xs.length);for(let i=0;i<idx.length;){let j=i+1;while(j<idx.length&&idx[j].v===idx[i].v)j++;const r=(i+j-1)/2+1;for(let k=i;k<j;k++)out[idx[k].i]=r;i=j;}return out;}
function spearman(a:number[],b:number[]){return corr(rank(a),rank(b));}
export function factorResearch(ds:ResearchDataset){
 const {dates,values}=aligned(ds);assert(dates.length>=35,'Insufficient common dates for factor research.');
 const names=['Momentum20','ShortTermReversal5','LowVolatility20'];const factorSeries:number[][]=names.map(()=>[]);const ic:number[]=[];
 for(let t=25;t<dates.length;t++){
  const signals=[values.map(v=>v.slice(t-20,t).reduce((p,r)=>p*(1+r),1)-1),values.map(v=>1-v.slice(t-5,t).reduce((p,r)=>p*(1+r),1)),values.map(v=>-stdev(v.slice(t-20,t)))];
  const next=values.map(v=>v[t]);
  signals.forEach((signal,k)=>{const ranks=rank(signal),centered=ranks.map(x=>x-mean(ranks)),gross=centered.reduce((s,x)=>s+Math.abs(x),0);factorSeries[k].push(gross>1e-12?centered.reduce((s,x,i)=>s+x/gross*next[i],0):0);});
  const c=spearman(signals[0],next);if(c!==null)ic.push(c);
 }
 const matrix=names.map((_,i)=>names.map((_,j)=>corr(factorSeries[i],factorSeries[j])));
 return {factors:names.map((name,i)=>({factor:name,observations:factorSeries[i].length,annualizedReturnPct:mean(factorSeries[i])*252*100,annualizedVolPct:stdev(factorSeries[i])*Math.sqrt(252)*100,correlations:matrix[i]})),meanCrossSectionalMomentumIC:mean(ic),momentumICStd:stdev(ic),momentumICPositiveFraction:ic.filter(x=>x>0).length/Math.max(1,ic.length),factorCorrelationMatrix:matrix,independenceWarning:matrix.some((r,i)=>r.some((v,j)=>i!==j&&v!==null&&Math.abs(v)>.85))?'Highly correlated factors detected; do not count them as independent alpha.':'No pairwise factor correlation exceeded 0.85.',methodology:'Daily cross-sectional dollar-neutral rank portfolios with gross exposure normalized to one; IC is Spearman rank correlation. This is a research diagnostic, not a factor risk model.'};
}
export function alphaDiscovery(ds:ResearchDataset){
 const {dates,values}=aligned(ds);assert(dates.length>=45,'Alpha discovery requires at least 45 common return observations.');
 const results=[5,20,60].map(w=>{const ic:number[]=[];for(let t=w+1;t<dates.length;t++){const x=values.map(v=>v.slice(t-w,t).reduce((p,r)=>p*(1+r),1)-1),y=values.map(v=>v[t]);const c=spearman(x,y);if(c!==null)ic.push(c);}const m=mean(ic),s=stdev(ic);return {lookbackDays:w,observations:ic.length,meanRankIC:m,rankICInformationRatio:s>0?m/s:0,approximateTStatistic:s>0?m/(s/Math.sqrt(ic.length)):0,positiveICFraction:ic.filter(v=>v>0).length/Math.max(1,ic.length),warning:'Overlapping horizons and repeated factor trials invalidate naive significance; apply a multiple-testing correction before claiming discovery.'};});
 return {candidates:results.sort((a,b)=>b.rankICInformationRatio-a.rankICInformationRatio),selectionRule:'Research candidates only; require independent holdout, stability, capacity and multiple-testing correction.'};
}
export function walkForwardValidation(ds:ResearchDataset,train=126,test=21,embargo=5,oneWayCostBps=10){
 const {dates,values}=aligned(ds);assert(train>=60&&test>=5&&embargo>=1,'Walk-forward requires train>=60, test>=5 and embargo>=1.');assert(oneWayCostBps>=0&&oneWayCostBps<=200,'Transaction cost assumption must be 0–200 bps.');assert(dates.length>=train+embargo+test*2,'At least two OOS folds are required.');
 const folds=[];let trainEnd=train;let previousWeights=new Array<number>(values.length).fill(0);
 while(trainEnd+embargo+test<=dates.length){
  const testStart=trainEnd+embargo,testEnd=testStart+test;
  const scores=values.map(v=>mean(v.slice(0,trainEnd))/Math.max(stdev(v.slice(0,trainEnd)),1e-8));
  const chosen=scores.map((score,i)=>({score,i})).sort((a,b)=>b.score-a.score).slice(0,Math.max(1,Math.ceil(values.length/4))).map(x=>x.i);
  const targetWeights=values.map((_,i)=>chosen.includes(i)?1/chosen.length:0);
  const turnover=previousWeights.every(w=>w===0)?1:targetWeights.reduce((s,w,i)=>s+Math.abs(w-previousWeights[i]),0)/2;
  const transactionCost=turnover*oneWayCostBps/10000;
  const daily=Array.from({length:test},(_,k)=>mean(chosen.map(i=>values[i][testStart+k])));
  if(daily.length)daily[0]-=transactionCost;
  const gross=mean(daily),vol=stdev(daily),sharpe=vol>0?gross/vol*Math.sqrt(252):0;
  let peak=1,maxDD=0,nav=1;for(const r of daily){nav*=1+r;peak=Math.max(peak,nav);maxDD=Math.min(maxDD,nav/peak-1);}
  folds.push({fold:folds.length+1,trainStart:dates[0],trainEnd:dates[trainEnd-1],testStart:dates[testStart],testEnd:dates[testEnd-1],embargoObservations:embargo,selectedAssets:chosen.map(i=>ds.assets[i].symbol),turnoverPct:turnover*100,oneWayCostBps,transactionCostPct:transactionCost*100,oosReturnPct:(nav-1)*100,annualizedSharpe:sharpe,maxDrawdownPct:maxDD*100,observations:daily.length});
  previousWeights=targetWeights;trainEnd=testEnd;
 }
 assert(folds.length>=2,'At least two non-overlapping out-of-sample folds are required.');
 return {folds,aggregate:{foldCount:folds.length,meanOosReturnPct:mean(folds.map(f=>f.oosReturnPct)),medianOosReturnPct:quantile(folds.map(f=>f.oosReturnPct),.5),meanAnnualizedSharpe:mean(folds.map(f=>f.annualizedSharpe)),worstFoldReturnPct:Math.min(...folds.map(f=>f.oosReturnPct)),meanMaxDrawdownPct:mean(folds.map(f=>f.maxDrawdownPct)),totalTurnoverPct:folds.reduce((s,f)=>s+f.turnoverPct,0),totalEstimatedCostPct:folds.reduce((s,f)=>s+f.transactionCostPct,0)},limitations:['This is a transparent baseline ranking strategy, not a production optimizer.','The selection rule is frozen within each expanding training window; test periods do not overlap.','Costs are a flat one-way basis-point assumption applied at fold rebalances; no spread/impact/borrow/tax/FX model is inferred.','Parameter search must occur only inside training windows.']};
}
export function portfolioRisk(ds:ResearchDataset){
 const {dates,values}=aligned(ds);assert(dates.length>=30,'Risk analysis requires 30 common returns.');
 const weights=values.map(()=>1/values.length);const portfolio=dates.map((_,t)=>values.reduce((s,v,i)=>s+v[t]*weights[i],0));const vol=stdev(portfolio),losses=portfolio.map(x=>-x);
 const var95=quantile(losses,.95),var99=quantile(losses,.99),tail95=losses.filter(x=>x>=var95),tail99=losses.filter(x=>x>=var99);
 let nav=1,peak=1,maxDD=0;for(const r of portfolio){nav*=1+r;peak=Math.max(peak,nav);maxDD=Math.min(maxDD,nav/peak-1);}
 const covariance=values.map(a=>values.map(b=>{const c=corr(a,b);return c===null?null:c*stdev(a)*stdev(b);}));
 const marginal=values.map((v,i)=>weights.reduce((s,w,j)=>s+(covariance[i][j]??0)*w,0));
 const totalVariance=weights.reduce((s,w,i)=>s+w*marginal[i],0);
 const contributions=ds.assets.map((a,i)=>({symbol:a.symbol,weightPct:weights[i]*100,standaloneVolPct:stdev(values[i])*Math.sqrt(252)*100,riskContributionPct:totalVariance>0?weights[i]*marginal[i]/totalVariance*100:null}));
 return {observations:dates.length,annualizedVolPct:vol*Math.sqrt(252)*100,var95DailyPct:var95*100,var99DailyPct:var99*100,expectedShortfall95DailyPct:mean(tail95)*100,expectedShortfall99DailyPct:mean(tail99)*100,maxDrawdownPct:maxDD*100,covarianceMatrix:covariance,components:contributions,methodology:'Equal-weight portfolio; sample covariance; empirical historical daily loss quantiles. Tail average uses all observations at or beyond interpolated quantile.',caveats:['Equal weights are a neutral diagnostic, not a recommendation.','Historical VaR/ES are empirical and do not bound future losses.','Liquidity and nonlinear option exposures require instrument-specific data.','Scenario shocks are not estimated without explicit per-asset shock exposures.']};
}
export function optimizePortfolio(ds:ResearchDataset){
 const {values}=aligned(ds);const vols=values.map(v=>stdev(v)*Math.sqrt(252));const raw=vols.map(v=>1/Math.max(v,1e-5));const sum=raw.reduce((a,b)=>a+b,0);const weights=raw.map(x=>x/sum);const cov=values.map(a=>values.map(b=>{const c=corr(a,b);return c===null?0:c*stdev(a)*stdev(b)*252;}));
 for(let it=0;it<250;it++){const marginal=weights.map((_,i)=>weights.reduce((s,w,j)=>s+cov[i][j]*w,0));const rc=weights.map((w,i)=>w*marginal[i]);const total=rc.reduce((a,b)=>a+b,0);if(total<=1e-14)break;let max=0;const next=weights.map((w,i)=>{const factor=Math.sqrt((total/weights.length)/Math.max(rc[i],1e-12));const nw=w*Math.max(.5,Math.min(2,factor));max=Math.max(max,Math.abs(nw-w));return nw;});const z=next.reduce((a,b)=>a+b,0);for(let i=0;i<weights.length;i++)weights[i]=next[i]/z;if(max<1e-9)break;}
 const varianceP=weights.reduce((s,wi,i)=>s+weights.reduce((q,wj,j)=>q+wi*wj*cov[i][j],0),0);
 return {method:'Inverse-volatility initialisation + damped equal-risk-contribution iteration',weights:ds.assets.map((a,i)=>({symbol:a.symbol,weightPct:weights[i]*100,annualizedVolPct:vols[i]})),estimatedAnnualizedVolPct:Math.sqrt(Math.max(0,varianceP))*100,expectedReturnNotProvided:true,blackLitterman:'Not estimated: no equilibrium market-cap weights, risk-aversion coefficient or explicit investor views were supplied.',constraints:{longOnly:true,fullyInvested:true,individualWeightCapPct:null},warnings:['Weights are model diagnostics, not personal investment instructions.','No expected-return forecast is used; this is not mean-variance optimality.','Production deployment requires constraints, costs, liquidity, turnover and out-of-sample stability.']};
}
export function regimeDiagnostics(ds:ResearchDataset){
 const benchmark=ds.assets.find(a=>a.symbol===ds.benchmark)??ds.assets[0];const r=returnsFor(benchmark).map(x=>x.value);assert(r.length>=80,'Regime analysis requires at least 80 benchmark returns.');
 const vol=r.map((_,i)=>stdev(r.slice(Math.max(0,i-19),i+1))*Math.sqrt(252));const states:Array<'High volatility'|'Low volatility'|'Unclassified'>=[];
 for(let i=0;i<vol.length;i++){if(i<40){states.push('Unclassified');continue;}const threshold=quantile(vol.slice(Math.max(0,i-252),i),.65);states.push(vol[i]>threshold?'High volatility':'Low volatility');}
 const counts={'Low volatility':0,'High volatility':0,'Unclassified':0};const trans={LL:0,LH:0,HL:0,HH:0};states.forEach((state,i)=>{counts[state]++;if(i&&states[i-1]!=='Unclassified'&&state!=='Unclassified'){const key=(states[i-1]==='Low volatility'?'L':'H')+(state==='Low volatility'?'L':'H') as keyof typeof trans;trans[key]++;}});
 return {benchmark:benchmark.symbol,method:'Expanding/trailing-only 65th-percentile threshold on 20-day realized volatility',states:states.slice(-20),currentState:states[states.length-1],stateCounts:counts,transitionProbabilities:{lowToLow:trans.LL/Math.max(1,trans.LL+trans.LH),lowToHigh:trans.LH/Math.max(1,trans.LL+trans.LH),highToLow:trans.HL/Math.max(1,trans.HL+trans.HH),highToHigh:trans.HH/Math.max(1,trans.HL+trans.HH)},limitations:['This is an observable-state baseline, not a fitted hidden Markov model.','Each historical state threshold uses only prior volatility observations; early observations remain unclassified.']};
}
export function modelDiagnostics(input:{predictions:number[];actuals:number[];referenceFeatures?:number[][];currentFeatures?:number[][]}){
 const {predictions,actuals}=input;assert(predictions.length===actuals.length&&predictions.length>=30,'Predictions and labels must align with at least 30 observations.');
 assert(predictions.every(p=>finite(p)&&p>=0&&p<=1),'Predictions must be probabilities in [0,1].');assert(actuals.every(y=>y===0||y===1),'Actual labels must be binary 0/1.');
 const positives=actuals.filter(y=>y===1).length,negatives=actuals.length-positives;const brier=mean(predictions.map((p,i)=>(p-actuals[i])**2));const baseRate=mean(actuals),baseBrier=mean(actuals.map(y=>(baseRate-y)**2));
 const eps=1e-15,logLoss=-mean(predictions.map((p,i)=>actuals[i]*Math.log(Math.max(eps,p))+(1-actuals[i])*Math.log(Math.max(eps,1-p))));
 const sorted=predictions.map((p,i)=>({p,y:actuals[i]})).sort((a,b)=>a.p-b.p);let rankSum=0;for(let i=0;i<sorted.length;){let j=i+1;while(j<sorted.length&&sorted[j].p===sorted[i].p)j++;const averageRank=(i+j-1)/2+1;for(let k=i;k<j;k++)if(sorted[k].y===1)rankSum+=averageRank;i=j;}
 const auc=positives&&negatives?(rankSum-positives*(positives+1)/2)/(positives*negatives):null;
 const threshold=.5;let tp=0,fp=0,tn=0,fn=0;predictions.forEach((p,i)=>{const predicted=p>=threshold,actual=actuals[i]===1;if(predicted&&actual)tp++;else if(predicted)fp++;else if(actual)fn++;else tn++;});
 const bins=Array.from({length:10},(_,i)=>{const pts=predictions.map((p,j)=>({p,y:actuals[j]})).filter(x=>Math.min(9,Math.floor(x.p*10))===i);return {bin:i/10+'-'+(i+1)/10,count:pts.length,meanPrediction:mean(pts.map(x=>x.p)),observedRate:mean(pts.map(x=>x.y))};});
 assert((input.referenceFeatures?.length??0)===(input.currentFeatures?.length??0),'Reference and current feature arrays must be supplied in matched pairs.');
 const drift=(input.referenceFeatures??[]).map((ref,i)=>{const cur=input.currentFeatures![i];assert(ref.length>=30&&cur.length>=30,'Each drift feature needs at least 30 reference and current values.');const edges=Array.from({length:11},(_,k)=>quantile(ref,k/10));let psi=0;for(let b=0;b<10;b++){const lo=edges[b],hi=edges[b+1],a=ref.filter(x=>x>=lo&&(b===9?x<=hi:x<hi)).length/ref.length,c=cur.filter(x=>x>=lo&&(b===9?x<=hi:x<hi)).length/cur.length;psi+=(c-a)*Math.log(Math.max(c,1e-5)/Math.max(a,1e-5));}return {featureIndex:i,psi};});
 const precision=tp+fp?tp/(tp+fp):null,recall=tp+fn?tp/(tp+fn):null;
 return {observations:predictions.length,classBalance:{positive:positives,negative:negatives},brierScore:brier,brierSkillScore:baseBrier>0?1-brier/baseBrier:null,logLoss,auc,threshold,confusionMatrix:{truePositive:tp,falsePositive:fp,trueNegative:tn,falseNegative:fn},precision,recall,f1:precision!==null&&recall!==null&&precision+recall>0?2*precision*recall/(precision+recall):null,calibrationBins:bins,expectedCalibrationError:bins.reduce((s,b)=>s+b.count*Math.abs(b.meanPrediction-b.observedRate),0)/predictions.length,featureDrift:drift,limitations:['Metrics use the supplied evaluation labels; the engine does not derive predictions or labels from raw data.','PSI uses reference-sample quantile bins; production monitoring should freeze bin edges at registration.','Confidence intervals and temporal block bootstrap are not yet included.']};
}
export function multiAssetDependence(ds:ResearchDataset){
 const {dates,values}=aligned(ds);assert(dates.length>=30,'Multi-asset analysis requires 30 common returns.');const matrix=values.map(a=>values.map(b=>corr(a,b)));
 return {commonObservations:dates.length,startDate:dates[0],endDate:dates[dates.length-1],assets:ds.assets.map((a,i)=>({symbol:a.symbol,assetClass:a.assetClass,observations:dates.length,annualizedVolPct:stdev(values[i])*Math.sqrt(252)*100,correlations:matrix[i]})),correlationMatrix:matrix,interpretation:'Correlation is conditional on the common-date intersection and is not causal. Cross-currency returns are not normalized unless the producer supplies a common base currency.'};
}
export function runResearchOrchestrator(ds:ResearchDataset){
 const dataQuality=validateResearchDataset(ds);const model=ds.modelEvaluation?modelDiagnostics(ds.modelEvaluation):null;const factors=factorResearch(ds);const backtest=walkForwardValidation(ds);const alpha=alphaDiscovery(ds);const portfolio=optimizePortfolio(ds);const risk=portfolioRisk(ds);const regimes=regimeDiagnostics(ds);const dependence=multiAssetDependence(ds);
 return {runId:ds.datasetId+':'+ds.asOf,asOf:ds.asOf,dataQuality,factors,backtest,alpha,portfolio,risk,regimes,dependence,modelDiagnostics:model,executionStatus:'COMPLETED_WITH_DECLARED_LIMITATIONS',researchOnly:true,generatedAt:new Date().toISOString()};
}
