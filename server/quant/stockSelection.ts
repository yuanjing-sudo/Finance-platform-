export interface SelectionBar { time: string; open: number; high: number; low: number; close: number; volume: number }
export interface SelectionFundamentals {
  revenueGrowthYoY: number; revenueAccelerationPp: number; epsGrowthYoY: number;
  grossMarginPct: number; operatingMarginPct: number; operatingMarginChangePp: number;
  fcfMarginPct: number; earningsRevision30dPct: number;
  guidance: 'RAISED' | 'MAINTAINED' | 'LOWERED' | 'MIXED';
  dilutionRisk: 'LOW' | 'MODERATE' | 'HIGH';
  evToSales: number | null; forwardPE: number | null; peg: number | null;
}
export interface SelectionCandidate {
  symbol: string; bars: SelectionBar[]; benchmarkBars: SelectionBar[]; sectorBars?: SelectionBar[];
  fundamentals: SelectionFundamentals; avgDollarVolume20d: number;
  catalyst?: { daysAway: number; importance: 'HIGH' | 'MEDIUM' | 'LOW'; evidence: string };
  marketRegimeScore: number; riskReward?: { upsidePct: number; downsidePct: number };
  dataQuality: { pointInTimeFundamentals: boolean; corporateActionAdjustedBars: boolean; source: string; asOf: string };
  priorEarlyMoveScore?: number;
}
export type SelectionMethod = 'MOMENTUM_TREND' | 'MEAN_REVERSION' | 'BREAKOUT';
export interface MethodScore { method: SelectionMethod; score: number; confidence: number; evidence: string[]; disqualifiers: string[] }
export interface StockSelectionResult {
  symbol: string; asOf: string;
  methods: Record<SelectionMethod, MethodScore>;
  setupSpotting: { score: number; rawScore: number; penalties: Array<{name:string; points:number; reason:string}>; components: Array<{name:string; score:number; maximum:number; evidence:string[]}>; confidence: number; evidenceGaps: string[]; researchStatus: 'HIGH_PRIORITY_RESEARCH' | 'WATCH_FOR_CONFIRMATION' | 'INSUFFICIENT_EVIDENCE' };
  earlyMove: { score: number; priorScore: number | null; change: number | null; state: 'BASE_FORMATION' | 'VOLATILITY_CONTRACTION' | 'EARLY_ACCUMULATION' | 'BREAKOUT_ATTEMPT' | 'CONFIRMED_EXPANSION' | 'EXTENDED'; metrics: Record<string,number>; evidence: string[]; invalidationSignals: string[] };
  diagnostics: { momentum20Pct:number; momentum60Pct:number; relativeStrength20Pct:number; relativeStrength60Pct:number; sectorRelativeStrength20Pct:number|null; rsi14:number; atrPct:number; volatilityCompression:number; relativeVolume:number; distanceSma20Pct:number; distanceSma50Pct:number; breakoutProximityPct:number; drawdown60Pct:number; averageDollarVolume20d:number };
  warnings: string[];
}
const mean=(v:number[])=>v.reduce((a,b)=>a+b,0)/Math.max(1,v.length);
const sd=(v:number[])=>v.length<2?0:Math.sqrt(v.reduce((s,x)=>s+(x-mean(v))**2,0)/(v.length-1));
const clamp=(x:number,a=0,b=100)=>Math.max(a,Math.min(b,x));
const pct=(a:number,b:number)=>b>0?(a/b-1)*100:0;
function validateBars(bars:SelectionBar[],label:string,min=61){
  if(bars.length<min||bars.length>5000)throw new Error(label+' must contain '+min+'–5000 bars.');
  for(let i=0;i<bars.length;i++){const b=bars[i];if(!Number.isFinite(Date.parse(b.time))||![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.volume<0||b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close))throw new Error('Invalid '+label+' OHLCV bar.');if(i&&Date.parse(b.time)<=Date.parse(bars[i-1].time))throw new Error(label+' must be strictly chronological.');}
}
function rsi(closes:number[],n=14){let g=0,l=0;for(let i=closes.length-n;i<closes.length;i++){const d=closes[i]-closes[i-1];if(d>0)g+=d;else l-=d;}return l===0?100:100-100/(1+g/l);}
function atrPct(bars:SelectionBar[],n=14){const tr:number[]=[];for(let i=bars.length-n;i<bars.length;i++){const b=bars[i],p=bars[i-1];tr.push(Math.max(b.high-b.low,Math.abs(b.high-p.close),Math.abs(b.low-p.close)));}return mean(tr)/bars[bars.length-1].close*100;}
function returns(closes:number[],n:number){return closes.slice(-n-1).slice(1).map((v,i)=>v/closes.slice(-n-1)[i]-1);}
function scoreMethod(method:SelectionMethod,score:number,confidence:number,evidence:string[],disqualifiers:string[]=[]):MethodScore{return{method,score:Math.round(clamp(score)),confidence:Math.round(clamp(confidence,0,1)*100)/100,evidence,disqualifiers};}

export function analyzeStockSelection(c:SelectionCandidate):StockSelectionResult{
  if(!/^[A-Z0-9.\-]{1,20}$/i.test(c.symbol))throw new Error('Invalid security symbol.');
  validateBars(c.bars,'Security history',61);validateBars(c.benchmarkBars,'Benchmark history',61);
  if(c.sectorBars)validateBars(c.sectorBars,'Sector history',61);
  if(!Number.isFinite(c.avgDollarVolume20d)||c.avgDollarVolume20d<0||!Number.isFinite(c.marketRegimeScore)||c.marketRegimeScore<0||c.marketRegimeScore>100)throw new Error('Invalid liquidity or regime input.');
  const f=c.fundamentals;
  const fundamentalValues=[f.revenueGrowthYoY,f.revenueAccelerationPp,f.epsGrowthYoY,f.grossMarginPct,f.operatingMarginPct,f.operatingMarginChangePp,f.fcfMarginPct,f.earningsRevision30dPct];
  if(!fundamentalValues.every(Number.isFinite)||![f.evToSales,f.forwardPE,f.peg].every(x=>x===null||Number.isFinite(x)&&x>=0))throw new Error('Fundamental observations must be finite and valuation multiples non-negative or null.');
  if(c.riskReward&&(!Number.isFinite(c.riskReward.upsidePct)||!Number.isFinite(c.riskReward.downsidePct)||c.riskReward.upsidePct<=0||c.riskReward.downsidePct<=0))throw new Error('Risk/reward distances must be positive finite percentages.');
  const b=c.bars,cl=b.map(x=>x.close),vol=b.map(x=>x.volume),last=b[b.length-1],bench=c.benchmarkBars.map(x=>x.close);
  const mom20=pct(last.close,cl[cl.length-21]),mom60=pct(last.close,cl[cl.length-61]);
  const rs20=mom20-pct(bench[bench.length-1],bench[bench.length-21]),rs60=mom60-pct(bench[bench.length-1],bench[bench.length-61]);
  const sectorRS=c.sectorBars?mom20-pct(c.sectorBars.at(-1)!.close,c.sectorBars.at(-21)!.close):null;
  const sma=(a:number[],n:number)=>mean(a.slice(-n)),s20=sma(cl,20),s50=sma(cl,50);
  const dist20=pct(last.close,s20),dist50=pct(last.close,s50),rsi14=rsi(cl),atr=atrPct(b);
  const rvBase=mean(vol.slice(-21,-1)),relativeVolume=rvBase>0?last.volume/rvBase:0;
  const volShort=sd(returns(cl,10)),volLong=sd(returns(cl,40)),compression=volLong>0?volShort/volLong:1;
  const priorHigh=Math.max(...b.slice(-21,-1).map(x=>x.high)),proximity=pct(last.close,priorHigh);
  const high60=Math.max(...b.slice(-60).map(x=>x.high)),drawdown=pct(last.close,high60);
  const highLowBase=b.slice(-20).every((x,i,a)=>i===0||x.low>=a[i-1].low*0.985);
  const trendAligned=last.close>s20&&s20>s50;
  const benchmarkConfidence=c.benchmarkBars.length>=120?1:0.8;
  const dataGaps:string[]=[];
  if(!c.dataQuality.pointInTimeFundamentals)dataGaps.push('Fundamentals are not verified point-in-time.');
  if(!c.dataQuality.corporateActionAdjustedBars)dataGaps.push('Price history adjustment status is unverified.');
  if(!c.sectorBars)dataGaps.push('Sector-relative strength unavailable.');
  if(!c.catalyst)dataGaps.push('No dated catalyst evidence supplied.');
  if(c.avgDollarVolume20d<=0)dataGaps.push('Dollar-volume liquidity data unavailable.');
  const methodMomentum=scoreMethod('MOMENTUM_TREND',
    (mom20>0?12:0)+(mom60>0?14:0)+(rs20>0?16:0)+(rs60>0?18:0)+(trendAligned?22:0)+clamp((relativeVolume-0.8)*18,0,10)+(sectorRS!==null&&sectorRS>0?8:0)+(rsi14>=50&&rsi14<=72?8:rsi14>80?-12:0),
    benchmarkConfidence*(c.dataQuality.corporateActionAdjustedBars?1:0.7),
    [`20d momentum ${mom20.toFixed(1)}%; 60d momentum ${mom60.toFixed(1)}%.`,`Relative strength vs benchmark: 20d ${rs20.toFixed(1)}pp; 60d ${rs60.toFixed(1)}pp.`,`Price/SMA20/SMA50 alignment: ${trendAligned?'positive':'not aligned'}.`,`Relative volume: ${relativeVolume.toFixed(2)}x.`],
    trendAligned?[]:['Price is not in a confirmed SMA20>SMA50 uptrend.']);
  const stableReversal=last.close>s20*0.97&&highLowBase;
  const methodReversion=scoreMethod('MEAN_REVERSION',
    clamp((rsi14<35?28:rsi14<42?19:rsi14>75?0:8)+clamp(-dist20*1.4,0,24)+(drawdown<-12?10:0)+(stableReversal?22:0)+(highLowBase?12:0)-(mom20<-18?20:0)-(last.close<s50?12:0)),
    c.dataQuality.corporateActionAdjustedBars?0.72:0.5,
    [`RSI(14): ${rsi14.toFixed(1)}; distance from SMA20: ${dist20.toFixed(1)}%.`,`60d high drawdown: ${drawdown.toFixed(1)}%; higher-low stabilization: ${highLowBase?'present':'not established'}.`,`Stabilization test: ${stableReversal?'passed':'not passed'}.`],
    stableReversal?[]:['No convincing stabilization; oversold readings may reflect a continuing decline.']);
  const nearPivot=proximity>=-3&&proximity<=2;
  const methodBreakout=scoreMethod('BREAKOUT',
    clamp((nearPivot?22:proximity>-8?12:0)+(compression<0.72?20:compression<0.9?12:0)+(relativeVolume>=1.5?18:relativeVolume>=1.15?10:0)+(last.close>priorHigh?20:0)+(trendAligned?12:0)+(highLowBase?8:0)-(dist20>12?18:0)),
    (c.dataQuality.corporateActionAdjustedBars?0.85:0.6)*benchmarkConfidence,
    [`Distance to prior 20-session high: ${proximity.toFixed(1)}%.`,`10d/40d realized-volatility ratio: ${compression.toFixed(2)}.`,`Relative volume: ${relativeVolume.toFixed(2)}x; close above pivot: ${last.close>priorHigh?'yes':'no'}.`],
    dist20>12?['Price is extended above its 20-day average; breakout score is penalized.']:[]);
  const catalystScore=c.catalyst?clamp((c.catalyst.importance==='HIGH'?13:c.catalyst.importance==='MEDIUM'?9:5)+(c.catalyst.daysAway>=0&&c.catalyst.daysAway<=30?7:c.catalyst.daysAway<=60?4:0),0,20):0;
  const technicalScore=clamp((Math.max(methodMomentum.score,methodReversion.score,methodBreakout.score)/100)*20);
  const fundamentalScore=clamp(7+(f.revenueGrowthYoY>25?4:f.revenueGrowthYoY>10?2:0)+(f.revenueAccelerationPp>3?3:f.revenueAccelerationPp>0?1:0)+(f.epsGrowthYoY>15?2:0)+(f.operatingMarginChangePp>1?2:0)+(f.earningsRevision30dPct>3?2:0)+(f.guidance==='RAISED'?3:f.guidance==='LOWERED'?-5:0)+(f.fcfMarginPct>0?1:0),0,20);
  const valuationScore=f.peg!==null?clamp(8+(f.peg<1.5?2:f.peg>3?-3:0)+(f.evToSales!==null&&f.evToSales>25?-3:0),0,10):f.forwardPE!==null?clamp(6+(f.forwardPE<25?2:f.forwardPE>60?-3:0),0,10):f.evToSales!==null?clamp(5+(f.evToSales>30?-3:0),0,10):0;
  const regimeScore=clamp((c.marketRegimeScore/100)*10);
  const rr=c.riskReward?c.riskReward.upsidePct/c.riskReward.downsidePct:null;
  const rrScore=rr===null?0:clamp((rr-1)*2.5,0,5);
  const components=[
    {name:'Catalyst',score:catalystScore,maximum:20,evidence:c.catalyst?[c.catalyst.evidence,`${c.catalyst.importance} catalyst in ${c.catalyst.daysAway} days.`]:['No catalyst evidence supplied.']},
    {name:'Technical structure',score:technicalScore,maximum:20,evidence:[`Momentum/trend ${methodMomentum.score}; mean-reversion ${methodReversion.score}; breakout ${methodBreakout.score}.`,`Volatility compression ratio ${compression.toFixed(2)}.`]},
    {name:'Fundamental improvement',score:fundamentalScore,maximum:20,evidence:[`Revenue growth ${f.revenueGrowthYoY.toFixed(1)}%; acceleration ${f.revenueAccelerationPp.toFixed(1)}pp.`,`Operating-margin change ${f.operatingMarginChangePp.toFixed(1)}pp; EPS revisions ${f.earningsRevision30dPct.toFixed(1)}%.`,`Guidance ${f.guidance}; dilution risk ${f.dilutionRisk}.`]},
    {name:'Momentum / relative strength',score:clamp((Math.max(methodMomentum.score,0)/100)*15),maximum:15,evidence:[`Benchmark-relative 20d/60d strength ${rs20.toFixed(1)}pp / ${rs60.toFixed(1)}pp.`,`Sector-relative strength ${sectorRS===null?'unavailable':sectorRS.toFixed(1)+'pp'}.`]},
    {name:'Valuation',score:valuationScore,maximum:10,evidence:[`PEG ${f.peg??'n/a'}; forward P/E ${f.forwardPE??'n/a'}; EV/Sales ${f.evToSales??'n/a'}.`]},
    {name:'Market / sector regime',score:regimeScore,maximum:10,evidence:[`Market regime score ${c.marketRegimeScore}/100.`,`Sector-relative strength ${sectorRS===null?'unavailable':sectorRS.toFixed(1)+'pp'}.`]},
    {name:'Risk / reward',score:rrScore,maximum:5,evidence:[rr===null?'Risk/reward distances not supplied.':`Illustrative upside/downside ratio ${rr.toFixed(2)}x.`]},
  ];
  const penalties:Array<{name:string;points:number;reason:string}>=[];
  if(dist20>15)penalties.push({name:'Parabolic extension',points:12,reason:`Price is ${dist20.toFixed(1)}% above SMA20.`});
  else if(dist20>9)penalties.push({name:'Extended price',points:6,reason:`Price is ${dist20.toFixed(1)}% above SMA20.`});
  const fiveDay=pct(last.close,cl[cl.length-6]);if(fiveDay>20)penalties.push({name:'Vertical five-session move',points:12,reason:`Five-session gain is ${fiveDay.toFixed(1)}%.`});
  if(c.avgDollarVolume20d<2_000_000)penalties.push({name:'Thin liquidity',points:12,reason:'20-day average dollar volume is below $2m.'});
  else if(c.avgDollarVolume20d<10_000_000)penalties.push({name:'Limited liquidity',points:5,reason:'20-day average dollar volume is below $10m.'});
  if(f.dilutionRisk==='HIGH')penalties.push({name:'High dilution risk',points:12,reason:'Fundamental data flags high dilution risk.'});
  else if(f.dilutionRisk==='MODERATE')penalties.push({name:'Moderate dilution risk',points:5,reason:'Fundamental data flags moderate dilution risk.'});
  if(f.guidance==='LOWERED')penalties.push({name:'Deteriorating guidance',points:10,reason:'Management guidance was lowered.'});
  if(mom60<-25&&last.close<s50)penalties.push({name:'Potentially broken structure',points:12,reason:'Severe 60-session decline with price below SMA50.'});
  if(!c.dataQuality.pointInTimeFundamentals)penalties.push({name:'Non-point-in-time fundamentals',points:8,reason:'Fundamentals are not verified point-in-time.'});
  if(!c.dataQuality.corporateActionAdjustedBars)penalties.push({name:'Unverified adjusted history',points:8,reason:'Corporate-action adjustment status is unverified.'});
  const raw=components.reduce((s,x)=>s+x.score,0),penaltyTotal=penalties.reduce((s,x)=>s+x.points,0),setupScore=Math.round(clamp(raw-penaltyTotal));
  const qualityFactor=(c.dataQuality.pointInTimeFundamentals?0.35:0.15)+(c.dataQuality.corporateActionAdjustedBars?0.3:0.15)+(c.sectorBars?0.15:0)+(c.catalyst?0.1:0)+(c.avgDollarVolume20d>0?0.1:0);
  const confidence=Math.round(clamp(qualityFactor*100,0,100));
  const researchStatus=confidence<50?'INSUFFICIENT_EVIDENCE':setupScore>=75?'HIGH_PRIORITY_RESEARCH':setupScore>=55?'WATCH_FOR_CONFIRMATION':'INSUFFICIENT_EVIDENCE';
  const moveScore=clamp((relativeVolume>=1.5?20:relativeVolume>=1.15?12:0)+(compression<0.72?18:compression<0.9?10:0)+(nearPivot?15:0)+(mom20>0&&rs20>0?12:0)+(highLowBase?10:0)+(dist20>10?-18:0)+(last.close>priorHigh?18:0)+(sectorRS!==null&&sectorRS>0?7:0));
  const moveState=dist20>15?'EXTENDED':last.close>priorHigh&&relativeVolume>=1.5?'CONFIRMED_EXPANSION':last.close>priorHigh?'BREAKOUT_ATTEMPT':relativeVolume>=1.2&&highLowBase?'EARLY_ACCUMULATION':compression<0.72?'VOLATILITY_CONTRACTION':'BASE_FORMATION';
  const prior=c.priorEarlyMoveScore??null;
  const warnings=[
    'All three method scores are separate heuristic research diagnostics, not calibrated probabilities or expected returns.',
    'A high score is a screening priority, not a buy instruction or assurance of future performance.',
    'Historical bars must be point-in-time, split/dividend adjusted and free of survivorship/look-ahead bias.',
    'Fundamental and catalyst values are caller-supplied; the engine does not independently verify source provenance.',
    'Valuation scoring is intentionally coarse and must be compared within economically similar industries.',
  ];
  return {symbol:c.symbol.toUpperCase(),asOf:c.dataQuality.asOf,methods:{MOMENTUM_TREND:methodMomentum,MEAN_REVERSION:methodReversion,BREAKOUT:methodBreakout},
    setupSpotting:{score:setupScore,rawScore:Math.round(raw),penalties,components,confidence,evidenceGaps:dataGaps,researchStatus},
    earlyMove:{score:Math.round(moveScore),priorScore:prior,change:prior===null?null:Math.round((moveScore-prior)*10)/10,state:moveState,
      metrics:{relativeVolume,volatilityCompression:compression,distFromSma20Pct:dist20,distFromSma50Pct:dist50,relativeStrength20Pct:rs20,sectorRelativeStrength20Pct:sectorRS??0,breakoutProximityPct:proximity,atrPct:atr},
      evidence:[`Relative volume ${relativeVolume.toFixed(2)}x.`,`Volatility compression ratio ${compression.toFixed(2)}.`,`Breakout distance ${proximity.toFixed(1)}%; benchmark RS ${rs20.toFixed(1)}pp.`],
      invalidationSignals:[...(dist20>15?['Price is materially extended from its short-term mean.']:[]),...(relativeVolume<0.7?['Participation has weakened materially.']:[]),...(mom20<0&&last.close<s50?['Price and short-term momentum remain below trend support.']:[])]},
    diagnostics:{momentum20Pct:mom20,momentum60Pct:mom60,relativeStrength20Pct:rs20,relativeStrength60Pct:rs60,sectorRelativeStrength20Pct:sectorRS,rsi14,atrPct:atr,volatilityCompression:compression,relativeVolume,distanceSma20Pct:dist20,distanceSma50Pct:dist50,breakoutProximityPct:proximity,drawdown60Pct:drawdown,averageDollarVolume20d:c.avgDollarVolume20d},warnings};
}

export function rankStockSelectionUniverse(items:StockSelectionResult[]){
  if(items.length<5||items.length>1000||new Set(items.map(x=>x.symbol)).size!==items.length)throw new Error('Provide 5–1000 unique analyzed securities.');
  const methods:SelectionMethod[]=['MOMENTUM_TREND','MEAN_REVERSION','BREAKOUT'];
  for(const item of items){
    if(!item.symbol||!Number.isFinite(item.setupSpotting?.score)||!Number.isFinite(item.earlyMove?.score)||
      item.setupSpotting.score<0||item.setupSpotting.score>100||item.earlyMove.score<0||item.earlyMove.score>100||
      methods.some(method=>!Number.isFinite(item.methods?.[method]?.score)||item.methods[method].score<0||item.methods[method].score>100)){
      throw new Error('Each ranked item must contain finite 0–100 setup, early-move and three method scores.');
    }
  }
  const rank=(key:(x:StockSelectionResult)=>number)=>items.map(x=>({symbol:x.symbol,score:key(x)})).sort((a,b)=>b.score-a.score).map((x,i)=>({...x,rank:i+1,percentile:Math.round((items.length-1-i)/(items.length-1)*1000)/10}));
  return {bySetupScore:rank(x=>x.setupSpotting.score),byEarlyMove:rank(x=>x.earlyMove.score),
    byMethod:Object.fromEntries(methods.map(m=>[m,rank(x=>x.methods[m].score)])) as Record<SelectionMethod,Array<{symbol:string;score:number;rank:number;percentile:number}>>,
    methodology:'Independent rankings are preserved for each method; no single blended score hides disagreement.'};
}
