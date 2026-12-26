export interface ScanBar { time: string; open: number; high: number; low: number; close: number; volume: number }
export interface LiveScanInput {
  symbol: string; company: string; sector: string;
  bars: ScanBar[]; benchmarkBars: ScanBar[]; sectorBars?: ScanBar[];
  source: string; fetchedAt: string; identity: 'SEC_CIK'|'PROVISIONAL_TICKER';
}
export type LiveSetupState = 'BASE_FORMATION'|'VOLATILITY_CONTRACTION'|'EARLY_ACCUMULATION'|'BREAKOUT_ATTEMPT'|'CONFIRMED_EXPANSION'|'EXTENDED';
export interface LiveSetup {
  symbol:string; company:string; sector:string; price:number; change1dPct:number;
  score:number; confidence:number; status:'HIGH_PRIORITY_RESEARCH'|'WATCH_FOR_CONFIRMATION'|'NOT_QUALIFIED';
  state:LiveSetupState; scoreDelta:number|null; asOf:string; fetchedAt:string; source:string;
  metrics:{momentum20Pct:number;momentum60Pct:number;relativeStrength20Pct:number;relativeStrength60Pct:number;sectorRelativeStrength20Pct:number|null;relativeVolume:number;averageDollarVolume20d:number;atrPct:number;volatilityCompression:number;distanceSma20Pct:number;distanceSma50Pct:number;breakoutProximityPct:number;drawdownFromHigh20Pct:number};
  setup:{type:'BREAKOUT'|'PULLBACK'|'BASE';triggerPrice:number;entryZoneLow:number;entryZoneHigh:number;invalidationReference:number;illustrativeTarget2R:number;illustrativeTarget3R:number;conditions:string[]};
  fundamentals?:{status:'VERIFIED_SEC'|'NOT_AVAILABLE';fiscalPeriod?:string;reportDate?:string;filingDate?:string;availableAt?:string;revenueGrowthYoYPct:number|null;epsGrowthYoYPct:number|null;grossMarginPct:number|null;operatingMarginPct:number|null;freeCashFlowMarginPct:number|null;source:'SEC CompanyFacts'|'Unavailable';sourceRecordId?:string;reason?:string};
  evidence:string[];risks:string[];dataQuality:{status:'LIVE'|'STALE'|'PROVISIONAL_IDENTITY';identity:string;bars:number;asOf:string;fetchedAt:string;fundamentals:'NOT_INCLUDED';catalysts:'NOT_INCLUDED'};
  modelSignal?:{
    status:'VALIDATED_CONSENSUS'|'LIMITED_VALIDATION'|'NO_MODEL_PASSES_VALIDATION'|'INSUFFICIENT_HISTORY'|'RUNTIME_UNAVAILABLE'|'MODEL_FITTING';
    targetDefinitionVersion:string;probabilityOutperformSPY20dPct:number|null;researchRankScore:number|null;
    modelAgreement:'AGREE_OUTPERFORM'|'AGREE_UNDERPERFORM'|'MIXED'|'UNAVAILABLE';
    probabilityDispersionPp:number|null;validatedModels:number;
    models:Record<'random_forest'|'xgboost'|'catboost',{
      calibratedProbabilityPct:number|null;validationPassed:boolean;rocAuc:number|null;rocAucLower95:number|null;
      brierScore:number|null;baselineBrierScore:number|null;brierUpper95:number|null;calibrationError:number|null;validationReason:string;
      foldRocAucMean:number|null;foldRocAucStdDev:number|null;foldBrierMean:number|null;foldBrierStdDev:number|null;
    }>;
    validationRunId?:string;
  };
}
const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/Math.max(1,x.length);
const sd=(x:number[])=>x.length<2?0:Math.sqrt(x.reduce((s,v)=>s+(v-mean(x))**2,0)/(x.length-1));
const pct=(a:number,b:number)=>b>0?(a/b-1)*100:0;
const clamp=(x:number,a=0,b=100)=>Math.max(a,Math.min(b,x));
function validate(bars:ScanBar[],name:string){
  if(bars.length<61||bars.length>5000)throw new Error(name+' must contain 61–5000 bars.');
  for(let i=0;i<bars.length;i++){
    const b=bars[i];
    if(!Number.isFinite(Date.parse(b.time))||![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.volume<0||b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close))throw new Error('Invalid '+name+' OHLCV bar.');
    if(i&&Date.parse(b.time)<=Date.parse(bars[i-1].time))throw new Error(name+' must be strictly chronological.');
  }
}
function sma(x:number[],n:number){return mean(x.slice(-n));}
export function isUsRegularSessionOpen(barDate:string,now=new Date()):boolean{
  const parts= new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  const today=p.year+'-'+p.month+'-'+p.day;
  const minutes=Number(p.hour)*60+Number(p.minute);
  return barDate===today&&!['Sat','Sun'].includes(p.weekday)&&minutes>=570&&minutes<960;
}
function atr(bars:ScanBar[],n=14){
  const tr:number[]=[];
  for(let i=bars.length-n;i<bars.length;i++){const b=bars[i],p=bars[i-1];tr.push(Math.max(b.high-b.low,Math.abs(b.high-p.close),Math.abs(b.low-p.close)));}
  return mean(tr);
}
export function scoreLiveSetup(c:LiveScanInput):LiveSetup {
  if(!/^[A-Z0-9.\-]{1,20}$/.test(c.symbol)||!c.company.trim()||!c.sector.trim())throw new Error('Invalid security metadata.');
  validate(c.bars,'Security history');validate(c.benchmarkBars,'Benchmark history');if(c.sectorBars)validate(c.sectorBars,'Sector history');
  if(c.bars.at(-1)!.time!==c.benchmarkBars.at(-1)!.time)throw new Error('Security and benchmark bars must share the same latest session.');
  if(c.sectorBars&&c.sectorBars.at(-1)!.time!==c.bars.at(-1)!.time)throw new Error('Sector and security bars must share the same latest session.');
  const b=c.bars,cl=b.map(x=>x.close),vol=b.map(x=>x.volume),last=b.at(-1)!,prior=b.at(-2)!,bench=c.benchmarkBars.map(x=>x.close);
  const s20=sma(cl,20),s50=sma(cl,50),sma20Prior=sma(cl.slice(0,-5),20),a=atr(b);
  const ret20=pct(last.close,cl.at(-21)!),ret60=pct(last.close,cl.at(-61)!);
  const bench20=pct(bench.at(-1)!,bench.at(-21)!),bench60=pct(bench.at(-1)!,bench.at(-61)!);
  const rs20=ret20-bench20,rs60=ret60-bench60;
  const sectorRS=c.sectorBars?pct(last.close,b.at(-21)!.close)-pct(c.sectorBars.at(-1)!.close,c.sectorBars.at(-21)!.close):null;
  const partialSession=isUsRegularSessionOpen(last.time);
  const volumeReferenceBar=partialSession?prior:last;
  const volumeReferencePrevious=partialSession?b.at(-3)!:prior;
  const volumeBaseline=partialSession?vol.slice(-22,-2):vol.slice(-21,-1);
  const avgVol=mean(volumeBaseline),relativeVolume=avgVol>0?volumeReferenceBar.volume/avgVol:0;
  const dollarVolumeBars=partialSession?b.slice(-21,-1):b.slice(-20);
  const dollarVol=mean(dollarVolumeBars.map(x=>x.close*x.volume));
  const volumeUpSession=volumeReferenceBar.close>volumeReferencePrevious.close;
  const returns20=cl.slice(-21).slice(1).map((v,i)=>v/cl.slice(-21)[i]-1);
  const returns60=cl.slice(-61).slice(1).map((v,i)=>v/cl.slice(-61)[i]-1);
  const compression=sd(returns60)>0?sd(returns20)/sd(returns60):1;
  const dist20=pct(last.close,s20),dist50=pct(last.close,s50);
  const priorHigh=Math.max(...b.slice(-21,-1).map(x=>x.high));
  const priorLow=Math.min(...b.slice(-21,-1).map(x=>x.low));
  const breakoutProximity=pct(last.close,priorHigh);
  const drawdown20=pct(last.close,priorHigh);
  const fiveDay=pct(last.close,cl.at(-6)!);
  const trendScore=(last.close>s20?9:0)+(s20>s50?9:0)+(s50>sma20Prior?7:0);
  const rsScore=clamp(10+rs20*0.7,0,12)+clamp(8+rs60*0.35,0,8);
  const structureScore=clamp(10+Math.max(-8,breakoutProximity)*1.2,0,14)+(compression<0.72?6:compression<0.9?3:0);
  const volumeScore=clamp((relativeVolume-0.7)*10,0,10)+(volumeUpSession&&relativeVolume>1.2?5:0);
  const liquidityScore=dollarVol>=50_000_000?10:dollarVol>=20_000_000?8:dollarVol>=10_000_000?6:dollarVol>=2_000_000?3:0;
  const volatilityScore=(a/last.close*100<5?5:a/last.close*100<8?3:0)+(dist20<8?5:dist20<12?2:0);
  let score=Math.round(clamp(trendScore+rsScore+structureScore+volumeScore+liquidityScore+volatilityScore));
  const risks:string[]=[];
  if(dist20>12){score-=12;risks.push('Price is materially extended above its 20-session average.');}
  else if(dist20>8){score-=6;risks.push('Price is extended; avoid treating a breakout trigger as a chase signal.');}
  if(fiveDay>18){score-=12;risks.push('Five-session move is unusually vertical.');}
  if(dollarVol<2_000_000){score-=12;risks.push('20-session average dollar volume is below $2m.');}
  if(ret60<-25){score-=10;risks.push('Severe 60-session deterioration; trend may be broken.');}
  if(relativeVolume<0.65)risks.push('Volume participation is weak.');
  if(c.identity==='PROVISIONAL_TICKER')risks.push('Permanent security identity is provisional; ticker-change history is not fully reconciled.');
  score=Math.round(clamp(score));
  const atrPct=a/last.close*100;
  let state:LiveSetupState='BASE_FORMATION';
  if(dist20>12||fiveDay>18)state='EXTENDED';
  else if(!partialSession&&last.close>priorHigh+0.15*a&&relativeVolume>=1.35)state='CONFIRMED_EXPANSION';
  else if(last.close>priorHigh||(breakoutProximity>=-2.5&&relativeVolume>=1.0))state='BREAKOUT_ATTEMPT';
  else if(compression<0.72&&last.close>s20)state='VOLATILITY_CONTRACTION';
  else if(last.close>s20&&s20>s50&&dist20<5)state='EARLY_ACCUMULATION';
  const setupType:LiveSetup['setup']['type']=state==='BREAKOUT_ATTEMPT'||state==='CONFIRMED_EXPANSION'?'BREAKOUT':state==='EARLY_ACCUMULATION'?'PULLBACK':'BASE';
  const trigger=setupType==='BREAKOUT'?priorHigh+0.15*a:setupType==='PULLBACK'?s20:Math.max(priorHigh, s20+0.25*a);
  const invalidation=Math.max(trigger*0.01,Math.min(priorLow-0.25*a,trigger-1.5*a));
  const risk=Math.max(trigger-invalidation,0.5*a);
  const ageDays=(Date.now()-Date.parse(last.time+'T23:59:59Z'))/86_400_000;
  const fresh=ageDays<=5&&ageDays>=-1;
  const status:LiveSetup['status']=!fresh?'NOT_QUALIFIED':score>=75&&state!=='EXTENDED'?'HIGH_PRIORITY_RESEARCH':score>=58?'WATCH_FOR_CONFIRMATION':'NOT_QUALIFIED';
  const evidence=[
    'Live price history from '+c.source+'; latest session '+last.time+'.',
    'Trend structure: '+(last.close>s20&&s20>s50?'price > SMA20 > SMA50':last.close>s20?'above SMA20':'trend not fully aligned')+'.',
    '20/60-session relative strength versus benchmark: '+rs20.toFixed(1)+'pp / '+rs60.toFixed(1)+'pp.',
    'Last completed-session relative volume '+relativeVolume.toFixed(2)+'x; volatility compression ratio '+compression.toFixed(2)+'.',
    'Average 20-session dollar volume: $'+(dollarVol/1e6).toFixed(1)+'m.',
  ];
  if(sectorRS!==null)evidence.push('Sector-relative 20-session strength: '+sectorRS.toFixed(1)+'pp.');
  if(!fresh)risks.push('Latest market bar is stale; candidate is excluded from qualified research status.');
  return {
    symbol:c.symbol,company:c.company,sector:c.sector,price:last.close,change1dPct:pct(last.close,prior.close),
    score,confidence:Math.round(clamp((b.length>=180?70:55)+(c.identity==='SEC_CIK'?15:0)+(fresh?15:0),0,100)),
    status,state,scoreDelta:null,asOf:last.time,fetchedAt:c.fetchedAt,source:c.source,
    metrics:{momentum20Pct:ret20,momentum60Pct:ret60,relativeStrength20Pct:rs20,relativeStrength60Pct:rs60,sectorRelativeStrength20Pct:sectorRS,relativeVolume,averageDollarVolume20d:dollarVol,atrPct,volatilityCompression:compression,distanceSma20Pct:dist20,distanceSma50Pct:dist50,breakoutProximityPct:breakoutProximity,drawdownFromHigh20Pct:drawdown20},
    setup:{type:setupType,triggerPrice:Number(trigger.toFixed(2)),entryZoneLow:Number((setupType==='PULLBACK'?Math.min(s20,s50):trigger-0.25*a).toFixed(2)),entryZoneHigh:Number((setupType==='PULLBACK'?Math.max(s20,s50):trigger+0.25*a).toFixed(2)),invalidationReference:Number(invalidation.toFixed(2)),illustrativeTarget2R:Number((trigger+2*risk).toFixed(2)),illustrativeTarget3R:Number((trigger+3*risk).toFixed(2)),conditions:setupType==='BREAKOUT'?['Daily close above the trigger level.','Volume expands above its 20-session average.','Benchmark and sector conditions remain supportive.']:setupType==='PULLBACK'?['Price holds the moving-average support zone.','A higher low forms and price reclaims short-term trend.']:['Volatility contracts while price holds its base.','Wait for a defined pivot and improving volume.']},
    evidence,risks,dataQuality:{status:fresh?'LIVE':'STALE',identity:c.identity,bars:b.length,asOf:last.time,fetchedAt:c.fetchedAt,fundamentals:'NOT_INCLUDED',catalysts:'NOT_INCLUDED'},
  };
}
