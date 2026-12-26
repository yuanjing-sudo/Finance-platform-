import type { OHLCVBar } from '../../src/types/terminal.ts';

export type IndicatorBias = 'bullish' | 'neutral' | 'bearish' | 'non_directional';
export type IndicatorFamily = 'Trend' | 'Momentum' | 'Volume' | 'Volatility';

export interface TechnicalIndicatorReading {
  name: string;
  family: IndicatorFamily;
  value: number | string;
  unit: string;
  bias: IndicatorBias;
  weight: number;
  explanation: string;
  rule: string;
}

export interface TechnicalFamilySummary {
  family: IndicatorFamily;
  bullish: number;
  neutral: number;
  bearish: number;
  nonDirectional: number;
  score: number;
  assessment: 'Bullish' | 'Bearish' | 'Mixed / Neutral' | 'Insufficient data';
}

export interface TechnicalIndicatorReport {
  ticker: string;
  timeframe: '1D';
  asOf: string;
  barCount: number;
  coverage: 'Full' | 'Partial' | 'Insufficient';
  overall: {
    bullish: number;
    neutral: number;
    bearish: number;
    nonDirectional: number;
    score: number;
    assessment: 'Bullish' | 'Bearish' | 'Mixed / Neutral' | 'Insufficient data';
    categoryAgreement: number;
  };
  families: TechnicalFamilySummary[];
  indicators: TechnicalIndicatorReading[];
  methodology: string[];
}

const round = (v: number, d = 2) => Number(v.toFixed(d));
const mean = (a: number[]) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const last = <T,>(a: T[]) => a[a.length - 1];
function sma(a: number[], p: number): number { return a.length < p ? NaN : mean(a.slice(-p)); }
function emaSeries(a: number[], p: number): number[] {
  if (!a.length) return [];
  const k = 2 / (p + 1); const out = [a[0]];
  for (let i = 1; i < a.length; i++) out.push(a[i] * k + out[i - 1] * (1 - k));
  return out;
}
function wilder(a: number[], p: number): number {
  if (a.length < p) return NaN;
  let v = mean(a.slice(0, p));
  for (let i = p; i < a.length; i++) v = (v * (p - 1) + a[i]) / p;
  return v;
}
function rsi(a: number[], p = 14): number {
  if (a.length < p + 1) return NaN;
  const changes = a.slice(1).map((v, i) => v - a[i]);
  const gains = changes.map(v => Math.max(0, v));
  const losses = changes.map(v => Math.max(0, -v));
  const ag = wilder(gains, p), al = wilder(losses, p);
  if (al === 0) return ag === 0 ? 50 : 100;
  return 100 - 100 / (1 + ag / al);
}
function trueRanges(b: OHLCVBar[]): number[] {
  return b.slice(1).map((x, i) => Math.max(x.high - x.low, Math.abs(x.high - b[i].close), Math.abs(x.low - b[i].close)));
}
function atr(b: OHLCVBar[], p = 14): number { return wilder(trueRanges(b), p); }
function linSlope(a: number[]): number {
  if (a.length < 2) return 0;
  const xbar = (a.length - 1) / 2, ybar = mean(a);
  let n = 0, d = 0;
  for (let i = 0; i < a.length; i++) { n += (i - xbar) * (a[i] - ybar); d += (i - xbar) ** 2; }
  return d ? n / d : 0;
}
function add(out: TechnicalIndicatorReading[], name: string, family: IndicatorFamily, value: number | string, unit: string, bias: IndicatorBias, explanation: string, rule: string, weight = 1) {
  out.push({ name, family, value: typeof value === 'number' && Number.isFinite(value) ? round(value) : value, unit, bias, explanation, rule, weight });
}
function directionScore(rows: TechnicalIndicatorReading[]): number {
  const usable = rows.filter(x => x.bias !== 'non_directional');
  const denom = sum(usable.map(x => x.weight));
  return denom ? round(100 * sum(usable.map(x => (x.bias === 'bullish' ? 1 : x.bias === 'bearish' ? -1 : 0) * x.weight)) / denom, 1) : 0;
}
function assess(score: number, n: number): TechnicalFamilySummary['assessment'] {
  if (n < 2) return 'Insufficient data';
  if (score >= 25) return 'Bullish';
  if (score <= -25) return 'Bearish';
  return 'Mixed / Neutral';
}

export function buildTechnicalIndicatorReport(ticker: string, bars: OHLCVBar[]): TechnicalIndicatorReport {
  const b = bars.filter(x => [x.open, x.high, x.low, x.close, x.volume].every(Number.isFinite) && x.close > 0 && x.high >= x.low);
  const c = b.map(x => x.close), n = b.length, px = last(c) ?? 0;
  const out: TechnicalIndicatorReading[] = [];
  if (n < 30) {
    return { ticker, timeframe: '1D', asOf: last(b)?.time ?? '', barCount: n, coverage: 'Insufficient',
      overall: { bullish: 0, neutral: 0, bearish: 0, nonDirectional: 0, score: 0, assessment: 'Insufficient data', categoryAgreement: 0 },
      families: (['Trend','Momentum','Volume','Volatility'] as IndicatorFamily[]).map(family => ({ family, bullish:0, neutral:0, bearish:0, nonDirectional:0, score:0, assessment:'Insufficient data' })),
      indicators: [], methodology: ['At least 30 valid daily OHLCV bars are required.'] };
  }

  const sma20=sma(c,20), sma50=sma(c,50), sma200=sma(c,200);
  const e12=last(emaSeries(c,12)), e21=last(emaSeries(c,21)), e26=last(emaSeries(c,26)), e50=last(emaSeries(c,50));
  const prevSma20=sma(c.slice(0,-5),20);
  add(out,'SMA 20 position','Trend',px-sma20,'price difference',px>sma20?'bullish':px<sma20?'bearish':'neutral',px>sma20?'Price is above its 20-session average.':'Price is at or below its 20-session average.','Bullish: close > SMA20; bearish: close < SMA20.');
  if (n>=50) add(out,'SMA 50 position','Trend',px-sma50,'price difference',px>sma50?'bullish':px<sma50?'bearish':'neutral',px>sma50?'Price is above its 50-session average.':'Price is at or below its 50-session average.','Bullish: close > SMA50; bearish: close < SMA50.');
  if (n>=200) add(out,'SMA 200 position','Trend',px-sma200,'price difference',px>sma200?'bullish':px<sma200?'bearish':'neutral',px>sma200?'Price is above its 200-session average.':'Price is below its 200-session average.','Bullish: close > SMA200; bearish: close < SMA200.');
  add(out,'SMA 20 slope','Trend',sma20-prevSma20,'price difference / 5 sessions',sma20>prevSma20?'bullish':sma20<prevSma20?'bearish':'neutral','Measures whether the short-term average is rising or falling.','Bullish: rising SMA20; bearish: falling SMA20.');
  add(out,'EMA 12 / EMA 26','Trend',e12-e26,'price difference',e12>e26?'bullish':e12<e26?'bearish':'neutral','Fast EMA relative to slow EMA.','Bullish: EMA12 > EMA26; bearish: EMA12 < EMA26.');
  add(out,'EMA 21 position','Trend',px-e21,'price difference',px>e21?'bullish':px<e21?'bearish':'neutral','Price relative to the 21-session exponential average.','Bullish: close > EMA21; bearish: close < EMA21.');
  if (n>=55) add(out,'EMA 50 slope','Trend',e50-last(emaSeries(c.slice(0,-5),50)),'price difference / 5 sessions',e50>last(emaSeries(c.slice(0,-5),50))?'bullish':'bearish','Medium-term EMA slope.','Bullish: rising EMA50; bearish: falling EMA50.');
  const macdLine=emaSeries(c,12).map((v,i)=>v-emaSeries(c,26)[i]);
  const signal=last(emaSeries(macdLine,9)), macd=last(macdLine), hist=macd-signal;
  add(out,'MACD histogram','Trend',hist,'price difference',hist>0?'bullish':hist<0?'bearish':'neutral','MACD momentum relative to its signal line.','Bullish: MACD above signal; bearish: below signal.');
  // Wilder Directional Movement / ADX
  const tr=trueRanges(b), plus:number[]=[], minus:number[]=[];
  for(let i=1;i<b.length;i++){const up=b[i].high-b[i-1].high,dn=b[i-1].low-b[i].low;plus.push(up>dn&&up>0?up:0);minus.push(dn>up&&dn>0?dn:0);}
  const atr14=wilder(tr,14), diPlus=atr14?100*wilder(plus,14)/atr14:0, diMinus=atr14?100*wilder(minus,14)/atr14:0;
  const dx=plus.map((_,i)=>{const trv=wilder(tr.slice(Math.max(0,i-13),i+1),Math.min(14,i+1)); const p=trv?100*wilder(plus.slice(Math.max(0,i-13),i+1),Math.min(14,i+1))/trv:0; const m=trv?100*wilder(minus.slice(Math.max(0,i-13),i+1),Math.min(14,i+1))/trv:0; return p+m?100*Math.abs(p-m)/(p+m):0;});
  const adx=wilder(dx,14);
  add(out,'ADX 14 / Direction','Trend',adx,'ADX',adx<20?'neutral':diPlus>diMinus?'bullish':'bearish',adx<20?'Trend strength is weak; directional reading is not decisive.':diPlus>diMinus?'Positive directional movement leads negative movement.':'Negative directional movement leads positive movement.','ADX < 20: weak trend; >= 25: established trend. Direction comes from +DI versus -DI.');
  const hi52=Math.max(...b.slice(-52).map(x=>x.high)), lo52=Math.min(...b.slice(-52).map(x=>x.low));
  const hi9=Math.max(...b.slice(-9).map(x=>x.high)),lo9=Math.min(...b.slice(-9).map(x=>x.low));
  const hi26=Math.max(...b.slice(-26).map(x=>x.high)),lo26=Math.min(...b.slice(-26).map(x=>x.low));
  const tenkan=(hi9+lo9)/2,kijun=(hi26+lo26)/2,spanA=(tenkan+kijun)/2,spanB=(hi52+lo52)/2,cloudHi=Math.max(spanA,spanB),cloudLo=Math.min(spanA,spanB);
  add(out,'Ichimoku cloud','Trend',px>cloudHi?'Above cloud':px<cloudLo?'Below cloud':'Inside cloud','position',px>cloudHi?'bullish':px<cloudLo?'bearish':'neutral',px>cloudHi?'Price is above the current cloud.':px<cloudLo?'Price is below the current cloud.':'Price is inside the cloud.','Above cloud bullish; below cloud bearish; inside cloud neutral.');
  const highs25=b.slice(-25), aroonUp=100*(25-(24-highs25.map(x=>x.high).lastIndexOf(Math.max(...highs25.map(x=>x.high)))))/25;
  const aroonDown=100*(25-(24-highs25.map(x=>x.low).lastIndexOf(Math.min(...highs25.map(x=>x.low)))))/25;
  add(out,'Aroon Up / Down','Trend',aroonUp-aroonDown,'index points',aroonUp>aroonDown?'bullish':aroonUp<aroonDown?'bearish':'neutral','Compares recency of the 25-session high and low.','Bullish: Aroon Up > Down; bearish: Down > Up.');

  const r=rsi(c,14);
  add(out,'RSI 14','Momentum',r,'0–100',r<30?'bullish':r>70?'bearish':r>=50?'bullish':'bearish',r<30?'Oversold zone; reversal is not confirmed until momentum turns.':r>70?'Overbought zone; strength can persist in strong trends.':r>=50?'Momentum is on the positive side of its range.':'Momentum is on the negative side of its range.','<30 oversold; >70 overbought; 50 is a momentum midpoint. Extremes are alerts, not automatic reversals.');
  const stochLo=Math.min(...b.slice(-14).map(x=>x.low)),stochHi=Math.max(...b.slice(-14).map(x=>x.high)), stoch=stochHi>stochLo?100*(px-stochLo)/(stochHi-stochLo):50;
  add(out,'Stochastic %K 14','Momentum',stoch,'0–100',stoch<20?'bullish':stoch>80?'bearish':stoch>=50?'bullish':'bearish',stoch<20?'Price is near the bottom of its recent range.':stoch>80?'Price is near the top of its recent range.':'Price is in the middle of its recent range.','<20 oversold zone; >80 overbought zone; crossover confirmation is not included.');
  const wr=stoch-100;
  add(out,'Williams %R 14','Momentum',wr,'-100–0',wr<-80?'bullish':wr>-20?'bearish':wr>=-50?'bullish':'bearish',wr<-80?'Oversold range position.':wr>-20?'Overbought range position.':'Mid-range position.','Below -80 oversold; above -20 overbought; extreme readings require price confirmation.');
  const typical=b.map(x=>(x.high+x.low+x.close)/3), tp=last(typical), tpMean=mean(typical.slice(-20)), meanDev=mean(typical.slice(-20).map(x=>Math.abs(x-tpMean))), cci=meanDev? (tp-tpMean)/(0.015*meanDev):0;
  add(out,'CCI 20','Momentum',cci,'CCI',cci<-100?'bullish':cci>100?'bearish':cci>=0?'bullish':'bearish','Measures deviation from the recent typical-price average.','Crossing above -100 can indicate recovery; above +100 indicates strong positive momentum, not an automatic sell.');
  const roc=(px/c[n-13]-1)*100;
  add(out,'ROC 12','Momentum',roc,'% change',roc>0?'bullish':roc<0?'bearish':'neutral',roc>0?'12-session rate of change is positive.':'12-session rate of change is negative.','Above zero positive momentum; below zero negative momentum.');
  const momentum=px-c[n-11];
  add(out,'Momentum 10','Momentum',momentum,'price difference',momentum>0?'bullish':momentum<0?'bearish':'neutral','Current close versus close ten sessions earlier.','Positive is bullish; negative is bearish.');
  const mfiPos:number[]=[],mfiNeg:number[]=[];
  for(let i=Math.max(1,b.length-14);i<b.length;i++){const flow=typical[i]*b[i].volume;if(typical[i]>typical[i-1])mfiPos.push(flow);else if(typical[i]<typical[i-1])mfiNeg.push(flow);}
  const mfr=sum(mfiPos)/Math.max(1,sum(mfiNeg)),mfi=100-100/(1+mfr);
  add(out,'MFI 14','Volume',mfi,'0–100',mfi<20?'bullish':mfi>80?'bearish':mfi>=50?'bullish':'bearish',mfi<20?'Oversold money-flow range.':mfi>80?'Overbought money-flow range.':mfi>=50?'Positive money-flow balance.':'Negative money-flow balance.','<20 oversold; >80 overbought; confirm with price and volume.');
  let obv=0;const obvSeries=[0];for(let i=1;i<b.length;i++){obv+=b[i].close>b[i-1].close?b[i].volume:b[i].close<b[i-1].close?-b[i].volume:0;obvSeries.push(obv);}
  const obvSlope=linSlope(obvSeries.slice(-20));
  add(out,'OBV 20-session slope','Volume',obvSlope,'volume / session',obvSlope>0?'bullish':obvSlope<0?'bearish':'neutral',obvSlope>0?'On-balance volume is rising.':'On-balance volume is falling.','Positive slope suggests accumulation; negative slope suggests distribution.');
  const recent=b.slice(-20);let mfv=0,vol=0;
  for(const x of recent){const mult=x.high===x.low?0:((x.close-x.low)-(x.high-x.close))/(x.high-x.low);mfv+=mult*x.volume;vol+=x.volume;}
  const cmf=vol?mfv/vol:0;
  add(out,'Chaikin Money Flow 20','Volume',cmf,'-1 to +1',cmf>0.05?'bullish':cmf< -0.05?'bearish':'neutral',cmf>0.05?'Buying pressure dominates over the 20-session window.':cmf< -0.05?'Selling pressure dominates over the 20-session window.':'Money flow is near balance.','Above +0.05 bullish; below -0.05 bearish; middle band neutral.');
  const avgVol=mean(b.slice(-21,-1).map(x=>x.volume)), relVol=avgVol?last(b).volume/avgVol:0;
  add(out,'Relative volume 1D','Volume',relVol,'× 20-session average',relVol>=1.5&&px>b[b.length-2].close?'bullish':relVol>=1.5&&px<b[b.length-2].close?'bearish':'neutral','Compares latest volume with the preceding 20-session average.','>=1.5× on an up day supports bullish participation; on a down day supports bearish participation.');
  const vwapVol=sum(recent.map(x=>x.volume)),vwap=vwapVol?sum(recent.map(x=>((x.high+x.low+x.close)/3)*x.volume))/vwapVol:px;
  add(out,'20-session VWAP position','Volume',px-vwap,'price difference',px>vwap?'bullish':px<vwap?'bearish':'neutral',px>vwap?'Price is above 20-session volume-weighted average price.':'Price is below 20-session volume-weighted average price.','Above VWAP bullish; below VWAP bearish.');
  let adLine=0;const adSeries:number[]=[];for(const x of b){const mult=x.high===x.low?0:((x.close-x.low)-(x.high-x.close))/(x.high-x.low);adLine+=mult*x.volume;adSeries.push(adLine);}
  const adSlope=linSlope(adSeries.slice(-20));
  add(out,'Accumulation / Distribution slope','Volume',adSlope,'volume / session',adSlope>0?'bullish':adSlope<0?'bearish':'neutral','Close location within each bar weighted by volume.','Rising line bullish; falling line bearish.');

  const atrPct=atr14/px*100;
  add(out,'ATR 14','Volatility',atr14,'price units','non_directional','Average true range measures absolute price movement, not direction.','No directional vote; compare ATR% across time and assets.');
  const sd=Math.sqrt(mean(c.slice(-20).map(x=>(x-sma20)**2))),bbU=sma20+2*sd,bbL=sma20-2*sd,bbPct=bbU>bbL?(px-bbL)/(bbU-bbL):0.5;
  add(out,'Bollinger %B 20,2','Volatility',bbPct,'band position',bbPct<0?'bullish':bbPct>1?'bearish':bbPct>=0.5?'bullish':'bearish',bbPct<0?'Below lower band: potential stretched-down condition; wait for reclaim.':bbPct>1?'Above upper band: strong extension or overbought condition.':'Position within Bollinger envelope.','Below 0 / above 1 are outside-band alerts; middle line is 0.5. Context matters.');
  const bbWidth=(bbU-bbL)/sma20*100;
  add(out,'Bollinger bandwidth 20,2','Volatility',bbWidth,'% of middle band','non_directional','Band width measures volatility compression or expansion, not direction.','No directional vote; unusually low width can precede expansion either way.');
  const donWindow=b.slice(-21,-1),donHi=Math.max(...donWindow.map(x=>x.high)),donLo=Math.min(...donWindow.map(x=>x.low)),donPos=(px-donLo)/Math.max(0.0001,donHi-donLo);
  add(out,'Donchian 20 position','Volatility',donPos,'0–1 channel position',px>=donHi?'bullish':px<=donLo?'bearish':donPos>=0.7?'bullish':donPos<=0.3?'bearish':'neutral','Shows where price sits in its 20-session high-low channel.','Near upper channel bullish pressure; near lower channel bearish pressure; breakout requires a close beyond boundary.');
  const kMid=e21,kUpper=kMid+2*atr14,kLower=kMid-2*atr14;
  add(out,'Keltner channel position','Volatility',px>kUpper?'Above upper':px<kLower?'Below lower':'Inside channel','position',px>kUpper?'bullish':px<kLower?'bearish':'neutral','ATR-based channel location.','Above upper channel bullish expansion; below lower bearish expansion; inside neutral.');
  const families:IndicatorFamily[]=['Trend','Momentum','Volume','Volatility'];
  const summaries=families.map(family=>{const rows=out.filter(x=>x.family===family);const bullish=rows.filter(x=>x.bias==='bullish').length,neutral=rows.filter(x=>x.bias==='neutral').length,bearish=rows.filter(x=>x.bias==='bearish').length,nonDirectional=rows.filter(x=>x.bias==='non_directional').length,score=directionScore(rows);return {family,bullish,neutral,bearish,nonDirectional,score,assessment:assess(score,rows.filter(x=>x.bias!=='non_directional').length)};});
  const directional=out.filter(x=>x.bias!=='non_directional');
  const bullish=directional.filter(x=>x.bias==='bullish').length,neutral=directional.filter(x=>x.bias==='neutral').length,bearish=directional.filter(x=>x.bias==='bearish').length,nonDirectional=out.length-directional.length;
  // Equal family weighting prevents the larger indicator family from dominating the composite.
  const active=summaries.filter(x=>x.assessment!=='Insufficient data');
  const score=active.length?round(mean(active.map(x=>x.score)),1):0;
  const categoryAgreement=active.length?round(Math.max(active.filter(x=>x.score>0).length,active.filter(x=>x.score<0).length)/active.length*100,1):0;
  const assessment=active.length<3?'Insufficient data':score>=25?'Bullish':score<=-25?'Bearish':'Mixed / Neutral';
  return {ticker,timeframe:'1D',asOf:last(b).time,barCount:n,coverage:n>=200?'Full':'Partial',
    overall:{bullish,neutral,bearish,nonDirectional,score,assessment,categoryAgreement},families:summaries,indicators:out,
    methodology:[
      'Daily OHLCV indicators are calculated from the supplied bars; no intraday or weekly signal is implied.',
      'Bullish / neutral / bearish are rule-based descriptions, not forecasts or personalised recommendations.',
      'The overall score equally weights the four indicator families so correlated indicators within one family do not dominate solely by count.',
      'Indicator counts are descriptive votes, not independent evidence: many indicators reuse the same price and volume history.',
      'ATR and Bollinger bandwidth are non-directional and are excluded from bullish/bearish counts.',
      'Oversold / overbought readings are not automatic reversal signals; trend and price confirmation matter.',
      'At least 200 daily bars are needed for full long-term moving-average coverage; shorter histories are marked partial.',
    ]};
}
