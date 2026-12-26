export interface MonteCarloConfig {
  horizonObservations:number;
  paths:number;
  blockLength:number;
  seed:number;
  drawdownThresholdPct?:number;
}
export interface MonteCarloResult {
  method:"circular-moving-block-bootstrap";
  observations:number;
  paths:number;
  horizonObservations:number;
  blockLength:number;
  finalValueQuantiles:{p1:number;p5:number;p25:number;p50:number;p75:number;p95:number;p99:number};
  probabilityPositivePct:number;
  probabilityDrawdownPct:number;
  maxDrawdownQuantilesPct:{p50:number;p95:number};
  fan:Array<{step:number;p5:number;p25:number;p50:number;p75:number;p95:number}>;
  warnings:string[];
}
function rng(seed:number):()=>number{let s=seed>>>0;return()=>{s=(1664525*s+1013904223)>>>0;return s/4294967296;};}
function quantile(a:number[],p:number):number{const x=[...a].sort((u,v)=>u-v),i=(x.length-1)*p,l=Math.floor(i),h=Math.ceil(i);return x[l]+(x[h]-x[l])*(i-l);}
export function runBlockBootstrapMonteCarlo(returns:number[],config:MonteCarloConfig):MonteCarloResult{
 if(returns.length<30||returns.some(x=>!Number.isFinite(x)||x<=-1))throw new Error("At least 30 finite simple returns greater than -100% are required.");
 const {horizonObservations,paths,blockLength,seed}=config;
 if(!Number.isInteger(horizonObservations)||horizonObservations<1||horizonObservations>1000)throw new Error("horizonObservations must be 1–1000.");
 if(!Number.isInteger(paths)||paths<100||paths>20000)throw new Error("paths must be 100–20000.");
 if(!Number.isInteger(blockLength)||blockLength<1||blockLength>Math.min(60,returns.length))throw new Error("blockLength is outside valid bounds.");
 const threshold=config.drawdownThresholdPct??10;
 if(!Number.isFinite(threshold)||threshold<=0||threshold>=100)throw new Error("drawdownThresholdPct must be between 0 and 100.");
 const random=rng(seed), terminal:number[]=[],maxDds:number[]=[],hitDrawdown:number[]=[];
 const checkpoints=new Set<number>();for(let i=0;i<=horizonObservations;i+=Math.max(1,Math.floor(horizonObservations/20)))checkpoints.add(i);checkpoints.add(horizonObservations);
 const fanRows=new Map<number,number[]>();
 for(let p=0;p<paths;p++){
  let value=1,peak=1,maxDd=0,hit=false,step=0;
  const pathValues=new Map<number,number>([[0,1]]);
  while(step<horizonObservations){
   const start=Math.floor(random()*returns.length);
   for(let j=0;j<blockLength&&step<horizonObservations;j++){
    const r=returns[(start+j)%returns.length];value*=1+r;step++;
    peak=Math.max(peak,value);const dd=value/peak-1;maxDd=Math.min(maxDd,dd);
    if(dd<=-threshold/100)hit=true;
    if(checkpoints.has(step))pathValues.set(step,value);
   }
  }
  terminal.push(value);maxDds.push(maxDd*100);hitDrawdown.push(hit?1:0);
  for(const [d,v] of pathValues){const a=fanRows.get(d)??[];a.push(v);fanRows.set(d,a);}
 }
 const final=terminal;
 return{
  method:"circular-moving-block-bootstrap",observations:returns.length,paths,horizonObservations,blockLength,
  finalValueQuantiles:{p1:quantile(final,.01),p5:quantile(final,.05),p25:quantile(final,.25),p50:quantile(final,.5),p75:quantile(final,.75),p95:quantile(final,.95),p99:quantile(final,.99)},
  probabilityPositivePct:final.filter(v=>v>1).length/paths*100,
  probabilityDrawdownPct:hitDrawdown.reduce((a,b)=>a+b,0)/paths*100,
  maxDrawdownQuantilesPct:{p50:quantile(maxDds,.5),p95:quantile(maxDds,.95)},
  fan:[...fanRows.entries()].sort((a,b)=>a[0]-b[0]).map(([step,a])=>({step,p5:quantile(a,.05),p25:quantile(a,.25),p50:quantile(a,.5),p75:quantile(a,.75),p95:quantile(a,.95)})),
  warnings:["Historical circular block bootstrap preserves short-run serial dependence but assumes the sampled return history is representative.","This model does not create a multivariate asset covariance model, regime-switching process or fat-tail extrapolation beyond observed shocks.","Output distributions are scenario diagnostics, not forecasts or guarantees."]
 };
}
