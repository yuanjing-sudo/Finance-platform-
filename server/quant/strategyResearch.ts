export interface StrategyBar { time:string; open:number; high:number; low:number; close:number; volume:number }
export interface StrategyDiagnostics {
 symbol:string; observations:number; momentum20Pct:number; momentum60Pct:number;
 rsi14:number; atr14Pct:number; realizedVol20AnnualPct:number; relativeVolume20:number;
 bollingerZScore:number; drawdownFromHigh60Pct:number; trendScore:number;
 meanReversionScore:number; breakoutScore:number; regime:'UPTREND'|'DOWNTREND'|'RANGE';
 warnings:string[];
}
const mean=(v:number[])=>v.reduce((a,b)=>a+b,0)/v.length;
const sd=(v:number[])=>{if(v.length<2)return 0;const m=mean(v);return Math.sqrt(v.reduce((s,x)=>s+(x-m)**2,0)/(v.length-1));};
const clamp=(v:number)=>Math.max(-100,Math.min(100,v));
function sma(v:number[],n:number){return mean(v.slice(-n));}
export function computeStrategyDiagnostics(symbol:string,input:StrategyBar[]):StrategyDiagnostics{
 const rows=input.slice();
 if(!/^[A-Z0-9.\-]{1,20}$/i.test(symbol)||rows.length<61||rows.length>5000)throw new Error("Provide a valid symbol and 61–5000 OHLCV bars.");
 for(let i=0;i<rows.length;i++){const b=rows[i];if(!Number.isFinite(Date.parse(b.time))||![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.volume<0||b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close))throw new Error("Invalid OHLCV observation.");
  if(i&&Date.parse(b.time)<=Date.parse(rows[i-1].time))throw new Error("Bars must be strictly chronological.");}
 const closes=rows.map(b=>b.close),volumes=rows.map(b=>b.volume),last=rows[rows.length-1];
 const mom20=(last.close/closes[closes.length-21]-1)*100,mom60=(last.close/closes[closes.length-61]-1)*100;
 let gains=0,losses=0;for(let i=closes.length-14;i<closes.length;i++){const d=closes[i]-closes[i-1];if(d>0)gains+=d;else losses-=d;}
 const avgGain=gains/14,avgLoss=losses/14,rsi=avgLoss===0?100:100-100/(1+avgGain/avgLoss);
 const trueRanges:number[]=[];for(let i=rows.length-14;i<rows.length;i++){const b=rows[i],p=rows[i-1];trueRanges.push(Math.max(b.high-b.low,Math.abs(b.high-p.close),Math.abs(b.low-p.close)));}
 const atr=mean(trueRanges),returns=closes.slice(1).map((v,i)=>v/closes[i]-1),vol20=sd(returns.slice(-20))*Math.sqrt(252)*100;
 const mean20=sma(closes,20),std20=sd(closes.slice(-20)),z=std20>0?(last.close-mean20)/std20:0;
 const avgVol=mean(volumes.slice(-21,-1)),relVol=avgVol>0?last.volume/avgVol:0;
 const high60=Math.max(...rows.slice(-60).map(b=>b.high)),drawdown=(last.close/high60-1)*100;
 const sma50=sma(closes,50),sma20=mean20,up=last.close>sma20&&sma20>sma50,down=last.close<sma20&&sma20<sma50;
 const trend=clamp(mom20*2.2+mom60*.8+(up?18:down?-18:0));
 const meanRev=clamp(-z*24+(rsi<30?18:rsi>70?-18:0));
 const priorHigh=Math.max(...rows.slice(-21,-1).map(b=>b.high));
 const breakout=clamp((last.close/priorHigh-1)*500+(relVol-1)*22+(last.close>priorHigh?20:0));
 return{symbol:symbol.toUpperCase(),observations:rows.length,momentum20Pct:mom20,momentum60Pct:mom60,rsi14:rsi,
  atr14Pct:atr/last.close*100,realizedVol20AnnualPct:vol20,relativeVolume20:relVol,bollingerZScore:z,
  drawdownFromHigh60Pct:drawdown,trendScore:trend,meanReversionScore:meanRev,breakoutScore:breakout,
  regime:up?'UPTREND':down?'DOWNTREND':'RANGE',
  warnings:["Rule-based diagnostics are descriptive transformations of the supplied OHLCV series, not trained predictive models.","The caller must provide split/dividend-adjusted, synchronized, point-in-time bars and handle missing sessions.","Trend, mean-reversion and breakout scores are heuristic scales and are not probabilities or expected returns.","No entry, exit, target, stop or position-sizing instruction is produced."]};
}
export function rankCrossSectionalResearch(items:StrategyDiagnostics[]):Array<{symbol:string;rank:number;compositeZScore:number;percentile:number}>{
 if(items.length<5||items.length>500||new Set(items.map(x=>x.symbol)).size!==items.length)throw new Error("Supply 5–500 unique symbols for cross-sectional ranking.");
 const keys=['momentum20Pct','momentum60Pct','relativeVolume20','realizedVol20AnnualPct','drawdownFromHigh60Pct'] as const;
 for(const item of items)for(const key of keys)if(!Number.isFinite(item[key]))throw new Error("Cross-sectional features must be finite.");
 const z=(key:typeof keys[number],value:number)=>{const values=items.map(x=>x[key]),d=sd(values);return d>0?(value-mean(values))/d:0;};
 const scored=items.map(item=>({symbol:item.symbol,compositeZScore:.35*z('momentum20Pct',item.momentum20Pct)+.3*z('momentum60Pct',item.momentum60Pct)+.2*z('relativeVolume20',item.relativeVolume20)-.1*z('realizedVol20AnnualPct',item.realizedVol20AnnualPct)-.05*z('drawdownFromHigh60Pct',item.drawdownFromHigh60Pct)})).sort((a,b)=>b.compositeZScore-a.compositeZScore);
 return scored.map((item,i)=>({...item,rank:i+1,percentile:items.length===1?50:(items.length-1-i)/(items.length-1)*100}));
}
