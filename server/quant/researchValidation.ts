export interface ValidationObservation { time:string; strategyReturn:number; regime:string; }
export interface BootstrapMeanResult { mean:number; ci95:[number,number]; samples:number; }
function mean(x:number[]):number{return x.reduce((s,v)=>s+v,0)/x.length;}
function rng(seed:number):()=>number{let s=seed>>>0;return()=>{s=(1664525*s+1013904223)>>>0;return s/4294967296;};}
function quantile(x:number[],p:number):number{const a=[...x].sort((u,v)=>u-v),i=(a.length-1)*p,l=Math.floor(i),h=Math.ceil(i);return a[l]+(a[h]-a[l])*(i-l);}
export function bootstrapMeanCI(values:number[],samples=2000,seed=20261225):BootstrapMeanResult{
 if(values.length<10||values.some(v=>!Number.isFinite(v)))throw new Error("At least 10 finite observations are required.");
 if(!Number.isInteger(samples)||samples<500||samples>10000)throw new Error("samples must be between 500 and 10000.");
 const random=rng(seed),draws:number[]=[];
 for(let b=0;b<samples;b++){let sum=0;for(let i=0;i<values.length;i++)sum+=values[Math.floor(random()*values.length)];draws.push(sum/values.length);}
 return {mean:mean(values),ci95:[quantile(draws,.025),quantile(draws,.975)],samples};
}
export function evaluateRegimeStability(rows:ValidationObservation[]):Array<{regime:string;observations:number;meanReturnPct:number;volatilityPct:number;positiveRatePct:number}>{
 const groups=new Map<string,number[]>();
 for(const r of rows){if(!r.regime||!Number.isFinite(Date.parse(r.time))||!Number.isFinite(r.strategyReturn))throw new Error("Invalid regime validation observation.");const a=groups.get(r.regime)??[];a.push(r.strategyReturn);groups.set(r.regime,a);}
 return [...groups.entries()].map(([regime,x])=>{const m=mean(x),v=x.length>1?Math.sqrt(x.reduce((s,z)=>s+(z-m)**2,0)/(x.length-1)):0;return{regime,observations:x.length,meanReturnPct:m*100,volatilityPct:v*100,positiveRatePct:x.filter(z=>z>0).length/x.length*100};}).sort((a,b)=>a.regime.localeCompare(b.regime));
}
export interface HypothesisTest { id:string; pValue:number; }
export function adjustMultipleTests(tests:HypothesisTest[]):Array<{id:string;pValue:number;holmAdjusted:number;benjaminiHochbergQ:number}>{
 if(new Set(tests.map(t=>t.id)).size!==tests.length||tests.some(t=>!Number.isFinite(t.pValue)||t.pValue<0||t.pValue>1))throw new Error("Test IDs must be unique and p-values must lie in [0,1].");
 const n=tests.length,sorted=[...tests].sort((a,b)=>a.pValue-b.pValue);
 const holm=new Map<string,number>(),bh=new Map<string,number>();let running=0;
 sorted.forEach((t,i)=>{running=Math.max(running,Math.min(1,(n-i)*t.pValue));holm.set(t.id,running);});
 let q=1;for(let i=n-1;i>=0;i--){q=Math.min(q,sorted[i].pValue*n/(i+1));bh.set(sorted[i].id,Math.min(1,q));}
 return tests.map(t=>({id:t.id,pValue:t.pValue,holmAdjusted:holm.get(t.id)!,benjaminiHochbergQ:bh.get(t.id)!}));
}
