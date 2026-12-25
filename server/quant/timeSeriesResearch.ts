export interface PairObservation { time: string; x: number; y: number }
export interface CointegrationResult {
  observations: number; hedgeRatio: number; intercept: number; residualStd: number;
  adfStatistic: number; criticalValues: { onePct: number; fivePct: number; tenPct: number };
  selectedLag: number; cointegratedAtFivePct: boolean; residuals: number[];
  spreadZScore: number; warnings: string[];
}
export interface KalmanBetaResult {
  observations: number; finalAlpha: number; finalBeta: number;
  alphaStdError: number; betaStdError: number; innovationRmse: number;
  betaPath: Array<{ time: string; alpha: number; beta: number; betaStdError: number }>;
  warnings: string[];
}
const mean=(v:number[])=>v.reduce((a,b)=>a+b,0)/v.length;
const variance=(v:number[])=>{const m=mean(v);return v.reduce((s,x)=>s+(x-m)**2,0)/Math.max(1,v.length-1)};
function solve(a:number[][],b:number[]):number[]{
 const n=b.length, m=a.map((r,i)=>[...r,b[i]]);
 for(let c=0;c<n;c++){let p=c;for(let r=c+1;r<n;r++)if(Math.abs(m[r][c])>Math.abs(m[p][c]))p=r;
  if(Math.abs(m[p][c])<1e-12)throw new Error("Regression design is singular; reduce lag order or use more observations.");
  [m[c],m[p]]=[m[p],m[c]];const d=m[c][c];for(let j=c;j<=n;j++)m[c][j]/=d;
  for(let r=0;r<n;r++){if(r===c)continue;const f=m[r][c];for(let j=c;j<=n;j++)m[r][j]-=f*m[c][j];}}
 return m.map(r=>r[n]);
}
function ols(y:number[],cols:number[][]):{beta:number[];residuals:number[];sse:number}{
 const n=y.length,k=cols.length;const xtx=Array.from({length:k},()=>Array(k).fill(0));const xty=Array(k).fill(0);
 for(let i=0;i<n;i++)for(let a=0;a<k;a++){xty[a]+=cols[a][i]*y[i];for(let b=0;b<k;b++)xtx[a][b]+=cols[a][i]*cols[b][i];}
 const beta=solve(xtx,xty);const residuals=y.map((v,i)=>v-cols.reduce((s,c,j)=>s+c[i]*beta[j],0));
 return{beta,residuals,sse:residuals.reduce((s,v)=>s+v*v,0)};
}
function validatePair(rows:PairObservation[]):PairObservation[]{
 if(!Array.isArray(rows)||rows.length<40||rows.length>5000)throw new Error("Supply 40–5000 aligned pair observations.");
 const parsed=rows.map(r=>({...r,time:r.time.trim()}));
 for(let i=0;i<parsed.length;i++){if(!Number.isFinite(Date.parse(parsed[i].time))||!Number.isFinite(parsed[i].x)||!Number.isFinite(parsed[i].y)||parsed[i].x<=0||parsed[i].y<=0)throw new Error("Pair rows require valid timestamps and positive finite prices.");if(i&&Date.parse(parsed[i].time)<=Date.parse(parsed[i-1].time))throw new Error("Pair timestamps must be strictly increasing.");}
 return parsed;
}
/** Engle–Granger two-step residual ADF with AIC lag selection. Critical values are conservative
 * asymptotic reference values for a two-series residual test, not a MacKinnon finite-sample p-value.
 */
export function testEngleGrangerCointegration(input:PairObservation[],maxLag=5):CointegrationResult{
 const rows=validatePair(input);if(!Number.isInteger(maxLag)||maxLag<0||maxLag>12||rows.length<maxLag+35)throw new Error("maxLag must be 0–12 and leave at least 35 usable observations.");
 const x=rows.map(r=>Math.log(r.x)),y=rows.map(r=>Math.log(r.y));
 const fit=ols(y,[Array(y.length).fill(1),x]);const residuals=fit.residuals;
 const dy=residuals.slice(1).map((v,i)=>v-residuals[i]);
 let best:{lag:number;stat:number;rmse:number;aic:number}|undefined;
 for(let lag=0;lag<=maxLag;lag++){
  const target=dy.slice(lag);const lagged=[residuals.slice(0,residuals.length-1).slice(lag)];
  const cols=[lagged[0]];
  for(let j=1;j<=lag;j++)cols.push(dy.slice(lag-j,dy.length-j));
  try {
   const regression=ols(target,cols);const n=target.length,k=cols.length;
   const sigma2=regression.sse/n;const aic=n*Math.log(Math.max(sigma2,1e-20))+2*k;
   const se=Math.sqrt((regression.sse/Math.max(1,n-k))*inverseDiagonalForFirst(cols));
   const stat=regression.beta[0]/Math.max(se,1e-12);
   if(Number.isFinite(aic)&&Number.isFinite(stat)&&(!best||aic<best.aic))best={lag,stat,rmse:Math.sqrt(sigma2),aic};
  } catch { /* Singular lag specifications are excluded from AIC selection. */ }
 }
 if(!best)throw new Error('No nonsingular ADF lag specification could be estimated; reduce maxLag or supply a less collinear pair.');
 const last=residuals[residuals.length-1],sd=Math.sqrt(variance(residuals));
 // Approximate residual-based EG critical values; no fabricated p-value is reported.
 const criticalValues={onePct:-3.90,fivePct:-3.34,tenPct:-3.04};
 return{observations:rows.length,hedgeRatio:fit.beta[1],intercept:fit.beta[0],residualStd:sd,
  adfStatistic:best!.stat,criticalValues,selectedLag:best!.lag,
  cointegratedAtFivePct:best!.stat<criticalValues.fivePct,residuals,
  spreadZScore:sd>0?(last-mean(residuals))/sd:0,
  warnings:["Engle–Granger is a single-equation test and is sensitive to normalization and structural breaks.","Lag order is selected by AIC over the supplied maximum; small-sample size and power can be poor.","Critical values are approximate asymptotic two-series residual-test references; no calibrated p-value is claimed.","Use adjusted prices and synchronized, point-in-time observations; this function does not fetch or clean vendor data."]};
}
function inverseDiagonalForFirst(cols:number[][]):number{
 const k=cols.length,xtx=Array.from({length:k},()=>Array(k).fill(0));
 for(let i=0;i<cols[0].length;i++)for(let a=0;a<k;a++)for(let b=0;b<k;b++)xtx[a][b]+=cols[a][i]*cols[b][i];
 const invFirst=solve(xtx,Array.from({length:k},(_,i)=>i===0?1:0));return Math.max(0,invFirst[0]);
}
/** Two-state random-walk Kalman filter for y_t = alpha_t + beta_t*x_t + epsilon_t. */
export function estimateKalmanTimeVaryingBeta(input:PairObservation[],config:{observationVariance?:number;alphaProcessVariance?:number;betaProcessVariance?:number}={}):KalmanBetaResult{
 const rows=validatePair(input);const qA=config.alphaProcessVariance??1e-7,qB=config.betaProcessVariance??1e-6;
 if(!Number.isFinite(qA)||qA<=0||qA>0.1||!Number.isFinite(qB)||qB<=0||qB>0.1)throw new Error("Process variances must be in (0, 0.1].");
 const x=rows.map(r=>Math.log(r.x)),y=rows.map(r=>Math.log(r.y));
 const init=ols(y.slice(0,Math.min(30,y.length)),[Array(Math.min(30,y.length)).fill(1),x.slice(0,Math.min(30,x.length))]);
 const initialResidual=init.residuals;const r=config.observationVariance??Math.max(variance(initialResidual),1e-8);
 if(!Number.isFinite(r)||r<=0||r>1)throw new Error("observationVariance must be in (0, 1].");
 let state=[init.beta[0],init.beta[1]],p00=0.01,p01=0,p11=0.01,sumSq=0;const path:KalmanBetaResult["betaPath"]=[];
 for(let t=0;t<rows.length;t++){
  p00+=qA;p11+=qB;const h0=1,h1=x[t],pred=state[0]+state[1]*h1;
  const s=p00+2*h1*p01+h1*h1*p11+r;
  const k0=(p00+h1*p01)/s,k1=(p01+h1*p11)/s;const innovation=y[t]-pred;
  state=[state[0]+k0*innovation,state[1]+k1*innovation];sumSq+=innovation*innovation;
  const a00=p00-k0*(p00+h1*p01),a01=p01-k0*(p01+h1*p11),a10=p01-k1*(p00+h1*p01),a11=p11-k1*(p01+h1*p11);
  p00=Math.max(a00,1e-14);p01=(a01+a10)/2;p11=Math.max(a11,1e-14);
  path.push({time:rows[t].time,alpha:state[0],beta:state[1],betaStdError:Math.sqrt(p11)});
 }
 return{observations:rows.length,finalAlpha:state[0],finalBeta:state[1],alphaStdError:Math.sqrt(p00),betaStdError:Math.sqrt(p11),
  innovationRmse:Math.sqrt(sumSq/rows.length),betaPath:path,
  warnings:["Random-walk state evolution is a modelling assumption; process-noise choices materially affect smoothness.","Observation variance is estimated from an initial static regression unless explicitly supplied.","The filter is descriptive, not a forecast or a trading signal; validate stability out of sample."]};
}

export interface PairSpreadResult {
  observations: number; hedgeRatio: number; intercept: number; currentSpreadZScore: number;
  rollingZScores: Array<{ time: string; zScore: number }>;
  ar1Coefficient: number; halfLifeObservations: number | null;
  warnings: string[];
}
/** Descriptive log-price pair spread and AR(1) half-life diagnostics; it does not generate entry/exit instructions. */
export function analyzePairSpread(input:PairObservation[],rollingWindow=60):PairSpreadResult{
 const rows=validatePair(input);
 if(!Number.isInteger(rollingWindow)||rollingWindow<20||rollingWindow>rows.length)throw new Error("rollingWindow must be between 20 and the observation count.");
 const x=rows.map(r=>Math.log(r.x)),y=rows.map(r=>Math.log(r.y));
 const fit=ols(y,[Array(y.length).fill(1),x]),spread=fit.residuals;
 const rollingZScores:Array<{time:string;zScore:number}>=[];
 for(let end=rollingWindow;end<=spread.length;end++){
  const sample=spread.slice(end-rollingWindow,end),sd=Math.sqrt(variance(sample));
  rollingZScores.push({time:rows[end-1].time,zScore:sd>0?(spread[end-1]-mean(sample))/sd:0});
 }
 const ar=ols(spread.slice(1),[Array(spread.length-1).fill(1),spread.slice(0,-1)]);
 const phi=ar.beta[1],halfLife=phi>0&&phi<1?-Math.log(2)/Math.log(phi):null;
 return{observations:rows.length,hedgeRatio:fit.beta[1],intercept:fit.beta[0],
  currentSpreadZScore:rollingZScores[rollingZScores.length-1]?.zScore??0,rollingZScores,
  ar1Coefficient:phi,halfLifeObservations:halfLife,
  warnings:["Spread is estimated from log prices with a static OLS hedge ratio; structural breaks can invalidate the relationship.","AR(1) half-life is descriptive and is meaningful only when the estimated coefficient lies strictly between zero and one.","A stationary spread is not guaranteed by this diagnostic; use the Engle–Granger test and out-of-sample stability checks.","No entry, exit, or position-sizing instruction is produced."]};
}
