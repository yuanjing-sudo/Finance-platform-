import type { OHLCVBar } from '../../src/types/terminal.ts';
import type { ModelTrainingRow, ModelForecastInput, ModelTargetHistoryObservation } from './arenaModelAdapters.ts';

export interface ArenaSeriesInput { symbol:string; sector:string; bars:OHLCVBar[] }
export interface ArenaPanel {
  asOf:string;
  trainingRows:ModelTrainingRow[];
  currentInputs:ModelForecastInput[];
  targetHistoryByInstrument:Map<string,ModelTargetHistoryObservation[]>;
  trainingCohorts:number;
  availableInstruments:number;
  warnings:string[];
}
interface RawObservation { asOf:string; labelAvailableAt:string; instrument:string; category:string; features:Record<string,number>; targetExcessReturnPct:number }
const DAY=86_400_000;
const mean=(v:number[])=>v.length?v.reduce((s,x)=>s+x,0)/v.length:0;
const sd=(v:number[])=>{if(v.length<2)return 0;const m=mean(v);return Math.sqrt(v.reduce((s,x)=>s+(x-m)**2,0)/(v.length-1));};
const median=(v:number[])=>{const a=[...v].sort((x,y)=>x-y);if(!a.length)return 0;const m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;};
const iso=(date:string)=>date+'T23:59:59.000Z';
function cleanBars(bars:OHLCVBar[],cutoffDate:string,label:string):OHLCVBar[]{
  if(!Array.isArray(bars))throw new Error(label+' bars must be an array.');
  const seen=new Map<string,OHLCVBar>();
  for(const b of bars){
    if(!b||typeof b.time!=='string'||!/^\\d{4}-\\d{2}-\\d{2}$/.test(b.time)||
      !Number.isFinite(Date.parse(b.time+'T00:00:00.000Z'))||
      new Date(Date.parse(b.time+'T00:00:00.000Z')).toISOString().slice(0,10)!==b.time)
      throw new Error(label+' contains an invalid daily bar date.');
    if(b.time>=cutoffDate)continue;
    if(seen.has(b.time))throw new Error(label+' contains duplicate daily bars for '+b.time+'.');
    if(![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||
      b.open<=0||b.high<=0||b.low<=0||b.close<=0||b.volume<0||
      b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close))
      throw new Error(label+' contains an invalid OHLCV bar for '+b.time+'.');
    if(b.vwap!==undefined&&(!Number.isFinite(b.vwap)||b.vwap<=0))
      throw new Error(label+' contains an invalid VWAP for '+b.time+'.');
    seen.set(b.time,b);
  }
  return [...seen.values()].sort((a,b)=>a.time.localeCompare(b.time));
}
function lowerBound(values:number[],target:number):number{let lo=0,hi=values.length;while(lo<hi){const mid=(lo+hi)>>>1;if(values[mid]<target)lo=mid+1;else hi=mid;}return lo;}
function featuresAt(bars:OHLCVBar[],benchmarkBars:Map<string,OHLCVBar>,i:number):Record<string,number>|null{
  if(i<120)return null;
  const close=bars.map(b=>b.close),volumes=bars.map(b=>Math.max(0,b.volume||0));
  const returns=close.map((v,j)=>j?((v/close[j-1])-1)*100:0);
  const benchClose=bars.map(b=>benchmarkBars.get(b.time)?.close??NaN);
  if(benchClose.slice(Math.max(0,i-60),i+1).some(v=>!Number.isFinite(v)||v<=0))return null;
  const benchReturns=benchClose.map((v,j)=>j&&Number.isFinite(v)&&Number.isFinite(benchClose[j-1])?((v/benchClose[j-1])-1)*100:0);
  const r20=returns.slice(i-19,i+1),r60=returns.slice(i-59,i+1),vol=sd(r20)*Math.sqrt(252);
  const bret=benchReturns.slice(i-59,i+1),aret=r60;
  const am=mean(aret),bm=mean(bret),cov=mean(aret.map((v,j)=>(v-am)*(bret[j]-bm))),bvar=mean(bret.map(v=>(v-bm)**2));
  const priceWindow=close.slice(i-19,i+1),priceMean=mean(priceWindow),priceSd=sd(priceWindow);
  const prior20=close.slice(i-20,i),prior55=close.slice(i-55,i);
  const gain=returns.slice(i-13,i+1).filter(v=>v>0).reduce((s,v)=>s+v,0)/14;
  const loss=returns.slice(i-13,i+1).filter(v=>v<0).reduce((s,v)=>s-v,0)/14;
  const rsi=loss===0?100:100-100/(1+gain/loss);
  const logVol=volumes.slice(i-19,i+1).map(v=>Math.log1p(v)),lv=logVol.at(-1)!;
  const volSd=sd(logVol);
  return {
    momentum_20d:(close[i]/close[i-20]-1)*100,
    momentum_60d:(close[i]/close[i-60]-1)*100,
    momentum_120d:(close[i]/close[i-120]-1)*100,
    return_1d:returns[i],return_5d:(close[i]/close[i-5]-1)*100,return_20d:(close[i]/close[i-20]-1)*100,
    volatility_20d:Math.max(.05,vol),realized_volatility_20d:Math.max(.05,vol),
    rsi_14:rsi,zscore_20d:priceSd>1e-9?(close[i]-priceMean)/priceSd:0,
    volume_zscore:volSd>1e-9?(lv-mean(logVol))/volSd:0,
    breakout_20d:prior20.length?((close[i]/Math.max(...prior20))-1)*100:0,
    breakout_55d:prior55.length?((close[i]/Math.max(...prior55))-1)*100:0,
    low_volatility:1/Math.max(.25,vol),
    beta:bvar>1e-9?cov/bvar:1,
    return_lag_1:returns[i],return_lag_2:returns[i-1],return_lag_3:returns[i-2],return_lag_5:returns[i-4],
  };
}
function addPeerFeatures(rows:RawObservation[]):void{
  const cohorts=new Map<string,RawObservation[]>();
  for(const row of rows){const a=cohorts.get(row.asOf)??[];a.push(row);cohorts.set(row.asOf,a);}
  for(const cohort of cohorts.values()){
    const bySector=new Map<string,RawObservation[]>();
    for(const row of cohort){const a=bySector.get(row.category)??[];a.push(row);bySector.set(row.category,a);}
    const allMomentum=cohort.map(r=>r.features.momentum_20d);
    const fallbackSd=Math.max(.25,sd(allMomentum));
    for(const [sector,group] of bySector){
      const values=group.map(r=>r.features.momentum_20d),center=median(values),scale=Math.max(.25,sd(values),fallbackSd*.35);
      for(const row of group){const residual=(row.features.momentum_20d-center)/scale;row.features.sector_strength=center;row.features.peer_residual_z=residual;row.features.spread_zscore=residual;}
    }
  }
}

/**
 * Build an honest, price-only point-in-time panel. It deliberately does not synthesize
 * accounting fundamentals. The current liquid universe is used as the historical cohort,
 * so this is not a survivorship-free institutional backtest.
 */
export function buildArenaPanel(input:{
  securities:ArenaSeriesInput[];benchmarkBars:OHLCVBar[];horizonDays:number;now?:Date;maxCohorts?:number;
}):ArenaPanel{
  if(!Number.isInteger(input.horizonDays)||input.horizonDays<1||input.horizonDays>365)
    throw new Error('horizonDays must be an integer between 1 and 365.');
  const maxCohorts=input.maxCohorts??24;
  if(!Number.isInteger(maxCohorts)||maxCohorts<5||maxCohorts>100)
    throw new Error('maxCohorts must be an integer between 5 and 100.');
  if(!Array.isArray(input.securities)||input.securities.length<8||input.securities.length>2000)
    throw new Error('Supply between 8 and 2,000 securities.');
  const symbols=input.securities.map(s=>typeof s.symbol==='string'?s.symbol.trim().toUpperCase():'');
  if(symbols.some(s=>!s)||new Set(symbols).size!==symbols.length)
    throw new Error('Security symbols must be non-empty and unique.');
  if(input.securities.some(s=>typeof s.sector!=='string'||!s.sector.trim()))
    throw new Error('Every security must have a non-empty sector.');
  const now=input.now??new Date();
  if(!Number.isFinite(now.getTime()))throw new Error('now must be a valid date.');
  const today=now.toISOString().slice(0,10);
  const benchmark=cleanBars(input.benchmarkBars,today,'Benchmark'),benchmarkMap=new Map(benchmark.map(b=>[b.time,b]));
  if(benchmark.length<180)throw new Error('Alpha Arena needs at least 180 completed benchmark sessions.');
  const raw:RawObservation[]=[],byInstrument=new Map<string,ModelTargetHistoryObservation[]>(),currentByInstrument=new Map<string,{date:string;features:Record<string,number>;category:string}>();
  const prepared=input.securities.map(s=>({symbol:s.symbol.trim().toUpperCase(),sector:s.sector.trim(),bars:cleanBars(s.bars,today,s.symbol.trim().toUpperCase())})).filter(s=>s.bars.length>=180);
  for(const security of prepared){
    const bars=security.bars.filter(b=>benchmarkMap.has(b.time));
    if(bars.length<180)continue;
    const bm=benchmarkMap,dates=bars.map(b=>b.time),dateMs=dates.map(d=>Date.parse(iso(d))),obs:RawObservation[]=[],hist:ModelTargetHistoryObservation[]=[];
    for(let i=120;i<bars.length;i++){
      const features=featuresAt(bars,bm,i);if(!features)continue;
      const targetIndex=lowerBound(dateMs,dateMs[i]+input.horizonDays*DAY);
      if(targetIndex<bars.length){
        const target=(bars[targetIndex].close/bars[i].close-1)*100-(bm.get(bars[targetIndex].time)!.close/bm.get(bars[i].time)!.close-1)*100;
        if(Number.isFinite(target)){
          const row:RawObservation={asOf:iso(dates[i]),labelAvailableAt:iso(dates[targetIndex]),instrument:security.symbol,category:security.sector,features,targetExcessReturnPct:target};
          obs.push(row);hist.push({asOf:row.asOf,labelAvailableAt:row.labelAvailableAt,targetExcessReturnPct:target});
        }
      }
      if(i===bars.length-1)currentByInstrument.set(security.symbol,{date:dates[i],features,category:security.sector});
    }
    raw.push(...obs);byInstrument.set(security.symbol,hist);
  }
  if(raw.length<500||currentByInstrument.size<8)throw new Error('Insufficient synchronized price history to execute the specialist panel safely.');
  addPeerFeatures(raw);
  const currentRaw:RawObservation[]=[];
  for(const [symbol,current] of currentByInstrument){
    currentRaw.push({asOf:iso(current.date),labelAvailableAt:iso(current.date),instrument:symbol,category:current.category,features:{...current.features},targetExcessReturnPct:0});
  }
  addPeerFeatures(currentRaw);
  const dateCounts=new Map<string,number>();for(const row of currentRaw)dateCounts.set(row.asOf,(dateCounts.get(row.asOf)??0)+1);
  const currentDate=[...dateCounts.entries()].filter(([,n])=>n>=8).map(([d])=>d).sort().at(-1);
  if(!currentDate)throw new Error('No sufficiently broad synchronized latest trading session exists.');
  const currentCohort=currentRaw.filter(r=>r.asOf===currentDate);
  const currentSymbols=new Set(currentCohort.map(r=>r.instrument));
  const matured=raw.filter(r=>r.asOf<currentDate&&r.labelAvailableAt<currentDate&&currentSymbols.has(r.instrument));
  const cohorts=new Map<string,RawObservation[]>();for(const row of matured){const a=cohorts.get(row.asOf)??[];a.push(row);cohorts.set(row.asOf,a);}
  const validDates=[...cohorts.entries()].filter(([,rows])=>rows.length>=5).map(([date])=>date).sort();
  const max=maxCohorts;
  // Retain the most recent cohorts with at least one full label horizon between them.
  // This keeps the training panel from presenting overlapping forward labels as
  // independent cross-sectional training dates.
  const selectedDatesReverse:string[]=[];
  for(let i=validDates.length-1;i>=0&&selectedDatesReverse.length<max;i--){
    const candidate=validDates[i],last=selectedDatesReverse.at(-1);
    if(!last||Date.parse(last)-Date.parse(candidate)>=input.horizonDays*DAY)selectedDatesReverse.push(candidate);
  }
  const selectedDates=selectedDatesReverse.reverse();
  const selectedSet=new Set(selectedDates);
  const trainingRows=matured.filter(r=>selectedSet.has(r.asOf)).map(({asOf,labelAvailableAt,instrument,category,features,targetExcessReturnPct})=>({asOf,labelAvailableAt,instrument,category,features,targetExcessReturnPct}));
  if(trainingRows.length<100||selectedDates.length<5)throw new Error('Point-in-time training panel is too small or lacks independent cross-sectional cohorts.');
  const currentInputs=currentCohort.map(row=>({
    asOf:currentDate!,instrument:row.instrument,category:row.category,features:row.features,
    peerFeatures:currentCohort.filter(peer=>peer.instrument!==row.instrument).map(peer=>({asOf:currentDate!,instrument:peer.instrument,features:peer.features})),
  }));
  const targetHistoryByInstrument=new Map<string,ModelTargetHistoryObservation[]>();
  for(const symbol of currentSymbols){
    const history=(byInstrument.get(symbol)??[]).filter(r=>r.asOf<currentDate!&&r.labelAvailableAt<currentDate!).sort((a,b)=>a.asOf.localeCompare(b.asOf));
    targetHistoryByInstrument.set(symbol,history);
  }
  return {asOf:currentDate!,trainingRows,currentInputs,targetHistoryByInstrument,trainingCohorts:selectedDates.length,availableInstruments:currentInputs.length,warnings:['Historical training cohort is drawn from the current liquid research universe; survivorship and universe-selection bias remain.','Yahoo Finance daily bars are a research data source, not a licensed point-in-time institutional feed.','Fundamental quality model is intentionally skipped until point-in-time accounting snapshots are available.']};
}
