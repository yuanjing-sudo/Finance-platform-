/**
 * Multi-asset base-currency normalization.
 *
 * FX quote convention is explicit: basePerLocal is units of the chosen base
 * currency for one unit of the asset's local currency. Returns are aligned on
 * a common timestamp intersection; no forward filling or silent FX inversion.
 */
export type TimedReturn = { time:string; return:number; availableAt:string; ingestedAt:string };
export type FXLevel = { time:string; basePerLocal:number; availableAt:string; ingestedAt:string };
export type MultiAssetSeries = { symbol:string; currency:string; observations:TimedReturn[] };
export type FXSeries = { currency:string; observations:FXLevel[] };
const finite=(x:number)=>Number.isFinite(x);
const mean=(x:number[])=>x.reduce((s,v)=>s+v,0)/x.length;
const parseTime=(v:string,label:string)=>{
  const t=Date.parse(v);
  if(!finite(t)||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(v))throw new Error(label+" must be a timezone-qualified ISO-8601 timestamp.");
  return t;
};
function validateSeries<T extends {time:string;availableAt:string;ingestedAt:string}>(rows:T[],label:string,evaluation:number){
  if(!Array.isArray(rows)||rows.length<2||rows.length>20000)throw new Error(label+" must contain 2–20,000 observations.");
  let previous=-Infinity;const map=new Map<string,T>();
  for(const row of rows){
    const time=parseTime(row.time,label+" time"),available=parseTime(row.availableAt,label+" availableAt"),ingested=parseTime(row.ingestedAt,label+" ingestedAt");
    if(time<=previous)throw new Error(label+" observations must be strictly chronological and unique.");
    if(available<time||ingested<available)throw new Error(label+" availability and ingestion chronology is invalid.");
    if(time>evaluation||available>evaluation||ingested>evaluation)throw new Error(label+" contains observations not matured by evaluationAsOf.");
    previous=time;map.set(row.time,row);
  }
  return map;
}
export function normalizeMultiAssetReturnsToBaseCurrency(input:{
  baseCurrency:string;assets:MultiAssetSeries[];fxRates:FXSeries[];evaluationAsOf:string;periodsPerYear?:number;minimumCommonObservations?:number;
}){
  const evaluation=parseTime(input.evaluationAsOf,"evaluationAsOf"),periods=input.periodsPerYear??252,minimum=input.minimumCommonObservations??60;
  if(!/^[A-Z]{3}$/.test(input.baseCurrency)||!Array.isArray(input.assets)||input.assets.length<2||input.assets.length>40||
    !Array.isArray(input.fxRates)||input.fxRates.length>39||!Number.isInteger(periods)||periods<1||periods>366||
    !Number.isInteger(minimum)||minimum<30||minimum>10000)throw new Error("Invalid base currency, asset count, FX series, annualization or common-sample requirement.");
  if(new Set(input.assets.map(a=>a.symbol.toUpperCase())).size!==input.assets.length||
    input.assets.some(a=>!a.symbol.trim()||!/^[A-Z]{3}$/.test(a.currency)))throw new Error("Asset symbols must be unique and all currencies must be ISO-4217 codes.");
  if(new Set(input.fxRates.map(x=>x.currency)).size!==input.fxRates.length||
    input.fxRates.some(x=>!/^[A-Z]{3}$/.test(x.currency)||x.currency===input.baseCurrency))throw new Error("FX series currencies must be unique ISO codes and cannot equal the base currency.");
  const fxMaps=new Map(input.fxRates.map(x=>[x.currency,validateSeries(x.observations,"FX "+x.currency,evaluation)]));
  for(const fx of input.fxRates)for(const row of fx.observations)if(!finite(row.basePerLocal)||row.basePerLocal<=0)throw new Error("FX levels must be finite positive base-currency-per-local-currency quotes.");
  const converted=new Map<string,Map<string,{localReturn:number;fxReturn:number;baseReturn:number;interaction:number}>>();
  const excluded=new Map<string,{missingFx:number;invalidReturn:number}>();
  for(const asset of input.assets){
    const rows=asset.observations;
    validateSeries(rows,"Asset "+asset.symbol,evaluation);
    const output=new Map<string,{localReturn:number;fxReturn:number;baseReturn:number;interaction:number}>();
    let missingFx=0,invalidReturn=0;
    const fx=asset.currency===input.baseCurrency?null:fxMaps.get(asset.currency);
    if(asset.currency!==input.baseCurrency&&!fx)throw new Error("Missing explicit FX series for "+asset.currency+"; implicit FX assumptions are prohibited.");
    for(let i=1;i<rows.length;i++){
      const current=rows[i],prior=rows[i-1];
      if(!finite(current.return)||current.return<=-1||current.return>10){invalidReturn++;continue;}
      let fxReturn=0;
      if(fx){
        const now=fx.get(current.time),before=fx.get(prior.time);
        if(!now||!before){missingFx++;continue;}
        fxReturn=now.basePerLocal/before.basePerLocal-1;
        if(!finite(fxReturn)||fxReturn<=-1){missingFx++;continue;}
      }
      const interaction=current.return*fxReturn,baseReturn=(1+current.return)*(1+fxReturn)-1;
      if(!finite(baseReturn)||baseReturn<=-1){invalidReturn++;continue;}
      output.set(current.time,{localReturn:current.return,fxReturn,baseReturn,interaction});
    }
    converted.set(asset.symbol,output);excluded.set(asset.symbol,{missingFx,invalidReturn});
  }
  const timeSets=[...converted.values()].map(m=>new Set(m.keys()));
  const common=[...timeSets[0]].filter(time=>timeSets.every(s=>s.has(time))).sort((a,b)=>Date.parse(a)-Date.parse(b));
  if(common.length<minimum)throw new Error("Only "+common.length+" common matured observations remain; at least "+minimum+" are required after FX alignment.");
  const returnsByAsset=input.assets.map(asset=>({symbol:asset.symbol,currency:asset.currency,returns:common.map(t=>converted.get(asset.symbol)!.get(t)!.baseReturn)}));
  const means=returnsByAsset.map(a=>mean(a.returns)),n=returnsByAsset.length;
  const covariance=returnsByAsset.map((a,i)=>returnsByAsset.map((b,j)=>a.returns.reduce((s,x,k)=>s+(x-means[i])*(b.returns[k]-means[j]),0)/(common.length-1)));
  const sd=means.map((_,i)=>Math.sqrt(Math.max(0,covariance[i][i])));
  const correlation=covariance.map((row,i)=>row.map((v,j)=>sd[i]>0&&sd[j]>0?Math.max(-1,Math.min(1,v/(sd[i]*sd[j]))):(i===j?1:null)));
  const assetStatistics=returnsByAsset.map((asset,i)=>({symbol:asset.symbol,currency:asset.currency,meanBaseReturnPct:means[i]*100,annualizedVolatilityPct:sd[i]*Math.sqrt(periods)*100,commonObservations:common.length,availableConvertedObservations:converted.get(asset.symbol)!.size,excludedByCommonIntersection:converted.get(asset.symbol)!.size-common.length}));
  const contributions=input.assets.map(asset=>({symbol:asset.symbol,currency:asset.currency,
    meanLocalReturnPct:mean(common.map(t=>converted.get(asset.symbol)!.get(t)!.localReturn))*100,
    meanFXReturnPct:mean(common.map(t=>converted.get(asset.symbol)!.get(t)!.fxReturn))*100,
    meanInteractionPct:mean(common.map(t=>converted.get(asset.symbol)!.get(t)!.interaction))*100,
    meanBaseCurrencyReturnPct:mean(common.map(t=>converted.get(asset.symbol)!.get(t)!.baseReturn))*100,
    excluded:excluded.get(asset.symbol)}));
  return {
    baseCurrency:input.baseCurrency,evaluationAsOf:input.evaluationAsOf,quoteConvention:"basePerLocal = units of base currency for one unit of local currency",
    commonObservations:common.length,start:common[0],end:common[common.length-1],periodsPerYear:periods,
    assets:returnsByAsset,alignedReturns:common.map((time,i)=>Object.assign({time},Object.fromEntries(returnsByAsset.map(a=>[a.symbol,a.returns[i]]))) as {time:string;[symbol:string]:string|number}),
    annualizedCovariance:covariance.map(row=>row.map(v=>v*periods)),correlation,assetStatistics,fxDecomposition:contributions,
    diagnostics:{alignment:"Exact timestamp intersection; no forward fill, interpolation or implicit holiday alignment.",
      returnIdentity:"(1 + local return) × (current basePerLocal FX / prior basePerLocal FX) − 1.",
      excludedObservations:Object.fromEntries(excluded),covariance:"Sample covariance of common-sample base-currency returns; no shrinkage applied."},
    warnings:["FX conversion is only as reliable as the supplied point-in-time FX fixings and quote convention.",
      "Different market closes and holidays can create non-synchronous return intervals even when timestamps match.",
      "No transaction costs, taxes, FX spreads, hedging, funding or settlement cash flows are included.",
      "The common-sample intersection can change the sample composition; inspect excluded observation counts."]
  };
}
