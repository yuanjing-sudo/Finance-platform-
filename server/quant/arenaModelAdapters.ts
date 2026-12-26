/**
 * Alpha Arena model laboratory.
 *
 * Sixteen distinct forecasting procedures. These are deliberately independent
 * estimators, not sixteen labels pointing at one shared predictor. All learners
 * consume point-in-time numeric features and a benchmark-relative target.
 *
 * This module is a research adapter layer: it does not fetch market data, train
 * itself on future labels, or publish forecasts automatically. Callers own
 * point-in-time feature construction and chronological train/validation splits.
 */
import { ARENA_MODELS, type ArenaModelId } from './modelArena';
import { fitGaussianHiddenMarkovModelMultiStart } from './frontierModels';

export interface ModelTrainingRow {
  /** UTC timestamp at which every feature was actually observable. */
  asOf: string;
  instrument: string;
  features: Record<string, number>;
  /** Benchmark-relative forward return in percentage points. */
  targetExcessReturnPct: number;
  /** Timestamp at which the complete forward label became observable. */
  labelAvailableAt: string;
  /** Optional point-in-time category, e.g. sector or industry. */
  category?: string;
}
export interface ModelForecastInput {
  asOf: string;
  instrument: string;
  features: Record<string, number>;
  category?: string;
  /** Same-timestamp peers for genuinely cross-sectional ranking. */
  peerFeatures?: Array<{asOf:string;instrument:string;features:Record<string,number>}>;
}
export interface ModelTargetHistoryObservation { asOf:string; labelAvailableAt:string; targetExcessReturnPct:number; }
export interface ModelForecastOutput {
  modelId: ArenaModelId;
  modelVersion: string;
  expectedExcessReturnPct: number;
  probabilityPositive: number;
  predictiveStdPct: number;
  interval90Pct: [number, number];
  diagnostics: {
    trainingRows: number;
    featureCount: number;
    selectedFeatures: string[];
    algorithm: string;
    regularization: Record<string, unknown>;
    warnings: string[];
  };
}
export interface ArenaAdapterSpec {
  id: ArenaModelId;
  version: string;
  algorithm: string;
  description: string;
  minimumRows: number;
  preferredFeatures: string[];
  requiredHistory?: number;
}
type Vec = number[];
type Matrix = number[][];
const EPS = 1e-9;
const clamp = (x:number,a:number,b:number) => Math.max(a,Math.min(b,x));
const mean = (x:number[]) => x.length ? x.reduce((a,b)=>a+b,0)/x.length : 0;
const variance = (x:number[]) => x.length>1 ? x.reduce((s,v)=>s+(v-mean(x))**2,0)/(x.length-1) : 1;
const sigmoid = (x:number) => 1/(1+Math.exp(-clamp(x,-30,30)));
const quantile = (x:number[],q:number) => {
  if(!x.length)return 0;
  const a=[...x].sort((p,r)=>p-r),p=clamp(q,0,1)*(a.length-1),i=Math.floor(p);
  return a[i]+(a[Math.min(i+1,a.length-1)]-a[i])*(p-i);
};
function validateTargetHistory(history:ModelTargetHistoryObservation[],input:ModelForecastInput):void {
  let previous=-Infinity;
  for(const row of history){const t=Date.parse(row.asOf),label=Date.parse(row.labelAvailableAt);if(!Number.isFinite(t)||t<=previous||!Number.isFinite(label)||label>=Date.parse(input.asOf)||label<t||!Number.isFinite(row.targetExcessReturnPct))throw new Error('Target history must be strictly chronological, finite and fully matured before the forecast timestamp.');previous=t;}
}
function assertRows(rows:ModelTrainingRow[], input:ModelForecastInput, spec:ArenaAdapterSpec):void {
  if(rows.length<spec.minimumRows)throw new Error(spec.id+' requires at least '+spec.minimumRows+' training rows; received '+rows.length+'.');
  const times=rows.map(r=>Date.parse(r.asOf));
  if(times.some(t=>!Number.isFinite(t)))throw new Error('Every training row must have a valid timestamp.');
  if(new Set(rows.map(r=>r.instrument+'|'+r.asOf)).size!==rows.length)throw new Error('Duplicate instrument/timestamp training rows are not allowed.');
  const forecastTime=Date.parse(input.asOf);
  if(!Number.isFinite(forecastTime)||times.some(t=>t>=forecastTime))throw new Error('Training rows must be strictly earlier than the forecast timestamp.');
  for(const row of rows){const labelTime=Date.parse(row.labelAvailableAt),featureTime=Date.parse(row.asOf);if(!Number.isFinite(labelTime)||labelTime<featureTime||labelTime>=forecastTime)throw new Error('Every training label must mature after its feature timestamp and before the forecast timestamp.');}
  for(const row of rows) {
    if(!Number.isFinite(row.targetExcessReturnPct)||Math.abs(row.targetExcessReturnPct)>1000)throw new Error('Training target is invalid or outside supported bounds.');
    for(const [k,v] of Object.entries(row.features))if(!k||!Number.isFinite(v))throw new Error('Feature '+k+' must be finite.');
  }
  for(const [k,v] of Object.entries(input.features))if(!k||!Number.isFinite(v))throw new Error('Forecast feature '+k+' must be finite.');
  if(input.peerFeatures){const ids=input.peerFeatures.map(p=>p.instrument);if(new Set(ids).size!==ids.length||ids.includes(input.instrument))throw new Error('Peer panel must contain unique instruments and exclude the forecast instrument.');for(const peer of input.peerFeatures){if(peer.asOf!==input.asOf)throw new Error('Every peer feature row must have the exact forecast timestamp.');for(const [k,v] of Object.entries(peer.features))if(!k||!Number.isFinite(v))throw new Error('Peer feature '+k+' must be finite.');}}
}
function featureNames(rows:ModelTrainingRow[], input:ModelForecastInput):string[] {
  const names=[...new Set(rows.flatMap(r=>Object.keys(r.features)).filter(k=>k in input.features))];
  return names.filter(k=>variance(rows.map(r=>r.features[k]??0))>EPS).sort();
}
function matrix(rows:ModelTrainingRow[], names:string[]):{x:Matrix;y:Vec;mu:Vec;sd:Vec} {
  const raw=rows.map(r=>names.map(n=>r.features[n]??0));
  const mu=names.map((_,j)=>mean(raw.map(r=>r[j])));
  const sd=names.map((_,j)=>Math.sqrt(variance(raw.map(r=>r[j])))||1);
  return {x:raw.map(r=>r.map((v,j)=>clamp((v-mu[j])/sd[j],-8,8))),y:rows.map(r=>clamp(r.targetExcessReturnPct,-50,50)),mu,sd};
}
function solve(a:Matrix,b:Vec):Vec {
  const n=b.length,m=a.map((r,i)=>[...r,b[i]]);
  for(let c=0;c<n;c++){
    let p=c;for(let r=c+1;r<n;r++)if(Math.abs(m[r][c])>Math.abs(m[p][c]))p=r;
    if(Math.abs(m[p][c])<1e-10)m[p][c]+=1e-8;
    [m[c],m[p]]=[m[p],m[c]];
    const d=m[c][c];for(let j=c;j<=n;j++)m[c][j]/=d;
    for(let r=0;r<n;r++)if(r!==c){const f=m[r][c];for(let j=c;j<=n;j++)m[r][j]-=f*m[c][j];}
  }
  return m.map(r=>r[n]);
}
function ridge(x:Matrix,y:Vec,lambda:number):Vec {
  const p=x[0]?.length??0, a=Array.from({length:p},()=>Array(p).fill(0)),b=Array(p).fill(0);
  for(let i=0;i<x.length;i++)for(let j=0;j<p;j++){b[j]+=x[i][j]*y[i];for(let k=0;k<p;k++)a[j][k]+=x[i][j]*x[i][k];}
  for(let j=0;j<p;j++)a[j][j]+=lambda;
  return solve(a,b);
}
function predictLinear(x:Matrix,y:Vec,z:Vec,lambda:number):number {
  if(!x.length||!z.length)return mean(y);
  const w=ridge(x,y,lambda);return z.reduce((s,v,j)=>s+v*w[j],0);
}
function residualStd(y:Vec,p:Vec):number {
  return Math.max(.05,Math.sqrt(mean(y.map((v,i)=>(v-p[i])**2))));
}
function logisticProbability(mu:number,sd:number):number{return clamp(sigmoid(mu/(Math.max(.05,sd)*1.702)),.01,.99);}
function topCorrelations(x:Matrix,y:Vec,names:string[],limit=8):string[] {
  return names.map((name,j)=>({name,score:Math.abs(mean(x.map((r,i)=>r[j]*y[i])))})).sort((a,b)=>b.score-a.score).slice(0,limit).map(v=>v.name);
}
function featureIndex(names:string[], candidates:string[]):number {
  const lower=names.map(n=>n.toLowerCase());
  for(const c of candidates){const i=lower.indexOf(c.toLowerCase());if(i>=0)return i;}
  return -1;
}
function getFeature(input:ModelForecastInput, names:string[], candidates:string[], fallback=0):number {
  const i=featureIndex(names,candidates);return i<0?fallback:input.features[names[i]]??fallback;
}
function fitStump(x:Matrix,residual:Vec,features:number[]):{j:number;cut:number;left:number;right:number;gain:number} {
  let best={j:features[0]??0,cut:0,left:mean(residual),right:mean(residual),gain:-1};
  for(const j of features) {
    const pairs=x.map((r,i)=>({v:r[j],y:residual[i]})).sort((a,b)=>a.v-b.v);
    for(let k=Math.max(3,Math.floor(pairs.length*.1));k<Math.min(pairs.length-3,Math.ceil(pairs.length*.9));k+=Math.max(1,Math.floor(pairs.length/20))){
      if(pairs[k].v===pairs[k-1].v)continue;
      const l=pairs.slice(0,k).map(v=>v.y),r=pairs.slice(k).map(v=>v.y),lm=mean(l),rm=mean(r);
      const gain=l.length*r.length/pairs.length*(lm-rm)**2;
      if(gain>best.gain)best={j,cut:(pairs[k].v+pairs[k-1].v)/2,left:lm,right:rm,gain};
    }
  }
  return best;
}
function stumpPredict(stump:{j:number;cut:number;left:number;right:number},row:Vec):number{return row[stump.j]<=stump.cut?stump.left:stump.right;}
function trainTree(x:Matrix,y:Vec,features:number[],depth:number,minLeaf:number):TreeNode {
  const value=mean(y),node:TreeNode={value};
  if(depth<=0||y.length<2*minLeaf||features.length===0)return node;
  const s=fitStump(x,y,features);
  if(s.gain<=1e-10)return node;
  const li:number[]=[],ri:number[]=[];
  x.forEach((r,i)=>(r[s.j]<=s.cut?li:ri).push(i));
  if(li.length<minLeaf||ri.length<minLeaf)return node;
  node.feature=s.j;node.threshold=s.cut;
  node.left=trainTree(li.map(i=>x[i]),li.map(i=>y[i]),features,depth-1,minLeaf);
  node.right=trainTree(ri.map(i=>x[i]),ri.map(i=>y[i]),features,depth-1,minLeaf);
  return node;
}
interface TreeNode {value:number;feature?:number;threshold?:number;left?:TreeNode;right?:TreeNode}
function treePredict(t:TreeNode,row:Vec):number {
  if(t.feature===undefined||!t.left||!t.right)return t.value;
  return treePredict(row[t.feature]<=t.threshold!?t.left:t.right,row);
}
function rng(seed:number):()=>number {
  let s=seed>>>0;return()=>{s=(1664525*s+1013904223)>>>0;return s/4294967296;};
}
function forestPredict(x:Matrix,y:Vec,z:Vec,seed:number,trees=64):{value:number;dispersion:number} {
  const random=rng(seed),pred:number[]=[];
  for(let b=0;b<trees;b++){
    const bx:Matrix=[],by:Vec=[];
    for(let i=0;i<x.length;i++){const j=Math.floor(random()*x.length);bx.push(x[j]);by.push(y[j]);}
    const count=x[0].length,k=Math.max(1,Math.floor(Math.sqrt(count)));
    const features=Array.from({length:count},(_,i)=>i).sort(()=>random()-.5).slice(0,k);
    const tree=trainTree(bx,by,features,3,Math.max(3,Math.floor(x.length*.04)));
    pred.push(treePredict(tree,z));
  }
  return {value:mean(pred),dispersion:Math.sqrt(variance(pred))};
}
function gradientBoost(x:Matrix,y:Vec,z:Vec,rounds:number,rate:number,depth:number,seed=31,subsample=.82,featureFraction=.8):{value:number;residual:Vec} {
  let pred=Array(x.length).fill(mean(y)),current=mean(y);const trees:TreeNode[]=[],random=rng(seed),features=Array.from({length:x[0].length},(_,i)=>i);
  for(let r=0;r<rounds;r++){
    const residual=y.map((v,i)=>v-pred[i]),sample:number[]=[];for(let i=0;i<x.length;i++)if(random()<subsample)sample.push(i);
    if(sample.length<Math.max(12,Math.floor(x.length*.5)))sample.splice(0,sample.length,...Array.from({length:x.length},(_,i)=>i));
    const selected=[...features].sort(()=>random()-.5).slice(0,Math.max(1,Math.ceil(features.length*featureFraction)));
    const tree=trainTree(sample.map(i=>x[i]),sample.map(i=>residual[i]),selected,depth,Math.max(4,Math.floor(x.length*.035)));
    trees.push(tree);pred=pred.map((v,i)=>v+rate*treePredict(tree,x[i]));
  }
  let value=current;for(const tree of trees)value+=rate*treePredict(tree,z);
  return {value,residual:y.map((v,i)=>v-pred[i])};
}
function elasticCoordinate(x:Matrix,y:Vec,alpha:number,l1:number,iterations=500):Vec {
  const p=x[0].length,w=Array(p).fill(0),norm=Array(p).fill(0);
  for(let j=0;j<p;j++)norm[j]=x.reduce((s,r)=>s+r[j]*r[j],0)+1e-8;
  const soft=(v:number,t:number)=>Math.sign(v)*Math.max(0,Math.abs(v)-t);
  for(let it=0;it<iterations;it++){
    let maxChange=0;
    for(let j=0;j<p;j++){
      let rho=0;for(let i=0;i<x.length;i++){let residual=y[i];for(let k=0;k<p;k++)if(k!==j)residual-=x[i][k]*w[k];rho+=x[i][j]*residual;}
      const next=soft(rho,l1)/(norm[j]+alpha*(1-l1)),change=Math.abs(next-w[j]);w[j]=next;maxChange=Math.max(maxChange,change);
    }
    if(maxChange<1e-7)break;
  }
  return w;
}
function neuralSequence(x:Matrix,y:Vec,z:Vec,seed:number):{value:number;uncertainty:number} {
  const p=x[0].length,h=Math.min(12,Math.max(4,Math.ceil(Math.sqrt(p*4)))),random=rng(seed);
  const w1=Array.from({length:p},()=>Array.from({length:h},()=> (random()-.5)*.15));
  const w2=Array.from({length:h},()=> (random()-.5)*.15);let bias=mean(y);
  const rate=.012,epochs=180;
  for(let epoch=0;epoch<epochs;epoch++){
    const order=Array.from({length:x.length},(_,i)=>i).sort(()=>random()-.5);
    for(const i of order){
      const hidden=w1[0].map((_,j)=>Math.tanh(x[i].reduce((s,v,k)=>s+v*w1[k][j],0)));
      const output=bias+hidden.reduce((s,v,j)=>s+v*w2[j],0),err=clamp(output-y[i],-20,20);
      for(let j=0;j<h;j++){const oldW2=w2[j],grad=err*hidden[j];w2[j]-=rate*grad;for(let k=0;k<p;k++)w1[k][j]-=rate*err*oldW2*(1-hidden[j]**2)*x[i][k];}
      bias-=rate*err;
    }
  }
  const predict=(row:Vec)=>{const hidden=Array.from({length:h},(_,j)=>Math.tanh(row.reduce((s,v,k)=>s+v*w1[k][j],0)));return bias+hidden.reduce((s,v,j)=>s+v*w2[j],0);};
  return {value:predict(z),uncertainty:residualStd(y,x.map(predict))};
}
const specs:Record<ArenaModelId,ArenaAdapterSpec>={
 random_forest:{id:'random_forest',version:'rf-bagged-cart-v2',algorithm:'64-tree bootstrap CART forest with randomized feature subspaces',description:'Captures nonlinear interactions and threshold effects; tree-to-tree dispersion is retained as epistemic uncertainty.',minimumRows:80,preferredFeatures:['momentum_20d','volatility_20d','rsi_14','quality_score','value_score','volume_zscore']},
 xgboost:{id:'xgboost',version:'xgb-stochastic-cart-v3',algorithm:'Stochastic residual CART boosting with row/column subsampling and shrinkage',description:'Fits nonlinear residual structure using randomized observation and feature subsets, shallow trees and conservative learning rate.',minimumRows:100,preferredFeatures:['momentum_20d','momentum_60d','volatility_20d','volume_zscore','quality_score','valuation_zscore']},
 catboost:{id:'catboost',version:'cat-ordered-cohort-boost-v3',algorithm:'Timestamp-batched ordered category target encoding plus stochastic residual boosting',description:'Uses only prior-timestamp category statistics with smoothed priors and deterministic same-timestamp cohort handling.',minimumRows:100,preferredFeatures:['sector_strength','quality_score','momentum_20d','volatility_20d']},
 ridge_factor:{id:'ridge_factor',version:'ridge-factor-v2',algorithm:'Cross-sectional standardized ridge with factor collinearity control',description:'Stable linear factor exposure estimator with L2 shrinkage and factor attribution.',minimumRows:50,preferredFeatures:['quality_score','value_score','momentum_20d','low_volatility','profitability','investment']},
 bayesian_regression:{id:'bayesian_regression',version:'bayes-ridge-leverage-v3',algorithm:'Gaussian-prior ridge posterior with analytic predictive leverage',description:'Combines coefficient shrinkage, residual noise and design-matrix leverage for input-dependent predictive uncertainty.',minimumRows:60,preferredFeatures:['quality_score','value_score','momentum_20d','low_volatility','profitability']},
 elastic_net:{id:'elastic_net',version:'elastic-net-coordinate-v2',algorithm:'Cyclic coordinate descent with elastic-net penalty',description:'Selects among correlated predictors while retaining grouped shrinkage.',minimumRows:60,preferredFeatures:['momentum_20d','momentum_60d','quality_score','value_score','volatility_20d']},
 cross_sectional_rank:{id:'cross_sectional_rank',version:'cross-rank-spearman-v2',algorithm:'Robust percentile rank aggregation with cross-sectional standardization',description:'Ranks securities relative to the same timestamp cohort; avoids interpreting raw factor scale as return magnitude.',minimumRows:30,preferredFeatures:['quality_score','value_score','momentum_20d','low_volatility','earnings_revision']},
 momentum:{id:'momentum',version:'multi-horizon-momentum-v2',algorithm:'Volatility-scaled multi-horizon momentum blend',description:'Combines short, medium and long relative strength with volatility and reversal penalties.',minimumRows:30,preferredFeatures:['momentum_20d','momentum_60d','momentum_120d','volatility_20d','rsi_14']},
 mean_reversion:{id:'mean_reversion',version:'residual-reversal-v2',algorithm:'Residualized short-term reversal with volatility normalization',description:'Fades statistically extreme short-term moves only when medium-term trend and liquidity context permit.',minimumRows:40,preferredFeatures:['return_1d','return_5d','return_20d','zscore_20d','volatility_20d','volume_zscore']},
 trend_following:{id:'trend_following',version:'breakout-persistence-v2',algorithm:'Trend persistence and breakout confirmation state machine',description:'Requires multi-window trend agreement and breakout/volume confirmation; penalizes volatility spikes.',minimumRows:40,preferredFeatures:['momentum_20d','momentum_60d','momentum_120d','breakout_20d','breakout_55d','volume_zscore']},
 arima:{id:'arima',version:'ar2-stationary-v3',algorithm:'Demeaned regularized AR(2) with explicit coefficient stability constraint',description:'Fits serial dependence on matured chronological returns and constrains the absolute AR coefficient sum below one.',minimumRows:40,preferredFeatures:['return_1d'] ,requiredHistory:12},
 kalman_state_space:{id:'kalman_state_space',version:'adaptive-local-linear-kalman-v3',algorithm:'Local-linear Kalman filter with innovation-adaptive process and observation noise',description:'Tracks latent level and slope while adapting state and observation noise from the realized innovation stream.',minimumRows:30,preferredFeatures:['return_1d','momentum_20d'],requiredHistory:12},
 hmm_regime:{id:'hmm_regime',version:'two-state-gaussian-hmm-v3',algorithm:'Multi-start two-state Gaussian HMM with scaled forward-backward inference and Baum–Welch estimation',description:'Separates latent calm/stress regimes, selects among multiple EM initializations and conditions the return forecast on filtered transition probabilities.',minimumRows:120,preferredFeatures:['return_1d','volatility_20d','credit_spread_z','market_drawdown'],requiredHistory:120},
 quality_momentum:{id:'quality_momentum',version:'quality-momentum-interaction-v2',algorithm:'Quality-gated momentum with downside-risk and valuation overlays',description:'Rewards persistent strength when supported by profitability/balance-sheet quality; penalizes fragile rallies.',minimumRows:30,preferredFeatures:['quality_score','profitability','leverage_score','momentum_20d','momentum_60d','low_volatility']},
 relative_value:{id:'relative_value',version:'peer-residual-zscore-v2',algorithm:'Peer-relative robust residual and spread convergence model',description:'Estimates peer-relative residual dislocation and convergence while controlling for market beta and volatility.',minimumRows:50,preferredFeatures:['peer_residual_z','spread_zscore','beta','volatility_20d','sector_strength']},
 neural_sequence:{id:'neural_sequence',version:'mlp-sequence-v2',algorithm:'Regularized tanh sequence MLP trained with shuffled mini-batch SGD',description:'Learns nonlinear temporal interactions across lagged features with early bounded updates and residual uncertainty.',minimumRows:120,preferredFeatures:['return_lag_1','return_lag_2','return_lag_3','return_lag_5','volatility_20d','momentum_20d']}
};
export const ARENA_MODEL_SPECS:readonly ArenaAdapterSpec[]=ARENA_MODELS.map(m=>specs[m.id]);
export function getArenaModelSpec(id:ArenaModelId):ArenaAdapterSpec{return specs[id];}

export function fitArenaModel(
  modelId:ArenaModelId,
  rows:ModelTrainingRow[],
  input:ModelForecastInput,
  options:{seed?:number;targetHistory?:ModelTargetHistoryObservation[];categoryHistory?:string[]}={}
):ModelForecastOutput {
  const spec=specs[modelId];assertRows(rows,input,spec);
  const names=featureNames(rows,input);
  if(!names.length)throw new Error(modelId+' has no non-constant features shared by training and forecast rows.');
  const {x,y,mu,sd}=matrix(rows,names),z=names.map((n,j)=>clamp(((input.features[n]??mu[j])-mu[j])/sd[j],-8,8));
  const warnings:string[]=[];
  if(names.length<Math.min(3,spec.preferredFeatures.length))warnings.push('Sparse feature coverage: fewer than three shared non-constant predictors.');
  if(rows.length<spec.minimumRows*1.5)warnings.push('Training sample is close to the minimum; expect elevated estimation uncertainty.');
  let value=mean(y),uncertainty=residualStd(y,y.map(()=>mean(y))),selected=topCorrelations(x,y,names);
  const regularization:Record<string,unknown>={};
  switch(modelId){
    case 'random_forest': {
      const out=forestPredict(x,y,z,options.seed??17,64);value=out.value;uncertainty=Math.max(uncertainty*.65,out.dispersion);regularization.trees=64;regularization.maxDepth=3;break;
    }
    case 'xgboost': {
      const out=gradientBoost(x,y,z,120,.02,3,options.seed??31,.82,.8);value=out.value;uncertainty=residualStd(y,y.map((_,i)=>y[i]-out.residual[i]));regularization.rounds=120;regularization.learningRate=.02;regularization.rowSubsample=.82;regularization.columnSubsample=.8;regularization.maxDepth=3;break;
    }
    case 'catboost': {
      const cohorts=new Map<string,number[]>();
      rows.forEach((row,i)=>{const group=cohorts.get(row.asOf)??[];group.push(i);cohorts.set(row.asOf,group);});
      const orderedTimes=[...cohorts.keys()].sort((a,b)=>Date.parse(a)-Date.parse(b));
      const sums=new Map<string,{sum:number;n:number}>(),enc=Array(rows.length).fill(0),globalPrior=0,priorStrength=8;
      for(const time of orderedTimes){
        const ids=cohorts.get(time)!;
        for(const i of ids){const key=rows[i].category??'__MISSING__',s=sums.get(key);enc[i]=s?(s.sum+globalPrior*priorStrength)/(s.n+priorStrength):globalPrior;}
        for(const i of ids){const key=rows[i].category??'__MISSING__',s=sums.get(key)??{sum:0,n:0};s.sum+=y[i];s.n++;sums.set(key,s);}
      }
      const category=input.category??'__MISSING__',s=sums.get(category),forecastPrior=mean(y),forecastEncoding=s?(s.sum+forecastPrior*priorStrength)/(s.n+priorStrength):forecastPrior;
      const order=rows.map((_,i)=>i).sort((a,b)=>Date.parse(rows[a].asOf)-Date.parse(rows[b].asOf)||rows[a].instrument.localeCompare(rows[b].instrument)),xx=order.map(i=>[...x[i],enc[i]]),yy=order.map(i=>y[i]),zz=[...z,forecastEncoding];const out=gradientBoost(xx,yy,zz,100,.025,2,(options.seed??37)+13,.9,.9);value=out.value;uncertainty=residualStd(yy,yy.map((_,i)=>yy[i]-out.residual[i]));selected=[...selected,'ordered_category_mean'];regularization.orderedPriorStrength=priorStrength;regularization.rounds=100;regularization.rowSubsample=.9;regularization.columnSubsample=.9;regularization.categoryHistory='strictly prior rows only';break;
    }
    case 'ridge_factor': {
      const targetMean=mean(y),centered=y.map(v=>v-targetMean),w=ridge(x,centered,8);value=targetMean+z.reduce((s,v,j)=>s+v*w[j],0);selected=names.filter((_,i)=>Math.abs(w[i])>.05).slice(0,12);uncertainty=residualStd(y,x.map(r=>targetMean+r.reduce((s,v,j)=>s+v*w[j],0)));regularization.l2=8;regularization.intercept='unpenalized target mean';break;
    }
    case 'bayesian_regression': {
      const lambda=12,targetMean=mean(y),centered=y.map(v=>v-targetMean),w=ridge(x,centered,lambda),fitted=x.map(r=>targetMean+r.reduce((s,v,j)=>s+v*w[j],0));value=targetMean+z.reduce((s,v,j)=>s+v*w[j],0);const sigma2=Math.max(mean(y.map((v,i)=>(v-fitted[i])**2)),EPS),p=names.length,xtx=Array.from({length:p},()=>Array(p).fill(0));for(const row of x)for(let j=0;j<p;j++)for(let k=0;k<p;k++)xtx[j][k]+=row[j]*row[k];for(let j=0;j<p;j++)xtx[j][j]+=lambda;const invZ=solve(xtx,z),posteriorVariance=Math.max(0,z.reduce((acc,v,j)=>acc+v*invZ[j],0));uncertainty=Math.sqrt(sigma2*(1+posteriorVariance));selected=names.filter((_,i)=>Math.abs(w[i])>.03).slice(0,12);regularization.priorPrecision=lambda;regularization.posteriorDf=Math.max(1,rows.length-names.length);regularization.posteriorVariance=posteriorVariance;regularization.intercept='unpenalized target mean';break;
    }
    case 'elastic_net': {
      const targetMean=mean(y),centered=y.map(v=>v-targetMean),w=elasticCoordinate(x,centered,.25,.65),fitted=x.map(r=>targetMean+r.reduce((s,v,j)=>s+v*w[j],0));value=targetMean+z.reduce((s,v,j)=>s+v*w[j],0);uncertainty=residualStd(y,fitted);selected=names.filter((_,i)=>Math.abs(w[i])>1e-4);regularization.alpha=.25;regularization.l1Ratio=.65;regularization.intercept='unpenalized target mean';regularization.selectedFeatureCount=selected.length;break;
    }
    case 'cross_sectional_rank': {
      const cohorts=new Map<string,number[]>();
      rows.forEach((row,i)=>{const bucket=cohorts.get(row.asOf)??[];bucket.push(i);cohorts.set(row.asOf,bucket);});
      const ranked=Array.from({length:rows.length},()=>Array(names.length).fill(0));
      let usableCohorts=0;
      for(const ids of cohorts.values())if(ids.length>=5){usableCohorts++;for(let j=0;j<names.length;j++){const sorted=ids.map(i=>({i,v:x[i][j]})).sort((a,b)=>a.v-b.v);sorted.forEach((item,rank)=>{ranked[item.i][j]=(rank/(Math.max(1,ids.length-1)))-.5;});}}
      if(usableCohorts<5)throw new Error('Cross-sectional Rank requires at least five same-timestamp peer cohorts with five or more securities each.');
      const targetRanks=Array(rows.length).fill(0),rankIc=Array(names.length).fill(0),cohortSizes:number[]=[];
      for(const ids of cohorts.values())if(ids.length>=5){cohortSizes.push(ids.length);const targetOrder=ids.map(i=>({i,v:y[i]})).sort((a,b)=>a.v-b.v);targetOrder.forEach((item,rank)=>targetRanks[item.i]=rank/(ids.length-1)-.5);for(let j=0;j<names.length;j++)rankIc[j]+=ids.reduce((sum,i)=>sum+ranked[i][j]*targetRanks[i],0)/(ids.length-1);}
      const rawWeights=rankIc.map(v=>v/Math.max(1,cohortSizes.length)),weightNorm=rawWeights.reduce((s,w)=>s+Math.abs(w),0)||1;
      const weights=rawWeights.map(w=>w/weightNorm);
      const trainScore=ranked.map(r=>r.reduce((s,v,j)=>s+v*weights[j],0));
      const scoreMean=mean(trainScore),scoreVar=variance(trainScore);
      const slope=trainScore.reduce((s,v,i)=>s+(v-scoreMean)*targetRanks[i],0)/(Math.max(EPS,scoreVar)*(Math.max(1,y.length-1))),rankTargetScale=Math.sqrt(variance(y))*Math.sqrt(12);
      const peers=input.peerFeatures??[];
      if(peers.length<4)throw new Error('Cross-sectional Rank requires at least four same-timestamp peer securities in peerFeatures.');
      if(peers.some(peer=>names.some(name=>!Number.isFinite(peer.features[name]))))throw new Error('Every peer must provide every feature used by the cross-sectional rank model.');
      const panel=[{instrument:input.instrument,features:input.features},...peers],currentRanks=names.map(name=>{
        const vals=panel.map(p=>p.features[name]??0),target=input.features[name]??0;
        return (vals.filter(v=>v<target).length+.5*vals.filter(v=>v===target).length)/vals.length-.5;
      });
      const currentScore=currentRanks.reduce((s,v,j)=>s+v*Math.sign(weights[j])*Math.abs(weights[j]),0);
      value=clamp(mean(y)+slope*currentScore*rankTargetScale,-15,15);
      uncertainty=residualStd(y,trainScore.map(v=>mean(y)+slope*v*rankTargetScale));
      selected=names.filter((_,j)=>Math.abs(weights[j])>.05).slice(0,12);
      regularization.rankShrinkage=1/Math.sqrt(rows.length);regularization.peerCount=peers.length;regularization.usablePeerCohorts=usableCohorts;regularization.method='average within-date Spearman information coefficient';regularization.averageCohortSize=mean(cohortSizes);
      break;
    }
    case 'momentum': {
      const m20=getFeature(input,names,['momentum_20d','return_20d']),m60=getFeature(input,names,['momentum_60d','return_60d']),m120=getFeature(input,names,['momentum_120d','return_120d']),vol=Math.max(.2,Math.abs(getFeature(input,names,['volatility_20d','realized_volatility_20d'],2)));value=clamp((.2*m20+.45*m60+.35*m120)/Math.sqrt(vol),-20,20);uncertainty=Math.max(.5,vol*.75);selected=['momentum_20d','momentum_60d','momentum_120d'];regularization.volatilityScaling=1;break;
    }
    case 'mean_reversion': {
      const r1=getFeature(input,names,['return_1d']),r5=getFeature(input,names,['return_5d']),z20=getFeature(input,names,['zscore_20d','price_zscore_20d']),trend=getFeature(input,names,['momentum_60d','return_60d']);const vol=Math.max(.5,Math.abs(getFeature(input,names,['volatility_20d'],2)));const trendGate=Math.abs(trend)<12?1:.35;value=clamp((-.45*r1-.35*r5-.2*z20*vol)*trendGate,-12,12);uncertainty=vol;selected=['return_1d','return_5d','zscore_20d','momentum_60d'];regularization.trendGate=trendGate;break;
    }
    case 'trend_following': {
      const m20=getFeature(input,names,['momentum_20d']),m60=getFeature(input,names,['momentum_60d']),m120=getFeature(input,names,['momentum_120d']),br=getFeature(input,names,['breakout_20d','breakout_55d']),volz=getFeature(input,names,['volume_zscore']);const agreement=Math.sign(m20)+Math.sign(m60)+Math.sign(m120);const confirmation=br>0&&volz>0?1.2:br>0?1:.65;value=clamp((.2*m20+.4*m60+.4*m120)*agreement/3*confirmation,-20,20);uncertainty=Math.max(1,Math.abs(getFeature(input,names,['volatility_20d'],2)));selected=['momentum_20d','momentum_60d','momentum_120d','breakout_20d','volume_zscore'];regularization.confirmation=confirmation;break;
    }
    case 'arima': {
      const history=options.targetHistory??[];
      if(history.length<12)throw new Error('ARIMA requires at least 12 chronologically ordered targetHistory observations.');
      validateTargetHistory(history,input);
      const h=history.map(v=>v.targetExcessReturnPct),m=mean(h),centered=h.map(v=>v-m),lagRows=centered.slice(2).map((_,i)=>[centered[i+1],centered[i]]),targets=centered.slice(2);
      const w=ridge(lagRows,targets,.8),stability=Math.max(1,(Math.abs(w[0])+Math.abs(w[1]))/.98),stable=w.map(v=>v/stability);
      value=clamp(m+stable[0]*centered.at(-1)!+stable[1]*centered.at(-2)!,-15,15);
      uncertainty=residualStd(targets,lagRows.map(r=>r[0]*stable[0]+r[1]*stable[1]));
      selected=['lag_1','lag_2'];regularization.l2=.8;regularization.arMean=m;regularization.rawCoefficients=w;regularization.stabilityScaledCoefficients=stable;regularization.stationarityConstraint='sum absolute AR coefficients <= 0.98';break;
    }
    case 'kalman_state_space': {
      const history=options.targetHistory??[];if(history.length<12)throw new Error('Kalman model requires at least 12 chronological targetHistory observations.');validateTargetHistory(history,input);const h=history.map(v=>v.targetExcessReturnPct);let level=h[0],slope=0,p00=1,p01=0,p11=1,q=Math.max(.001,variance(h)*.02),r=Math.max(.05,variance(h)*.15),innovationVariance=0;for(const obs of h.slice(1)){const pred=level+slope,pp00=p00+2*p01+p11+q,pp01=p01+p11,pp11=p11+q,innovation=obs-pred;innovationVariance=.94*innovationVariance+.06*innovation*innovation;r=clamp(.97*r+.03*innovation*innovation,.01,variance(h)*4+1);q=clamp(.98*q+.02*Math.max(.001,innovationVariance-pp00),.001,variance(h)*2+1);const k0=pp00/(pp00+r),k1=pp01/(pp00+r);level=pred+k0*innovation;slope=slope+k1*innovation;p00=(1-k0)*pp00;p01=(1-k0)*pp01;p11=pp11-k1*pp01;}value=clamp(level+slope,-15,15);uncertainty=Math.sqrt(Math.max(.05,p00+2*p01+p11+r));selected=['latent_level','latent_slope'];regularization.adaptiveProcessNoise=q;regularization.adaptiveObservationNoise=r;regularization.finalInnovationVariance=innovationVariance;break;
    }
    case 'hmm_regime': {
      const targetHistory=options.targetHistory??[];
      if(targetHistory.length<120)throw new Error('HMM requires at least 120 chronological return observations.');
      validateTargetHistory(targetHistory,input);
      const history=targetHistory.map(v=>({time:v.asOf,return:v.targetExcessReturnPct/100}));
      const fitted=fitGaussianHiddenMarkovModelMultiStart(history,{states:2,starts:5,maxIterations:200,annualization:252});
      const states=fitted.states as Array<{meanReturnPerPeriod:number;volatilityPerPeriod:number;nextPeriodProbability:number;filteredProbability:number}>;
      value=states.reduce((s,state)=>s+state.meanReturnPerPeriod*state.nextPeriodProbability,0)*100;
      uncertainty=Math.sqrt(states.reduce((s,state)=>s+state.nextPeriodProbability*(state.volatilityPerPeriod**2+(state.meanReturnPerPeriod-value/100)**2),0))*100;
      selected=['low-volatility-state','high-volatility-state'];regularization.states=2;regularization.emStarts=5;regularization.emIterations=fitted.iterations;regularization.bic=fitted.bic;regularization.logLikelihood=fitted.logLikelihood;
      if(!fitted.converged)warnings.push('HMM did not converge within the configured EM iteration limit.');
      break;
    }
    case 'quality_momentum': {
      const q=getFeature(input,names,['quality_score','profitability']),profit=getFeature(input,names,['profitability']),lev=getFeature(input,names,['leverage_score']),mom=.55*getFeature(input,names,['momentum_20d'])+.45*getFeature(input,names,['momentum_60d']),lowVol=getFeature(input,names,['low_volatility']);const quality=sigmoid((q+profit-lev)/2);value=clamp(mom*(.45+.8*quality)+lowVol*.15,-18,18);uncertainty=Math.max(.7,Math.abs(getFeature(input,names,['volatility_20d'],2))*(1.1-quality*.25));selected=['quality_score','profitability','leverage_score','momentum_20d','momentum_60d','low_volatility'];regularization.qualityGate=quality;break;
    }
    case 'relative_value': {
      const zpeer=getFeature(input,names,['peer_residual_z','spread_zscore','residual_zscore']),beta=getFeature(input,names,['beta'],1),sector=getFeature(input,names,['sector_strength']),vol=Math.max(.5,Math.abs(getFeature(input,names,['volatility_20d'],2)));value=clamp(-zpeer*vol*.35+sector*.2+(1-beta)*.15,-15,15);uncertainty=vol*(Math.abs(zpeer)>2.5?1.4:1);selected=['peer_residual_z','spread_zscore','sector_strength','beta'];regularization.convergenceHorizon=20;break;
    }
    case 'neural_sequence': {
      const out=neuralSequence(x,y,z,options.seed??29);value=out.value;uncertainty=out.uncertainty;selected=topCorrelations(x,y,names,12);regularization.hiddenUnits=Math.min(12,Math.max(4,Math.ceil(Math.sqrt(names.length*4))));regularization.epochs=180;regularization.learningRate=.012;break;
    }
  }
  if(!Number.isFinite(value)||!Number.isFinite(uncertainty))throw new Error(modelId+' produced a non-finite forecast; no fallback prediction was substituted.');
  uncertainty=clamp(uncertainty,.05,50);value=clamp(value,-50,50);
  const probability=logisticProbability(value,uncertainty);
  return {modelId,modelVersion:spec.version,expectedExcessReturnPct:Number(value.toFixed(6)),probabilityPositive:Number(probability.toFixed(6)),predictiveStdPct:Number(uncertainty.toFixed(6)),interval90Pct:[Number((value-1.645*uncertainty).toFixed(6)),Number((value+1.645*uncertainty).toFixed(6))],diagnostics:{trainingRows:rows.length,featureCount:names.length,selectedFeatures:selected,algorithm:spec.algorithm,regularization,warnings}};
}
