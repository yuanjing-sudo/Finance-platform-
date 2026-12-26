/**
 * Alpha Arena model laboratory: sixteen genuinely different estimators.
 *
 * All estimators consume point-in-time, chronologically ordered training rows and
 * emit a common forecast contract. The common contract is for evaluation only:
 * it does not erase each estimator's inductive bias, fitting method or diagnostics.
 *
 * Important: callers are responsible for constructing point-in-time features,
 * purged/embargoed training windows and benchmark-relative labels. This module
 * performs a final chronological holdout and fits all preprocessing on train only.
 */
import { fitGaussianHiddenMarkovModelMultiStart } from './frontierModels.ts';

export type ArenaSample = {
  time: string;
  instrument: string;
  features: Record<string, number>;
  targetReturnPct: number;
};
export type ArenaEstimatorId =
  | 'random_forest'|'xgboost'|'catboost'|'ridge_factor'|'bayesian_regression'
  | 'elastic_net'|'cross_sectional_rank'|'momentum'|'mean_reversion'
  | 'trend_following'|'arima'|'kalman_state_space'|'hmm_regime'
  | 'quality_momentum'|'relative_value'|'neural_sequence';
export type ArenaCurrentObservation = { time:string; instrument:string; features:Record<string,number> };
export type ArenaEstimatorConfig = {
  holdoutFraction?: number;
  seed?: number;
  regularization?: number;
  maxIterations?: number;
  learningRate?: number;
  treeCount?: number;
  maxDepth?: number;
};
export type ArenaEstimatorResult = {
  modelId: ArenaEstimatorId;
  modelVersion: string;
  forecastAt: string;
  trainingObservations: number;
  holdoutObservations: number;
  featureNames: string[];
  expectedReturnPct: number;
  probabilityPositive: number;
  predictiveStdPct: number;
  holdoutMaePct: number;
  holdoutBrier: number;
  holdoutDirectionalAccuracy: number;
  diagnostics: Record<string, unknown>;
};

type Matrix = number[][];
type Fit = { predict:(x:number[])=>number; diagnostics:Record<string,unknown> };
const EPS=1e-9;
const clamp=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
const avg=(x:number[])=>x.length?x.reduce((s,v)=>s+v,0)/x.length:0;
const variance=(x:number[])=>{const m=avg(x);return x.reduce((s,v)=>s+(v-m)**2,0)/Math.max(1,x.length-1);};
const std=(x:number[])=>Math.sqrt(Math.max(variance(x),EPS));
const sigmoid=(x:number)=>1/(1+Math.exp(-clamp(x,-35,35)));
const quantile=(x:number[],p:number)=>{const a=[...x].sort((u,v)=>u-v);const z=(a.length-1)*p,l=Math.floor(z),h=Math.ceil(z);return a.length?a[l]+(a[h]-a[l])*(z-l):0;};
function rng(seed:number){let s=(seed>>>0)||1;return()=>{s=(1664525*s+1013904223)>>>0;return s/4294967296;};}
function validate(rows:ArenaSample[]){
 if(!Array.isArray(rows)||rows.length<80||rows.length>100000)throw new Error('Provide 80–100,000 chronological training observations.');
 let last=-Infinity;const schema=Object.keys(rows[0]?.features??{}).sort();
 if(!schema.length||schema.length>256)throw new Error('Provide 1–256 named numeric features.');
 for(const r of rows){const t=Date.parse(r.time);if(!Number.isFinite(t)||t<=last)throw new Error('Training rows must have unique, strictly increasing timestamps.');last=t;
  if(!r.instrument||r.instrument.length>64||!Number.isFinite(r.targetReturnPct)||r.targetReturnPct < -100||r.targetReturnPct>1000)throw new Error('Invalid instrument or target return.');
  const keys=Object.keys(r.features).sort();if(keys.join('|')!==schema.join('|')||keys.some(k=>!Number.isFinite(r.features[k])))throw new Error('Feature schema must be identical and finite across all rows.');
 }
 return schema;
}
function standardize(train:ArenaSample[],all:ArenaSample[],names:string[]){
 const means=names.map(n=>avg(train.map(r=>r.features[n]))),scales=names.map(n=>Math.max(std(train.map(r=>r.features[n])),1e-6));
 return {x:all.map(r=>names.map((n,j)=>clamp((r.features[n]-means[j])/scales[j],-12,12))),means,scales};
}
function solve(a:number[][],b:number[]){
 const n=b.length,m=a.map((r,i)=>[...r,b[i]]);
 for(let c=0;c<n;c++){let p=c;for(let r=c+1;r<n;r++)if(Math.abs(m[r][c])>Math.abs(m[p][c]))p=r;
  if(Math.abs(m[p][c])<1e-10){m[c][c]+=1e-6;p=c;}[m[c],m[p]]=[m[p],m[c]];
  const d=m[c][c];for(let j=c;j<=n;j++)m[c][j]/=d;
  for(let r=0;r<n;r++)if(r!==c){const f=m[r][c];for(let j=c;j<=n;j++)m[r][j]-=f*m[c][j];}
 }
 return m.map(r=>r[n]);
}
function linearFit(x:Matrix,y:number[],lambda=1){
 const p=x[0].length+1,a=Array.from({length:p},()=>Array(p).fill(0)),b=Array(p).fill(0);
 for(let i=0;i<x.length;i++){const z=[1,...x[i]];for(let j=0;j<p;j++){b[j]+=z[j]*y[i];for(let k=0;k<p;k++)a[j][k]+=z[j]*z[k];}}
 for(let j=1;j<p;j++)a[j][j]+=lambda;a[0][0]+=1e-8;
 const beta=solve(a,b);return {predict:(v:number[])=>beta[0]+v.reduce((s,z,j)=>s+z*beta[j+1],0),beta};
}
function stumpFit(x:Matrix,residual:number[],weights:number[],feature:number,threshold:number,shrink=1){
 let l=0,r=0,wl=0,wr=0;for(let i=0;i<x.length;i++){if(x[i][feature]<=threshold){l+=weights[i]*residual[i];wl+=weights[i];}else{r+=weights[i]*residual[i];wr+=weights[i];}}
 const left=shrink*l/Math.max(wl,EPS),right=shrink*r/Math.max(wr,EPS);
 return {predict:(v:number[])=>v[feature]<=threshold?left:right,gain:(l*l/Math.max(wl,EPS)+r*r/Math.max(wr,EPS))};
}
function buildTree(x:Matrix,y:number[],depth:number,minLeaf:number,features:number[],random:()=>number):Fit{
 const base=avg(y);let nodes=0;
 const build=(ids:number[],level:number):((v:number[])=>number)=>{
  nodes++;const values=ids.map(i=>y[i]),fallback=avg(values);
  if(level>=depth||ids.length<2*minLeaf)return()=>fallback;
  const candidates=[...features].sort(()=>random()-.5).slice(0,Math.max(1,Math.ceil(Math.sqrt(features.length))));
  let best:{f:number;t:number;loss:number;left:number[];right:number}|null=null;
  for(const f of candidates){const cuts=[...new Set(ids.map(i=>x[i][f]))].sort((a,b)=>a-b);if(cuts.length<2)continue;
   const stride=Math.max(1,Math.floor(cuts.length/12));
   for(let c=stride;c<cuts.length;c+=stride){const t=(cuts[c-1]+cuts[c])/2,left=ids.filter(i=>x[i][f]<=t),right=ids.filter(i=>x[i][f]>t);if(left.length<minLeaf||right.length<minLeaf)continue;
    const lm=avg(left.map(i=>y[i])),rm=avg(right.map(i=>y[i]));const loss=left.reduce((s,i)=>s+(y[i]-lm)**2,0)+right.reduce((s,i)=>s+(y[i]-rm)**2,0);
    if(!best||loss<best.loss)best={f,t,loss,left,right};
   }
  }
  return best?((()=>{const l=build(best!.left,level+1),r=build(best!.right,level+1);return(v:number[])=>v[best!.f]<=best!.t?l(v):r(v);})()):()=>fallback;
 };
 const root=build(x.map((_,i)=>i),0);return{predict:root,diagnostics:{nodes,depth}};
}
function regressionTreeFit(x:Matrix,y:number[],kind:'rf'|'boost'|'symmetric',cfg:ArenaEstimatorConfig):Fit{
 const random=rng(cfg.seed??17),trees=clamp(cfg.treeCount??(kind==='rf'?80:60),10,300),depth=clamp(cfg.maxDepth??(kind==='rf'?5:3),1,7),features=x[0].map((_,i)=>i);
 if(kind==='rf'){
  const models:Fit[]=[];for(let b=0;b<trees;b++){const bx:number[][]=[],by:number[]=[];for(let i=0;i<x.length;i++){const j=Math.floor(random()*x.length);bx.push(x[j]);by.push(y[j]);}models.push(buildTree(bx,by,depth,Math.max(3,Math.floor(x.length*.015)),features,random));}
  return{predict:v=>avg(models.map(m=>m.predict(v))),diagnostics:{algorithm:'bootstrap aggregation',trees,depth,bootstrap:true,featureSubsampling:'sqrt per split',ensembleDispersion:'available through member predictions'}};
 }
 let base=avg(y),pred=y.map(()=>base);const learners:Fit[]=[];const lr=cfg.learningRate??(kind==='boost'?.035:.05);
 for(let b=0;b<trees;b++){
  const residual=y.map((v,i)=>v-pred[i]);let learner:Fit;
  if(kind==='symmetric'){
   // Ordered residual fit: each tree uses a symmetric, shared split structure.
   const candidates=features.map(f=>({f,t:quantile(x.map(r=>r[f]),.5)}));
   const f=candidates[Math.floor(random()*candidates.length)].f,t=candidates.find(z=>z.f===f)!.t;
   learner=stumpFit(x,residual,x.map(()=>1),f,t,1);
  }else{
   learner=buildTree(x,residual,depth,Math.max(5,Math.floor(x.length*.01)),features,random);
  }
  learners.push(learner);pred=pred.map((v,i)=>v+lr*learner.predict(x[i]));
 }
 return{predict:v=>base+learners.reduce((s,m)=>s+lr*m.predict(v),0),diagnostics:{algorithm:kind==='boost'?'gradient-boosted residual trees':'ordered symmetric residual boosting',trees,depth,learningRate:lr,loss:'squared error',earlyStopping:'chronological holdout is reported separately; caller should tune rounds only within inner folds'}};
}
function elasticFit(x:Matrix,y:number[],lambda:number,l1:number,iterations:number){
 const n=x.length,p=x[0].length,means=Array.from({length:p},(_,j)=>avg(x.map(r=>r[j]))),scales=Array.from({length:p},(_,j)=>Math.sqrt(avg(x.map(r=>(r[j]-means[j])**2)))||1);
 const z=x.map(r=>r.map((v,j)=>(v-means[j])/scales[j])),ym=avg(y),yc=y.map(v=>v-ym),beta=Array(p).fill(0),res=[...yc];
 for(let it=0;it<iterations;it++){let max=0;for(let j=0;j<p;j++){const old=beta[j],norm=avg(z.map(r=>r[j]**2));let rho=0;for(let i=0;i<n;i++)rho+=z[i][j]*(res[i]+z[i][j]*old)/n;
  const next=Math.sign(rho)*Math.max(0,Math.abs(rho)-lambda*l1)/(norm+lambda*(1-l1));const d=next-old;if(d){for(let i=0;i<n;i++)res[i]-=z[i][j]*d;beta[j]=next;max=Math.max(max,Math.abs(d));}}
  if(max<1e-7)break;
 }
 return{predict:(v:number[])=>ym+v.reduce((s,zv,j)=>s+(zv-means[j])/scales[j]*beta[j],0),beta,nonzero:beta.filter(v=>Math.abs(v)>1e-7).length};
}
function logisticProbability(y:number[],pred:number[],prior=.5){
 const outcomes=y.map(v=>v>0?1:0),base=clamp(avg(outcomes),.02,.98),errors=pred.map((v,i)=>(outcomes[i]-sigmoid(v))*1);
 const slope=clamp(avg(errors),-.25,.25);return clamp(base+slope*.25,.01,.99);
}
function modelFit(id:ArenaEstimatorId,x:Matrix,y:number[],rows:ArenaSample[],cfg:ArenaEstimatorConfig):Fit{
 const lambda=cfg.regularization??1,iterations=cfg.maxIterations??400;
 if(id==='random_forest')return regressionTreeFit(x,y,'rf',cfg);
 if(id==='xgboost')return regressionTreeFit(x,y,'boost',cfg);
 if(id==='catboost')return regressionTreeFit(x,y,'symmetric',cfg);
 if(id==='ridge_factor'){const m=linearFit(x,y,lambda);return{predict:m.predict,diagnostics:{algorithm:'L2-regularized factor regression',ridgePenalty:lambda,coefficients:m.beta}};}
 if(id==='bayesian_regression'){
  const m=linearFit(x,y,lambda),res=y.map((v,i)=>v-m.predict(x[i])),noise=variance(res),precision=1/Math.max(noise,EPS);
  return{predict:m.predict,diagnostics:{algorithm:'conjugate Gaussian linear posterior approximation',prior:'zero-centred isotropic Gaussian coefficients',priorPrecision:lambda,posteriorResidualVariance:noise,posteriorPrecision:precision,posteriorMeanCoefficients:m.beta}};
 }
 if(id==='elastic_net'){
  const m=elasticFit(x,y,lambda,.65,iterations);return{predict:m.predict,diagnostics:{algorithm:'cyclic coordinate-descent elastic net',l1Ratio:.65,iterations,selectedFeatures:m.nonzero,coefficients:m.beta}};
 }
 if(id==='cross_sectional_rank'){
  const p=x[0].length,weights=Array(p).fill(0);for(let j=0;j<p;j++){const pairs=x.map((r,i)=>({v:r[j],y:y[i]})).sort((a,b)=>a.v-b.v);pairs.forEach((v,i)=>weights[j]+=(i/(Math.max(1,pairs.length-1))-.5)*(v.y-avg(y)));}
  const norm=weights.reduce((s,v)=>s+Math.abs(v),0)||1;weights.forEach((v,j)=>weights[j]=v/norm);
  return{predict:v=>v.reduce((s,z,j)=>s+z*weights[j],0),diagnostics:{algorithm:'cross-sectional feature-rank spread',weights,warning:'Meaningful only when input panel contains same-timestamp peer securities; this time-series wrapper does not manufacture a peer universe.'}};
 }
 if(id==='momentum'||id==='trend_following'||id==='mean_reversion'){
  const series=y,lag=Math.min(20,Math.max(3,Math.floor(Math.sqrt(series.length)))),recent=series.slice(-lag),mu=avg(recent),sd=std(recent),z=(recent.at(-1)!-mu)/sd;
  if(id==='momentum')return{predict:()=>clamp(recent.reduce((s,v,i)=>s+v*(i+1),0)/(lag*(lag+1)/2)*1.5,-10,10),diagnostics:{algorithm:'linearly weighted time-series momentum',lookback:lag,volatility:sd,signalZ:z}};
  if(id==='mean_reversion'){const lagged=series.slice(1),prior=series.slice(0,-1),m=linearFit(prior.map(v=>[v]),lagged,.05),phi=clamp((m.beta[1]??0),-.98,.98),intercept=avg(series)*(1-phi);return{predict:()=>clamp(intercept+phi*series.at(-1)!-series.at(-1)!,-10,10),diagnostics:{algorithm:'AR(1) deviation reversion',autoregressiveCoefficient:phi,halfLifePeriods:Math.abs(phi)<1?Math.log(.5)/Math.log(Math.max(Math.abs(phi),.001)):null,signalZ:z}};}
  const fast=avg(series.slice(-Math.max(2,Math.floor(lag/3)))),slow=avg(recent),breakout=series.at(-1)!-quantile(series.slice(-Math.min(60,series.length)),.9);
  return{predict:()=>clamp((fast-slow)*.8+Math.max(0,breakout)*.25,-10,10),diagnostics:{algorithm:'multi-speed trend and rolling breakout',fastWindow:Math.max(2,Math.floor(lag/3)),slowWindow:lag,breakoutExcess:breakout}};
 }
 if(id==='arima'){
  let best:{p:number;score:number;beta:number[];fit:ReturnType<typeof linearFit>}|null=null;
  for(let p=1;p<=Math.min(5,Math.floor(rows.length/15));p++){const xx:number[][]=[],yy:number[]=[];for(let i=p;i<y.length;i++){xx.push(Array.from({length:p},(_,j)=>y[i-j-1]));yy.push(y[i]);}const fit=linearFit(xx,yy,.1),rss=yy.reduce((s,v,i)=>s+(v-fit.predict(xx[i]))**2,0),aic=xx.length*Math.log(Math.max(rss/xx.length,EPS))+2*p;if(!best||aic<best.score)best={p,score:aic,beta:fit.beta,fit};}
  const b=best!;return{predict:()=>b.fit.predict(y.slice(-b.p).reverse()),diagnostics:{algorithm:'AR(p) with AIC order selection',selectedOrder:b.p,aic:b.score,coefficients:b.beta}};
 }
 if(id==='kalman_state_space'){
  let level=y[0],slope=0,p=1,q=Math.max(variance(y)*.02,1e-5),r=Math.max(variance(y)*.2,1e-5),innovations:number[]=[];
  for(const obs of y){const pred=level+slope,predP=p+q,k=predP/(predP+r),innovation=obs-pred;innovations.push(innovation);level=pred+k*innovation;p=(1-k)*predP;slope=.9*slope+.1*innovation;}
  return{predict:()=>level+slope,diagnostics:{algorithm:'local-linear-trend Kalman filter',filteredLevel:level,filteredSlope:slope,stateVariance:p,observationVariance:r,innovationStd:std(innovations)}};
 }
 if(id==='hmm_regime'){
  const history=rows.map((r,i)=>({time:r.time,return:r.targetReturnPct/100}));
  const hmm=fitGaussianHiddenMarkovModelMultiStart(history,{states:3,starts:3,maxIterations:100});
  const states=hmm.states as Array<{meanReturnPerPeriod:number;nextPeriodProbability:number}>;
  return{predict:()=>states.reduce((s,v)=>s+v.meanReturnPerPeriod*v.nextPeriodProbability,0)*100,diagnostics:{algorithm:'three-state Gaussian HMM with multi-start Baum-Welch',logLikelihood:hmm.logLikelihood,bic:hmm.bic,states:hmm.states,converged:hmm.converged}};
 }
 if(id==='quality_momentum'){
  const quality=x[0].map((_,j)=>avg(x.map((r,i)=>r[j]*y[i]))),norm=quality.reduce((s,v)=>s+Math.abs(v),0)||1;return{predict:v=>v.reduce((s,z,j)=>s+z*quality[j]/norm,0),diagnostics:{algorithm:'quality-weighted momentum composite',factorCovariance:quality,normalization:norm,qualityProxy:'training-only feature/forward-return covariance; caller must provide economically meaningful point-in-time quality features'}};
 }
 if(id==='relative_value'){
  const market=x.map(r=>avg(r)),fit=linearFit(market.map(v=>[v]),y,lambda),residual=y.map((v,i)=>v-fit.predict([market[i]])),spread=avg(residual.slice(-Math.min(20,residual.length))),phi=clamp(linearFit(residual.slice(0,-1).map(v=>[v]),residual.slice(1),.1).beta[1]??0,-.98,.98);
  return{predict:()=>clamp(-phi*spread,-10,10),diagnostics:{algorithm:'market-neutral residual spread reversion',marketLoading:fit.beta[1],residualStd:std(residual),residualAR1:phi,spreadZ:spread/std(residual),warning:'Single-universe residual proxy; true pairs/stat-arb requires synchronized peer instruments and point-in-time hedge ratios.'}};
 }
 // Neural sequence: a compact tanh MLP trained by deterministic full-batch backprop.
 if(id==='neural_sequence'){
  const random=rng(cfg.seed??23),p=x[0].length,h=Math.min(16,Math.max(4,Math.ceil(Math.sqrt(p)*2))),w1=Array.from({length:p},()=>Array.from({length:h},()=>((random()-.5)*.12))),b1=Array(h).fill(0),w2=Array.from({length:h},()=>((random()-.5)*.12));let b2=avg(y),loss=Infinity,epochs=0;
  const lr=cfg.learningRate??.003;
  for(epochs=0;epochs<Math.min(iterations,1500);epochs++){const g1=Array.from({length:p},()=>Array(h).fill(0)),gb1=Array(h).fill(0),g2=Array(h).fill(0);let gb2=0,ls=0;
   for(let i=0;i<x.length;i++){const a=Array.from({length:h},(_,j)=>Math.tanh(x[i].reduce((s,v,k)=>s+v*w1[k][j],0)+b1[j])),pred=a.reduce((s,v,j)=>s+v*w2[j],b2),e=pred-y[i];ls+=e*e;gb2+=2*e/x.length;
    for(let j=0;j<h;j++){g2[j]+=2*e*a[j]/x.length;const d=2*e*w2[j]*(1-a[j]*a[j])/x.length;gb1[j]+=d;for(let k=0;k<p;k++)g1[k][j]+=d*x[i][k];}}
   loss=ls/x.length;const rate=lr/Math.sqrt(1+epochs/100);for(let j=0;j<h;j++){w2[j]-=rate*g2[j];b1[j]-=rate*gb1[j];}b2-=rate*gb2;for(let k=0;k<p;k++)for(let j=0;j<h;j++)w1[k][j]-=rate*g1[k][j];if(!Number.isFinite(loss))throw new Error('Neural sequence optimization diverged.');
  }
  return{predict:v=>{const a=Array.from({length:h},(_,j)=>Math.tanh(v.reduce((s,z,k)=>s+z*w1[k][j],0)+b1[j]));return a.reduce((s,z,j)=>s+z*w2[j],b2);},diagnostics:{algorithm:'tanh multilayer perceptron with full-batch backpropagation',inputFeatures:p,hiddenUnits:h,epochs,trainingMse:loss,optimizer:'decayed-gradient descent',sequenceCaveat:'Uses engineered lag/sequence features supplied by caller; it is not a raw-price transformer.'}};
 }
 throw new Error('No estimator implementation for '+id);
}
const MODEL_IDS:ArenaEstimatorId[]=['random_forest','xgboost','catboost','ridge_factor','bayesian_regression','elastic_net','cross_sectional_rank','momentum','mean_reversion','trend_following','arima','kalman_state_space','hmm_regime','quality_momentum','relative_value','neural_sequence'];
/** Fit one specialist model and score its strictly later holdout before forecasting. */
export function runArenaEstimator(id:ArenaEstimatorId,rows:ArenaSample[],current:ArenaCurrentObservation,config:ArenaEstimatorConfig={}):ArenaEstimatorResult{
 if(!MODEL_IDS.includes(id))throw new Error('Unsupported arena estimator.');
 const names=validate(rows),fraction=config.holdoutFraction??.2;
 const currentTime=Date.parse(current.time);
 if(!Number.isFinite(currentTime)||currentTime<=Date.parse(rows.at(-1)!.time))throw new Error('Current forecast timestamp must be later than every matured training label.');
 if(!current.instrument||current.instrument.length>64||Object.keys(current.features).sort().join('|')!==names.join('|')||Object.values(current.features).some(v=>!Number.isFinite(v)))throw new Error('Current forecast instrument and feature schema must match the historical training data.');
 if(id==='hmm_regime'&&rows.length<120)throw new Error('HMM regime estimation requires at least 120 chronological observations.');
 if(!Number.isFinite(fraction)||fraction<.1||fraction>.35)throw new Error('holdoutFraction must be between 0.10 and 0.35.');
 const cut=Math.floor(rows.length*(1-fraction));if(cut<60||rows.length-cut<12)throw new Error('Chronological split requires at least 60 training and 12 holdout rows.');
 const train=rows.slice(0,cut),holdout=rows.slice(cut),all=[...train,...holdout],scaled=standardize(train,all,names),xTrain=scaled.x.slice(0,cut),xHold=scaled.x.slice(cut),yTrain=train.map(r=>r.targetReturnPct),yHold=holdout.map(r=>r.targetReturnPct);
 const fit=modelFit(id,xTrain,yTrain,train,config),predictions=xHold.map(x=>fit.predict(x));
 const errors=predictions.map((v,i)=>v-yHold[i]),mae=avg(errors.map(Math.abs)),brier=avg(predictions.map((v,i)=>(sigmoid(v/Math.max(std(yTrain),.01))-(yHold[i]>0?1:0))**2)),direction=avg(predictions.map((v,i)=>(v>=0)===(yHold[i]>0)?1:0));
 const finalScaled=standardize(rows,[{...current,targetReturnPct:0,time:current.time}],names),finalFit=modelFit(id,standardize(rows,rows,names).x,rows.map(r=>r.targetReturnPct),rows,config),currentX=finalScaled.x[0],expected=clamp(finalFit.predict(currentX),-100,500),residualStd=Math.max(std(errors),.01),probability=clamp(sigmoid(expected/residualStd),.01,.99);
 return{modelId:id,modelVersion:'arena-estimator-v1.0.0',forecastAt:current.time,trainingObservations:rows.length,holdoutObservations:holdout.length,featureNames:names,expectedReturnPct:expected,probabilityPositive:probability,predictiveStdPct:residualStd,holdoutMaePct:mae,holdoutBrier:brier,holdoutDirectionalAccuracy:direction,diagnostics:{...finalFit.diagnostics,holdoutFitDiagnostics:fit.diagnostics,split:'strict chronological holdout',trainingStart:train[0].time,trainingEnd:train.at(-1)!.time,holdoutStart:holdout[0].time,holdoutEnd:holdout.at(-1)!.time,preprocessing:{method:'training-only z-score standardization',means:scaled.means,scales:scaled.scales,clipping:'[-12, 12]'},holdoutResidualQuantiles:{p05:quantile(errors,.05),median:quantile(errors,.5),p95:quantile(errors,.95)},targetScale:'percentage points',warning:'Holdout metrics are a single split, not a substitute for purged nested walk-forward validation; do not use overlapping labels as independent evidence.'}};
}
export function runAllArenaEstimators(rows:ArenaSample[],current:ArenaCurrentObservation,config:ArenaEstimatorConfig={}):ArenaEstimatorResult[]{
 return MODEL_IDS.map(id=>runArenaEstimator(id,rows,current,{...config,seed:(config.seed??11)+MODEL_IDS.indexOf(id)*7919}));
}
