/**
 * Integrated quantitative research platform core.
 *
 * Eight pillars:
 * 1. Point-in-time data integrity and lineage
 * 2. Purged/embargoed walk-forward evaluation
 * 3. Cross-sectional alpha diagnostics
 * 4. Portfolio risk decomposition
 * 5. Transparent market-regime diagnostics
 * 6. Probabilistic model diagnostics and calibration
 * 7. Multi-asset timestamp alignment and dependence
 * 8. A reproducible orchestration/report contract
 *
 * These are research diagnostics, not investment recommendations.
 * All timestamps are ISO-8601 instants; all return values are decimal returns.
 */
export type TimedValue = { time: string; value: number };
export type PITObservation = {
  symbol: string;
  field: string;
  observationTime: string;
  availableAt: string;
  value: number | null;
  source: string;
  currency?: string;
  adjustmentBasis?: string;
};
const finite = (x: number): boolean => Number.isFinite(x);
const instant = (s: string): number => Date.parse(s);
const mean = (xs: number[]): number => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : NaN;
const sampleVariance = (xs: number[]): number => {
  if (xs.length < 2) return NaN;
  const m=mean(xs); return xs.reduce((s,x)=>s+(x-m)**2,0)/(xs.length-1);
};
const std = (xs:number[]):number => Math.sqrt(sampleVariance(xs));
const pearson = (a:number[],b:number[]):number => {
  if(a.length!==b.length||a.length<3) return NaN;
  const ma=mean(a),mb=mean(b),sa=std(a),sb=std(b);
  if(!(sa>0&&sb>0)) return NaN;
  return a.reduce((s,x,i)=>s+((x-ma)/sa)*((b[i]-mb)/sb),0)/(a.length-1);
};
function ranks(xs:number[]):number[]{
  const order=xs.map((v,i)=>({v,i})).sort((a,b)=>a.v-b.v);
  const out=Array(xs.length);
  for(let i=0;i<order.length;){let j=i+1;while(j<order.length&&order[j].v===order[i].v)j++;
    const rank=(i+j-1)/2+1;for(let k=i;k<j;k++)out[order[k].i]=rank;i=j;}
  return out;
}
function assertStrictTimes(times:string[],label:string){
  let prior=-Infinity;
  for(const t of times){const n=instant(t);if(!finite(n)||n<=prior)throw new Error(label+" must be valid, unique and strictly chronological.");prior=n;}
}

export interface PITQualityReport {
  eligible:boolean; rows:number; usableRows:number; missingValueRows:number;
  futureAvailabilityRows:number; duplicateKeys:number; sourceCoverage:number;
  currencies:string[]; adjustmentBases:string[]; errors:string[]; warnings:string[];
}
/** Validates availability-time semantics; observation time alone never establishes PIT availability. */
export function auditPointInTimeDataset(rows:PITObservation[],asOf:string):PITQualityReport{
  const errors:string[]=[],warnings:string[]=[];
  const cutoff=instant(asOf);
  if(!finite(cutoff)) errors.push("asOf must be a valid ISO timestamp.");
  if(!Array.isArray(rows)||rows.length<1||rows.length>250000) errors.push("Dataset must contain 1–250,000 observations.");
  const seen=new Set<string>();let missing=0,future=0,duplicates=0,usable=0;
  const sources=new Set<string>(),currencies=new Set<string>(),adjustments=new Set<string>();
  for(const [i,r] of (Array.isArray(rows)?rows:[]).entries()){
    if(!r||!r.symbol?.trim()||!r.field?.trim()||!r.source?.trim()){errors.push(`Row ${i+1} is missing symbol, field or source provenance.`);continue;}
    const ot=instant(r.observationTime),at=instant(r.availableAt);
    if(!finite(ot)||!finite(at)||ot>at){errors.push(`Row ${i+1} has invalid temporal lineage: observationTime must not follow availableAt.`);continue;}
    if(finite(cutoff)&&at>cutoff)future++;
    const key=[r.symbol.toUpperCase(),r.field,r.observationTime].join("|");
    if(seen.has(key))duplicates++;else seen.add(key);
    if(r.value===null){missing++;}else if(!finite(r.value))errors.push(`Row ${i+1} has a non-finite value.`);else usable++;
    sources.add(r.source);if(r.currency)currencies.add(r.currency);if(r.adjustmentBasis)adjustments.add(r.adjustmentBasis);
  }
  if(future)errors.push(`${future} rows were not available as of the requested decision timestamp.`);
  if(duplicates)errors.push(`${duplicates} duplicate symbol/field/observation-time keys were found.`);
  if(missing/Math.max(1,rows.length)>.05)warnings.push("More than 5% of rows have missing values; investigate non-random missingness.");
  if(sources.size<2)warnings.push("Only one source is represented; independent source corroboration is unavailable.");
  if(currencies.size>1&&!rows.every(r=>r.currency))warnings.push("Mixed currencies exist and at least one row lacks currency metadata.");
  if(adjustments.size>1)warnings.push("Multiple adjustment bases exist; normalize corporate-action treatment before comparing prices or returns.");
  return {eligible:errors.length===0,rows:rows.length,usableRows:usable,missingValueRows:missing,futureAvailabilityRows:future,duplicateKeys:duplicates,sourceCoverage:sources.size,currencies:[...currencies].sort(),adjustmentBases:[...adjustments].sort(),errors,warnings};
}

export interface WalkForwardConfig { trainSize:number; validationSize:number; testSize:number; stepSize:number; purgeBars?:number; embargoBars?:number; maxFolds?:number; }
/** Expanding chronological folds. Purge/embargo gaps are explicit and never reused as labels. */
export function buildPurgedWalkForwardFolds(times:string[],cfg:WalkForwardConfig){
  assertStrictTimes(times,"Walk-forward timestamps");
  const {trainSize,validationSize,testSize,stepSize}=cfg,purge=cfg.purgeBars??0,embargo=cfg.embargoBars??0,max=cfg.maxFolds??50;
  if(!Number.isInteger(trainSize)||!Number.isInteger(validationSize)||!Number.isInteger(testSize)||!Number.isInteger(stepSize)||trainSize<30||validationSize<5||testSize<5||stepSize<1||![purge,embargo,max].every(Number.isInteger)||purge<0||embargo<0||max<1||max>100)
    throw new Error("Invalid walk-forward sizes, purge/embargo gaps or fold limit.");
  const folds:{fold:number;trainStart:number;trainEnd:number;validationStart:number;validationEnd:number;testStart:number;testEnd:number;purgedBars:number;embargoBars:number}[]=[];
  let testStart=trainSize+purge+validationSize+embargo;
  while(testStart+testSize<=times.length&&folds.length<max){
    const validationEnd=testStart-embargo,validationStart=validationEnd-validationSize;
    const trainEnd=validationStart-purge,trainStart=0;
    if(trainEnd-trainStart<30)break;
    folds.push({fold:folds.length+1,trainStart,trainEnd,validationStart,validationEnd,testStart,testEnd:testStart+testSize,purgedBars:purge,embargoBars:embargo});
    testStart+=stepSize;
  }
  if(!folds.length)throw new Error("Insufficient observations for one complete purged walk-forward fold.");
  const tested=new Set<number>();for(const fold of folds)for(let i=fold.testStart;i<fold.testEnd;i++)tested.add(i);
  return {folds,observations:times.length,uniqueTestBars:tested.size,foldGapBarsTotal:folds.reduce((s,f)=>s+f.purgedBars+f.embargoBars,0),coveragePct:tested.size/times.length*100,policy:"Expanding train; validation and test windows are chronological; explicit purge precedes validation and embargo separates validation from test.",warnings:["Overlapping test windows may occur when stepSize is smaller than testSize; aggregate inference must account for dependence.","This splitter does not purge event labels with variable horizons; callers must set gaps conservatively or supply an event-aware splitter."]};
}

export type AlphaObservation={time:string;symbol:string;signal:number;forwardReturn:number};
export function evaluateCrossSectionalAlpha(rows:AlphaObservation[]){
  if(rows.length<60||rows.length>250000||rows.some(r=>!r.symbol?.trim()||!finite(instant(r.time))||!finite(r.signal)||!finite(r.forwardReturn)||r.forwardReturn<=-1))throw new Error("Alpha evaluation requires 60–250,000 valid observations with finite signals and forward returns.");
  const grouped=new Map<string,AlphaObservation[]>(),seen=new Set<string>();
  for(const r of rows){const key=r.time+"|"+r.symbol.toUpperCase();if(seen.has(key))throw new Error("Alpha panel contains duplicate symbol/timestamp observations.");seen.add(key);const a=grouped.get(r.time)??[];a.push(r);grouped.set(r.time,a);}
  const dates=[...grouped.keys()].sort((a,b)=>instant(a)-instant(b));
  const daily=dates.map(time=>{const g=grouped.get(time)!;if(g.length<5)return {time,n:g.length,ic:null,rankIc:null,hitRate:null};const s=g.map(x=>x.signal),y=g.map(x=>x.forwardReturn);return {time,n:g.length,ic:Number.isFinite(pearson(s,y))?pearson(s,y):null,rankIc:Number.isFinite(pearson(ranks(s),ranks(y)))?pearson(ranks(s),ranks(y)):null,hitRate:g.filter(x=>(x.signal-mean(s))*(x.forwardReturn-mean(y))>0).length/g.length};});
  const valid=daily.filter(x=>x.ic!==null),ics=valid.map(x=>x.ic as number),rankIcs=valid.map(x=>x.rankIc as number),m=mean(ics),se=ics.length>1?std(ics)/Math.sqrt(ics.length):NaN;
  const bySymbol=new Map<string,number[]>();for(const r of rows){const a=bySymbol.get(r.symbol)??[];a.push(r.signal);bySymbol.set(r.symbol,a);}
  const dispersion=[...bySymbol.values()].map(v=>std(v)).filter(finite);
  return {observations:rows.length,dates:dates.length,validCrossSections:valid.length,meanInformationCoefficient:m,meanRankInformationCoefficient:mean(rankIcs),icTStatistic:se>0?m/se:null,positiveIcDateShare:ics.length?ics.filter(x=>x>0).length/ics.length:null,meanCrossSectionalHitRate:mean(valid.map(x=>x.hitRate as number)),signalDispersion:dispersion.length?mean(dispersion):null,interpretation:"Descriptive cross-sectional association only; not a causal estimate or proof of tradable alpha.",warnings:["Forward-return construction, delisting returns, overlapping labels, universe membership and publication lags must be independently validated.","The reported IC t-statistic is an unadjusted descriptive statistic; use HAC/Newey–West or block bootstrap for dependent dates.","Turnover, borrow, market impact, capacity and multiple-testing corrections are not inferred from this input."]};
}

export type PortfolioAssetInput={symbol:string;weight:number;timestamps:string[];returns:number[]};
export function decomposePortfolioRisk(assets:PortfolioAssetInput[],periodsPerYear:number){
  if(assets.length<2||assets.length>50||new Set(assets.map(a=>a.symbol.toUpperCase())).size!==assets.length||!Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366)throw new Error("Provide 2–50 unique assets and a valid annualization frequency.");
  const n=assets[0].returns.length,referenceTimes=assets[0].timestamps;
  if(n<30||assets.some(a=>!finite(a.weight)||a.returns.length!==n||a.timestamps.length!==n||a.returns.some(x=>!finite(x)||x<=-1)))throw new Error("Portfolio assets require timestamped finite returns with at least 30 observations.");
  assertStrictTimes(referenceTimes,"Portfolio return timestamps");
  if(assets.some(a=>a.timestamps.some((t,i)=>t!==referenceTimes[i])))throw new Error("Portfolio assets must have exactly aligned timestamps; do not align by array position alone.");
  const weights=assets.reduce((s,a)=>s+a.weight,0);if(Math.abs(weights-1)>1e-6)throw new Error("Portfolio weights must sum to one within 1e-6.");
  const mu=assets.map(a=>mean(a.returns)),cov=assets.map((a,i)=>assets.map((b,j)=>a.returns.reduce((s,x,t)=>s+(x-mu[i])*(b.returns[t]-mu[j]),0)/(n-1)));
  const w=assets.map(a=>a.weight),marginal=cov.map(row=>row.reduce((s,x,j)=>s+x*w[j],0)),variance=w.reduce((s,x,i)=>s+x*marginal[i],0);
  if(variance< -1e-10)throw new Error("Portfolio variance is materially negative; covariance estimate is invalid.");
  const vol=Math.sqrt(Math.max(0,variance)),contributions=assets.map((a,i)=>({symbol:a.symbol,weight:w[i],marginalVariance:marginal[i],varianceContribution:w[i]*marginal[i],volatilityContributionSharePct:variance>0?w[i]*marginal[i]/variance*100:null}));
  return {observations:n,weightSum:weights,annualizedVolatilityPct:vol*Math.sqrt(periodsPerYear)*100,annualizedVariance:variance*periodsPerYear,contributions,contributionSumError:Math.abs(contributions.reduce((s,x)=>s+x.varianceContribution,0)-variance),covarianceMatrix:cov,correlationMatrix:cov.map((row,i)=>row.map((v,j)=>{const d=Math.sqrt(Math.max(0,cov[i][i]*cov[j][j]));return d>0?v/d:null;})),warnings:["Risk contributions are ex-post sample estimates and may be negative for hedging positions.","This calculation excludes liquidity, nonlinear derivatives, FX conversion, financing and transaction costs."]};
}

export type RegimeObservation={time:string;return:number};
export function diagnoseMarketRegimes(rows:RegimeObservation[],window=20){
  assertStrictTimes(rows.map(r=>r.time),"Regime timestamps");
  if(rows.length<window*3||rows.length>10000||!Number.isInteger(window)||window<10||rows.some(r=>!finite(r.return)||r.return<=-1))throw new Error("Regime diagnostics require at least three valid rolling windows and returns greater than -100%.");
  const output=rows.map((r,i)=>{if(i+1<window)return {time:r.time,regime:"INSUFFICIENT_HISTORY",volatility:null,trend:null};const sample=rows.slice(i-window+1,i+1).map(x=>x.return),vol=std(sample)*Math.sqrt(252),growth=sample.reduce((a,x)=>a*(1+x),1),trend=growth-1;const regime=vol>=.3?(trend<0?"HIGH_VOL_DOWNTREND":"HIGH_VOL_UPTREND"):(trend<0?"LOW_VOL_DOWNTREND":"LOW_VOL_UPTREND");return {time:r.time,regime,volatility:vol,trend};});
  const counts:Record<string,number>={};for(const x of output)counts[x.regime]=(counts[x.regime]??0)+1;
  const transitions:Record<string,number>={};for(let i=1;i<output.length;i++){const k=output[i-1].regime+" -> "+output[i].regime;transitions[k]=(transitions[k]??0)+1;}
  return {window,annualization:252,observations:rows.length,classification:output,regimeCounts:counts,transitions,method:"Transparent rolling realized-volatility and compounded-trend heuristic; not a hidden Markov model.",warnings:["The 30% annualized volatility threshold is a configurable diagnostic convention, not a universal market boundary.","Classification uses only trailing observations; do not use incomplete current bars as finalized inputs.","Regime labels are descriptive and do not predict transitions."]};
}

export type ProbabilityLabel={probability:number;label:0|1};
export function evaluateProbabilisticModel(rows:ProbabilityLabel[],bins=10){
  if(rows.length<30||rows.length>250000||!Number.isInteger(bins)||bins<2||bins>50||rows.some(r=>!finite(r.probability)||r.probability<0||r.probability>1||(r.label!==0&&r.label!==1)))throw new Error("Model diagnostics require 30–250,000 valid probability/label pairs and 2–50 bins.");
  const sorted=[...rows].sort((a,b)=>a.probability-b.probability),positives=rows.filter(r=>r.label===1).length,negatives=rows.length-positives;
  const probabilityRanks=ranks(rows.map(r=>r.probability));
  const positiveRankSum=rows.reduce((s,r,i)=>s+(r.label===1?probabilityRanks[i]:0),0);
  const auc=positives&&negatives?(positiveRankSum-positives*(positives+1)/2)/(positives*negatives):null;
  const brier=mean(rows.map(r=>(r.probability-r.label)**2)),logLoss=-mean(rows.map(r=>r.label?Math.log(Math.max(1e-15,r.probability)):Math.log(Math.max(1e-15,1-r.probability))));
  const calibration=Array.from({length:bins},(_,i)=>{const lo=i/bins,hi=(i+1)/bins,group=rows.filter(r=>r.probability>=lo&&(i===bins-1?r.probability<=hi:r.probability<hi));return {bin:i+1,lower:lo,upper:hi,count:group.length,meanProbability:group.length?mean(group.map(r=>r.probability)):null,observedRate:group.length?mean(group.map(r=>r.label)):null};});
  const ece=calibration.reduce((s,b)=>s+(b.count/rows.length)*(b.count?Math.abs((b.meanProbability as number)-(b.observedRate as number)):0),0);
  return {observations:rows.length,positiveRate:positives/rows.length,auc,brier,logLoss,expectedCalibrationError:ece,calibration,thresholds:[.25,.5,.75].map(threshold=>{const tp=rows.filter(r=>r.probability>=threshold&&r.label===1).length,fp=rows.filter(r=>r.probability>=threshold&&r.label===0).length,fn=rows.filter(r=>r.probability<threshold&&r.label===1).length;return {threshold,precision:tp+fp?tp/(tp+fp):null,recall:tp+fn?tp/(tp+fn):null};}),warnings:["AUC is undefined when only one label class is present.","Calibration bins are equal-width and may be sparse; report uncertainty intervals before comparing models.","Evaluation is valid only when labels are matured, point-in-time aligned and untouched by training or model selection."]};
}

export type MultiAssetSeries={symbol:string;assetClass:string;observations:TimedValue[]};
export function analyzeSynchronousMultiAsset(assets:MultiAssetSeries[],minimumOverlap=30){
  if(assets.length<2||assets.length>50||!Number.isInteger(minimumOverlap)||minimumOverlap<10)throw new Error("Provide 2–50 assets and a minimum overlap of at least 10.");
  const maps=assets.map(a=>{assertStrictTimes(a.observations.map(x=>x.time),a.symbol+" timestamps");if(a.observations.some(x=>!finite(x.value)||x.value<=-1))throw new Error("Multi-asset values must be finite decimal returns greater than -100%.");return new Map(a.observations.map(x=>[x.time,x.value]));});
  const common=[...maps[0].keys()].filter(t=>maps.every(m=>m.has(t))).sort((a,b)=>instant(a)-instant(b));
  if(common.length<minimumOverlap)throw new Error("Insufficient exact timestamp overlap; do not forward-fill stale or non-synchronous observations.");
  const series=maps.map(m=>common.map(t=>m.get(t)!)),means=series.map(mean),cov=series.map((x,i)=>series.map((y,j)=>x.reduce((s,v,k)=>s+(v-means[i])*(y[k]-means[j]),0)/(common.length-1)));
  return {symbols:assets.map(a=>a.symbol),assetClasses:assets.map(a=>a.assetClass),commonObservationCount:common.length,coverageByAsset:assets.map((a,i)=>({symbol:a.symbol,originalObservations:a.observations.length,commonCoveragePct:common.length/a.observations.length*100})),commonStart:common[0],commonEnd:common[common.length-1],correlationMatrix:cov.map((row,i)=>row.map((v,j)=>{const d=Math.sqrt(Math.max(0,cov[i][i]*cov[j][j]));return d>0?v/d:null;})),warnings:["Exact timestamp intersection avoids implicit stale-price filling but can create selection bias when markets have different holidays or trading hours.","Convert all inputs to a common currency and consistent total-return basis before interpreting cross-asset dependence.","Pairwise estimates are descriptive and do not establish stable causal transmission."]};
}

export interface IntegratedResearchInput {
  asOf:string; pointInTimeRows:PITObservation[]; timestamps:string[];
  alphaObservations:AlphaObservation[]; portfolioAssets:PortfolioAssetInput[]; periodsPerYear:number;
  regimeReturns:RegimeObservation[]; modelPredictions:ProbabilityLabel[]; multiAssetSeries:MultiAssetSeries[];
}
export function runIntegratedResearch(input:IntegratedResearchInput){
  const data=auditPointInTimeDataset(input.pointInTimeRows,input.asOf);
  if(!data.eligible)throw new Error("Integrated research blocked by point-in-time data quality gates: "+data.errors.join(" "));
  const folds=buildPurgedWalkForwardFolds(input.timestamps,{trainSize:Math.max(30,Math.floor(input.timestamps.length*.5)),validationSize:Math.max(5,Math.floor(input.timestamps.length*.15)),testSize:Math.max(5,Math.floor(input.timestamps.length*.15)),stepSize:Math.max(5,Math.floor(input.timestamps.length*.1)),purgeBars:2,embargoBars:2});
  const alpha=evaluateCrossSectionalAlpha(input.alphaObservations);
  const portfolio=decomposePortfolioRisk(input.portfolioAssets,input.periodsPerYear);
  const regimes=diagnoseMarketRegimes(input.regimeReturns);
  const model=evaluateProbabilisticModel(input.modelPredictions);
  const multiAsset=analyzeSynchronousMultiAsset(input.multiAssetSeries);
  const warnings=[...data.warnings,...folds.warnings,...alpha.warnings,...portfolio.warnings,...regimes.warnings,...model.warnings,...multiAsset.warnings];
  return {schemaVersion:"integrated-research-v1",asOf:input.asOf,generatedAt:new Date().toISOString(),status:"COMPLETED_DIAGNOSTICS_NOT_INVESTMENT_ADVICE",qualityGates:{pointInTime:data.eligible,walkForwardFolds:folds.folds.length>=1,alphaSample:alpha.validCrossSections>=20,portfolioRisk:portfolio.observations>=30,regimeHistory:regimes.observations>=60,modelDiagnostics:model.observations>=30,multiAssetOverlap:multiAsset.commonObservationCount>=30},components:{data,folds,alpha,portfolio,regimes,model,multiAsset},warnings:[...new Set(warnings)],limitations:["The orchestrator composes deterministic diagnostics; it does not fetch licensed market data or verify vendor entitlements.","Walk-forward folds are generated but model fitting and signal regeneration must execute inside each fold in a strategy-specific runner.","No options surface, fixed-income curve, event-study or execution simulator is inferred from generic return inputs.","The regime classifier is an interpretable baseline, not an HMM or macroeconomic causal model.","Results must not be interpreted as forecasts or security recommendations."]};
}
