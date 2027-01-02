/**
 * Robustness diagnostics for nested chronological research.
 * All regime labels are backward-looking; bootstrap resampling preserves short-range dependence.
 */
export interface RobustnessCandidate {
  id:string; momentumLookback:number; volatilityLookback:number; topK:number;
  minimumMomentum:number; maximumWeight:number; maximumGrossExposure:number;
  rebalanceEvery:number; minimumAverageDollarVolume:number;
}
export interface RobustnessFold {
  fold:number; selectedCandidate:string; strategyReturns:number[]; benchmarkReturns:number[];
  candidateRanking:{candidateId:string;selectionScore:number;worstDrawdownPct:number}[];
}
const mean=(x:number[])=>x.length?x.reduce((a,b)=>a+b,0)/x.length:0;
const variance=(x:number[])=>x.length>1?x.reduce((s,v)=>s+(v-mean(x))**2,0)/(x.length-1):0;
const compound=(x:number[])=>x.reduce((nav,r)=>nav*(1+r),1)-1;
const sharpe=(x:number[],periods:number,rf:number)=>{
  const dailyRf=Math.pow(1+rf,1/periods)-1,ex=x.map(r=>r-dailyRf),sd=Math.sqrt(variance(ex));
  return sd>0?mean(ex)/sd*Math.sqrt(periods):null;
};
const perObservationSharpe=(x:number[],periods:number,rf:number)=>{
  const dailyRf=Math.pow(1+rf,1/periods)-1,ex=x.map(r=>r-dailyRf),sd=Math.sqrt(variance(ex));
  return sd>0?mean(ex)/sd:null;
};
const maxDrawdown=(x:number[])=>{
  let nav=1,peak=1,dd=0;for(const r of x){nav*=1+r;peak=Math.max(peak,nav);dd=Math.min(dd,nav/peak-1);}return -dd*100;
};
function quantile(x:number[],p:number){
  const a=[...x].sort((u,v)=>u-v),k=(a.length-1)*p,lo=Math.floor(k),hi=Math.ceil(k);
  return a[lo]+(a[hi]-a[lo])*(k-lo);
}
function bootstrapMeanCI(activeSegments:number[][],periods:number,seed:number,reps=1000){
  const segments=activeSegments.filter(segment=>segment.length>0);
  const active=segments.flat(),total=active.length;
  const blockLengths=segments.map(segment=>Math.min(segment.length,Math.max(1,Math.ceil(Math.pow(segment.length,1/3)))));
  if(total*reps>50_000_000)throw new Error("Fold-isolated robustness bootstrap exceeds the 50-million observation-resample budget.");
  if(total<30)return {
    available:false,reason:"At least 30 active daily observations are required.",
    observations:total,replicates:0,blockLength:null,foldBlockLengths:blockLengths,
    annualizedMeanActiveBps:null,confidenceInterval95Bps:null,probabilityPositive:null,
    foldBoundaryTreatment:"Each outer fold is sampled independently; no block crosses a fold boundary.",
  };
  let state=seed>>>0;if(!state)state=0x9e3779b9;
  const random=()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/4294967296;};
  const samples:number[]=[];
  for(let b=0;b<reps;b++){
    let sum=0;
    for(let segmentIndex=0;segmentIndex<segments.length;segmentIndex++){
      const segment=segments[segmentIndex],blockLength=blockLengths[segmentIndex];
      let filled=0;
      while(filled<segment.length){
        const start=Math.floor(random()*segment.length),take=Math.min(blockLength,segment.length-filled);
        for(let j=0;j<take;j++)sum+=segment[(start+j)%segment.length];
        filled+=take;
      }
    }
    samples.push(sum/total*periods*10000);
  }
  return {
    available:true,observations:total,replicates:reps,blockLength:Math.max(...blockLengths),
    foldBlockLengths:blockLengths,foldCount:segments.length,
    annualizedMeanActiveBps:mean(active)*periods*10000,
    confidenceInterval95Bps:[quantile(samples,.025),quantile(samples,.975)],
    probabilityPositive:samples.filter(x=>x>0).length/reps,
    foldBoundaryTreatment:"Each outer fold is resampled independently; no block crosses a fold boundary.",
  };
}
function parameterSurfaces(candidates:RobustnessCandidate[],folds:RobustnessFold[]){
  const dimensions=["momentumLookback","volatilityLookback","topK","minimumMomentum","maximumWeight","maximumGrossExposure","rebalanceEvery","minimumAverageDollarVolume"] as const;
  const rows=folds.flatMap(f=>f.candidateRanking.map(r=>({candidateId:r.candidateId,score:r.selectionScore,drawdown:r.worstDrawdownPct,fold:f.fold})));
  const summarize=(key:string,value:string|number)=>{
    const ids=new Set(candidates.filter(c=>String(c[key as keyof RobustnessCandidate])===String(value)).map(c=>c.id));
    const x=rows.filter(r=>ids.has(r.candidateId));
    return {value,candidateCount:ids.size,foldCandidateObservations:x.length,meanSelectionScore:x.length?mean(x.map(r=>r.score)):null,meanWorstDrawdownPct:x.length?mean(x.map(r=>r.drawdown)):null,selectionCount:folds.filter(f=>ids.has(f.selectedCandidate)).length};
  };
  const oneDimensional=Object.fromEntries(dimensions.map(key=>[key,[...new Set(candidates.map(c=>c[key]))].sort((a,b)=>Number(a)-Number(b)).map(v=>summarize(key,v))]));
  const momentumVolatilitySurface=[...new Set(candidates.map(c=>c.momentumLookback))].sort((a,b)=>a-b).map(momentumLookback=>({
    momentumLookback,
    cells:[...new Set(candidates.filter(c=>c.momentumLookback===momentumLookback).map(c=>c.volatilityLookback))].sort((a,b)=>a-b).map(volatilityLookback=>{
      const ids=new Set(candidates.filter(c=>c.momentumLookback===momentumLookback&&c.volatilityLookback===volatilityLookback).map(c=>c.id));
      const x=rows.filter(r=>ids.has(r.candidateId));
      return {volatilityLookback,candidateCount:ids.size,observations:x.length,meanSelectionScore:x.length?mean(x.map(r=>r.score)):null,selectedCount:folds.filter(f=>ids.has(f.selectedCandidate)).length};
    })
  }));
  return {oneDimensional,momentumVolatilitySurface,interpretation:"Descriptive inner-validation sensitivity only; sparse cells and correlated candidate configurations are not independent experiments."};
}
export function buildResearchRobustness(folds:RobustnessFold[],candidates:RobustnessCandidate[],periodsPerYear:number,annualRiskFreeRate:number,seed:number){
  if(!Array.isArray(folds)||folds.length<2||folds.length>50||
     !Array.isArray(candidates)||candidates.length<1||candidates.length>500||
     !Number.isInteger(periodsPerYear)||periodsPerYear<1||periodsPerYear>366||
     !Number.isFinite(annualRiskFreeRate)||annualRiskFreeRate<=-.99||annualRiskFreeRate>1||
     !Number.isInteger(seed)||seed<0||seed>0xffffffff){
    throw new Error("Invalid robustness fold, candidate, annualization, risk-free or seed inputs.");
  }
  const candidateIds=new Set<string>();
  for(const candidate of candidates){
    if(!candidate||typeof candidate.id!=="string"||!candidate.id.trim()||candidate.id!==candidate.id.trim()||candidate.id.length>120||candidateIds.has(candidate.id)||
       !Number.isInteger(candidate.momentumLookback)||candidate.momentumLookback<2||candidate.momentumLookback>1000||
       !Number.isInteger(candidate.volatilityLookback)||candidate.volatilityLookback<2||candidate.volatilityLookback>1000||
       !Number.isInteger(candidate.topK)||candidate.topK<1||candidate.topK>100||
       !Number.isFinite(candidate.minimumMomentum)||candidate.minimumMomentum< -1||candidate.minimumMomentum>1||
       !Number.isFinite(candidate.maximumWeight)||candidate.maximumWeight<=0||candidate.maximumWeight>1||
       !Number.isFinite(candidate.maximumGrossExposure)||candidate.maximumGrossExposure<=0||candidate.maximumGrossExposure>10||
       !Number.isInteger(candidate.rebalanceEvery)||candidate.rebalanceEvery<1||candidate.rebalanceEvery>250||
       !Number.isFinite(candidate.minimumAverageDollarVolume)||candidate.minimumAverageDollarVolume<0){
      throw new Error("Robustness candidates contain duplicate IDs or invalid strategy parameters.");
    }
    candidateIds.add(candidate.id);
  }
  const foldIds=new Set<number>();
  let previousFold=-Infinity;
  for(const fold of folds){
    if(!fold||!Number.isInteger(fold.fold)||fold.fold<=previousFold||foldIds.has(fold.fold)||
       !candidateIds.has(fold.selectedCandidate)||!Array.isArray(fold.strategyReturns)||!Array.isArray(fold.benchmarkReturns)||
       fold.strategyReturns.length<1||fold.strategyReturns.length!==fold.benchmarkReturns.length||
       fold.strategyReturns.length>100000||
       fold.strategyReturns.some(value=>!Number.isFinite(value)||value<=-1)||
       fold.benchmarkReturns.some(value=>!Number.isFinite(value)||value<=-1)||
       !Array.isArray(fold.candidateRanking)||fold.candidateRanking.length!==candidates.length){
      throw new Error("Robustness folds must be chronological, aligned and reference the complete candidate family.");
    }
    const rankedIds=new Set<string>();
    for(const row of fold.candidateRanking){
      if(!row||!candidateIds.has(row.candidateId)||rankedIds.has(row.candidateId)||
         !Number.isFinite(row.selectionScore)||!Number.isFinite(row.worstDrawdownPct)||
         row.worstDrawdownPct<0||row.worstDrawdownPct>100){
        throw new Error("Robustness candidate rankings contain invalid or duplicate evidence.");
      }
      rankedIds.add(row.candidateId);
    }
    if(rankedIds.size!==candidateIds.size)throw new Error("Every robustness fold must rank every candidate exactly once.");
    foldIds.add(fold.fold);
    previousFold=fold.fold;
  }
  const activeSegments:number[][]=[];
  const regimes:Record<string,{strategy:number[];benchmark:number[]}>={};
  for(const fold of folds){
    const active=fold.strategyReturns.map((r,i)=>r-fold.benchmarkReturns[i]);
    activeSegments.push(active);
    // Reset rolling history at each outer fold boundary; only prior benchmark observations label today's regime.
    for(let i=20;i<fold.benchmarkReturns.length;i++){
      const history=fold.benchmarkReturns.slice(i-20,i),trend=compound(history);
      const annualVol=Math.sqrt(variance(history))*Math.sqrt(periodsPerYear);
      const trendLabel=trend>=0?"positive-trend":"negative-trend";
      const volLabel=annualVol>=.20?"high-volatility":"low-volatility";
      const key=trendLabel+"/"+volLabel;
      (regimes[key]??={strategy:[],benchmark:[]}).strategy.push(fold.strategyReturns[i]);
      regimes[key].benchmark.push(fold.benchmarkReturns[i]);
    }
  }
  const regimeConditionedPerformance=Object.entries(regimes).sort(([a],[b])=>a.localeCompare(b)).map(([regime,x])=>({
    regime,observations:x.strategy.length,
    strategyMeanReturnPct:mean(x.strategy)*100,
    benchmarkMeanReturnPct:mean(x.benchmark)*100,
    activeMeanBps:mean(x.strategy.map((r,i)=>r-x.benchmark[i]))*10000,
    perObservationSharpe:perObservationSharpe(x.strategy,periodsPerYear,annualRiskFreeRate),
    minimumSampleMet:x.strategy.length>=20,
  }));
  const foldStats=folds.map(f=>({
    fold:f.fold,selectedCandidate:f.selectedCandidate,observations:f.strategyReturns.length,
    strategyTotalReturnPct:compound(f.strategyReturns)*100,benchmarkTotalReturnPct:compound(f.benchmarkReturns)*100,
    excessTotalReturnPct:(compound(f.strategyReturns)-compound(f.benchmarkReturns))*100,
    annualizedSharpe:sharpe(f.strategyReturns,periodsPerYear,annualRiskFreeRate),
    maxDrawdownPct:maxDrawdown(f.strategyReturns)
  }));
  const selected=folds.map(f=>f.selectedCandidate),counts=new Map<string,number>();
  selected.forEach(id=>counts.set(id,(counts.get(id)??0)+1));
  const transitions=selected.slice(1).filter((id,i)=>id!==selected[i]).length;
  const positive=foldStats.filter(f=>f.excessTotalReturnPct>0).length;
  const sharpeValues=foldStats.map(f=>f.annualizedSharpe).filter((x):x is number=>x!==null);
  return {
    regimeConditionedPerformance,
    walkForwardStability:{folds:foldStats,positiveExcessFoldPct:folds.length?positive/folds.length*100:null,
      meanFoldSharpe:sharpeValues.length?mean(sharpeValues):null,foldSharpeDispersion:sharpeValues.length>1?Math.sqrt(variance(sharpeValues)):null,
      candidateSelectionFrequency:[...counts.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([candidateId,count])=>({candidateId,count,frequencyPct:count/folds.length*100})),
      candidateSelectionTransitions:transitions,selectionTransitionRatePct:folds.length>1?transitions/(folds.length-1)*100:0},
    parameterSensitivity:parameterSurfaces(candidates,folds),
    activeReturnBootstrap:bootstrapMeanCI(activeSegments,periodsPerYear,seed),
    regimeMethodology:"Trailing 20 benchmark sessions, calculated using observations strictly before the labelled session; trend is positive/negative by compounded return and volatility is high at 20% annualized. History resets at each outer fold.",
    caveats:["Regime buckets are descriptive and may be underpowered; minimumSampleMet flags buckets below 20 observations.",
      "Regime observations are non-contiguous; reported mean returns and Sharpe are descriptive and no cumulative return/drawdown is compounded across separate regime episodes.",
      "Parameter surfaces summarize inner-validation candidate scores and are not an independent out-of-sample test.",
      "Moving-block bootstrap confidence intervals resample within each outer fold and do not join disjoint OOS folds.",
      "Walk-forward stability is based on the available outer folds; a small number of folds is weak evidence."]
  };
}
export interface IndependentMarketExperiment {
  marketId:string; currency:string; inputSha256:string; candidateFamilySha256:string;
  sourceDatasetIds:string[]; dailyReturns:number[]; benchmarkDailyReturns:number[];
  periodsPerYear:number; annualRiskFreeRate:number;
}
export function analyzeIndependentMarketExperiments(experiments:IndependentMarketExperiment[]){
  if(!Array.isArray(experiments)||experiments.length<2||experiments.length>10)
    throw new Error("Cross-market analysis requires an array of 2–10 independently run market experiments.");
  const marketIds=new Set<string>();
  const normalizedDatasets=new Map<string,string>();
  for(const x of experiments){
    if(!x||typeof x.marketId!=="string"||!x.marketId.trim()||x.marketId!==x.marketId.trim()||x.marketId.length>80||
       marketIds.has(x.marketId.toUpperCase())||typeof x.currency!=="string"||!/^([A-Z]{3})$/.test(x.currency)||
       typeof x.inputSha256!=="string"||!/^([a-f0-9]{64})$/.test(x.inputSha256)||
       typeof x.candidateFamilySha256!=="string"||!/^([a-f0-9]{64})$/.test(x.candidateFamilySha256)||
       !Array.isArray(x.dailyReturns)||!Array.isArray(x.benchmarkDailyReturns)||
       x.dailyReturns.length!==x.benchmarkDailyReturns.length||x.dailyReturns.length<30||x.dailyReturns.length>100_000||
       !Array.isArray(x.sourceDatasetIds)||x.sourceDatasetIds.length===0||x.sourceDatasetIds.length>100||
       x.sourceDatasetIds.some(id=>typeof id!=="string"||!id.trim()||id!==id.trim()||id.length>120)||
       new Set(x.sourceDatasetIds.map(id=>id.toLowerCase())).size!==x.sourceDatasetIds.length||
       !Number.isInteger(x.periodsPerYear)||x.periodsPerYear<1||x.periodsPerYear>366||
       !Number.isFinite(x.annualRiskFreeRate)||x.annualRiskFreeRate<=-.99||x.annualRiskFreeRate>1||
       x.dailyReturns.some(v=>!Number.isFinite(v)||v<=-1)||x.benchmarkDailyReturns.some(v=>!Number.isFinite(v)||v<=-1)){
      throw new Error("Each market needs valid identifiers, fingerprints, currency and 30–100,000 aligned finite daily returns.");
    }
    marketIds.add(x.marketId.toUpperCase());
  }
  if(new Set(experiments.map(x=>x.candidateFamilySha256)).size!==1)
    throw new Error("Cross-market experiments must use the identical candidate-family fingerprint.");
  if(new Set(experiments.map(x=>x.inputSha256)).size!==experiments.length)
    throw new Error("Each market must have a distinct experiment input fingerprint.");
  for(const e of experiments)for(const id of e.sourceDatasetIds){
    const key=id.toLowerCase(),prior=normalizedDatasets.get(key);
    if(prior)throw new Error("Source dataset overlap detected between "+prior+" and "+e.marketId+".");
    normalizedDatasets.set(key,e.marketId);
  }
  const markets=experiments.map(e=>{
    const active=e.dailyReturns.map((r,i)=>r-e.benchmarkDailyReturns[i]);
    return {marketId:e.marketId,currency:e.currency,observations:active.length,strategyTotalReturnPct:compound(e.dailyReturns)*100,
      benchmarkTotalReturnPct:compound(e.benchmarkDailyReturns)*100,excessTotalReturnPct:(compound(e.dailyReturns)-compound(e.benchmarkDailyReturns))*100,
      meanDailyActiveBps:mean(active)*10000,annualizedMeanActiveBps:mean(active)*e.periodsPerYear*10000,
      annualizedSharpe:sharpe(e.dailyReturns,e.periodsPerYear,e.annualRiskFreeRate),sourceDatasetIds:e.sourceDatasetIds};
  });
  const excess=markets.map(x=>x.excessTotalReturnPct);
  return {status:"evaluated",marketCount:markets.length,markets,
    positiveExcessMarketPct:markets.filter(x=>x.excessTotalReturnPct>0).length/markets.length*100,
    medianMarketExcessReturnPct:quantile(excess,.5),worstMarketExcessReturnPct:Math.min(...excess),
    identicalCandidateFamilyRequired:true,sourceDatasetOverlapChecked:true,
    aggregation:"Markets are reported separately and summarized with equal-market statistics; daily returns are not pooled across different calendars or currencies.",
    caveats:["Distinct market labels and dataset IDs are supplied metadata and do not independently prove economic or vendor independence.","Local-currency percentage returns are compared; FX translation and cross-market portfolio allocation are not modelled.","Cross-market consistency is corroborative evidence, not a substitute for chronological OOS testing within each market."]};
}
