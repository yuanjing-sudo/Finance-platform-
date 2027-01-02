/**
 * Multiple-testing and backtest-selection diagnostics for aligned candidate return streams.
 *
 * These are diagnostics, not proofs of strategy validity. Inputs must be net-of-cost,
 * synchronised daily returns from the same observations and benchmark.
 */
export interface InferenceInput {
  candidateReturns: Record<string, number[]>;
  benchmarkReturns: number[];
  annualRiskFreeRate: number;
  periodsPerYear: number;
  bootstrapReplicates?: number;
  seed?: number;
}
const EPS = 1e-12;
const mean = (x:number[]) => x.reduce((a,b)=>a+b,0)/x.length;
const variance = (x:number[]) => {
  if(x.length<2)return 0;
  const m=mean(x);return x.reduce((s,v)=>s+(v-m)**2,0)/(x.length-1);
};
const erf = (x:number) => {
  const sign=x<0?-1:1,z=Math.abs(x),t=1/(1+.3275911*z);
  const y=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-z*z);
  return sign*y;
};
const normalCdf = (x:number) => .5*(1+erf(x/Math.SQRT2));
function inverseNormal(p:number):number {
  // Acklam's rational approximation; finite probabilities are clamped away from 0/1.
  const q=Math.min(1-EPS,Math.max(EPS,p));
  const a=[-3.969683028665376e1,2.209460984245205e2,-2.759285104469687e2,1.38357751867269e2,-3.066479806614716e1,2.506628277459239];
  const b=[-5.447609879822406e1,1.615858368580409e2,-1.556989798598866e2,6.680131188771972e1,-1.328068155288572e1];
  const c=[-7.784894002430293e-3,-3.223964580411365e-1,-2.400758277161838,-2.549732539343734,4.374664141464968,2.938163982698783];
  const d=[7.784695709041462e-3,3.224671290700398e-1,2.445134137142996,3.754408661907416];
  if(q<.02425){const r=Math.sqrt(-2*Math.log(q));return (((((c[0]*r+c[1])*r+c[2])*r+c[3])*r+c[4])*r+c[5])/((((d[0]*r+d[1])*r+d[2])*r+d[3])*r+1);}
  if(q>1-.02425){const r=Math.sqrt(-2*Math.log(1-q));return -(((((c[0]*r+c[1])*r+c[2])*r+c[3])*r+c[4])*r+c[5])/((((d[0]*r+d[1])*r+d[2])*r+d[3])*r+1);}
  const r=q-.5,s=r*r;
  return (((((a[0]*s+a[1])*s+a[2])*s+a[3])*s+a[4])*s+a[5])*r/(((((b[0]*s+b[1])*s+b[2])*s+b[3])*s+b[4])*s+1);
}
function sharpe(x:number[],periods:number,rf:number):number {
  const dailyRf=Math.pow(1+rf,1/periods)-1,excess=x.map(v=>v-dailyRf),sd=Math.sqrt(variance(excess));
  return sd>0?mean(excess)/sd*Math.sqrt(periods):0;
}
function combinations(n:number,k:number):number[][] {
  const out:number[][]=[];
  const visit=(start:number,chosen:number[])=>{
    if(chosen.length===k){out.push([...chosen]);return;}
    for(let i=start;i<=n-(k-chosen.length);i++){chosen.push(i);visit(i+1,chosen);chosen.pop();}
  };
  visit(0,[]);return out;
}
function pboCscv(matrix:number[][],periods:number,rf:number) {
  const n=matrix[0].length,blocks=8;
  const blockLengths=Array.from({length:blocks},(_,b)=>Math.floor((b+1)*n/blocks)-Math.floor(b*n/blocks));
  const minimumBlockSize=Math.min(...blockLengths);
  if(minimumBlockSize<5)return {probabilityOfBacktestOverfitting:null,logitOosRanks:[],partitions:0,blocks,observationsPerBlock:minimumBlockSize,reason:"At least 40 aligned observations are required for eight CSCV blocks."};
  const halves=combinations(blocks,blocks/2),logits:number[]=[];
  for(const inBlocks of halves){
    const inSet=new Set(inBlocks),inIdx:number[]=[],outIdx:number[]=[];
    for(let b=0;b<blocks;b++){
      const start=Math.floor(b*n/blocks),end=Math.floor((b+1)*n/blocks);
      for(let j=start;j<end;j++)(inSet.has(b)?inIdx:outIdx).push(j);
    }
    const inSharpe=matrix.map(row=>sharpe(inIdx.map(i=>row[i]),periods,rf));
    let winner=0;for(let c=1;c<inSharpe.length;c++)if(inSharpe[c]>inSharpe[winner])winner=c;
    const outSharpe=matrix.map(row=>sharpe(outIdx.map(i=>row[i]),periods,rf));
    const value=outSharpe[winner];
    const below=outSharpe.filter(x=>x<value-1e-10).length;
    const tied=outSharpe.filter(x=>Math.abs(x-value)<=1e-10).length;
    const omega=(below+.5*tied)/outSharpe.length;
    logits.push(Math.log(Math.max(EPS,omega)/Math.max(EPS,1-omega)));
  }
  return {probabilityOfBacktestOverfitting:logits.filter(x=>x<0).length/logits.length,logitOosRanks:logits,partitions:logits.length,blocks,observationsPerBlock:minimumBlockSize,blockLengths,discardedTailObservations:0};
}
function dsr(entries:[string,number[]][],periods:number,rf:number) {
  const matrix=entries.map(([,returns])=>returns);
  const n=matrix[0].length,trials=matrix.length;
  const sharpes=matrix.map(x=>sharpe(x,periods,rf));
  const best=Math.max(...sharpes),bestIndex=sharpes.indexOf(best);
  const selectedCandidateId=entries[bestIndex][0];
  const dailyRf=Math.pow(1+rf,1/periods)-1,x=matrix[bestIndex].map(v=>v-dailyRf);
  const m=mean(x),sd=Math.sqrt(variance(x));
  if(n<30||sd<=EPS)return {bestCandidateSharpeAnnualized:best,expectedMaximumSharpeAnnualized:null,deflatedSharpeProbability:null,skewness:null,kurtosis:null,observations:n,trials,selectedCandidateId,reason:"At least 30 observations and non-zero volatility are required."};
  const centered=x.map(v=>v-m),skew=mean(centered.map(v=>v**3))/Math.pow(sd,3),kurt=mean(centered.map(v=>v**4))/Math.pow(sd,4);
  const srDaily=m/sd;
  const sharpeVariance=Math.max(EPS,(1-skew*srDaily+((kurt-1)/4)*srDaily*srDaily)/(n-1));
  const gamma=.5772156649015329;
  const expectedDaily=Math.sqrt(sharpeVariance)*((1-gamma)*inverseNormal(1-1/trials)+gamma*inverseNormal(1-1/(trials*Math.E)));
  const expectedAnnual=expectedDaily*Math.sqrt(periods);
  const observedDaily=best/Math.sqrt(periods);
  const z=(observedDaily-expectedDaily)/Math.sqrt(sharpeVariance);
  return {bestCandidateSharpeAnnualized:best,expectedMaximumSharpeAnnualized:expectedAnnual,deflatedSharpeProbability:normalCdf(z),skewness:skew,kurtosis:kurt,observations:n,trials,selectedCandidateId};
}
function whiteRealityCheck(matrix:number[][],benchmark:number[],periods:number,rf:number,reps:number,seed:number) {
  const n=benchmark.length,trialCount=matrix.length;
  const differential=matrix.map(row=>row.map((v,i)=>v-benchmark[i]));
  const observed=Math.max(...differential.map(row=>mean(row)));
  const centered=differential.map(row=>{const m=mean(row);return row.map(v=>v-m);});
  const blockLength=Math.max(2,Math.ceil(Math.pow(n,1/3)));
  let state=seed>>>0;if(state===0)state=0x9e3779b9;
  const random=()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/4294967296;};
  let exceed=0;
  for(let b=0;b<reps;b++){
    const sums=new Array(trialCount).fill(0);let filled=0;
    while(filled<n){
      const start=Math.floor(random()*n),length=Math.min(blockLength,n-filled);
      for(let j=0;j<length;j++){const idx=(start+j)%n;for(let c=0;c<trialCount;c++)sums[c]+=centered[c][idx];}
      filled+=length;
    }
    const maxMean=Math.max(...sums.map(s=>s/n));
    if(maxMean>=observed)exceed++;
  }
  return {whiteRealityCheckPValue:(exceed+1)/(reps+1),observedMaximumMeanExcessReturnBps:observed*10000,
    bootstrapReplicates:reps,blockLength,observations:n,candidateCount:trialCount,
    bootstrapMethod:"Circular moving-block bootstrap of jointly centered candidate-minus-benchmark daily returns."};
}
export function calculateSelectionInference(input:InferenceInput) {
  if (!input || typeof input !== "object" || !input.candidateReturns ||
      typeof input.candidateReturns !== "object" || Array.isArray(input.candidateReturns) ||
      !Array.isArray(input.benchmarkReturns)) {
    throw new Error("Statistical inference requires candidate streams and a benchmark return array.");
  }
  const entries=Object.entries(input.candidateReturns).sort(([a],[b])=>a.localeCompare(b));
  if(entries.length<2||entries.length>100||entries.some(([id])=>!id.trim()||id.length>120))
    throw new Error("Statistical inference requires at least two and at most 100 named candidate return streams.");
  const n=input.benchmarkReturns.length;
  if(!Number.isInteger(n)||n<30||n>100000||entries.some(([,r])=>!Array.isArray(r)||r.length!==n)||
    entries.some(([,r])=>r.some(x=>!Number.isFinite(x)||x<=-1))||
    input.benchmarkReturns.some(x=>!Number.isFinite(x)||x<=-1))
    throw new Error("Candidate and benchmark returns must be finite, aligned, and contain 30–100,000 observations.");
  if(!Number.isFinite(input.annualRiskFreeRate)||input.annualRiskFreeRate<=-.99||input.annualRiskFreeRate>1||
    !Number.isInteger(input.periodsPerYear)||input.periodsPerYear<1||input.periodsPerYear>366)
    throw new Error("Invalid risk-free rate or periodsPerYear for statistical inference.");
  const matrix=entries.map(([,r])=>r),reps=input.bootstrapReplicates??500;
  if(!Number.isInteger(reps)||reps<99||reps>5000)throw new Error("bootstrapReplicates must be an integer from 99 to 5000.");
  if(entries.length*n*(reps+70)>100_000_000)throw new Error("Statistical inference exceeds the 100-million bootstrap and CSCV operation budget.");
  const seed=input.seed??0x51f15e;
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new Error("Bootstrap seed must be an unsigned 32-bit integer.");
  const pbo=pboCscv(matrix,input.periodsPerYear,input.annualRiskFreeRate);
  const deflated=dsr(entries,input.periodsPerYear,input.annualRiskFreeRate);
  return {methodology:"CSCV probability of backtest overfitting, Deflated Sharpe Ratio and White Reality Check; all use aligned net-of-cost inner-validation returns.",
    candidateIds:entries.map(([id])=>id),observations:n,numberOfTrials:entries.length,bootstrapSeed:seed>>>0,
    pbo,deflatedSharpeRatio:deflated,
    whiteRealityCheck:whiteRealityCheck(matrix,input.benchmarkReturns,input.periodsPerYear,input.annualRiskFreeRate,reps,seed),
    caveats:["CSCV assumes exchangeability across its symmetric blocks; it is a selection diagnostic, not a replacement for chronological outer testing.","The Deflated Sharpe approximation depends on finite-sample skewness/kurtosis estimates and the tested strategy family.","White Reality Check uses a circular moving-block bootstrap with jointly centered candidate excess returns; block length and bootstrap count are sensitivity parameters.","Results are conditional on supplied data, candidate family, benchmark and cost model. They do not establish investability or eliminate data-snooping."]
  };
}
