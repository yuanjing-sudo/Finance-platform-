/**
 * Alpha Arena: performance-weighted forecast aggregation across a fixed 16-model registry.
 *
 * Weights are learned only from matured, timestamped out-of-sample forecasts.
 * A model with insufficient evidence or negative benchmark-relative skill receives
 * zero production ensemble weight. The engine never fabricates model forecasts.
 */
export const ARENA_MODELS = [
  { id:'random_forest', name:'Random Forest', family:'Tree ensemble', role:'Nonlinear bagged baseline' },
  { id:'xgboost', name:'XGBoost', family:'Gradient boosting', role:'Regularized nonlinear tabular model' },
  { id:'catboost', name:'CatBoost', family:'Gradient boosting', role:'Categorical and mixed-data model' },
  { id:'ridge_factor', name:'Ridge Factor', family:'Linear factor', role:'Regularized cross-sectional factor model' },
  { id:'bayesian_regression', name:'Bayesian Regression', family:'Bayesian linear', role:'Posterior predictive distribution' },
  { id:'elastic_net', name:'Elastic Net', family:'Regularized linear', role:'Sparse correlated-factor model' },
  { id:'cross_sectional_rank', name:'Cross-sectional Rank', family:'Cross-sectional', role:'Relative security ranking' },
  { id:'momentum', name:'Momentum', family:'Trend', role:'Time-series and relative momentum' },
  { id:'mean_reversion', name:'Mean Reversion', family:'Reversal', role:'Short-horizon reversal hypothesis' },
  { id:'trend_following', name:'Trend Following', family:'Trend', role:'Persistence and breakout continuation' },
  { id:'arima', name:'ARIMA', family:'Time series', role:'Autoregressive return dynamics' },
  { id:'kalman_state_space', name:'Kalman State Space', family:'State space', role:'Time-varying latent return state' },
  { id:'hmm_regime', name:'HMM Regime', family:'Regime switching', role:'Regime-conditioned expected return' },
  { id:'quality_momentum', name:'Quality + Momentum', family:'Fundamental factor', role:'Quality and price-strength composite' },
  { id:'relative_value', name:'Relative Value', family:'Statistical arbitrage', role:'Residual and spread-based relative value' },
  { id:'neural_sequence', name:'Neural Sequence', family:'Neural network', role:'Sequence-based temporal representation' },
] as const;

export type ArenaModelId = typeof ARENA_MODELS[number]['id'];
export interface ArenaForecast {
  modelId: ArenaModelId;
  modelVersion: string;
  targetDefinition: string;
  benchmarkId: string;
  baseCurrency: string;
  sourceFingerprint: string;
  codeRevision: string;
  instrument: string;
  horizonDays: number;
  forecastAt: string;
  expectedExcessReturnPct: number;
  probabilityPositive: number;
}
export interface ArenaRealization extends ArenaForecast {
  actualExcessReturnPct: number;
  realizedAt: string;
}
export interface ArenaModelWeight {
  modelId: ArenaModelId;
  modelVersion: string | null;
  name: string;
  family: string;
  weight: number;
  status: 'WEIGHTED' | 'INSUFFICIENT_EVIDENCE' | 'UNDERPERFORMING_BASELINE';
  observations: number;
  independentCohorts: number;
  effectiveObservations: number;
  brierScore: number | null;
  baselineBrierScore: number | null;
  brierSkill: number | null;
  returnMaePct: number | null;
  zeroForecastMaePct: number | null;
  returnMaeSkill: number | null;
  compositeSkill: number | null;
  skillLower90: number | null;
  reliability: number;
  reason: string;
}
export interface ArenaConfig {
  minimumObservations?: number;
  priorStrength?: number;
  decayHalfLifeDays?: number;
  maximumModelWeight?: number;
  probabilitySkillShare?: number;
  modelVersions?: Partial<Record<ArenaModelId,string>>;
}
const DAY_MS = 86_400_000;
const clamp = (x:number,lo:number,hi:number) => Math.max(lo,Math.min(hi,x));
function finiteTime(value:string,label:string):number {
  const t=Date.parse(value);
  if(!Number.isFinite(t)) throw new Error(label+' must be a valid ISO-8601 timestamp.');
  return t;
}
function validateForecast(row:ArenaForecast):void {
  if(!ARENA_MODELS.some(m=>m.id===row.modelId)) throw new Error('Unknown arena model: '+String(row.modelId));
  if(typeof row.modelVersion!=='string'||! /^[A-Za-z0-9._+-]{1,64}$/.test(row.modelVersion))throw new Error('modelVersion must be a non-empty version identifier of at most 64 characters.');
  if(typeof row.targetDefinition!=='string'||! /^[A-Z0-9._:-]{1,80}$/.test(row.targetDefinition))throw new Error('targetDefinition must be a normalized identifier.');
  if(typeof row.benchmarkId!=='string'||! /^[A-Z0-9.^_:-]{1,32}$/.test(row.benchmarkId))throw new Error('benchmarkId must be a normalized benchmark identifier.');
  if(typeof row.baseCurrency!=='string'||! /^[A-Z]{3}$/.test(row.baseCurrency))throw new Error('baseCurrency must be a three-letter uppercase ISO currency.');
  if(typeof row.sourceFingerprint!=='string'||! /^sha256:[0-9a-f]{64}$/i.test(row.sourceFingerprint))throw new Error('sourceFingerprint must be a SHA-256 digest.');
  if(typeof row.codeRevision!=='string'||! /^[0-9a-f]{7,64}$/i.test(row.codeRevision))throw new Error('codeRevision must be a Git commit hash.');
  if(!/^[A-Z0-9.^_:-]{1,32}$/.test(row.instrument)) throw new Error('Instrument must be a normalized symbol or permanent identifier.');
  if(!Number.isInteger(row.horizonDays)||row.horizonDays<1||row.horizonDays>365) throw new Error('horizonDays must be between 1 and 365.');
  const forecastTime=finiteTime(row.forecastAt,'forecastAt');
  if(forecastTime>Date.now())throw new Error('Forecast timestamps cannot be in the future.');
  if(!Number.isFinite(row.expectedExcessReturnPct)||row.expectedExcessReturnPct < -100 || row.expectedExcessReturnPct > 500) throw new Error('Expected excess return must be between -100 and 500 percent.');
  if(!Number.isFinite(row.probabilityPositive)||row.probabilityPositive<0||row.probabilityPositive>1) throw new Error('probabilityPositive must be between zero and one.');
}
const arithmeticMean=(values:number[])=>values.length?values.reduce((sum,value)=>sum+value,0)/values.length:0;
function weightedMean(values:number[],weights:number[]):number|null {
  const total=weights.reduce((s,w)=>s+w,0);
  return total>0?values.reduce((s,v,i)=>s+v*weights[i],0)/total:null;
}
function cappedWeights(scores:number[],cap:number):number[] {
  const result=Array(scores.length).fill(0);
  let active=scores.map((score,index)=>({score,index})).filter(x=>x.score>0);
  let remaining=1;
  while(active.length&&remaining>1e-12){
    const total=active.reduce((s,x)=>s+x.score,0);
    if(total<=0)break;
    const capped=active.filter(x=>remaining*x.score/total>cap+1e-12);
    if(!capped.length){
      for(const x of active)result[x.index]+=remaining*x.score/total;
      remaining=0;break;
    }
    for(const x of capped){result[x.index]+=cap;remaining-=cap;}
    const ids=new Set(capped.map(x=>x.index));
    active=active.filter(x=>!ids.has(x.index));
  }
  return result;
}

/** Derive benchmark-relative model skill from matured, genuinely OOS forecast outcomes. */
export function calculateArenaWeights(
  observations:ArenaRealization[],
  asOf:string,
  config:ArenaConfig={},
):{asOf:string;weights:ArenaModelWeight[];status:'WEIGHTED'|'COLD_START'|'NO_VALIDATED_EDGE';totalMaturedObservations:number;effectiveModelCount:number;unallocatedWeight:number;methodology:Record<string,unknown>} {
  const asOfMs=finiteTime(asOf,'asOf');
  const minimum=config.minimumObservations??30;
  const prior=config.priorStrength??60;
  const inferredHorizon=observations[0]?.horizonDays??20;
  const halfLife=config.decayHalfLifeDays??Math.max(90,inferredHorizon*30);
  const cap=config.maximumModelWeight??.20;
  const probabilityShare=config.probabilitySkillShare??.65;
  if(!Number.isInteger(minimum)||minimum<10||minimum>500)throw new Error('minimumObservations must be 10–500.');
  if(!Number.isFinite(prior)||prior<1||prior>1000||!Number.isFinite(halfLife)||halfLife<1||halfLife>3650)throw new Error('Invalid arena prior strength or decay half-life.');
  if(!Number.isFinite(cap)||cap<.0625||cap>.20||!Number.isFinite(probabilityShare)||probabilityShare<0||probabilityShare>1)throw new Error('Invalid arena weight cap or skill mix.');
  const seen=new Set<string>();
  const valid=observations.filter(row=>{
    validateForecast(row);
    if(!Number.isFinite(row.actualExcessReturnPct)||row.actualExcessReturnPct < -100||row.actualExcessReturnPct>1000)throw new Error('Realized excess return is outside supported bounds.');
    const forecastMs=finiteTime(row.forecastAt,'forecastAt'), realizedMs=finiteTime(row.realizedAt,'realizedAt');
    if(realizedMs<=forecastMs||realizedMs>asOfMs)throw new Error('Realization must occur after its forecast and no later than the scoring asOf timestamp.');
    if((realizedMs-forecastMs)/DAY_MS < row.horizonDays)throw new Error('A forecast cannot be scored before its full stated horizon has elapsed.');
    const key=[row.modelId,row.instrument,row.horizonDays,row.forecastAt].join('|');
    if(seen.has(key))throw new Error('Duplicate model/instrument/horizon/forecast timestamp in arena evaluation data.');
    seen.add(key);return true;
  });
  const horizonSet=new Set(valid.map(x=>x.horizonDays));
  if(horizonSet.size>1)throw new Error('Calculate weights separately for each forecast horizon; mixed horizons are not comparable.');
  for(const [field,label] of [['targetDefinition','target definition'],['benchmarkId','benchmark'],['baseCurrency','base currency']] as const){if(new Set(valid.map(x=>x[field])).size>1)throw new Error('Cannot mix '+label+' values in one arena allocation.');}
  const prevalence=valid.length?valid.filter(x=>x.actualExcessReturnPct>0).length/valid.length:.5;
  const modelStats=ARENA_MODELS.map(model=>{
    const allModelRows=valid.filter(x=>x.modelId===model.id);
    const selectedVersion=config.modelVersions?.[model.id]??allModelRows.slice().sort((a,b)=>finiteTime(b.forecastAt,'forecastAt')-finiteTime(a.forecastAt,'forecastAt'))[0]?.modelVersion;
    const rows=allModelRows.filter(x=>x.modelVersion===selectedVersion);
    // Collapse each forecast date into one cross-sectional cohort, then retain only
    // cohorts whose forecast windows do not overlap. This prevents daily 20-day
    // forecasts from masquerading as hundreds of independent observations.
    const byDate=new Map<string,{time:number;rows:ArenaRealization[]}>();
    for(const row of rows){
      const date=new Date(finiteTime(row.forecastAt,'forecastAt')).toISOString().slice(0,10);
      const cohort=byDate.get(date)??{time:Date.parse(date+'T00:00:00.000Z'),rows:[]};
      cohort.rows.push(row);byDate.set(date,cohort);
    }
    const horizonMs=(rows[0]?.horizonDays??inferredHorizon)*DAY_MS;
    const candidates=[...byDate.values()].sort((a,b)=>a.time-b.time);
    const independent:Array<{time:number;rows:ArenaRealization[]}>=[];let lastSelected=-Infinity;
    for(const cohort of candidates)if(cohort.time>=lastSelected+horizonMs){independent.push(cohort);lastSelected=cohort.time;}
    const scoredRows=independent.flatMap(cohort=>cohort.rows);
    const decay=scoredRows.map(x=>Math.exp(-Math.LN2*((asOfMs-finiteTime(x.realizedAt,'realizedAt'))/DAY_MS)/halfLife));
    const brier=weightedMean(scoredRows.map(x=>(x.probabilityPositive-(x.actualExcessReturnPct>0?1:0))**2),decay);
    const mae=weightedMean(scoredRows.map(x=>Math.abs(x.expectedExcessReturnPct-x.actualExcessReturnPct)),decay);
    const zeroMae=weightedMean(scoredRows.map(x=>Math.abs(x.actualExcessReturnPct)),decay);
    const modelPrevalence=weightedMean(scoredRows.map(x=>x.actualExcessReturnPct>0?1:0),decay)??prevalence;
    const localBaseline=modelPrevalence*(1-modelPrevalence);
    const brierSkill=brier!==null&&localBaseline>1e-12?1-brier/localBaseline:null;
    const returnMaeSkill=mae!==null&&zeroMae!==null&&zeroMae>1e-12?1-mae/zeroMae:null;
    const rowSkills=scoredRows.map(row=>{
      const actual=row.actualExcessReturnPct,outcome=actual>0?1:0;
      const rowBrier=(row.probabilityPositive-outcome)**2;
      const rowBrierSkill=localBaseline>1e-12?1-rowBrier/localBaseline:0;
      const rowMaeSkill=Math.abs(actual)>1e-9?1-Math.abs(row.expectedExcessReturnPct-actual)/Math.abs(actual):0;
      return clamp(probabilityShare*rowBrierSkill+(1-probabilityShare)*rowMaeSkill,-5,1);
    });
    const clusterSkills:number[]=[],clusterWeights:number[]=[];let cursor=0;
    for(const cohort of independent){
      const n=cohort.rows.length,localSkills=rowSkills.slice(cursor,cursor+n),localDecay=decay.slice(cursor,cursor+n);
      clusterSkills.push(weightedMean(localSkills,localDecay)??0);
      clusterWeights.push(arithmeticMean(localDecay));
      cursor+=n;
    }
    const effective=clusterWeights.reduce((s,w)=>s+w,0)**2/Math.max(1e-15,clusterWeights.reduce((s,w)=>s+w*w,0));
    const clusterMean=weightedMean(clusterSkills,clusterWeights);
    const weightedVariance=clusterWeights.reduce((sum,w,i)=>sum+w*(clusterSkills[i]-(clusterMean??0))**2,0)/Math.max(1e-12,clusterWeights.reduce((sum,w)=>sum+w,0));
    const standardError=Math.sqrt(weightedVariance/Math.max(1,effective));
    const compositeSkill=clusterMean;
    const skillLower90=compositeSkill===null?null:compositeSkill-1.645*standardError;
    const reliability=effective/(effective+prior);
    const eligible=rows.length>=minimum&&independent.length>=minimum&&effective>=minimum*.65&&compositeSkill!==null&&skillLower90!==null&&skillLower90>0;
    const status:ArenaModelWeight['status']=eligible?'WEIGHTED':rows.length<minimum||independent.length<minimum||effective<minimum*.65?'INSUFFICIENT_EVIDENCE':'UNDERPERFORMING_BASELINE';
    return {model,modelVersion:selectedVersion??null,rows,observations:rows.length,independentCohorts:independent.length,effective,brier,localBaseline,brierSkill,mae,zeroMae,returnMaeSkill,compositeSkill,skillLower90,reliability,eligible,status};
  });
  const eligible=modelStats.filter(x=>x.eligible);
  const scores=eligible.map(x=>Math.exp(clamp(x.compositeSkill!*4,-4,4))*x.reliability);
  const capped=cappedWeights(scores,cap);
  const weightById=new Map(eligible.map((x,i)=>[x.model.id,capped[i]]));
  const weights:ArenaModelWeight[]=modelStats.map(x=>({
    modelId:x.model.id,modelVersion:x.modelVersion,name:x.model.name,family:x.model.family,weight:weightById.get(x.model.id)??0,status:x.status,
    observations:x.observations,independentCohorts:x.independentCohorts,effectiveObservations:Number(x.effective.toFixed(2)),
    brierScore:x.brier===null?null:Number(x.brier.toFixed(6)),
    baselineBrierScore:x.rows.length?Number(x.localBaseline.toFixed(6)):null,
    brierSkill:x.brierSkill===null?null:Number(x.brierSkill.toFixed(6)),
    returnMaePct:x.mae===null?null:Number(x.mae.toFixed(6)),
    zeroForecastMaePct:x.zeroMae===null?null:Number(x.zeroMae.toFixed(6)),
    returnMaeSkill:x.returnMaeSkill===null?null:Number(x.returnMaeSkill.toFixed(6)),
    compositeSkill:x.compositeSkill===null?null:Number(x.compositeSkill.toFixed(6)),
    skillLower90:x.skillLower90===null?null:Number(x.skillLower90.toFixed(6)),
    reliability:Number(x.reliability.toFixed(4)),
    reason:x.status==='WEIGHTED'?'Positive benchmark-relative skill across non-overlapping forecast-date cohorts; its one-sided 90% cohort lower bound is above zero.':x.status==='INSUFFICIENT_EVIDENCE'?'Not enough matured, decayed OOS evidence to receive a weight.':'Evidence does not establish positive benchmark-relative skill at the configured confidence threshold.',
  }));
  const totalWeight=weights.reduce((s,x)=>s+x.weight,0);
  const hasSufficientModelEvidence=modelStats.some(x=>x.rows.length>=minimum&&x.independentCohorts>=minimum&&x.effective>=minimum*.65);
  const status=eligible.length?'WEIGHTED':hasSufficientModelEvidence?'NO_VALIDATED_EDGE':'COLD_START';
  return {
    asOf,weights,status,totalMaturedObservations:valid.length,effectiveModelCount:eligible.length,
    unallocatedWeight:Number(Math.max(0,1-totalWeight).toFixed(6)),
    methodology:{metric:'65% Brier skill + 35% return-MAE skill by default',baseline:'Within-horizon unconditional prevalence for Brier and zero-return forecast for MAE',weighting:'Non-overlapping forecast-date cohorts, equal-weighted cross-sectional cohort skill, exponentially decayed cluster-level effective sample size, one-sided 90% cluster lower-bound gate and hard per-model cap',decayHalfLifeDays:halfLife,priorStrength:prior,minimumIndependentCohorts:minimum,maximumModelWeight:cap,overlappingForecasts:'Daily forecasts are collapsed into date cohorts and only cohorts separated by at least the full forecast horizon are used for weighting. This reduces serial overlap; it does not eliminate residual dependence across time blocks or all cross-sectional common-factor dependence.',limitations:'Weights are descriptive adaptive research weights, not proof of alpha or a guarantee of future performance.'},
  };
}

export function combineArenaForecasts(
  forecasts:ArenaForecast[],
  allocation:ReturnType<typeof calculateArenaWeights>,
):{status:'ENSEMBLE_AVAILABLE'|'NO_VALIDATED_EDGE'|'COLD_START';instruments:Array<{instrument:string;horizonDays:number;expectedExcessReturnPct:number|null;probabilityPositive:number|null;modelDispersionPct:number|null;allocatedWeight:number;unallocatedWeight:number;contributors:Array<{modelId:ArenaModelId;weight:number;expectedExcessReturnPct:number;probabilityPositive:number}>}>;weights:ArenaModelWeight[]} {
  if(!forecasts.length||forecasts.length>8000)throw new Error('Provide 1–8,000 current forecasts.');
  forecasts.forEach(validateForecast);
  const keys=new Set<string>();
  for(const row of forecasts){const key=[row.instrument,row.horizonDays,row.modelId].join('|');if(keys.has(key))throw new Error('Duplicate current forecast for one instrument, horizon and model.');keys.add(key);}
  const horizons=new Set(forecasts.map(x=>x.horizonDays));
  if(horizons.size!==1)throw new Error('A single ensemble request must use one forecast horizon.');
  const weightMap=new Map(allocation.weights.map(x=>[x.modelId,x.weight]));
  for(const [field,label] of [['targetDefinition','target definition'],['benchmarkId','benchmark'],['baseCurrency','base currency']] as const){if(new Set(forecasts.map(x=>x[field])).size!==1)throw new Error('A single arena run cannot mix '+label+' values.');}
  for(const model of ARENA_MODELS){const versions=new Set(forecasts.filter(x=>x.modelId===model.id).map(x=>x.modelVersion));if(versions.size>1)throw new Error('A single arena run cannot mix model versions for '+model.id+'.');}
  const instruments=[...new Set(forecasts.map(x=>x.instrument))].map(instrument=>{
    const rows=forecasts.filter(x=>x.instrument===instrument);
    if(new Set(rows.map(x=>x.forecastAt)).size!==1)throw new Error('All model forecasts for an instrument must share the same forecastAt timestamp.');
    const contributors=rows.map(row=>({modelId:row.modelId,weight:weightMap.get(row.modelId)??0,expectedExcessReturnPct:row.expectedExcessReturnPct,probabilityPositive:row.probabilityPositive})).filter(x=>x.weight>0);
    const allocatedWeight=contributors.reduce((s,x)=>s+x.weight,0);
    const unallocatedWeight=Math.max(0,1-allocatedWeight);
    const expected=allocatedWeight>0?contributors.reduce((s,x)=>s+x.weight*x.expectedExcessReturnPct,0):null;
    const probability=allocatedWeight>0?contributors.reduce((s,x)=>s+x.weight*x.probabilityPositive,0)+unallocatedWeight*.5:null;
    const modelMean=allocatedWeight>0?contributors.reduce((s,x)=>s+x.weight*x.expectedExcessReturnPct,0)/allocatedWeight:null;
    const dispersion=allocatedWeight>0?Math.sqrt(contributors.reduce((s,x)=>s+x.weight*(x.expectedExcessReturnPct-modelMean!)**2,0)/allocatedWeight):null;
    return {instrument,horizonDays:rows[0].horizonDays,expectedExcessReturnPct:expected===null?null:Number(expected.toFixed(6)),probabilityPositive:probability===null?null:Number(clamp(probability,0,1).toFixed(6)),modelDispersionPct:dispersion===null?null:Number(dispersion.toFixed(6)),allocatedWeight:Number(allocatedWeight.toFixed(6)),unallocatedWeight:Number(unallocatedWeight.toFixed(6)),contributors};
  });
  const status=allocation.status==='COLD_START'?'COLD_START':allocation.status==='NO_VALIDATED_EDGE'||instruments.every(x=>x.allocatedWeight===0)?'NO_VALIDATED_EDGE':'ENSEMBLE_AVAILABLE';
  return {status,instruments,weights:allocation.weights};
}
