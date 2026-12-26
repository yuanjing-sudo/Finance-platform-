import { calculatePerformanceAnalytics } from './performanceAnalytics.ts';

export interface UniverseBacktestBar { time:string; open:number; high:number; low:number; close:number; volume:number }
export interface UniverseBacktestAsset { symbol:string; sector:string; bars:UniverseBacktestBar[] }
export interface UniverseBacktestInput {
  scope:'SECURITY'|'PORTFOLIO'|'SECTOR';
  assets:UniverseBacktestAsset[];
  benchmarkBars:UniverseBacktestBar[];
  sectorBenchmarkBars?:UniverseBacktestBar[];
  symbol?:string;
  symbols?:string[];
  sector?:string;
  weights?:Record<string,number>;
  initialCapital?:number;
  rebalanceEveryBars?:number;
  transactionCostBpsPerSide?:number;
  slippageBpsPerSide?:number;
  trainSplitPct?:number;
  annualRiskFreeRate?:number;
}
const finite=(x:number)=>Number.isFinite(x);
const day=(s:string)=>s.slice(0,10);
function validateBars(bars:UniverseBacktestBar[],label:string){
  if(bars.length<65||bars.length>5000)throw new Error(label+' must contain 65–5,000 daily observations.');
  let prior=-Infinity;
  for(const b of bars){
    const t=Date.parse(b.time);
    if(!Number.isFinite(t)||t<=prior||![b.open,b.high,b.low,b.close,b.volume].every(finite)||b.open<=0||b.high<=0||b.low<=0||b.close<=0||b.volume<0||b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close))throw new Error(label+' has invalid or non-chronological OHLCV data.');
    prior=t;
  }
}
function summarize(values:number[],periodsPerYear=252,riskFree=0){
  if(!values.length)throw new Error('Insufficient aligned return observations.');
  const analytics=calculatePerformanceAnalytics(values.map((r,i)=>({time:new Date(Date.UTC(2000,0,i+1)).toISOString(),return:r})),{periodsPerYear,annualRiskFreeRate:riskFree,minimumObservations:30});
  const wins=values.filter(x=>x>0).length, gains=values.filter(x=>x>0).reduce((a,b)=>a+b,0),losses=-values.filter(x=>x<0).reduce((a,b)=>a+b,0);
  return {...analytics,hitRatePct:wins/values.length*100,profitFactor:losses?gains/losses:gains?null:0,expectancyPct:values.reduce((a,b)=>a+b,0)/values.length*100};
}
function regimeRows(dates:string[],benchmark:number[],returns:number[]){
  const rows:{regime:string;observations:number;totalReturnPct:number;hitRatePct:number}[]=[];
  const labels=['BULL','BEAR','SIDEWAYS'];
  for(const label of labels){
    const selected=returns.filter((_,i)=>{const window=benchmark.slice(Math.max(0,i-49),i+1);if(window.length<50)return false;const trend=window.at(-1)!/window[0]-1;return label==='BULL'?trend>0.03:label==='BEAR'?trend< -0.03:trend>=-0.03&&trend<=0.03;});
    let equity=1;for(const r of selected)equity*=1+r;
    rows.push({regime:label,observations:selected.length,totalReturnPct:(equity-1)*100,hitRatePct:selected.length?selected.filter(x=>x>0).length/selected.length*100:0});
  }
  return rows;
}
/**
 * Daily close-to-close, long-only research backtest. Target weights are established
 * using information through the prior close, then next-session open rebalancing is
 * approximated with close-to-close returns and a turnover friction deduction.
 */
export function runUniverseBacktest(input:UniverseBacktestInput){
  const benchmark=input.benchmarkBars;validateBars(benchmark,'Benchmark');
  const initial=input.initialCapital??100000,rebalance=input.rebalanceEveryBars??21;
  const cost=input.transactionCostBpsPerSide??5,slippage=input.slippageBpsPerSide??5,split=input.trainSplitPct??70;
  if(!finite(initial)||initial<=0||!Number.isInteger(rebalance)||rebalance<5||rebalance>252||![cost,slippage].every(x=>finite(x)&&x>=0&&x<=200)||!finite(split)||split<40||split>85)throw new Error('Invalid capital, rebalance, friction or train/test split parameters.');
  if(input.assets.length<1||input.assets.length>50)throw new Error('Supply between 1 and 50 assets.');
  const seen=new Set<string>();for(const a of input.assets){const s=a.symbol.toUpperCase();if(seen.has(s))throw new Error('Duplicate symbol: '+s);seen.add(s);validateBars(a.bars,s);}
  let chosen=input.assets;
  if(input.scope==='SECURITY'){const s=(input.symbol??'').toUpperCase();chosen=input.assets.filter(a=>a.symbol.toUpperCase()===s);if(chosen.length!==1)throw new Error('Selected security is not present in supplied histories.');}
  if(input.scope==='PORTFOLIO'&&input.symbols?.length){const wanted=new Set(input.symbols.map(x=>x.toUpperCase()));chosen=input.assets.filter(a=>wanted.has(a.symbol.toUpperCase()));if(chosen.length!==wanted.size)throw new Error('One or more selected portfolio symbols have no price history.');}
  if(input.scope==='SECTOR'){if(!input.sector)throw new Error('A sector is required for sector backtesting.');chosen=input.assets.filter(a=>a.sector.toLowerCase()===input.sector!.toLowerCase());if(!chosen.length)throw new Error('No supplied securities belong to the selected sector.');}
  const maps=chosen.map(a=>new Map(a.bars.map(b=>[day(b.time),b])));
  const benchmarkMap=new Map(benchmark.map(b=>[day(b.time),b]));
  if(input.sectorBenchmarkBars)validateBars(input.sectorBenchmarkBars,'Sector benchmark');
  const sectorBenchmarkMap=input.sectorBenchmarkBars?new Map(input.sectorBenchmarkBars.map(b=>[day(b.time),b])):null;
  const dates=benchmark.map(b=>day(b.time)).filter(d=>maps.every(m=>m.has(d))&&(!sectorBenchmarkMap||sectorBenchmarkMap.has(d)));
  if(dates.length<65)throw new Error('Selected assets do not have at least 65 common benchmark-aligned sessions.');
  const bars=dates.map(d=>({date:d,benchmark:benchmarkMap.get(d)!.close,sectorBenchmark:sectorBenchmarkMap?.get(d)?.close??null,prices:maps.map(m=>m.get(d)!.close)}));
  if(input.weights){const supplied=new Set(Object.keys(input.weights).map(x=>x.toUpperCase()));if(chosen.some(a=>!supplied.has(a.symbol.toUpperCase()))||[...supplied].some(s=>!chosen.some(a=>a.symbol.toUpperCase()===s)))throw new Error('Custom weights must specify every selected constituent exactly once.');}
  const baseWeights=chosen.map(a=>input.weights?.[a.symbol]??input.weights?.[a.symbol.toUpperCase()]??(input.scope==='SECURITY'?1:1/chosen.length));
  if(baseWeights.some(x=>!finite(x)||x<0)||baseWeights.reduce((a,b)=>a+b,0)<=0)throw new Error('Portfolio weights must be finite, non-negative and have positive total weight.');
  const weightSum=baseWeights.reduce((a,b)=>a+b,0),target=baseWeights.map(x=>x/weightSum);
  let weights=target.map(()=>0),equity=initial,peak=initial,maxDd=0,turnover=0,totalCost=0;
  const daily:number[]=[],benchmarkReturns:number[]=[],sectorBenchmarkReturns:number[]=[],curve:Array<{date:string;equity:number;benchmark:number;sectorBenchmark?:number;drawdownPct:number;sample:'IN_SAMPLE'|'OUT_OF_SAMPLE'}>=[];
  const benchmarkStart=bars[0].benchmark;let benchEquity=initial,sectorBenchEquity=initial;
  const splitIndex=Math.floor((dates.length-1)*split/100);
  for(let i=1;i<bars.length;i++){
    const rebalanceNow=i===1||(i-1)%rebalance===0;
    let friction=0;
    if(rebalanceNow){
      const next=target;
      const traded=next.reduce((sum,w,j)=>sum+Math.abs(w-weights[j]),0);
      turnover+=traded;friction=traded*(cost+slippage)/10000;totalCost+=friction*equity;
      weights=next.slice();
    }
    const assetReturns=bars[i].prices.map((p,j)=>p/bars[i-1].prices[j]-1);
    const grossPortfolioReturn=weights.reduce((sum,w,j)=>sum+w*assetReturns[j],0);
    const portfolioReturn=grossPortfolioReturn-friction;
    const grossValue=Math.max(1e-12,1+grossPortfolioReturn);
    weights=weights.map((w,j)=>w*(1+assetReturns[j])/grossValue);
    const benchmarkReturn=bars[i].benchmark/bars[i-1].benchmark-1;
    const sectorBenchmarkReturn=bars[i].sectorBenchmark!==null&&bars[i-1].sectorBenchmark!==null?bars[i].sectorBenchmark!/bars[i-1].sectorBenchmark!-1:null;
    equity*=1+portfolioReturn;benchEquity*=1+benchmarkReturn;
    if(sectorBenchmarkReturn!==null){sectorBenchEquity*=1+sectorBenchmarkReturn;sectorBenchmarkReturns.push(sectorBenchmarkReturn);}
    peak=Math.max(peak,equity);const dd=equity/peak-1;maxDd=Math.min(maxDd,dd);
    daily.push(portfolioReturn);benchmarkReturns.push(benchmarkReturn);
    curve.push({date:bars[i].date,equity:Number(equity.toFixed(2)),benchmark:Number(benchEquity.toFixed(2)),...(sectorBenchmarkReturn!==null?{sectorBenchmark:Number(sectorBenchEquity.toFixed(2))}:{}),drawdownPct:dd*100,sample:i<splitIndex?'IN_SAMPLE':'OUT_OF_SAMPLE'});
  }
  const train=daily.slice(0,Math.max(0,splitIndex-1)),test=daily.slice(Math.max(0,splitIndex-1));
  const perf=summarize(daily,252,input.annualRiskFreeRate??0),benchmarkPerf=summarize(benchmarkReturns),sectorBenchmarkPerf=sectorBenchmarkReturns.length?summarize(sectorBenchmarkReturns):null;
  const inSample=summarize(train),outOfSample=summarize(test);
  const sectorCounts=new Map<string,number>();for(const a of chosen)sectorCounts.set(a.sector,(sectorCounts.get(a.sector)??0)+1);
  const breadth=chosen.map((a,j)=>({symbol:a.symbol,sector:a.sector,totalReturnPct:(bars.at(-1)!.prices[j]/bars[0].prices[j]-1)*100})).sort((a,b)=>b.totalReturnPct-a.totalReturnPct);
  const benchmarkClose=bars.map(x=>x.benchmark);
  return {
    scope:input.scope,universe:chosen.map(a=>({symbol:a.symbol,sector:a.sector,weightPct:target[chosen.indexOf(a)]*100})),
    period:{start:dates[0],end:dates.at(-1),observations:daily.length,alignedSecurities:chosen.length},
    metrics:{...perf,initialCapital:initial,endingEquity:equity,benchmarkEndingEquity:benchEquity,benchmarkTotalReturnPct:benchmarkPerf.totalReturnPct,sectorBenchmarkTotalReturnPct:sectorBenchmarkPerf?.totalReturnPct??null,
      excessReturnPct:(perf.totalReturnPct??0)-(benchmarkPerf.totalReturnPct??0),maxDrawdownPct:maxDd*100,
      calmarRatio:perf.annualizedReturnPct!==null&&maxDd<0?perf.annualizedReturnPct/Math.abs(maxDd*100):null,
      turnoverPct:turnover*100/Math.max(1,daily.length),estimatedTradingCosts:totalCost,
      inSample:{...inSample},outOfSample:{...outOfSample}},
    regimeAnalysis:regimeRows(dates.slice(1),benchmarkClose.slice(1),daily),
    constituentPerformance:breadth,sectorConcentration:[...sectorCounts].map(([sector,count])=>({sector,count,weightPct:chosen.filter(a=>a.sector===sector).reduce((sum,a)=>sum+target[chosen.indexOf(a)],0)*100})),
    equityCurve:curve,
    integrity:{checks:['Chronological OHLCV validation and common-date alignment','No future bars used to calculate prior-day returns','Transaction costs and slippage deducted on portfolio turnover','SPY benchmark uses the same aligned observation dates',...(sectorBenchmarkMap?['Sector ETF benchmark uses the same aligned observation dates']:[]),'In-sample / out-of-sample split reported separately'],
      warnings:['Historical series are supplied by the caller; vendor lineage and corporate-action total-return adjustment must be verified.','Sector constituents are selected from the current research universe unless historical point-in-time membership is supplied; survivorship bias may remain.','Rebalance friction is an estimate applied to absolute target-weight turnover; this is not an order-level fill simulator.','Regime labels use a descriptive 50-session benchmark trend and are not latent-state estimates.','This is a long-only research simulation, not a trade recommendation.']}
  };
}
