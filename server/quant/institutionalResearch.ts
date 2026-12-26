/**
 * Institutional research extensions.
 *
 * Deterministic, dependency-light research methods. These are diagnostics and
 * estimators, not forecasts or execution logic. Inputs must be point-in-time
 * correct and independently sourced before any result is interpreted.
 */
export type PITBar = {
  permanentId: string; symbol: string; sessionAt: string; availableAt: string;
  ingestedAt: string; close: number; volume: number; currency: string;
  source: string; sourceRecordId: string;
};
const finite = (x:number) => Number.isFinite(x);
const mean = (x:number[]) => x.reduce((s,v)=>s+v,0)/x.length;
const variance = (x:number[]) => { const m=mean(x); return x.reduce((s,v)=>s+(v-m)**2,0)/Math.max(1,x.length-1); };
const quantile = (x:number[],p:number) => { const a=[...x].sort((u,v)=>u-v),i=(a.length-1)*p,l=Math.floor(i),h=Math.ceil(i); return a[l]+(a[h]-a[l])*(i-l); };
function assertChronological(times:string[],label:string){let prior=-Infinity;for(const value of times){const t=Date.parse(value);if(!finite(t)||t<=prior)throw new Error(label+" must be valid, unique and strictly chronological.");prior=t;}}
export function auditPointInTimeBars(rows:PITBar[],decisionAsOf:string){
  if(!Array.isArray(rows)||rows.length<1||rows.length>100000)throw new Error("Provide 1–100,000 market observations.");
  const cutoff=Date.parse(decisionAsOf);
  if(!finite(cutoff)||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(decisionAsOf))throw new Error("decisionAsOf must be a timezone-qualified ISO-8601 timestamp.");
  const errors:string[]=[],warnings:string[]=[],seenSession=new Set<string>(),seenSource=new Set<string>(),lastSessionByAsset=new Map<string,number>();
  const assetStats=new Map<string,{symbol:string;rows:number;eligible:number;firstSession:string|null;lastSession:string|null;late:number;duplicate:number}>();
  let eligible=0,late=0,future=0,duplicates=0,invalid=0;
  for(let i=0;i<rows.length;i++){
    const r=rows[i],session=Date.parse(r.sessionAt),available=Date.parse(r.availableAt),ingested=Date.parse(r.ingestedAt);
    const rowErrors:string[]=[];
    if(!r.permanentId?.trim()||!r.symbol?.trim()||!r.source?.trim()||!r.sourceRecordId?.trim())rowErrors.push("permanent ID, symbol, source and source-record ID are required");
    if(!/^[A-Z]{3}$/.test(r.currency)||!finite(r.close)||r.close<=0||!finite(r.volume)||r.volume<0)rowErrors.push("invalid currency, close or volume");
    if(!finite(session)||!finite(available)||!finite(ingested)||![r.sessionAt,r.availableAt,r.ingestedAt].every(v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(v)))rowErrors.push("timestamps must be valid timezone-qualified ISO-8601 values");
    if(finite(session)&&session>cutoff){future++;rowErrors.push("session occurs after the decision cutoff");}
    if((finite(available)&&available>cutoff)||(finite(ingested)&&ingested>cutoff)){late++;rowErrors.push("observation was not both available and ingested by the decision cutoff");}
    if(finite(session)&&finite(available)&&available<session)rowErrors.push("availability precedes the observation session");
    if(finite(available)&&finite(ingested)&&ingested<available)rowErrors.push("ingestion precedes source availability");
    const previousSession=lastSessionByAsset.get(r.permanentId);if(finite(session)&&previousSession!==undefined&&session<=previousSession)rowErrors.push("sessions are not strictly chronological for this permanent ID");if(finite(session))lastSessionByAsset.set(r.permanentId,session);\n    const sk=`${r.permanentId}|${r.sessionAt}`,sourceKey=`${r.source}|${r.sourceRecordId}`;
    if(seenSession.has(sk)){duplicates++;rowErrors.push("duplicate permanent-ID/session pair");}else seenSession.add(sk);
    if(seenSource.has(sourceKey)){duplicates++;rowErrors.push("duplicate provider source-record identity");}else seenSource.add(sourceKey);
    const assetKey=r.permanentId||`INVALID_ROW_${i}`;
    const stat=assetStats.get(assetKey)??{symbol:r.symbol||"UNKNOWN",rows:0,eligible:0,firstSession:null,lastSession:null,late:0,duplicate:0};
    stat.rows++;if(rowErrors.some(x=>x.includes("decision cutoff")||x.includes("available and ingested")))stat.late++;
    if(rowErrors.some(x=>x.includes("duplicate")))stat.duplicate++;
    if(finite(session)){const t=new Date(session).toISOString();if(!stat.firstSession||t<stat.firstSession)stat.firstSession=t;if(!stat.lastSession||t>stat.lastSession)stat.lastSession=t;}
    if(rowErrors.length===0){eligible++;stat.eligible++;}else{invalid++;for(const issue of rowErrors)errors.push(`Row ${i}: ${issue}.`);}
    assetStats.set(assetKey,stat);
  }
  if(late)warnings.push(`${late} observations fail the point-in-time availability cutoff.`);
  if(future)warnings.push(`${future} observations are future-dated relative to the decision.`);
  const currencies=[...new Set(rows.map(r=>r.currency))];
  if(currencies.length>1)warnings.push("Mixed currencies detected; no FX conversion has been performed.");
  const perAsset=[...assetStats.entries()].map(([permanentId,s])=>({permanentId,...s,eligiblePct:s.rows?s.eligible/s.rows*100:0})).sort((x,y)=>x.permanentId.localeCompare(y.permanentId));
  return {eligible:errors.length===0,decisionAsOf,observations:rows.length,eligibleObservations:eligible,eligiblePct:eligible/rows.length*100,
    invalidObservations:invalid,errorCount:errors.length,duplicateCount:duplicates,lateObservationCount:late,futureObservationCount:future,
    assetCount:assetStats.size,currencies,perAsset:perAsset.slice(0,500),errors:errors.slice(0,200),warnings,
    policy:"A row is eligible only when every identity, value, chronology and as-of check passes. This validator cannot authenticate vendor timestamps, reconstruct missing historical universe membership or verify corporate-action adjustment vintages."};
}

export type AlphaObservation={decisionAt:string;scoreAvailableAt:string;labelAvailableAt:string;symbol:string;score:number;forwardReturn:number};
function ranks(values:number[]){const sorted=values.map((v,i)=>({v,i})).sort((a,b)=>a.v-b.v),out=Array(values.length).fill(0);for(let i=0;i<sorted.length;){let j=i+1;while(j<sorted.length&&sorted[j].v===sorted[i].v)j++;const rank=(i+j-1)/2+1;for(let k=i;k<j;k++)out[sorted[k].i]=rank;i=j;}return out;}
function corr(a:number[],b:number[]){const am=mean(a),bm=mean(b),den=Math.sqrt(a.reduce((s,v)=>s+(v-am)**2,0)*b.reduce((s,v)=>s+(v-bm)**2,0));return den>0?a.reduce((s,v,i)=>s+(v-am)*(b[i]-bm),0)/den:null;}
function hacMeanT(values:number[],lag:number){const n=values.length,m=mean(values),e=values.map(v=>v-m);let longVar=e.reduce((s,v)=>s+v*v,0)/n;for(let k=1;k<=lag;k++){let g=0;for(let t=k;t<n;t++)g+=e[t]*e[t-k]/n;longVar+=2*(1-k/(lag+1))*g;}const se=Math.sqrt(Math.max(longVar,0)/n);return {mean:m,standardError:se,tStatistic:se>0?m/se:null,lag};}
function erf(x:number){const sign=x<0?-1:1,z=Math.abs(x),t=1/(1+0.3275911*z),y=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-z*z);return sign*y;}
function normalTwoSidedP(t:number|null){return t===null?1:Math.max(0,Math.min(1,1-erf(Math.abs(t)/Math.SQRT2)));}
function bhAdjust(items:{id:string;p:number}[]){const sorted=[...items].sort((a,b)=>a.p-b.p),out=new Map<string,number>();let running=1;for(let i=sorted.length-1;i>=0;i--){running=Math.min(running,sorted[i].p*sorted.length/(i+1));out.set(sorted[i].id,running);}return out;}
export function discoverAlphaSignals(signals:Record<string,AlphaObservation[]>,options:{minimumCrossSection?:number;quantileBuckets?:number;hacLag?:number;evaluationAsOf?:string}={}){
 const names=Object.keys(signals);if(names.length<1||names.length>100)throw new Error("Provide 1–100 candidate signals.");
 const minimum=options.minimumCrossSection??10,buckets=options.quantileBuckets??5;
 const evaluationAsOf=options.evaluationAsOf??new Date().toISOString(),evaluationTime=Date.parse(evaluationAsOf);
 if(!finite(evaluationTime)||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(evaluationAsOf))throw new Error("evaluationAsOf must be a timezone-qualified ISO-8601 timestamp.");
 if(!Number.isInteger(minimum)||minimum<5||minimum>500||!Number.isInteger(buckets)||buckets<2||buckets>10||options.hacLag!==undefined&&(!Number.isInteger(options.hacLag)||options.hacLag<0||options.hacLag>50))throw new Error("Invalid cross-section, quantile or HAC-lag configuration.");
 const results=names.map(name=>{
  const rows=signals[name];if(!Array.isArray(rows)||rows.length<minimum*3||rows.length>100000)throw new Error(`Signal ${name} has insufficient or excessive observations.`);
  const dates=new Map<string,AlphaObservation[]>(),seen=new Set<string>();
  for(const r of rows){
   const d=Date.parse(r.decisionAt),s=Date.parse(r.scoreAvailableAt),l=Date.parse(r.labelAvailableAt);
   if(!finite(d)||!finite(s)||!finite(l)||s>d||l<=d||l>evaluationTime||!r.symbol?.trim()||!finite(r.score)||!finite(r.forwardReturn)||r.forwardReturn<=-1||r.forwardReturn>10)
     throw new Error(`Signal ${name} contains invalid, immature or look-ahead observations.`);
   const key=r.decisionAt+"|"+r.symbol;if(seen.has(key))throw new Error(`Signal ${name} contains duplicate symbol/decision rows.`);seen.add(key);
   const group=dates.get(r.decisionAt)??[];group.push(r);dates.set(r.decisionAt,group);
  }
  const ordered=[...dates.entries()].sort((a,b)=>Date.parse(a[0])-Date.parse(b[0])),ics:number[]=[],spreads:number[]=[],coverage:number[]=[];
  for(const [,group] of ordered){
   if(group.length<minimum)continue;
   const scores=group.map(x=>x.score),returns=group.map(x=>x.forwardReturn),ic=corr(ranks(scores),ranks(returns));if(ic===null)continue;
   ics.push(ic);
   const sorted=[...group].sort((a,b)=>a.score-b.score||a.symbol.localeCompare(b.symbol)),bucketSize=Math.max(1,Math.floor(group.length/buckets));
   const low=sorted.slice(0,bucketSize),high=sorted.slice(-bucketSize);
   spreads.push(mean(high.map(x=>x.forwardReturn))-mean(low.map(x=>x.forwardReturn)));coverage.push(group.length);
  }
  if(ics.length<12)throw new Error(`Signal ${name} has fewer than 12 valid cross-sections.`);
  const lag=options.hacLag??Math.min(10,Math.floor(4*Math.pow(ics.length/100,2/9))),hac=hacMeanT(ics,Math.max(0,Math.min(lag,ics.length-1)));
  const icVol=Math.sqrt(variance(ics)),spread=mean(spreads),spreadVol=Math.sqrt(variance(spreads));
  return {id:name,crossSections:ics.length,medianNamesPerCrossSection:quantile(coverage,.5),meanRankIC:hac.mean,
    rankICVolatility:icVol,rankICInformationRatio:icVol>0?hac.mean/icVol:null,
    meanTopMinusBottomReturnPct:spread*100,topMinusBottomSpreadVolatilityPct:spreadVol*100,
    positiveSpreadSharePct:spreads.filter(x=>x>0).length/spreads.length*100,
    rankICStandardError:hac.standardError,rankICTStatistic:hac.tStatistic,asymptoticPValue:normalTwoSidedP(hac.tStatistic),
    hacLag:hac.lag,methodology:"Daily cross-sectional Spearman rank IC; information ratio is mean daily IC divided by sample standard deviation of daily IC. Equal-weighted top-minus-bottom score buckets use deterministic symbol tie-breaks."};
 });
 const q=bhAdjust(results.map(x=>({id:x.id,p:x.asymptoticPValue})));
 return {evaluationAsOf,signals:results.map(x=>({...x,benjaminiHochbergQValue:q.get(x.id)??1})).sort((a,b)=>b.meanRankIC-a.meanRankIC),
  multipleTesting:{method:"Benjamini-Hochberg",tests:names.length,warning:"FDR adjustment only covers submitted signals; omitted experiments and adaptive search remain uncorrected."},
  warnings:["Every score must be available by its decision timestamp and every forward label must be mature by evaluationAsOf.",
   "Overlapping forward-return labels induce dependence; HAC lag should reflect the horizon and overlap structure.",
   "Normal asymptotic p-values can be inaccurate for small samples or strong serial dependence; use block bootstrap or a suitable finite-sample reference.",
   "Rank IC and quantile spreads are descriptive research statistics, not causal effects or forecasts."]};
}

function matrixFromReturns(assets:{symbol:string;returns:number[]}[],shrinkage=0.1){
 const n=assets.length,len=assets[0]?.returns.length??0;
 if(n<2||n>40||len<60||assets.some(a=>!a.symbol?.trim()||a.returns.length!==len||a.returns.some(v=>!finite(v)||v<=-1||v>10))||
   new Set(assets.map(a=>a.symbol.toUpperCase())).size!==n||!finite(shrinkage)||shrinkage<0||shrinkage>1)
   throw new Error("Provide 2–40 uniquely named assets with at least 60 aligned finite simple returns and shrinkage in [0,1].");
 const mu=assets.map(a=>mean(a.returns));
 const sampleCov=assets.map((a,i)=>assets.map((b,j)=>a.returns.reduce((s,x,t)=>s+(x-mu[i])*(b.returns[t]-mu[j]),0)/(len-1)));
 const cov=sampleCov.map((row,i)=>row.map((v,j)=>i===j?v: v*(1-shrinkage)));
 const sd=mu.map((_,i)=>Math.sqrt(Math.max(cov[i][i],0)));
 const corrM=cov.map((row,i)=>row.map((v,j)=>sd[i]>0&&sd[j]>0?Math.max(-1,Math.min(1,v/(sd[i]*sd[j]))):(i===j?1:null)));
 return {mu,cov,sampleCov,corrM,sd,len,shrinkage};
}
function clusterDistance(a:number[],b:number[],corrM:(number|null)[][]){let best=Infinity;for(const i of a)for(const j of b){const c=corrM[i][j];const d=c===null?1:Math.sqrt(Math.max(0,(1-c)/2));best=Math.min(best,d);}return best;}
function clusterOrder(n:number,corrM:(number|null)[][]){let clusters=Array.from({length:n},(_,i)=>[i]);while(clusters.length>1){let bi=0,bj=1,best=Infinity;for(let i=0;i<clusters.length;i++)for(let j=i+1;j<clusters.length;j++){const d=clusterDistance(clusters[i],clusters[j],corrM);if(d<best-1e-14){best=d;bi=i;bj=j;}}const merged=[...clusters[bi],...clusters[bj]];clusters=clusters.filter((_,i)=>i!==bi&&i!==bj);clusters.push(merged);}return clusters[0];}
function clusterVariance(indices:number[],cov:number[][],weights:number[]){let v=0;for(const i of indices)for(const j of indices)v+=weights[i]*weights[j]*cov[i][j];return Math.max(v,1e-14);}
export function optimizeHierarchicalRiskParity(assets:{symbol:string;returns:number[]}[],options:{periodsPerYear?:number;maxWeight?:number;shrinkage?:number}={}){
 const {cov,corrM,sd,len,shrinkage}=matrixFromReturns(assets,options.shrinkage??.1),maxWeight=options.maxWeight??1,periods=options.periodsPerYear??252;
 if(!finite(maxWeight)||maxWeight<=0||maxWeight>1||assets.length*maxWeight<1||!Number.isInteger(periods)||periods<1||periods>366||sd.some(x=>x<=0))throw new Error("Invalid HRP constraints or zero-variance asset.");
 const order=clusterOrder(assets.length,corrM);
 const normalizeCap=(w:number[])=>{let x=w.map(v=>Math.min(maxWeight,Math.max(0,v)));for(let k=0;k<1000;k++){const sum=x.reduce((s,v)=>s+v,0);if(Math.abs(sum-1)<1e-10)break;const free=x.map(v=>sum<1?v<maxWeight-1e-12:v>1e-12),count=free.filter(Boolean).length;if(!count)throw new Error("HRP weight caps are infeasible.");const delta=(1-sum)/count;x=x.map((v,i)=>free[i]?Math.max(0,Math.min(maxWeight,v+delta)):v);}if(Math.abs(x.reduce((s,v)=>s+v,0)-1)>1e-8)throw new Error("HRP cap redistribution did not converge.");return x;};
 let allocation=Array(assets.length).fill(1/assets.length);
 const bisect=(cluster:number[])=>{if(cluster.length<=1)return;const mid=Math.floor(cluster.length/2),left=cluster.slice(0,mid),right=cluster.slice(mid);const lv=clusterVariance(left,cov,allocation),rv=clusterVariance(right,cov,allocation);const alpha=rv/(lv+rv);for(const i of left)allocation[i]*=alpha;for(const i of right)allocation[i]*=1-alpha;bisect(left);bisect(right);};
 bisect(order);allocation=normalizeCap(allocation);
 const contributions=assets.map((asset,i)=>({symbol:asset.symbol,weight:allocation[i],marginalVariance:cov[i].reduce((s,v,j)=>s+v*allocation[j],0),componentVariance:allocation[i]*cov[i].reduce((s,v,j)=>s+v*allocation[j],0)}));
 const pv=contributions.reduce((s,x)=>s+x.componentVariance,0),vol=Math.sqrt(Math.max(pv,0)),weightedStandaloneVol=allocation.reduce((s,w,i)=>s+w*sd[i],0);
 return {method:"Hierarchical Risk Parity (single-linkage correlation clustering + recursive bisection)",observations:len,clusterOrder:order.map(i=>assets[i].symbol),
  weights:contributions.map(x=>({symbol:x.symbol,weight:x.weight})),annualizedVolatilityPct:vol*Math.sqrt(periods)*100,
  componentRiskPct:contributions.map(x=>({symbol:x.symbol,sharePct:pv>0?x.componentVariance/pv*100:null})),
  weightSum:allocation.reduce((s,x)=>s+x,0),maxWeight,shrinkage,
  diversificationRatio:vol>0?weightedStandaloneVol/vol:null,effectiveNumberOfAssets:1/allocation.reduce((s,w)=>s+w*w,0),
  portfolioVariancePerPeriod:pv,diagnostics:{correlationDistance:"sqrt((1-rho)/2); undefined correlations treated as maximum distance",
   clustering:"Deterministic single-linkage agglomeration; ties resolved by original input order.",
   covariance:"Sample covariance with off-diagonal shrinkage toward the diagonal target; diagonal variances are retained.",
   constraints:"Long-only with iterative cap redistribution; not a globally optimal constrained HRP solution."},
  warnings:["Shrinkage improves numerical stability but is not an estimated Ledoit-Wolf intensity; validate the shrinkage parameter out of sample.",
   "Single-linkage clustering can chain dissimilar clusters; compare linkage and distance choices.",
   "No turnover, transaction cost, liquidity, FX, tax or investor-specific constraints are included."]};
}
function invert(matrix:number[][]){const n=matrix.length;if(!n||matrix.some(r=>r.length!==n))throw new Error("Matrix must be square.");const a=matrix.map((r,i)=>[...r,...r.map((_,j)=>i===j?1:0)]);for(let c=0;c<n;c++){let p=c;for(let r=c+1;r<n;r++)if(Math.abs(a[r][c])>Math.abs(a[p][c]))p=r;if(Math.abs(a[p][c])<1e-12)throw new Error("Matrix is singular; increase shrinkage or remove redundant views.");[a[c],a[p]]=[a[p],a[c]];const d=a[c][c];for(let j=0;j<2*n;j++)a[c][j]/=d;for(let r=0;r<n;r++)if(r!==c){const f=a[r][c];for(let j=0;j<2*n;j++)a[r][j]-=f*a[c][j];}}return a.map(r=>r.slice(n));}
function multiply(a:number[][],b:number[][]){return a.map(row=>b[0].map((_,j)=>row.reduce((s,v,k)=>s+v*b[k][j],0)));}
function transpose(a:number[][]){return a[0].map((_,j)=>a.map(r=>r[j]));}
export function calculateBlackLitterman(assets:{symbol:string;marketCapWeight:number;returns:number[]}[],views:{name:string;weights:number[];expectedReturn:number;confidenceVariance:number}[],options:{tau?:number;riskAversion?:number;periodsPerYear?:number;shrinkage?:number}={}){
 const {cov,len,shrinkage}=matrixFromReturns(assets,options.shrinkage??.05),n=assets.length,tau=options.tau??.05,delta=options.riskAversion??2.5,periods=options.periodsPerYear??252;
 if(assets.some(a=>!finite(a.marketCapWeight)||a.marketCapWeight<=0)||Math.abs(assets.reduce((s,a)=>s+a.marketCapWeight,0)-1)>1e-5||views.length<1||views.length>30||views.some(v=>v.weights.length!==n||!v.weights.some(x=>Math.abs(x)>1e-12)||!finite(v.expectedReturn)||!finite(v.confidenceVariance)||v.confidenceVariance<=0||v.confidenceVariance>100||v.weights.some(x=>!finite(x)||Math.abs(x)>100))||!finite(tau)||tau<=0||tau>1||!finite(delta)||delta<=0||delta>100||!Number.isInteger(periods)||periods<1||periods>366)throw new Error("Invalid market-cap prior, views, tau, risk aversion or annualization.");
 if(cov.some((row,i)=>row[i]<=1e-14))throw new Error("Black–Litterman requires strictly positive asset variances.");
 const sigma=cov.map(row=>row.map(v=>v*periods)),pi=sigma.map(row=>delta*row.reduce((s,v,j)=>s+v*assets[j].marketCapWeight,0));
 const p=views.map(v=>v.weights),pt=transpose(p),omega=views.map((v,i)=>views.map((_,j)=>i===j?v.confidenceVariance:0)),tauSigma=sigma.map(row=>row.map(v=>v*tau));
 const invTau=invert(tauSigma),invOmega=invert(omega),viewPrecision=multiply(multiply(pt,invOmega),p),precision=invTau.map((row,i)=>row.map((v,j)=>v+viewPrecision[i][j]));
 const rhs1=multiply(invTau,pi.map(v=>[v])),rhs2=multiply(multiply(pt,invOmega),views.map(v=>[v.expectedReturn]));
 const rhs=rhs1.map((r,i)=>[r[0]+rhs2[i][0]]),posteriorCov=invert(precision),posterior=multiply(posteriorCov,rhs).map(r=>r[0]);
 const raw=multiply(invert(sigma),posterior.map(v=>[v])).map(row=>row[0]/delta),positive=raw.map(v=>Math.max(0,v)),total=positive.reduce((s,v)=>s+v,0);
 return {method:"Black–Litterman posterior mean (linear Gaussian view model)",observations:len,shrinkage,priorExpectedReturns:assets.map((a,i)=>({symbol:a.symbol,annualizedPct:pi[i]*100})),posteriorExpectedReturns:assets.map((a,i)=>({symbol:a.symbol,annualizedPct:posterior[i]*100})),posteriorCovariance:posteriorCov,unconstrainedImpliedWeights:assets.map((a,i)=>({symbol:a.symbol,weight:raw[i]})),illustrativeLongOnlyWeights:assets.map((a,i)=>({symbol:a.symbol,weight:total>0?positive[i]/total:null})),views:views.map(v=>({name:v.name,expectedReturnPct:v.expectedReturn*100,priorImpliedReturnPct:v.weights.reduce((s,w,i)=>s+w*pi[i],0)*100,posteriorImpliedReturnPct:v.weights.reduce((s,w,i)=>s+w*posterior[i],0)*100,posteriorViewResidualPct:(v.expectedReturn-v.weights.reduce((s,w,i)=>s+w*posterior[i],0))*100,confidenceVariance:v.confidenceVariance})),parameters:{tau,riskAversion:delta,periodsPerYear:periods,viewConfidenceVarianceConvention:"Annualized-return variance units; omega is supplied directly, not inferred."},warnings:["Expected returns and views must use the same annualized arithmetic-return convention as the covariance matrix.","Implied weights use the classical Sigma-inverse times posterior-mean divided by risk-aversion relation; illustrative long-only weights clip negative weights and renormalize and are not a constrained Black–Litterman optimizer.","View confidence variances are user-supplied and should be sensitivity-tested; posterior estimates are not forecasts."]};
}

function wilsonInterval(successes:number,total:number,z=1.959963984540054){
 if(total===0)return {lower:null as number|null,upper:null as number|null};
 const p=successes/total,z2=z*z,den=1+z2/total,center=(p+z2/(2*total))/den,half=z*Math.sqrt(p*(1-p)/total+z2/(4*total*total))/den;
 return {lower:Math.max(0,center-half),upper:Math.min(1,center+half)};
}
function sigmoid(x:number){if(x>=0){const e=Math.exp(-x);return 1/(1+e);}const e=Math.exp(x);return e/(1+e);}
function fitCalibrationLogistic(rows:{probability:number;outcome:0|1}[]){
 const x=rows.map(r=>{const p=Math.max(1e-6,Math.min(1-1e-6,r.probability));return Math.log(p/(1-p));});
 let intercept=0,slope=1,converged=false;
 for(let iter=0;iter<50;iter++){
  let g0=0,g1=0,h00=1e-8,h01=0,h11=1e-8;
  for(let i=0;i<rows.length;i++){const p=sigmoid(intercept+slope*x[i]),w=Math.max(p*(1-p),1e-10),e=rows[i].outcome-p;g0+=e;g1+=e*x[i];h00+=w;h01+=w*x[i];h11+=w*x[i]*x[i];}
  const det=h00*h11-h01*h01;if(!finite(det)||Math.abs(det)<1e-12)return {intercept:null,slope:null,converged:false};
  const d0=(h11*g0-h01*g1)/det,d1=(h00*g1-h01*g0)/det;intercept+=d0;slope+=d1;
  if(!finite(intercept)||!finite(slope)||Math.abs(intercept)>30||Math.abs(slope)>30)return {intercept:null,slope:null,converged:false};
  if(Math.max(Math.abs(d0),Math.abs(d1))<1e-8){converged=true;break;}
 }
 return {intercept,slope,converged};
}
export function evaluateProbabilityCalibration(rows:{probability:number;outcome:0|1}[],bins=10){
 if(!Array.isArray(rows)||rows.length<100||rows.length>100000||!Number.isInteger(bins)||bins<5||bins>30||rows.some(r=>!finite(r.probability)||r.probability<0||r.probability>1||(r.outcome!==0&&r.outcome!==1)))throw new Error("Provide 100–100,000 valid binary outcomes and 5–30 bins.");
 const positives=rows.filter(r=>r.outcome===1).length,negatives=rows.length-positives;if(!positives||!negatives)throw new Error("Calibration requires both positive and negative outcomes.");
 const prevalence=positives/rows.length,brier=mean(rows.map(r=>(r.probability-r.outcome)**2)),climatologyBrier=prevalence*(1-prevalence);
 const logLoss=-mean(rows.map(r=>r.outcome?Math.log(Math.max(r.probability,1e-15)):Math.log(Math.max(1-r.probability,1e-15))));
 const groups=Array.from({length:bins},(_,i)=>rows.filter(r=>Math.min(bins-1,Math.floor(r.probability*bins))===i));
 const reliability=groups.map((g,i)=>{const successes=g.filter(x=>x.outcome===1).length,observed=g.length?successes/g.length:null;return {bin:i,lower:i/bins,upper:(i+1)/bins,count:g.length,meanPredicted:g.length?mean(g.map(x=>x.probability)):null,observedRate:observed,observedRateWilson95:wilsonInterval(successes,g.length),absoluteGap:observed===null?null:Math.abs(mean(g.map(x=>x.probability))-observed)};});
 const ece=reliability.reduce((s,b)=>s+(b.count/rows.length)*(b.absoluteGap??0),0),mce=Math.max(0,...reliability.map(b=>b.absoluteGap??0));
 const sorted=rows.map((r,i)=>({p:r.probability,y:r.outcome,i})).sort((a,b)=>a.p-b.p||a.i-b.i);
 let positiveRankSum=0;for(let i=0;i<sorted.length;){let j=i+1;while(j<sorted.length&&sorted[j].p===sorted[i].p)j++;const avgRank=((i+1)+j)/2;for(let k=i;k<j;k++)if(sorted[k].y===1)positiveRankSum+=avgRank;i=j;}
 const auc=(positiveRankSum-positives*(positives+1)/2)/(positives*negatives),calibrationFit=fitCalibrationLogistic(rows);
 return {observations:rows.length,positiveRate:prevalence,brierScore:brier,climatologyBrierScore:climatologyBrier,brierSkillScore:climatologyBrier>0?1-brier/climatologyBrier:null,
  logLoss,expectedCalibrationError:ece,maximumCalibrationError:mce,auc,reliability,
  calibrationRegression:{intercept:calibrationFit.intercept,slope:calibrationFit.slope,converged:calibrationFit.converged,ideal:{intercept:0,slope:1}},
  diagnostics:{auc:"O(n log n) Mann–Whitney rank statistic with average ranks for tied probabilities.",
   ece:`Equal-width ${bins}-bin expected calibration error; includes Wilson 95% intervals for observed event rates.`,
   calibrationRegression:"Logistic recalibration of outcome on prediction log-odds; ideal intercept 0 and slope 1. Separation or weak identification may prevent convergence.",
   uncertainty:"Wilson intervals quantify within-bin event-rate uncertainty only; they are not simultaneous confidence bands or temporal-stability guarantees."},
  warnings:["Calibration and discrimination must be measured on untouched, matured out-of-sample labels.",
   "AUC does not measure calibration; Brier/log loss do not alone establish economic value.",
   "Equal-width ECE is bin-sensitive; inspect reliability counts and Wilson intervals rather than relying on one scalar.",
   "Subgroup, horizon, class-imbalance and temporal stability checks remain necessary."]};
}
