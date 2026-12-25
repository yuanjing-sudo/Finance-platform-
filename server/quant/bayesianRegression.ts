export interface BayesianObservation { time: string; target: number; features: Record<string, number> }
export interface BayesianRegressionConfig {
  features: string[];
  priorMean?: number[];
  priorVariance?: number;
  priorAlpha?: number;
  priorBeta?: number;
}
export interface BayesianRegressionResult {
  observations: number;
  coefficients: Array<{ term: string; posteriorMean: number; posteriorStdError: number; approximate95Interval: [number, number] }>;
  posteriorResidualVariance: number;
  rSquared: number;
  warnings: string[];
}
function invert(matrix:number[][]):number[][]{
 const n=matrix.length, a=matrix.map((row,i)=>[...row,...Array.from({length:n},(_,j)=>i===j?1:0)]);
 for(let c=0;c<n;c++){let p=c;for(let r=c+1;r<n;r++)if(Math.abs(a[r][c])>Math.abs(a[p][c]))p=r;
  if(Math.abs(a[p][c])<1e-12)throw new Error("Bayesian precision matrix is singular.");
  [a[c],a[p]]=[a[p],a[c]];const d=a[c][c];for(let j=0;j<2*n;j++)a[c][j]/=d;
  for(let r=0;r<n;r++)if(r!==c){const f=a[r][c];for(let j=0;j<2*n;j++)a[r][j]-=f*a[c][j];}}
 return a.map(row=>row.slice(n));
}
export function runBayesianLinearRegression(rows:BayesianObservation[],config:BayesianRegressionConfig):BayesianRegressionResult{
 const features=[...config.features];
 if(!features.length||features.length>12||new Set(features).size!==features.length)throw new Error("Supply 1–12 unique feature names.");
 if(rows.length<Math.max(30,features.length*5)||rows.length>5000)throw new Error("Insufficient or excessive observations for Bayesian regression.");
 const parsed=rows.map(r=>({...r,t:Date.parse(r.time)})).sort((a,b)=>a.t-b.t);
 for(let i=0;i<parsed.length;i++){if(!Number.isFinite(parsed[i].t)||!Number.isFinite(parsed[i].target))throw new Error("Invalid timestamp or target value.");
  if(i&&parsed[i].t===parsed[i-1].t)throw new Error("Duplicate timestamps are not allowed.");
  for(const f of features)if(!Number.isFinite(parsed[i].features[f]))throw new Error(`Missing or invalid feature: ${f}`);}
 const k=features.length+1,n=parsed.length,priorVariance=config.priorVariance??100,alpha0=config.priorAlpha??2,beta0=config.priorBeta??1;
 if(!Number.isFinite(priorVariance)||priorVariance<=0||priorVariance>1e8)throw new Error("priorVariance must be in (0, 1e8].");
 if(!Number.isFinite(alpha0)||alpha0<=1||!Number.isFinite(beta0)||beta0<=0)throw new Error("Inverse-gamma prior requires alpha > 1 and beta > 0.");
 const m0=config.priorMean??Array(k).fill(0);if(m0.length!==k||m0.some(v=>!Number.isFinite(v)))throw new Error("priorMean must contain one finite value for the intercept and each feature.");
 const precision=Array.from({length:k},()=>Array(k).fill(0)),xty=Array(k).fill(0);let yty=0;
 const design=parsed.map(row=>[1,...features.map(f=>row.features[f])]),target=parsed.map(row=>row.target);
 for(let i=0;i<n;i++){yty+=target[i]**2;for(let a=0;a<k;a++){xty[a]+=design[i][a]*target[i];for(let b=0;b<k;b++)precision[a][b]+=design[i][a]*design[i][b];}}
 const priorPrecision=1/priorVariance;
 for(let i=0;i<k;i++){precision[i][i]+=priorPrecision;xty[i]+=priorPrecision*m0[i];}
 const covariance=invert(precision),posteriorMean=covariance.map(row=>row.reduce((sum,v,j)=>sum+v*xty[j],0));
 const quadratic=(v:number[],m:number[][])=>v.reduce((sum,x,i)=>sum+x*m[i].reduce((s,a,j)=>s+a*v[j],0),0);
 const posteriorAlpha=alpha0+n/2;
 const posteriorBeta=Math.max(1e-12,beta0+.5*(yty+priorPrecision*quadratic(m0,[[...Array(k)].map((_,i)=>i===0?1:0),...Array.from({length:k-1},(_,i)=>Array.from({length:k},(_,j)=>i+1===j?1:0))])-quadratic(posteriorMean,precision)));
 const posteriorVariance=posteriorBeta/(posteriorAlpha-1);
 const predicted=design.map(row=>row.reduce((sum,v,i)=>sum+v*posteriorMean[i],0));
 const avg=target.reduce((a,b)=>a+b,0)/n,sst=target.reduce((s,v)=>s+(v-avg)**2,0),sse=target.reduce((s,v,i)=>s+(v-predicted[i])**2,0);
 const terms=["intercept",...features];
 return{observations:n,coefficients:terms.map((term,i)=>{const se=Math.sqrt(Math.max(0,posteriorVariance*covariance[i][i]));return{term,posteriorMean:posteriorMean[i],posteriorStdError:se,approximate95Interval:[posteriorMean[i]-1.96*se,posteriorMean[i]+1.96*se]};}),
  posteriorResidualVariance:posteriorVariance,rSquared:sst>0?1-sse/sst:0,
  warnings:["Conjugate Gaussian linear model with an isotropic normal prior and inverse-gamma residual-variance prior.","Posterior intervals use a normal 1.96 approximation; exact marginal coefficient posteriors are Student-t.","Prior scale materially affects shrinkage; inspect prior sensitivity and compare with out-of-sample results.","OLS-style linearity, feature timing and data quality assumptions remain the caller's responsibility."]};
}
