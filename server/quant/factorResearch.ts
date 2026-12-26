export interface FactorObservation {
  time: string;
  portfolioReturn: number;
  benchmarkReturn?: number;
  factors: Record<string, number>;
}
export interface FactorModelConfig {
  factors: string[];
  periodsPerYear: number;
  rollingWindow?: number;
  bootstrapSamples?: number;
  bootstrapBlockLength?: number;
  seed?: number;
}
export interface FactorCoefficient {
  factor: string;
  beta: number;
  bootstrapCi95: [number, number] | null;
}
export interface FactorModelResult {
  observations: number;
  factors: FactorCoefficient[];
  alphaPerPeriod: number;
  annualizedAlphaPct: number;
  rSquared: number;
  residualVolatilityAnnualPct: number;
  trackingErrorAnnualPct: number | null;
  informationRatio: number | null;
  rollingBeta: Array<{ time: string; betas: Record<string, number> }>;
  warnings: string[];
}
const mean = (x: number[]) => x.reduce((a,b)=>a+b,0)/x.length;
function solve(a: number[][], b: number[]): number[] {
  const n=b.length, m=a.map((r,i)=>[...r,b[i]]);
  for(let c=0;c<n;c++){
    let pivot=c;
    for(let r=c+1;r<n;r++) if(Math.abs(m[r][c])>Math.abs(m[pivot][c])) pivot=r;
    if(Math.abs(m[pivot][c])<1e-12) throw new Error("Factor design matrix is singular or collinear.");
    [m[c],m[pivot]]=[m[pivot],m[c]];
    const d=m[c][c]; for(let j=c;j<=n;j++) m[c][j]/=d;
    for(let r=0;r<n;r++) if(r!==c){const f=m[r][c];for(let j=c;j<=n;j++)m[r][j]-=f*m[c][j];}
  }
  return m.map(r=>r[n]);
}
function fit(rows: FactorObservation[], factors: string[]): number[] {
  const k=factors.length+1, xtx=Array.from({length:k},()=>Array(k).fill(0)), xty=Array(k).fill(0);
  for(const row of rows){
    const x=[1,...factors.map(f=>row.factors[f])];
    for(let i=0;i<k;i++){xty[i]+=x[i]*row.portfolioReturn;for(let j=0;j<k;j++)xtx[i][j]+=x[i]*x[j];}
  }
  return solve(xtx,xty);
}
function rng(seed:number):()=>number {let s=seed>>>0;return()=>{s=(1664525*s+1013904223)>>>0;return s/4294967296;};}
function percentile(x:number[],p:number):number {const s=[...x].sort((a,b)=>a-b),i=(s.length-1)*p,l=Math.floor(i),h=Math.ceil(i);return s[l]+(s[h]-s[l])*(i-l);}
export function runFactorModel(input: FactorObservation[], config: FactorModelConfig): FactorModelResult {
  const factors=[...new Set(config.factors)];
  if(!factors.length||factors.length>12||factors.length!==config.factors.length) throw new Error("Supply 1–12 unique factor names.");
  if(!Number.isInteger(config.periodsPerYear)||config.periodsPerYear<1||config.periodsPerYear>366) throw new Error("Invalid periodsPerYear.");
  const rows=input.map(r=>({...r,t:Date.parse(r.time)})).sort((a,b)=>a.t-b.t);
  if(rows.length<Math.max(30,factors.length*5)) throw new Error("Insufficient observations for the requested factor model.");
  for(let i=0;i<rows.length;i++){
    if(!Number.isFinite(rows[i].t)||!Number.isFinite(rows[i].portfolioReturn)||!Number.isFinite(rows[i].benchmarkReturn??0)) throw new Error("Invalid timestamp or return.");
    for(const f of factors) if(!Number.isFinite(rows[i].factors[f])) throw new Error(`Missing or invalid factor value: ${f}`);
    if(i&&rows[i].t===rows[i-1].t) throw new Error("Duplicate observation timestamps.");
  }
  const beta=fit(rows,factors), residuals=rows.map(r=>r.portfolioReturn-beta[0]-factors.reduce((s,f,i)=>s+beta[i+1]*r.factors[f],0));
  const sse=residuals.reduce((s,x)=>s+x*x,0), avg=mean(rows.map(r=>r.portfolioReturn)), sst=rows.reduce((s,r)=>s+(r.portfolioReturn-avg)**2,0);
  const residualVol=Math.sqrt(sse/Math.max(1,rows.length-beta.length))*Math.sqrt(config.periodsPerYear);
  const active=rows.filter(r=>r.benchmarkReturn!==undefined).map(r=>r.portfolioReturn-r.benchmarkReturn!);
  const tracking=active.length>1?Math.sqrt(active.reduce((s,x)=>s+(x-mean(active))**2,0)/(active.length-1))*Math.sqrt(config.periodsPerYear):null;
  const activeMean=active.length?mean(active):null;
  const ir=tracking&&activeMean!==null?activeMean*config.periodsPerYear/tracking:null;
  const samples=config.bootstrapSamples??500;
  if(!Number.isInteger(samples)||samples<100||samples>5000) throw new Error("bootstrapSamples must be between 100 and 5000.");
  const blockLength=config.bootstrapBlockLength??Math.max(2,Math.floor(Math.cbrt(rows.length)));
  if(!Number.isInteger(blockLength)||blockLength<1||blockLength>rows.length) throw new Error("bootstrapBlockLength must be between 1 and the observation count.");
  const random=rng(config.seed??20261225), boot:number[][]=[];
  for(let b=0;b<samples;b++){
    const sample:typeof rows=[];
    while(sample.length<rows.length){
      const start=Math.floor(random()*rows.length);
      for(let j=0;j<blockLength&&sample.length<rows.length;j++)sample.push(rows[(start+j)%rows.length]);
    }
    try{boot.push(fit(sample,factors));}catch{/* singular resample is discarded */}
  }
  const rollingWindow=config.rollingWindow??Math.max(30,Math.floor(rows.length/2));
  if(!Number.isInteger(rollingWindow)||rollingWindow<Math.max(30,factors.length*5)||rollingWindow>rows.length) throw new Error("rollingWindow is outside valid sample bounds.");
  const rollingBeta:Array<{time:string;betas:Record<string,number>}>=[];
  for(let end=rollingWindow;end<=rows.length;end+=Math.max(1,Math.floor(rollingWindow/10))){
    const coeff=fit(rows.slice(end-rollingWindow,end),factors);
    rollingBeta.push({time:rows[end-1].time,betas:Object.fromEntries(factors.map((f,i)=>[f,coeff[i+1]]))});
  }
  const warnings=["OLS factor coefficients are descriptive, not causal; omitted factors and multicollinearity can bias estimates.","Bootstrap intervals use circular moving-block resampling to preserve local serial dependence; block length remains a user-configurable modelling choice."];
  if(boot.length<samples*0.8) warnings.push("Many bootstrap resamples were singular; inspect factor collinearity.");
  if(rows.length<60) warnings.push("Short estimation window: coefficient and alpha estimates may be unstable.");
  return {
    observations:rows.length,
    factors:factors.map((f,i)=>({factor:f,beta:beta[i+1],bootstrapCi95:boot.length>=samples*0.8?[percentile(boot.map(x=>x[i+1]),0.025),percentile(boot.map(x=>x[i+1]),0.975)]:null})),
    alphaPerPeriod:beta[0],annualizedAlphaPct:beta[0]*config.periodsPerYear*100,
    rSquared:sst>0?1-sse/sst:0,residualVolatilityAnnualPct:residualVol*100,
    trackingErrorAnnualPct:tracking===null?null:tracking*100,informationRatio:ir,rollingBeta,warnings
  };
}
