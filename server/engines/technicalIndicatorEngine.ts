import type { OHLCVBar } from '../../src/types/terminal.ts';

export type IndicatorBias = 'bullish' | 'neutral' | 'bearish' | 'non_directional' | 'unavailable';
export type IndicatorFamily = 'Trend' | 'Momentum' | 'Volume' | 'Volatility';
type Assessment = 'Bullish' | 'Bearish' | 'Mixed / Neutral' | 'Insufficient data';

export interface TechnicalIndicatorReading {
  name: string; family: IndicatorFamily; value: number | string; unit: string;
  bias: IndicatorBias; weight: number; explanation: string; rule: string;
}
export interface TechnicalFamilySummary {
  family: IndicatorFamily; bullish: number; neutral: number; bearish: number;
  nonDirectional: number; unavailable: number; score: number; assessment: Assessment;
}
export interface TechnicalIndicatorReport {
  ticker: string; timeframe: '1D'; asOf: string; barCount: number;
  coverage: 'Full' | 'Partial' | 'Insufficient';
  overall: { bullish: number; neutral: number; bearish: number; nonDirectional: number; unavailable: number;
    score: number; assessment: Assessment; categoryAgreement: number };
  families: TechnicalFamilySummary[]; indicators: TechnicalIndicatorReading[];
  methodology: string[];
}

const FAMILIES: IndicatorFamily[] = ['Trend','Momentum','Volume','Volatility'];
const mean = (a:number[]) => a.length ? a.reduce((s,x)=>s+x,0)/a.length : NaN;
const sum = (a:number[]) => a.reduce((s,x)=>s+x,0);
const last = <T,>(a:T[]) => a[a.length-1];
const round = (x:number,d=3) => Number.isFinite(x) ? Number(x.toFixed(d)) : x;
const finite = (x:number) => Number.isFinite(x);
function sma(a:number[],p:number):number { return a.length>=p ? mean(a.slice(-p)) : NaN; }
function rollingMeanSeries(a:number[],p:number):number[] {
  return a.map((_,i)=>i+1>=p?mean(a.slice(i+1-p,i+1)):NaN);
}
// Conventional EMA: seed with the first p-period SMA, then recurse.
function emaSeries(a:number[],p:number):number[] {
  const out=Array(a.length).fill(NaN); if(a.length<p)return out;
  let e=mean(a.slice(0,p)); out[p-1]=e; const k=2/(p+1);
  for(let i=p;i<a.length;i++){e=a[i]*k+e*(1-k);out[i]=e;}
  return out;
}
// Wilder smoothing: initial p-period arithmetic mean followed by Wilder recursion.
function wilderSeries(a:number[],p:number):number[] {
  const out=Array(a.length).fill(NaN); if(a.length<p)return out;
  let v=mean(a.slice(0,p));out[p-1]=v;
  for(let i=p;i<a.length;i++){v=((p-1)*v+a[i])/p;out[i]=v;}
  return out;
}
function trueRangeSeries(b:OHLCVBar[]):number[] {
  return b.map((x,i)=>i===0?x.high-x.low:Math.max(x.high-x.low,Math.abs(x.high-b[i-1].close),Math.abs(x.low-b[i-1].close)));
}
function stdDev(a:number[]):number {
  if(!a.length)return NaN; const m=mean(a); return Math.sqrt(mean(a.map(x=>(x-m)**2)));
}
function slope(a:number[]):number {
  const v=a.filter(finite); if(v.length<2)return NaN;
  const xm=(v.length-1)/2,ym=mean(v);let n=0,d=0;
  v.forEach((y,i)=>{n+=(i-xm)*(y-ym);d+=(i-xm)**2;});return d?n/d:NaN;
}
function rsiSeries(c:number[],p=14):number[] {
  const out=Array(c.length).fill(NaN);if(c.length<=p)return out;
  const changes=c.slice(1).map((x,i)=>x-c[i]);
  const gains=changes.map(x=>Math.max(0,x)),losses=changes.map(x=>Math.max(0,-x));
  const ag=wilderSeries(gains,p),al=wilderSeries(losses,p);
  for(let i=0;i<changes.length;i++){
    const g=ag[i],l=al[i];if(!finite(g)||!finite(l))continue;
    out[i+1]=l===0?(g===0?50:100):g===0?0:100-100/(1+g/l);
  }return out;
}
function add(out:TechnicalIndicatorReading[],name:string,family:IndicatorFamily,value:number|string,unit:string,bias:IndicatorBias,explanation:string,rule:string,weight=1){
  const usable=typeof value!=='number'||finite(value);
  out.push({name,family,value:typeof value==='number'?(usable?round(value):'N/A'):value,unit,bias:usable?bias:'unavailable',weight,explanation:usable?explanation:'Insufficient observations to calculate this reading safely.',rule});
}
function score(rows:TechnicalIndicatorReading[]):number {
  const directional=rows.filter(x=>x.bias!=='non_directional'&&x.bias!=='unavailable');const w=sum(directional.map(x=>x.weight));
  return w?round(100*sum(directional.map(x=>(x.bias==='bullish'?1:x.bias==='bearish'?-1:0)*x.weight))/w,1):0;
}
function assessment(s:number,n:number):Assessment {
  if(n<2)return 'Insufficient data';if(s>=25)return 'Bullish';if(s<=-25)return 'Bearish';return 'Mixed / Neutral';
}
function emptyReport(ticker:string,bars:OHLCVBar[]):TechnicalIndicatorReport {
  return {ticker,timeframe:'1D',asOf:last(bars)?.time??'',barCount:bars.length,coverage:'Insufficient',
    overall:{bullish:0,neutral:0,bearish:0,nonDirectional:0,unavailable:0,score:0,assessment:'Insufficient data',categoryAgreement:0},
    families:FAMILIES.map(family=>({family,bullish:0,neutral:0,bearish:0,nonDirectional:0,unavailable:0,score:0,assessment:'Insufficient data'})),
    indicators:[],methodology:['At least 30 valid, chronologically ordered daily OHLCV bars are required.']};
}

export function buildTechnicalIndicatorReport(ticker:string,input:OHLCVBar[]):TechnicalIndicatorReport {
  // Normalize chronology and duplicate sessions before calculating anything.
  const byTime=new Map<string,OHLCVBar>();
  const seenTimes=new Set<string>();
  const duplicateTimes=new Set<string>();
  for(const x of input??[]){
    if(!x||typeof x.time!=='string'||!x.time.trim()||!Number.isFinite(Date.parse(x.time)))continue;
    // Detect duplicate timestamps before OHLC validation: an invalid duplicate
    // must not silently allow another observation for the same session through.
    if(seenTimes.has(x.time)){byTime.delete(x.time);duplicateTimes.add(x.time);continue;}
    seenTimes.add(x.time);
    if(![x.open,x.high,x.low,x.close,x.volume].every(finite))continue;
    if(x.open<=0||x.close<=0||x.low<=0||x.high<x.low||x.high<Math.max(x.open,x.close)||x.low>Math.min(x.open,x.close)||x.volume<0)continue;
    byTime.set(x.time,{...x});
  }
  const b=[...byTime.values()].sort((a,z)=>a.time.localeCompare(z.time));
  const n=b.length,c=b.map(x=>x.close),h=b.map(x=>x.high),l=b.map(x=>x.low),v=b.map(x=>x.volume),px=last(c)??NaN;
  if(n<30)return emptyReport(ticker,b);
  const out:TechnicalIndicatorReading[]=[];
  const sma20=sma(c,20),sma50=sma(c,50),sma200=sma(c,200);
  const ema12=emaSeries(c,12),ema21=emaSeries(c,21),ema26=emaSeries(c,26),ema50=emaSeries(c,50);
  const sma20Series=rollingMeanSeries(c,20);
  const priorSma20=sma20Series[n-6];
  add(out,'SMA 20 position','Trend',px-sma20,'price units',px>sma20?'bullish':px<sma20?'bearish':'neutral','Latest close relative to the 20-session simple moving average.','Bullish above; bearish below SMA20.');
  if(n>=50)add(out,'SMA 50 position','Trend',px-sma50,'price units',px>sma50?'bullish':px<sma50?'bearish':'neutral','Latest close relative to SMA50.','Bullish above; bearish below SMA50.');
  if(n>=200)add(out,'SMA 200 position','Trend',px-sma200,'price units',px>sma200?'bullish':px<sma200?'bearish':'neutral','Latest close relative to SMA200.','Bullish above; bearish below SMA200.');
  add(out,'SMA 20 slope','Trend',sma20-priorSma20,'price units / 5 sessions',sma20>priorSma20?'bullish':sma20<priorSma20?'bearish':'neutral','Change in SMA20 versus five sessions earlier.','Rising average bullish; falling average bearish.');
  add(out,'EMA 12 / EMA 26','Trend',last(ema12)-last(ema26),'price units',last(ema12)>last(ema26)?'bullish':last(ema12)<last(ema26)?'bearish':'neutral','Fast EMA compared with slow EMA; both use SMA-seeded exponential smoothing.','EMA12 above EMA26 bullish; below bearish.');
  add(out,'EMA 21 position','Trend',px-last(ema21),'price units',px>last(ema21)?'bullish':px<last(ema21)?'bearish':'neutral','Latest close relative to EMA21.','Close above EMA21 bullish; below bearish.');
  if(n>=55){const prev=emaSeries(c.slice(0,-5),50);add(out,'EMA 50 slope','Trend',last(ema50)-last(prev),'price units / 5 sessions',last(ema50)>last(prev)?'bullish':last(ema50)<last(prev)?'bearish':'neutral','Change in EMA50 versus five sessions earlier.','Rising EMA50 bullish; falling bearish.');}
  const macdLine=ema12.map((x,i)=>finite(x)&&finite(ema26[i])?x-ema26[i]:NaN);
  const validMacd=macdLine.filter(finite),macdSignalSeries=emaSeries(validMacd,9),macd=last(validMacd),signal=last(macdSignalSeries),hist=macd-signal;
  add(out,'MACD histogram','Trend',hist,'price units',hist>0?'bullish':hist<0?'bearish':'neutral','MACD (EMA12−EMA26) minus its 9-period EMA signal line.','Histogram above zero bullish momentum; below zero bearish momentum.');

  // Wilder DMI / ADX. +DM and -DM are mutually exclusive and smoothed from a common TR series.
  const tr=trueRangeSeries(b),dmiTr=tr.slice(1),plusDM:number[]=[],minusDM:number[]=[];
  for(let i=1;i<n;i++){const up=h[i]-h[i-1],down=l[i-1]-l[i];plusDM.push(up>down&&up>0?up:0);minusDM.push(down>up&&down>0?down:0);}
  // ATR includes the first bar's high-low range; DMI's directional movement begins on bar two.\n  const atr14Series=wilderSeries(tr,14),dmiAtr=wilderSeries(dmiTr,14),plusSm=wilderSeries(plusDM,14),minusSm=wilderSeries(minusDM,14);
  const dxSeries=dmiTr.map((_,i)=>{
    if(!finite(dmiAtr[i])||dmiAtr[i]===0)return NaN;
    const p=100*plusSm[i]/dmiAtr[i],m=100*minusSm[i]/dmiAtr[i];
    return p+m===0?0:100*Math.abs(p-m)/(p+m);
  });
  const adxSeries=wilderSeries(dxSeries.filter(finite),14),adx=last(adxSeries);
  const pdi=100*(last(plusSm)/last(dmiAtr)),mdi=100*(last(minusSm)/last(dmiAtr));
  if(finite(adx)&&finite(pdi)&&finite(mdi)){
    const direction=adx<20?'neutral':pdi>mdi?'bullish':pdi<mdi?'bearish':'neutral';
    add(out,'ADX 14 / DMI','Trend',adx,'ADX; +DI '+round(pdi,1)+' / −DI '+round(mdi,1),direction,
      'ADX measures trend strength; +DI and −DI provide direction. ADX below 20 is weak, 20–25 developing, above 25 stronger.',
      'ADX <20 weak; 20–25 developing; >25 stronger. Direction from +DI versus −DI.');
  }

  // Ichimoku: current plotted cloud is the 26-period-displaced cloud, not today's raw spans.
  if(n>=78){
    const idx=n-27;
    const mid=(period:number,end:number)=>{const start=end-period+1;return (Math.max(...h.slice(start,end+1))+Math.min(...l.slice(start,end+1)))/2;};
    const tenkan=mid(9,n-1),kijun=mid(26,n-1);
    const cloudA=(mid(9,idx)+mid(26,idx))/2,cloudB=mid(52,idx);
    const top=Math.max(cloudA,cloudB),bottom=Math.min(cloudA,cloudB);
    const bias=px>top?'bullish':px<bottom?'bearish':'neutral';
    add(out,'Ichimoku cloud (displaced)','Trend',px>top?'Above cloud':px<bottom?'Below cloud':'Inside cloud','position',bias,
      'Compares price with the cloud plotted at the current session (spans calculated 26 sessions earlier). Tenkan '+round(tenkan,2)+'; Kijun '+round(kijun,2)+'.',
      'Above cloud bullish; below cloud bearish; inside cloud neutral. Conversion/base-line cross is not separately scored.');
  }
  const win=25,highSlice=h.slice(-win),lowSlice=l.slice(-win);
  const aroonUp=100*(1+highSlice.lastIndexOf(Math.max(...highSlice)))/win;
  const aroonDown=100*(1+lowSlice.lastIndexOf(Math.min(...lowSlice)))/win;
  add(out,'Aroon Up − Down','Trend',aroonUp-aroonDown,'index points',aroonUp>aroonDown?'bullish':aroonUp<aroonDown?'bearish':'neutral','Recency of the 25-session high compared with the 25-session low.','Positive difference bullish; negative difference bearish.');

  const rsi=last(rsiSeries(c,14));
  add(out,'RSI 14','Momentum',rsi,'0–100',rsi<30?'neutral':rsi>70?'neutral':rsi>=50?'bullish':'bearish',
    rsi<30?'Oversold alert; wait for a reversal trigger.':rsi>70?'Overbought alert; strong trends can remain overbought.':rsi>=50?'Momentum is above its midpoint.':'Momentum is below its midpoint.',
    '<30 oversold alert; >70 overbought alert; 50 midpoint. Extremes are not automatic reversal signals.');
  const stHi=Math.max(...h.slice(-14)),stLo=Math.min(...l.slice(-14)),stoch=stHi===stLo?50:100*(px-stLo)/(stHi-stLo);
  add(out,'Stochastic %K 14','Momentum',stoch,'0–100',stoch<20?'neutral':stoch>80?'neutral':stoch>=50?'bullish':'bearish',
    stoch<20?'Oversold range alert; crossover confirmation is not calculated.':stoch>80?'Overbought range alert; strength may persist.':'Close location within the 14-session high-low range.',
    '<20 oversold alert; >80 overbought alert; otherwise >50 positive range momentum.');
  const wr=stoch-100;
  add(out,'Williams %R 14','Momentum',wr,'−100–0',wr<-80?'neutral':wr>-20?'neutral':wr>=-50?'bullish':'bearish',
    wr<-80?'Oversold range alert.':wr>-20?'Overbought range alert.':'Position within the recent trading range.',
    '<−80 oversold alert; >−20 overbought alert; extremes are not automatic reversals.');
  const typical=b.map(x=>(x.high+x.low+x.close)/3),tp=last(typical),tpWindow=typical.slice(-20),tpAvg=mean(tpWindow),meanDev=mean(tpWindow.map(x=>Math.abs(x-tpAvg)));
  const cci=meanDev===0?0:(tp-tpAvg)/(0.015*meanDev);
  add(out,'CCI 20','Momentum',cci,'CCI',cci>100?'bullish':cci< -100?'bearish':cci>=0?'bullish':'bearish',
    cci>100?'Strong positive deviation from the typical-price mean.':cci< -100?'Strong negative deviation from the typical-price mean.':'Typical price relative to its 20-session mean.',
    'Above +100 positive momentum; below −100 negative momentum; zero is the midpoint.');
  const roc=(px/c[n-13]-1)*100;
  add(out,'ROC 12','Momentum',roc,'% change',roc>0?'bullish':roc<0?'bearish':'neutral','Percentage change versus the close 12 observations earlier.','Above zero positive; below zero negative.');
  const mom=px-c[n-11];
  add(out,'Momentum 10','Momentum',mom,'price units',mom>0?'bullish':mom<0?'bearish':'neutral','Difference between latest close and close ten observations earlier.','Positive difference bullish; negative bearish.');

  // Money Flow Index: compare each period's typical-price money flow with prior period.
  let positiveFlow=0,negativeFlow=0;
  for(let i=n-14;i<n;i++){const flow=typical[i]*v[i];if(typical[i]>typical[i-1])positiveFlow+=flow;else if(typical[i]<typical[i-1])negativeFlow+=flow;}
  const mfi=sum(v.slice(-14))===0?NaN:positiveFlow===0&&negativeFlow===0?50:negativeFlow===0?100:positiveFlow===0?0:100-100/(1+positiveFlow/negativeFlow);
  add(out,'MFI 14','Volume',mfi,'0–100',mfi<20?'neutral':mfi>80?'neutral':mfi>=50?'bullish':'bearish',
    mfi<20?'Oversold money-flow alert.':mfi>80?'Overbought money-flow alert.':mfi>=50?'Positive money-flow balance.':'Negative money-flow balance.',
    '<20 oversold alert; >80 overbought alert; otherwise 50 midpoint.');
  let obv=0;const obvSeries=[0];for(let i=1;i<n;i++){obv+=c[i]>c[i-1]?v[i]:c[i]<c[i-1]?-v[i]:0;obvSeries.push(obv);}
  const obvSlope=slope(obvSeries.slice(-20));
  add(out,'OBV 20-session slope','Volume',obvSlope,'volume / session',obvSlope>0?'bullish':obvSlope<0?'bearish':'neutral','Linear-regression slope of cumulative On-Balance Volume over 20 sessions.','Positive slope suggests accumulation; negative slope suggests distribution.');
  let mfv=0,volume20=0;
  for(let i=n-20;i<n;i++){const mult=h[i]===l[i]?0:((c[i]-l[i])-(h[i]-c[i]))/(h[i]-l[i]);mfv+=mult*v[i];volume20+=v[i];}
  const cmf=volume20?mfv/volume20:NaN;
  add(out,'Chaikin Money Flow 20','Volume',cmf,'−1 to +1',cmf>0.05?'bullish':cmf< -0.05?'bearish':'neutral','Volume-weighted close-location pressure over 20 sessions.','Above +0.05 bullish; below −0.05 bearish; otherwise neutral.');
  const avgVol=mean(v.slice(-21,-1)),relVol=avgVol>0?last(v)/avgVol:NaN,change= c[n-1]-c[n-2];
  add(out,'Relative volume 1D','Volume',relVol,'× prior 20-session average',relVol>=1.5&&change>0?'bullish':relVol>=1.5&&change<0?'bearish':'neutral',
    'Latest session volume divided by the mean of the preceding 20 sessions.','At least 1.5× on an up day supports bullish participation; on a down day supports bearish participation.');
  const vwapVolume=sum(v.slice(-20)),vwap=vwapVolume>0?sum(b.slice(-20).map(x=>((x.high+x.low+x.close)/3)*x.volume))/vwapVolume:NaN;
  add(out,'20-session VWAP position','Volume',px-vwap,'price units',px>vwap?'bullish':px<vwap?'bearish':'neutral','Close relative to a 20-session volume-weighted typical-price average; this is not session VWAP.','Above rolling 20-session VWAP bullish; below bearish.');
  let ad=0;const adSeries:number[]=[];for(let i=0;i<n;i++){const mult=h[i]===l[i]?0:((c[i]-l[i])-(h[i]-c[i]))/(h[i]-l[i]);ad+=mult*v[i];adSeries.push(ad);}
  const adSlope=slope(adSeries.slice(-20));
  add(out,'Accumulation / Distribution slope','Volume',adSlope,'volume / session',adSlope>0?'bullish':adSlope<0?'bearish':'neutral','Linear-regression slope of the cumulative Accumulation/Distribution line.','Positive slope suggests accumulation; negative slope suggests distribution.');

  const atrPct=last(atr14Series)/px*100;
  add(out,'ATR 14','Volatility',last(atr14Series),'price units','non_directional','Wilder ATR measures average true range; it is directionless. ATR% = '+round(atrPct,2)+'% of price.','No directional vote; ATR% allows comparison across different price levels.');
  const sd=stdDev(c.slice(-20)),bbUpper=sma20+2*sd,bbLower=sma20-2*sd,bbPct=bbUpper===bbLower?0.5:(px-bbLower)/(bbUpper-bbLower);
  add(out,'Bollinger %B 20,2','Volatility',bbPct,'band position',bbPct<0?'bearish':bbPct>1?'bullish':bbPct>=0.5?'bullish':'bearish',
    bbPct<0?'Below lower band: downside extension, not an automatic buy.':bbPct>1?'Above upper band: upside extension, not an automatic sell.':'Position within the Bollinger envelope.',
    '%B below 0 means below lower band; above 1 means above upper band; 0.5 is the middle band.');
  const bbWidth=(bbUpper-bbLower)/sma20*100;
  add(out,'Bollinger bandwidth 20,2','Volatility',bbWidth,'% of middle band','non_directional','Band width measures volatility expansion or compression, not direction.','No directional vote; low bandwidth can precede a move either way.');
  const donHi=Math.max(...h.slice(-21,-1)),donLo=Math.min(...l.slice(-21,-1));
  const donPos=donHi===donLo?0.5:(px-donLo)/(donHi-donLo);
  add(out,'Donchian 20 position','Volatility',donPos,'prior 20-session channel position',px>donHi?'bullish':px<donLo?'bearish':donPos>=0.7?'bullish':donPos<=0.3?'bearish':'neutral',
    px>donHi?'Close broke above the prior 20-session high.':px<donLo?'Close broke below the prior 20-session low.':'Position within the prior 20-session channel.',
    'Close above prior 20-session high bullish breakout; below low bearish breakdown; otherwise channel position.');
  const atr20=last(wilderSeries(tr,20)),kMid=last(emaSeries(c,20)),kUpper=kMid+2*atr20,kLower=kMid-2*atr20;
  add(out,'Keltner channel position','Volatility',px>kUpper?'Above upper':px<kLower?'Below lower':'Inside channel','position',px>kUpper?'bullish':px<kLower?'bearish':'neutral',
    'EMA20 ± 2×Wilder ATR20 channel position.','Above upper channel positive expansion; below lower negative expansion; inside neutral.');

  const families=FAMILIES.map(family=>{
    const rows=out.filter(x=>x.family===family);
    const bullish=rows.filter(x=>x.bias==='bullish').length,neutral=rows.filter(x=>x.bias==='neutral').length,bearish=rows.filter(x=>x.bias==='bearish').length,nonDirectional=rows.filter(x=>x.bias==='non_directional').length,unavailable=rows.filter(x=>x.bias==='unavailable').length;
    const s=score(rows);return {family,bullish,neutral,bearish,nonDirectional,unavailable,score:s,assessment:assessment(s,rows.filter(x=>x.bias!=='non_directional'&&x.bias!=='unavailable').length)};
  });
  const bullish=out.filter(x=>x.bias==='bullish').length,neutral=out.filter(x=>x.bias==='neutral').length,bearish=out.filter(x=>x.bias==='bearish').length,nonDirectional=out.filter(x=>x.bias==='non_directional').length,unavailable=out.filter(x=>x.bias==='unavailable').length;
  const active=families.filter(x=>x.assessment!=='Insufficient data');
  const overallScore=active.length?round(mean(active.map(x=>x.score)),1):0;
  const positive=active.filter(x=>x.score>0).length,negative=active.filter(x=>x.score<0).length;
  const agreement=active.length?round(100*Math.max(positive,negative)/active.length,1):0;
  const overallAssessment=active.length<3?'Insufficient data':assessment(overallScore,active.length);
  return {ticker,timeframe:'1D',asOf:last(b).time,barCount:n,coverage:n>=200?'Full':'Partial',
    overall:{bullish,neutral,bearish,nonDirectional,unavailable,score:overallScore,assessment:overallAssessment,categoryAgreement:agreement},
    families,indicators:out,methodology:[
      'Bars are validated and sorted chronologically. Every observation sharing a duplicate timestamp is excluded to avoid order-dependent selection.',
      'All readings use daily OHLCV observations. The endpoint does not imply intraday or weekly signals.',
      'EMA is SMA-seeded; RSI, ATR and DMI use Wilder smoothing. MACD uses SMA-seeded EMA(12), EMA(26), and EMA(9) signal.',
      'ADX measures trend strength, while +DI versus −DI determines direction. ADX below 20 is weak; 20–25 is developing; above 25 is stronger.',
      'Ichimoku compares price with the cloud displaced to the current session; it does not compare with unshifted future cloud spans.',
      'MFI uses 14 prior-to-current typical-price money-flow comparisons. Zero-flow edge cases are explicitly handled.',
      'Bollinger standard deviation uses the population formula; Donchian breakout compares against the preceding 20 sessions, excluding today.',
      'Bullish / neutral / bearish labels are heuristic interpretations, not probabilities, forecasts, or personalised recommendations.',
      'Overbought / oversold extremes are neutral alerts rather than automatic reversal calls.',
      'ATR and Bollinger bandwidth are non-directional and excluded from directional counts.',
      'Indicator votes are correlated transformations of the same OHLCV history, not independent confirmations. Overall score equally weights families.',
      'The engine does not infer missing exchange sessions or adjust raw bars for corporate actions; source data must be split-adjusted and session-complete for reliable long-horizon comparisons.',
      'At least 200 valid daily bars are required for full SMA200 coverage. Fewer than 30 bars returns insufficient data.',
    ]};
}
