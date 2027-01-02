export type ValidatedSelectionMethod = 'MOMENTUM_TREND' | 'MEAN_REVERSION' | 'BREAKOUT';
export type MarketRegime = 'BULL' | 'BEAR' | 'SIDEWAYS' | 'HIGH_VOL_BULL' | 'HIGH_VOL_BEAR' | 'HIGH_VOL_SIDEWAYS';
export interface ValidationBar { time:string; open:number; high:number; low:number; close:number; volume:number }
export interface StockSelectionValidationInput {
  symbol:string; bars:ValidationBar[]; benchmarkBars:ValidationBar[];
  initialTrainingBars?:number; testBars?:number; stepBars?:number; maximumHoldingBars?:number;
  minimumTrainingTrades?:number; transactionCostBpsPerSide?:number; slippageBpsPerSide?:number;
  annualPeriods?:number; bootstrapIterations?:number; seed?:number;
}
interface Signal { index:number; score:number; regime:MarketRegime }
interface Trade { method:ValidatedSelectionMethod; signalTime:string; entryTime:string; exitTime:string; entryPrice:number; exitPrice:number; grossReturnPct:number; netReturnPct:number; score:number; regime:MarketRegime; holdingBars:number }
interface Parameters { threshold:number; holdingBars:number }
interface MetricSet {
  trades:number; hitRatePct:number; hitRateWilson95:[number,number]; averageNetReturnPct:number;
  medianNetReturnPct:number; expectancyPct:number; profitFactor:number|null; maxDrawdownPct:number;
  annualizedTradeSharpe:number|null; bootstrapExpectancy95:[number,number]|null;
}
const METHODS:ValidatedSelectionMethod[]=['MOMENTUM_TREND','MEAN_REVERSION','BREAKOUT'];
const mean=(x:number[])=>x.length?x.reduce((a,b)=>a+b,0)/x.length:0;
const sd=(x:number[])=>x.length>1?Math.sqrt(x.reduce((s,v)=>s+(v-mean(x))**2,0)/(x.length-1)):0;
const clamp=(x:number,a=0,b=100)=>Math.max(a,Math.min(b,x));
const change=(a:number,b:number)=>b>0?(a/b-1)*100:0;
const median=(x:number[])=>{if(!x.length)return 0;const s=[...x].sort((a,b)=>a-b),m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2;};
function validateBars(bars:ValidationBar[],label:string){
  if(bars.length<350||bars.length>5000)throw new Error(label+' must contain 350–5000 daily bars for meaningful walk-forward validation.');
  for(let i=0;i<bars.length;i++){
    const b=bars[i],t=Date.parse(b.time);
    if(!Number.isFinite(t)||![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.open<=0||b.close<=0||b.low<=0||b.volume<0||b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close))throw new Error('Invalid '+label+' OHLCV bar.');
    if(i&&t<=Date.parse(bars[i-1].time))throw new Error(label+' timestamps must be strictly increasing.');
  }
}
function rsi(closes:number[],end:number,n=14){
  let gain=0,loss=0;for(let i=end-n+1;i<=end;i++){const d=closes[i]-closes[i-1];if(d>0)gain+=d;else loss-=d;}
  return loss===0?100:100-100/(1+gain/loss);
}
function avg(x:number[]){return mean(x);}
function regimeAt(benchmark:number[],i:number):MarketRegime{
  const close=benchmark[i],sma50=avg(benchmark.slice(i-49,i+1)),ret20=change(close,benchmark[i-20]);
  const daily:number[]=[];for(let j=i-19;j<=i;j++)daily.push(benchmark[j]/benchmark[j-1]-1);
  const vol=sd(daily)*Math.sqrt(252)*100,base=close>sma50&&ret20>0?'BULL':close<sma50&&ret20<0?'BEAR':'SIDEWAYS';
  return (vol>30?'HIGH_VOL_':'')+base as MarketRegime;
}
function scoreAt(method:ValidatedSelectionMethod,bars:ValidationBar[],benchmark:number[],i:number):number{
  const c=bars.map(x=>x.close),v=bars.map(x=>x.volume),close=c[i],s20=avg(c.slice(i-19,i+1)),s50=avg(c.slice(i-49,i+1));
  const mom20=change(close,c[i-20]),mom60=change(close,c[i-60]);
  const rs20=mom20-change(benchmark[i],benchmark[i-20]),rs60=mom60-change(benchmark[i],benchmark[i-60]);
  const relVol=avg(v.slice(i-19,i+1))>0?v[i]/avg(v.slice(i-19,i)):0;
  const priorHigh=Math.max(...bars.slice(i-20,i).map(x=>x.high));
  const nearHigh=change(close,priorHigh);
  const shortReturns=c.slice(i-9,i+1).slice(1).map((x,j)=>x/c[i-9+j]-1);
  const longReturns=c.slice(i-39,i+1).slice(1).map((x,j)=>x/c[i-39+j]-1);
  const compression=sd(longReturns)>0?sd(shortReturns)/sd(longReturns):1;
  const distance20=change(close,s20),r=rsi(c,i),trend=close>s20&&s20>s50;
  if(method==='MOMENTUM_TREND')return clamp((mom20>0?14:0)+(mom60>0?14:0)+(rs20>0?18:0)+(rs60>0?18:0)+(trend?20:0)+(relVol>1.1?8:0)+(r>=50&&r<=75?8:0));
  if(method==='MEAN_REVERSION')return clamp((r<30?30:r<38?22:r<45?12:0)+(distance20<-8?22:distance20<-4?14:distance20<0?6:0)+(close>bars[i-1].close?10:0)+(bars[i].low>bars[i-1].low?8:0)+(close>s50?12:0)+(mom20<-20?-10:0));
  return clamp((nearHigh>-3?20:nearHigh>-8?10:0)+(compression<0.7?22:compression<0.9?12:0)+(relVol>1.5?20:relVol>1.15?12:0)+(close>priorHigh?18:0)+(trend?12:0)+(distance20>12?-15:0));
}
function signals(method:ValidatedSelectionMethod,bars:ValidationBar[],benchmark:number[],from:number,to:number,threshold:number):Signal[]{
  const out:Signal[]=[];for(let i=Math.max(from,60);i<to;i++){const score=scoreAt(method,bars,benchmark,i);if(score>=threshold)out.push({index:i,score,regime:regimeAt(benchmark,i)});}return out;
}
function execute(method:ValidatedSelectionMethod,signalSet:Signal[],bars:ValidationBar[],horizon:number,costBps:number,slippageBps:number,limit:number):Trade[]{
  const out:Trade[]=[];let nextAvailable=0;
  for(const s of signalSet){const entry=s.index+1,exit=entry+horizon-1;if(entry<nextAvailable||exit>=limit)continue;
    const entryPx=bars[entry].open,exitPx=bars[exit].close,gross=(exitPx/entryPx-1)*100;
    const sideCost=(costBps+slippageBps)/10000,net=((exitPx*(1-sideCost))/(entryPx*(1+sideCost))-1)*100;
    out.push({method,signalTime:bars[s.index].time,entryTime:bars[entry].time,exitTime:bars[exit].time,entryPrice:entryPx,exitPrice:exitPx,grossReturnPct:gross,netReturnPct:net,score:s.score,regime:s.regime,holdingBars:horizon});
    nextAvailable=exit+1;
  }return out;
}
function wilson(wins:number,n:number):[number,number]{
  if(!n)return[0,0];const z=1.959963984540054,p=wins/n,z2=z*z,den=1+z2/n,center=(p+z2/(2*n))/den,half=z*Math.sqrt(p*(1-p)/n+z2/(4*n*n))/den;
  return [Math.max(0,center-half)*100,Math.min(1,center+half)*100];
}
function seeded(seed:number){let s=seed>>>0;return()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};}
function bootstrapMeanCI(values:number[],iterations:number,seed:number):[number,number]|null{
  if(values.length<10)return null;const rand=seeded(seed),means:number[]=[];
  const block=Math.max(2,Math.min(10,Math.floor(Math.sqrt(values.length))));
  for(let b=0;b<iterations;b++){const sample:number[]=[];while(sample.length<values.length){const start=Math.floor(rand()*values.length);for(let j=0;j<block&&sample.length<values.length;j++)sample.push(values[(start+j)%values.length]);}means.push(mean(sample));}
  means.sort((a,b)=>a-b);return[means[Math.floor(iterations*.025)],means[Math.min(iterations-1,Math.floor(iterations*.975))]];
}
function metrics(trades:Trade[],iterations:number,seed:number,annualPeriods:number):MetricSet{
  const r=trades.map(t=>t.netReturnPct/100),wins=r.filter(x=>x>0).length,gains=r.filter(x=>x>0).reduce((a,b)=>a+b,0),losses=-r.filter(x=>x<0).reduce((a,b)=>a+b,0);
  let equity=1,peak=1,maxDD=0;for(const x of r){equity*=1+x;peak=Math.max(peak,equity);maxDD=Math.min(maxDD,equity/peak-1);}
  const vol=sd(r),avg=mean(r),sharpe=vol>0?avg/vol*Math.sqrt(annualPeriods/Math.max(1,mean(trades.map(t=>t.holdingBars)))):null;
  return{trades:trades.length,hitRatePct:trades.length?wins/trades.length*100:0,hitRateWilson95:wilson(wins,trades.length),
    averageNetReturnPct:avg*100,medianNetReturnPct:median(r)*100,expectancyPct:avg*100,profitFactor:losses>0?gains/losses:gains>0?null:0,
    maxDrawdownPct:maxDD*100,annualizedTradeSharpe:sharpe,bootstrapExpectancy95:bootstrapMeanCI(r,iterations,seed)?.map(x=>x*100) as [number,number]|undefined??null};
}
function objective(trades:Trade[]):number{
  if(!trades.length)return -Infinity;const r=trades.map(t=>t.netReturnPct/100);
  const downside=Math.sqrt(mean(r.map(x=>Math.min(0,x)**2)));
  return mean(r)-0.35*downside;
}
function selectParameters(method:ValidatedSelectionMethod,bars:ValidationBar[],benchmark:number[],trainStart:number,trainEnd:number,minTrades:number,cost:number,slippage:number):{parameters:Parameters;training:MetricSet;objective:number;candidateCount:number}{
  let best:{parameters:Parameters;trades:Trade[];objective:number}|null=null;let candidateCount=0;
  for(const threshold of [55,65,75,85])for(const holdingBars of [5,10,20]){
    const ss=signals(method,bars,benchmark,trainStart,trainEnd-holdingBars,threshold);
    const trades=execute(method,ss,bars,holdingBars,cost,slippage,trainEnd);
    if(trades.length<minTrades)continue;candidateCount++;const score=objective(trades);
    if(!best||score>best.objective)best={parameters:{threshold,holdingBars},trades,objective:score};
  }
  if(!best)throw new Error('Insufficient training trades for '+method+'; reduce minimumTrainingTrades or provide more history.');
  return{parameters:best.parameters,training:metrics(best.trades,250,17,252),objective:best.objective,candidateCount};
}
function regimeBreakdown(trades:Trade[],iterations:number,seed:number,annualPeriods:number){
  const regimes:MarketRegime[]=['BULL','BEAR','SIDEWAYS','HIGH_VOL_BULL','HIGH_VOL_BEAR','HIGH_VOL_SIDEWAYS'];
  return Object.fromEntries(regimes.map((r)=>[r,metrics(trades.filter(t=>t.regime===r),iterations,seed+regimes.indexOf(r),annualPeriods)]));
}
export function validateStockSelectionMethods(input:StockSelectionValidationInput){
  validateBars(input.bars,'Security history');validateBars(input.benchmarkBars,'Benchmark history');
  if(input.bars.length!==input.benchmarkBars.length||input.bars.some((b,i)=>b.time!==input.benchmarkBars[i].time))throw new Error('Security and benchmark histories must have exactly aligned daily timestamps.');
  const n=input.bars.length,benchmarkCloses=input.benchmarkBars.map(b=>b.close),initial=input.initialTrainingBars??252,test=input.testBars??63,step=input.stepBars??test,maxHold=input.maximumHoldingBars??20,minTrades=input.minimumTrainingTrades??8;
  const cost=input.transactionCostBpsPerSide??5,slippage=input.slippageBpsPerSide??5,iterations=input.bootstrapIterations??1000,seed=input.seed??20261225,annual=input.annualPeriods??252;
  if(!Number.isInteger(initial)||initial<180||!Number.isInteger(test)||test<30||test>252||!Number.isInteger(step)||step<20||step>252||step<test||!Number.isInteger(maxHold)||maxHold<5||maxHold>60||!Number.isInteger(minTrades)||minTrades<3||minTrades>100||![cost,slippage].every(x=>Number.isFinite(x)&&x>=0&&x<=200)||!Number.isInteger(iterations)||iterations<100||iterations>5000||!Number.isInteger(seed)||!Number.isInteger(annual)||annual<1||annual>366)throw new Error('Invalid walk-forward configuration or cost assumptions. Out-of-sample stepBars must be at least testBars to prevent overlapping test windows and duplicated trades.');
  const maxConfigured=20;if(maxHold<maxConfigured)throw new Error('maximumHoldingBars must be at least 20 because the parameter search evaluates 20-bar holds.');
  const foldResults:Record<ValidatedSelectionMethod,any[]>={MOMENTUM_TREND:[],MEAN_REVERSION:[],BREAKOUT:[]};
  const allTrades:Record<ValidatedSelectionMethod,Trade[]>={MOMENTUM_TREND:[],MEAN_REVERSION:[],BREAKOUT:[]};
  const failures:string[]=[];let fold=0;
  for(let testStart=initial+maxHold+1;testStart<n- test;testStart+=step){
    const trainEnd=testStart-maxHold-1,testEnd=Math.min(n,testStart+test);fold++;
    for(const method of METHODS){
      try{
        const selected=selectParameters(method,input.bars,benchmarkCloses,60,trainEnd,minTrades,cost,slippage);
        const testSignals=signals(method,input.bars,benchmarkCloses,testStart,Math.max(testStart,testEnd-maxHold-1),selected.parameters.threshold);
        const testTrades=execute(method,testSignals,input.bars,selected.parameters.holdingBars,cost,slippage,testEnd);
        allTrades[method].push(...testTrades);
        foldResults[method].push({fold,testStart:input.bars[testStart].time,testEnd:input.bars[testEnd-1].time,
          trainingEnd:input.bars[trainEnd-1].time,selectedParameters:selected.parameters,trainingMetrics:selected.training,
          trainingObjective:selected.objective,trainingCandidatesEvaluated:selected.candidateCount,
          outOfSampleMetrics:metrics(testTrades,iterations,seed+fold*31+METHODS.indexOf(method),annual),
          outOfSampleRegimes:regimeBreakdown(testTrades,iterations,seed+fold*31,annual),trades:testTrades});
      }catch(e){failures.push('Fold '+fold+' '+method+': '+(e instanceof Error?e.message:'validation failed'));}
    }
  }
  if(!fold)throw new Error('Insufficient history for at least one out-of-sample fold.');
  const summary=Object.fromEntries(METHODS.map(method=>[method,{overall:metrics(allTrades[method],iterations,seed+METHODS.indexOf(method),annual),
    regimes:regimeBreakdown(allTrades[method],iterations,seed+METHODS.indexOf(method)*101,annual),
    foldCount:foldResults[method].length,parameterStability:{thresholds:[...new Set(foldResults[method].map(x=>x.selectedParameters.threshold))],
      holdingHorizons:[...new Set(foldResults[method].map(x=>x.selectedParameters.holdingBars))]},
    folds:foldResults[method]}]));
  const completed=METHODS.filter(m=>allTrades[m].length>0);
  return{symbol:input.symbol.toUpperCase(),methodology:{type:'EXPANDING_WINDOW_WALK_FORWARD',signalTiming:'Signal computed after close; entry at next session open; exit at close after selected holding horizon.',trainingSelection:'Each method independently selects threshold and holding horizon using training-only net expectancy penalized by downside deviation.',purgeBars:maxHold+1,foldCount:fold,
      parameterGrid:{thresholds:[55,65,75,85],holdingBars:[5,10,20]},costModel:{transactionCostBpsPerSide:cost,slippageBpsPerSide:slippage,appliedOnEntryAndExit:true},
      marketRegimes:'Benchmark-only, point-in-time 50-session trend / 20-session return with annualized realized-volatility overlay above 30%.',
      nonOverlappingTrades:true,annualPeriods:annual,bootstrapIterations:iterations,seed},
    data:{observations:n,start:input.bars[0].time,end:input.bars[n-1].time,securityBenchmarkTimestampsAligned:true},
    summary,diagnostics:{methodsWithOutOfSampleTrades:completed,foldFailures:failures,minimumTradesForTraining:minTrades,
      warnings:['Only price/volume technical rules are tested; fundamental/catalyst setup scores are excluded because this input has no historical point-in-time fundamentals or dated catalyst archive.',
        'Thresholds and holding periods are selected only on each fold training segment; out-of-sample labels are never used for parameter selection.',
        'Transaction costs and slippage are configurable assumptions, not broker fills; results are sensitive to these inputs.',
        'Market regimes are descriptive benchmark classifications, not latent-state estimates.',
        'Trade-level Sharpe is an approximate diagnostic, not a substitute for daily marked-to-market portfolio returns.',
        'The bootstrap interval resamples circular blocks of sequential trade outcomes and is not a guarantee of future performance.',
        'Results require survivorship-free, split/dividend-adjusted point-in-time data; this function cannot verify vendor lineage.']}};
}
