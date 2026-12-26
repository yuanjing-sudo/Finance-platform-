/**
 * Unified institutional research pipeline.
 *
 * This module composes auditable diagnostics; it does not fetch market data,
 * fit an asset-specific predictive model, or issue investment instructions.
 * All observations must be supplied with immutable provenance and point-in-time
 * availability timestamps.
 */
export type AssetClass = "equity" | "fixed_income" | "fx" | "commodity" | "digital_asset" | "option" | "index" | "other";
export interface ResearchRow {
  id: string; symbol: string; assetClass: AssetClass; time: string;
  featureAvailableAt: string; labelAvailableAt: string;
  score: number; forwardReturnPct: number; volumeUsd?: number;
  marketCapUsd?: number; factors?: Record<string, number>;
}
export interface AssetReturnSeries {
  symbol: string; assetClass: AssetClass; currency: string;
  observations: Array<{ time: string; return: number }>;
}
export interface InstitutionalResearchInput {
  datasetId: string; sourceFingerprint: string; asOf: string;
  observations: ResearchRow[]; assets: AssetReturnSeries[];
  scoreThreshold: number; trainFraction: number;
  transactionCostBps: number; slippageBps: number;
  impactCoefficientBps?: number; maxParticipationRate?: number;
  periodsPerYear: number; riskFreeRateAnnual?: number;
  maxAssetWeight?: number; stressShocks?: Record<string, number>;
}
const finite = (x: number) => Number.isFinite(x);
const mean = (x: number[]) => x.length ? x.reduce((a,b)=>a+b,0)/x.length : NaN;
const variance = (x: number[]) => { const m=mean(x); return x.length>1 ? x.reduce((s,v)=>s+(v-m)**2,0)/(x.length-1) : NaN; };
const std = (x: number[]) => Math.sqrt(variance(x));
const quantile = (x: number[], p: number) => { if(!x.length) return NaN; const a=x.slice().sort((u,v)=>u-v); const h=(a.length-1)*p, lo=Math.floor(h), hi=Math.ceil(h); return a[lo]+(a[hi]-a[lo])*(h-lo); };
const dateMs = (s: string) => { const n=Date.parse(s); if(!Number.isFinite(n)) throw new Error(`Invalid ISO timestamp: ${s}`); return n; };
const clamp = (x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
function correlation(a:number[],b:number[]):number|null {
  if(a.length!==b.length||a.length<3)return null;
  const ma=mean(a),mb=mean(b),sa=std(a),sb=std(b);
  if(!(sa>1e-12&&sb>1e-12))return null;
  return clamp(a.reduce((s,x,i)=>s+(x-ma)*(b[i]-mb),0)/((a.length-1)*sa*sb),-1,1);
}
function rank(values:number[]):number[] {
  const sorted=values.map((v,i)=>({v,i})).sort((a,b)=>a.v-b.v), out=Array(values.length);
  for(let i=0;i<sorted.length;){let j=i+1;while(j<sorted.length&&sorted[j].v===sorted[i].v)j++;const r=(i+j-1)/2+1;for(let k=i;k<j;k++)out[sorted[k].i]=r;i=j;}
  return out;
}
function validateInput(input:InstitutionalResearchInput) {
  if(!input.datasetId.trim())throw new Error("datasetId is required");
  if(!/^sha256:[a-f0-9]{64}$/i.test(input.sourceFingerprint))throw new Error("sourceFingerprint must be sha256:<64 hexadecimal characters>");
  dateMs(input.asOf);
  if(input.observations.length<100||input.observations.length>100000)throw new Error("observations must contain 100–100,000 rows");
  if(input.assets.length<2||input.assets.length>50)throw new Error("assets must contain 2–50 return series");
  if(!(input.scoreThreshold>=0&&input.scoreThreshold<=100))throw new Error("scoreThreshold must be 0–100");
  if(!(input.trainFraction>=0.5&&input.trainFraction<=0.85))throw new Error("trainFraction must be 0.50–0.85");
  if(input.riskFreeRateAnnual!==undefined&&(!finite(input.riskFreeRateAnnual)||input.riskFreeRateAnnual<=-1||input.riskFreeRateAnnual>=2))throw new Error("riskFreeRateAnnual must be between -1 and 2");
  if(input.maxAssetWeight!==undefined&&(!finite(input.maxAssetWeight)||input.maxAssetWeight<=0||input.maxAssetWeight>1))throw new Error("maxAssetWeight must be in (0, 1]");
  if(!Number.isInteger(input.periodsPerYear)||input.periodsPerYear<1||input.periodsPerYear>366)throw new Error("periodsPerYear must be an integer from 1 to 366");
  for(const [name,v] of Object.entries({transactionCostBps:input.transactionCostBps,slippageBps:input.slippageBps,impactCoefficientBps:input.impactCoefficientBps??0,maxParticipationRate:input.maxParticipationRate??0.05}))if(!finite(v)||v<0)throw new Error(name+" must be finite and non-negative");
  if((input.maxParticipationRate??0.05)>1)throw new Error("maxParticipationRate cannot exceed 1");
  const seen=new Set<string>();
  for(const r of input.observations){
    if(!r.id||seen.has(r.id))throw new Error("observation IDs must be non-empty and unique");seen.add(r.id);
    if(!r.symbol||r.symbol.length>20)throw new Error("invalid observation symbol");
    const t=dateMs(r.time),f=dateMs(r.featureAvailableAt),l=dateMs(r.labelAvailableAt),as=dateMs(input.asOf);
    if(f>t)throw new Error("featureAvailableAt cannot be after the observation timestamp");
    if(l<f)throw new Error("labelAvailableAt cannot precede feature availability");
    if(t>as||f>as)throw new Error("future observations are not permitted relative to asOf");
    if(!finite(r.score)||r.score<0||r.score>100||!finite(r.forwardReturnPct)||r.forwardReturnPct<=-100)throw new Error("scores and forward returns must be finite; scores 0–100 and returns > -100%");
    for(const [k,v] of Object.entries(r.factors??{}))if(!finite(v))throw new Error(`factor ${k} contains a non-finite value`);
    if(r.volumeUsd!==undefined&&(!finite(r.volumeUsd)||r.volumeUsd<0))throw new Error("volumeUsd must be non-negative");
  }
  const keys=new Set<string>();
  for(const a of input.assets){
    if(!a.symbol||keys.has(a.symbol))throw new Error("asset symbols must be unique and non-empty");keys.add(a.symbol);
    if(!a.currency||a.currency.length>8)throw new Error("each asset requires an explicit currency");
    if(a.observations.length<60)throw new Error(`${a.symbol} requires at least 60 returns`);
    let prior=-Infinity;const dates=new Set<string>();
    for(const o of a.observations){const t=dateMs(o.time);if(t<=prior||dates.has(o.time))throw new Error(`${a.symbol} observations must be strictly chronological and unique`);prior=t;dates.add(o.time);if(t>dateMs(input.asOf)||!finite(o.return)||o.return<=-1)throw new Error(`${a.symbol} has invalid or future returns`);}
  }
}
function dataQuality(rows:ResearchRow[],asOf:string) {
  const times=rows.map(r=>dateMs(r.time)),symbols=new Set(rows.map(r=>r.symbol)),factorNames=[...new Set(rows.flatMap(r=>Object.keys(r.factors??{})))];
  const missingFactors=Object.fromEntries(factorNames.map(k=>[k,rows.filter(r=>r.factors?.[k]===undefined).length]));
  const staleDays=(dateMs(asOf)-times.reduce((a,b)=>Math.max(a,b),-Infinity))/86400000;
  const futureLabels=rows.filter(r=>dateMs(r.labelAvailableAt)>dateMs(asOf)).length;
  const crossSection= new Map<string,Set<string>>();for(const r of rows){const s=crossSection.get(r.time)??new Set<string>();s.add(r.symbol);crossSection.set(r.time,s);}
  const dateCounts=[...crossSection.values()].map(s=>s.size);
  const issues:string[]=[];
  if(futureLabels)issues.push(`${futureLabels} labels are not yet observable as of the research cutoff`);
  if(staleDays>7)issues.push(`latest observation is ${staleDays.toFixed(1)} days old`);
  if(Object.values(missingFactors).some(n=>n>0))issues.push("factor matrix contains missing values");
  if(dateCounts.reduce((a,b)=>Math.min(a,b),Infinity)<5)issues.push("some cross-sections contain fewer than five securities");
  return {rows:rows.length,uniqueSymbols:symbols.size,uniqueDates:crossSection.size,latestObservation:new Date(Math.max(...times)).toISOString(),stalenessDays:Number(staleDays.toFixed(2)),futureLabelCount:futureLabels,missingFactorCounts:missingFactors,crossSectionSize:{minimum:Math.min(...dateCounts),median:quantile(dateCounts,.5),maximum:dateCounts.reduce((a,b)=>Math.max(a,b),-Infinity)},status:issues.length?"REVIEW":"PASS",issues};
}
function alphaDiagnostics(rows:ResearchRow[],threshold:number) {
  const factorNames=[...new Set(rows.flatMap(r=>Object.keys(r.factors??{})))];
  const perDate=new Map<string,ResearchRow[]>();for(const r of rows){const a=perDate.get(r.time)??[];a.push(r);perDate.set(r.time,a);}
  const factorIc:Record<string,{meanSpearmanIC:number|null;icStd:number|null;positivePeriodPct:number|null;periods:number}>={};
  for(const f of factorNames){const ics:number[]=[];for(const group of perDate.values()){const valid=group.filter(r=>r.factors?.[f]!==undefined);if(valid.length>=5){const c=correlation(rank(valid.map(r=>r.factors![f])),rank(valid.map(r=>r.forwardReturnPct)));if(c!==null)ics.push(c);}}factorIc[f]={meanSpearmanIC:ics.length?mean(ics):null,icStd:ics.length>1?std(ics):null,positivePeriodPct:ics.length?ics.filter(v=>v>0).length/ics.length*100:null,periods:ics.length};}
  const selected=rows.filter(r=>r.score>=threshold),daily=new Map<string,ResearchRow[]>();for(const r of selected){const g=daily.get(r.time)??[];g.push(r);daily.set(r.time,g);}
  const breadth=[...daily.values()].map(g=>g.filter(r=>r.forwardReturnPct>0).length/g.length);
  const sorted=selected.slice().sort((a,b)=>a.score-b.score),q=Math.max(1,Math.floor(sorted.length/5));
  const low=mean(sorted.slice(0,q).map(r=>r.forwardReturnPct)),high=mean(sorted.slice(-q).map(r=>r.forwardReturnPct));
  const dates=[...new Set(rows.map(r=>r.time))].sort();
  let turnover:number|null=null;if(dates.length>1){const sets=dates.map(d=>new Set(rows.filter(r=>r.time===d&&r.score>=threshold).map(r=>r.symbol)));const vals:number[]=[];for(let i=1;i<sets.length;i++){const prev=sets[i-1],cur=sets[i],union=new Set([...prev,...cur]);if(union.size)vals.push(1-[...prev].filter(x=>cur.has(x)).length/union.size);}turnover=vals.length?mean(vals):null;}
  return {factorInformationCoefficients:factorIc,selectedObservations:selected.length,selectionCoveragePct:rows.length?selected.length/rows.length*100:0,topVsBottomScoreQuintileSpreadPct:finite(high-low)?high-low:null,selectedHitRatePct:selected.length?selected.filter(r=>r.forwardReturnPct>0).length/selected.length*100:null,meanCrossSectionalBreadthPct:breadth.length?mean(breadth)*100:null,meanJaccardTurnoverPct:turnover===null?null:turnover*100,warning:"Forward returns are labels, not tradable P&L. IC and quintile spreads are descriptive unless labels are point-in-time, non-overlapping and costs are modelled."};
}
function covarianceMatrix(series:number[][]) {const n=series.length,m=series[0].length,means=series.map(mean);return series.map((a,i)=>series.map((b,j)=>{let c=0;for(let k=0;k<m;k++)c+=(a[k]-means[i])*(b[k]-means[j]);return c/(m-1);}));}
function portfolioDiagnostics(assets:AssetReturnSeries[],maxWeight:number,periods:number,shocks:Record<string,number>,riskFreeRateAnnual:number) {
  const maps=assets.map(a=>new Map(a.observations.map(o=>[o.time,o.return]))),common=[...maps[0].keys()].filter(t=>maps.every(m=>m.has(t))).sort();
  if(common.length<60)throw new Error("Assets have fewer than 60 common timestamps; provide synchronized, currency-normalized return series");
  const matrix=assets.map((_,i)=>common.map(t=>maps[i].get(t)!)),cov=covarianceMatrix(matrix),vol=matrix.map(std);
  const inverse=vol.map(v=>1/Math.max(v,1e-8)),raw=inverse.map(v=>v/inverse.reduce((a,b)=>a+b,0));
  // Project inverse-volatility weights onto the capped simplex by water-filling.
  const capped=raw.map(v=>Math.min(v,maxWeight));let excess=1-capped.reduce((a,b)=>a+b,0);
  for(let pass=0;pass<assets.length*3&&excess>1e-10;pass++){const free=capped.map((v,i)=>v<maxWeight-1e-12?i:-1).filter(i=>i>=0);if(!free.length)break;const denom=free.reduce((s,i)=>s+raw[i],0);if(!denom)break;let used=0;for(const i of free){const add=Math.min(maxWeight-capped[i],excess*raw[i]/denom);capped[i]+=add;used+=add;}excess-=used;}
  if(Math.abs(capped.reduce((a,b)=>a+b,0)-1)>1e-6)throw new Error("maxWeight is infeasible for this universe");
  const port=common.map((_,k)=>matrix.reduce((s,row,i)=>s+capped[i]*row[k],0)),dailyVol=std(port),annVol=dailyVol*Math.sqrt(periods),meanReturn=mean(port),sharpe=dailyVol>0?(meanReturn-(Math.pow(1+riskFreeRateAnnual,1/periods)-1))/dailyVol*Math.sqrt(periods):null,portfolioVariance=capped.reduce((s,wi,i)=>s+wi*capped.reduce((t,wj,j)=>t+wj*cov[i][j],0),0);
  const peak=port.reduce((p,r)=>Math.max(p,p*(1+r)),1);let equity=1,maxDd=0;for(const r of port){equity*=1+r;maxDd=Math.max(maxDd,1-equity/peak);}
  const component=capped.map((w,i)=>({symbol:assets[i].symbol,assetClass:assets[i].assetClass,weight:w,annualizedVolatilityPct:vol[i]*Math.sqrt(periods)*100,componentVarianceShare:portfolioVariance>1e-18?w*capped.reduce((s,wj,j)=>s+wj*cov[i][j],0)/portfolioVariance*100:null}));
  const stress=Object.entries(shocks).map(([symbol,shock])=>({symbol,shockPct:shock*100,contributionPct:(capped[assets.findIndex(a=>a.symbol===symbol)]??0)*shock*100,known:assets.some(a=>a.symbol===symbol)}));
  const correlations=assets.map((a,i)=>({symbol:a.symbol,correlations:assets.map((b,j)=>({symbol:b.symbol,value:i===j?1:correlation(matrix[i],matrix[j])}))}));
  return {commonObservations:common.length,firstCommonTime:common[0],lastCommonTime:common.at(-1),weights:assets.map((a,i)=>({symbol:a.symbol,assetClass:a.assetClass,currency:a.currency,weight:capped[i]})),annualizedVolatilityPct:annVol*100,annualizedMeanReturnPct:meanReturn*periods*100,sharpeRatio:sharpe,maxDrawdownPct:maxDd*100,correlations,componentRisk:component,stress,method:"Capped inverse-volatility allocation; not a global optimizer or HRP implementation",limitations:["Returns must already be converted to a common base currency using point-in-time FX rates.","Inverse volatility is not mean-variance or hierarchical risk parity.","Sharpe uses arithmetic mean and sample standard deviation; serial correlation is not adjusted."]};
}
function inferTwoStateRegime(returns:number[],iterations=80) {
  if(returns.length<100)return {status:"INSUFFICIENT_DATA",states:[],transitionMatrix:null as number[][]|null,filteredProbabilities:[],warning:"At least 100 observations are required."};
  // Deterministic two-state Gaussian HMM with Baum-Welch EM and log-space scaling.
  const sorted=returns.slice().sort((a,b)=>a-b),low=quantile(sorted,.25),high=quantile(sorted,.75);
  let mu=[low,high],v=[Math.max(variance(returns)*.35,1e-8),Math.max(variance(returns)*1.5,1e-8)],trans=[[.95,.05],[.05,.95]],pi=[.5,.5];
  const emission=(x:number,s:number)=>Math.exp(-.5*(x-mu[s])**2/v[s])/Math.sqrt(2*Math.PI*v[s])+1e-300;
  let posterior:number[][]=[];
  for(let it=0;it<iterations;it++){
    const alpha:number[][]=[],scales:number[]=[];let a=[pi[0]*emission(returns[0],0),pi[1]*emission(returns[0],1)],scale=a[0]+a[1];a=a.map(x=>x/scale);alpha.push(a);scales.push(scale);
    for(let t=1;t<returns.length;t++){const e=[emission(returns[t],0),emission(returns[t],1)];a=[(a[0]*trans[0][0]+a[1]*trans[1][0])*e[0],(a[0]*trans[0][1]+a[1]*trans[1][1])*e[1]];scale=a[0]+a[1];a=a.map(x=>x/scale);alpha.push(a);scales.push(scale);}
    const beta=Array.from({length:returns.length},()=>[1,1]);for(let t=returns.length-2;t>=0;t--){for(let s=0;s<2;s++)beta[t][s]=(trans[s][0]*emission(returns[t+1],0)*beta[t+1][0]+trans[s][1]*emission(returns[t+1],1)*beta[t+1][1])/scales[t+1];}
    posterior=alpha.map((a,t)=>{const z=a[0]*beta[t][0]+a[1]*beta[t][1];return [a[0]*beta[t][0]/z,a[1]*beta[t][1]/z];});
    const counts=[[0,0],[0,0]],den=[0,0],sum=[0,0],sq=[0,0];
    for(let t=0;t<returns.length-1;t++){const e=[emission(returns[t+1],0),emission(returns[t+1],1)],z=trans.reduce((s,row,i)=>s+row.reduce((q,p,j)=>q+posterior[t][i]*p*e[j]*beta[t+1][j],0),0);for(let i=0;i<2;i++){den[i]+=posterior[t][i];for(let j=0;j<2;j++)counts[i][j]+=posterior[t][i]*trans[i][j]*e[j]*beta[t+1][j]/Math.max(z,1e-300);}}
    for(let s=0;s<2;s++)for(let t=0;t<returns.length;t++){sum[s]+=posterior[t][s]*returns[t];sq[s]+=posterior[t][s]*returns[t]**2;}
    pi=posterior[0];for(let i=0;i<2;i++){const row=counts[i][0]+counts[i][1];if(row>1e-12)trans[i]=counts[i].map(x=>x/row);const mass=posterior.reduce((q,p)=>q+p[i],0);if(mass>1e-8){mu[i]=sum[i]/mass;v[i]=Math.max(sq[i]/mass-mu[i]**2,1e-8);}}
  }
  const order=mu[0]**2+v[0]<=mu[1]**2+v[1]?[0,1]:[1,0];
  return {status:"ESTIMATED",states:order.map((s,i)=>({state:i===0?"LOWER_VARIANCE":"HIGHER_VARIANCE",meanReturnPct:mu[s]*100,volatilityPct:Math.sqrt(v[s])*100,observations:posterior.filter(p=>p[s]>=.5).length})),transitionMatrix:order.map(i=>order.map(j=>trans[i][j])),filteredProbabilities:posterior.slice(-20).map(p=>({lowerVariance:p[order[0]],higherVariance:p[order[1]]})),warning:"Smoothed in-sample state probabilities from a two-state Gaussian HMM; not a forecast or causal macro regime. Validate with filtered-only probabilities in live use."};
}
export function runInstitutionalResearch(input:InstitutionalResearchInput) {
  validateInput(input);
  const rows=input.observations.slice().sort((a,b)=>dateMs(a.time)-dateMs(b.time)||a.symbol.localeCompare(b.symbol));
  const quality=dataQuality(rows,input.asOf);
  const split=Math.floor(rows.length*input.trainFraction);
  const temporalCutoff=rows[split]?.time??rows.at(-1)!.time,cutoff=dateMs(temporalCutoff),preTest=rows.filter(r=>dateMs(r.time)<cutoff),training=preTest.filter(r=>dateMs(r.labelAvailableAt)<cutoff),purgedTrainingRows=preTest.length-training.length,test=rows.filter(r=>dateMs(r.time)>=cutoff);
  const eligibleTest=test.filter(r=>dateMs(r.labelAvailableAt)<=dateMs(input.asOf)&&dateMs(r.labelAvailableAt)<dateMs(input.asOf)+1);
  const costPct=(2*(input.transactionCostBps+input.slippageBps))/100;
  const net=eligibleTest.filter(r=>r.score>=input.scoreThreshold).map(r=>r.forwardReturnPct-costPct);
  const folds:Array<{fold:number;start:string;end:string;observations:number;selected:number;hitRatePct:number|null;meanNetReturnPct:number|null}>=[];
  const foldSize=Math.max(10,Math.floor(test.length/5));
  for(let i=0;i<test.length;i+=foldSize){const f=test.slice(i,i+foldSize).filter(r=>dateMs(r.labelAvailableAt)<=dateMs(input.asOf));if(!f.length)continue;const n=f.filter(r=>r.score>=input.scoreThreshold).map(r=>r.forwardReturnPct-costPct);folds.push({fold:folds.length+1,start:f[0].time,end:f.at(-1)!.time,observations:f.length,selected:n.length,hitRatePct:n.length?n.filter(x=>x>0).length/n.length*100:null,meanNetReturnPct:n.length?mean(n):null});}
  const netGrowth=net.reduce((e,r)=>e*(1+r/100),1),dailyForHMM= input.assets[0].observations.map(o=>o.return);
  const regime=inferTwoStateRegime(dailyForHMM);
  const portfolio=portfolioDiagnostics(input.assets,input.maxAssetWeight??.6,input.periodsPerYear,input.stressShocks??{},input.riskFreeRateAnnual??0);
  const gates=[
    {id:"data-integrity",status:quality.status,detail:quality.issues.length?quality.issues.join("; "):"No configured data-quality checks failed."},
    {id:"point-in-time",status:quality.futureLabelCount===0?"PASS":"FAIL",detail:`${quality.futureLabelCount} labels unavailable at cutoff`},
    {id:"out-of-sample-depth",status:folds.length>=3&&eligibleTest.length>=30?"PASS":"REVIEW",detail:`${folds.length} temporal slices; ${eligibleTest.length} eligible test rows`},
    {id:"alpha-evidence",status:net.length>=30?"REVIEW":"INSUFFICIENT",detail:"Descriptive factor IC and score-bucket diagnostics; not a validated strategy."},
    {id:"portfolio-feasibility",status:"PASS",detail:"Capped inverse-volatility weights sum to one on common timestamps."},
    {id:"model-governance",status:"REVIEW",detail:"No model artifact, signed training manifest or independent reviewer supplied to this request."},
  ];
  return {
    run:{datasetId:input.datasetId,sourceFingerprint:input.sourceFingerprint,asOf:input.asOf,createdAt:new Date().toISOString(),methodologyVersion:"institutional-research-v1"},
    dataQuality:quality,
    researchValidation:{trainingRows:training.length,purgedTrainingRows,testRows:test.length,temporalCutoff:new Date(cutoff).toISOString(),eligibleOutOfSampleRows:eligibleTest.length,selectedOutOfSampleRows:net.length,hitRatePct:net.length?net.filter(x=>x>0).length/net.length*100:null,meanNetReturnPct:net.length?mean(net):null,compoundedLabelReturnPct:net.length?(netGrowth-1)*100:null,folds,frictionAssumption:{roundTripCostBps:2*input.transactionCostBps,roundTripSlippageBps:2*input.slippageBps,marketImpactApplied:false},limitations:["This is a chronological diagnostic split, not nested walk-forward retraining.","Forward label returns are not a portfolio backtest; overlapping labels and capacity can invalidate the compounded figure.","Market impact is not applied: order notional and point-in-time ADV are not part of this input contract."]},
    alphaDiscovery:alphaDiagnostics(rows.filter(r=>dateMs(r.labelAvailableAt)<=dateMs(input.asOf)),input.scoreThreshold),
    portfolioConstruction:portfolio,
    regimeAnalysis:regime,
    multiAsset:{assetClasses:[...new Set(input.assets.map(a=>a.assetClass))],assets:input.assets.map(a=>({symbol:a.symbol,assetClass:a.assetClass,currency:a.currency,observations:a.observations.length})),commonTimestampCount:portfolio.commonObservations,dependence:portfolio.correlations,limitation:"No options surface, bond curve or FX carry model is inferred from generic returns; asset-class-specific valuation requires dedicated inputs."},
    modelIntelligence:{status:"DIAGNOSTIC_ONLY",checks:["point-in-time feature timestamps","label availability cutoff","out-of-sample temporal slices","data fingerprint"],missing:["serialized model artifact","training code and dependency lock","independent challenger","prediction-level calibration and Brier/AUC data","live feature drift baselines"],promotionAllowed:false},
    qualityGates:gates,
    overallStatus:gates.some(g=>g.status==="FAIL")?"BLOCKED":gates.some(g=>g.status!=="PASS")?"REVIEW_REQUIRED":"DIAGNOSTICS_PASS",
    explicitNonClaims:["No asset recommendation or trade instruction is generated.","No live market data is fetched; supplied data provenance is caller-owned.","No claim of institutional certification, regulatory compliance or predictive alpha is made.","Options, fixed income, commodities, FX and digital assets require asset-specific pricing and convention modules."],
  };
}
