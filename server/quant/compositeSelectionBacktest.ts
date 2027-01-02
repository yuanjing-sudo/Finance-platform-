import { analyzeStockSelection, type SelectionBar, type SelectionFundamentals } from './stockSelection.ts';
import { estimateFixedFrictionBps } from './executionCostModel.ts';

export interface PITFundamentalRecord {
  permanentId: string; availableAt: string; publishedAt: string; ingestedAt: string; fiscalPeriod: string; revision: number;
  revenueGrowthYoY: number; revenueAccelerationPp: number; epsGrowthYoY: number;
  grossMarginPct: number; operatingMarginPct: number; operatingMarginChangePp: number; fcfMarginPct: number;
  dilutionRisk: 'LOW'|'MODERATE'|'HIGH'; sourceVendor: string; sourceRecordId: string;
}
export interface PITValuationRecord {
  permanentId: string; availableAt: string; publishedAt: string; ingestedAt: string;
  evToSales: number|null; forwardPE: number|null; peg: number|null;
  sourceVendor: string; sourceRecordId: string;
}
export interface PITEarningsRevision {
  permanentId: string; availableAt: string; publishedAt: string; ingestedAt: string;
  estimateChangePct: number; horizon: 'FY1'|'FY2'|'NTM'; sourceVendor: string; sourceRecordId: string;
}
export interface PITGuidanceEvent {
  permanentId: string; availableAt: string; publishedAt: string; ingestedAt: string;
  guidance: 'RAISED'|'MAINTAINED'|'LOWERED'|'MIXED'; evidence: string;
  sourceVendor: string; sourceRecordId: string;
}
export interface PITCatalystEvent {
  permanentId: string; availableAt: string; publishedAt: string; ingestedAt: string; eventDate: string;
  importance: 'HIGH'|'MEDIUM'|'LOW'; status: 'SCHEDULED'|'CONFIRMED'|'CANCELLED';
  evidence: string; sourceVendor: string; sourceRecordId: string;
}
export interface UniverseMembership {
  symbol: string; permanentId: string; validFrom: string; validTo: string|null;
  publishedAt: string; ingestedAt: string; supersededAt: string|null; sourceVendor: string; sourceRecordId: string;
  sector: string; exchange: string; securityType: 'COMMON_STOCK'|'ADR'|'ETF';
  delistedAt: string|null; finalSettlementPrice: number|null;
}
export interface PITSecurityHistory {
  symbol: string; bars: SelectionBar[]; sectorBars?: SelectionBar[];
  fundamentals: PITFundamentalRecord[]; valuations: PITValuationRecord[];
  earningsRevisions: PITEarningsRevision[]; guidanceEvents: PITGuidanceEvent[];
  catalysts: PITCatalystEvent[];
  priceAdjustment: 'SPLIT_AND_DISTRIBUTION_ADJUSTED'|'SPLIT_ADJUSTED'|'UNADJUSTED'|'UNKNOWN';
  sourceVendor: string; sourceDatasetId: string;
}
export interface CompositeBacktestInput {
  benchmarkBars: SelectionBar[]; securities: PITSecurityHistory[]; universe: UniverseMembership[];
  initialCapital?: number; topN?: number; rebalanceEveryBars?: number;
  transactionCostBpsPerSide?: number; slippageBpsPerSide?: number;
  maximumPositionWeight?: number; maximumSectorWeight?: number; minimumSetupScore?: number;
  startIndex?: number; endIndex?: number;
}
type Holding = { symbol:string; shares:number; lastMark:number };
const time=(s:string)=>Date.parse(s);
const mean=(x:number[])=>x.length?x.reduce((a,b)=>a+b,0)/x.length:0;
const finite=(x:number)=>Number.isFinite(x);
const pct=(a:number,b:number)=>b>0?(a/b-1)*100:0;
function assertChronological(bars:SelectionBar[],name:string,min=61){
  if(bars.length<min||bars.length>5000)throw new Error(name+' must contain 61–5000 observations.');
  for(let i=0;i<bars.length;i++){
    const b=bars[i];
    if(!Number.isFinite(time(b.time))||![b.open,b.high,b.low,b.close,b.volume].every(finite)||b.open<=0||b.close<=0||b.low<=0||b.volume<0||b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close))throw new Error('Invalid OHLCV observation in '+name+'.');
    if(i&&time(b.time)<=time(bars[i-1].time))throw new Error(name+' must be strictly chronological.');
  }
}
function latestAsOf<T extends {permanentId:string;availableAt:string;publishedAt:string;ingestedAt:string;sourceVendor:string;sourceRecordId:string}>(rows:T[],asOf:string,permanentId:string):T|undefined{
  return rows.filter(x=>x.permanentId===permanentId&&time(x.availableAt)<=time(asOf)&&time(x.publishedAt)<=time(asOf)&&time(x.ingestedAt)<=time(asOf))
    .sort((a,b)=>time(b.availableAt)-time(a.availableAt)||time(b.ingestedAt)-time(a.ingestedAt)||Number((b as any).revision??0)-Number((a as any).revision??0)||b.sourceRecordId.localeCompare(a.sourceRecordId))[0];
}
function validateArchive<T extends {permanentId:string;availableAt:string;publishedAt:string;ingestedAt:string;sourceVendor:string;sourceRecordId:string}>(rows:T[],label:string){
  if(rows.length>20000)throw new Error(label+' archive exceeds 20,000 records.');
  for(const r of rows){
    if(!r.permanentId.trim()||![r.availableAt,r.publishedAt,r.ingestedAt].every(x=>Number.isFinite(time(x)))||time(r.availableAt)<time(r.publishedAt)||time(r.ingestedAt)<time(r.publishedAt)||!r.sourceVendor.trim()||!r.sourceRecordId.trim())throw new Error(label+' record has invalid timestamps or missing provenance.');
  }
}
function asOfFundamentals(s:PITSecurityHistory,asOf:string,permanentId:string):{fundamentals:SelectionFundamentals;provenance:Record<string,string>}|null{
  const f=latestAsOf(s.fundamentals,asOf,permanentId),v=latestAsOf(s.valuations,asOf,permanentId);
  if(!f||!v)return null;
  const revisions=s.earningsRevisions.filter(x=>time(x.availableAt)<=time(asOf)&&time(x.publishedAt)<=time(asOf)&&x.permanentId===permanentId&&time(x.ingestedAt)<=time(asOf)&&time(x.availableAt)>=time(asOf)-30*86400000&&x.horizon==='NTM');
  const revision=mean(revisions.map(x=>x.estimateChangePct));
  const g=latestAsOf(s.guidanceEvents,asOf,permanentId);
  return {fundamentals:{revenueGrowthYoY:f.revenueGrowthYoY,revenueAccelerationPp:f.revenueAccelerationPp,
    epsGrowthYoY:f.epsGrowthYoY,grossMarginPct:f.grossMarginPct,operatingMarginPct:f.operatingMarginPct,
    operatingMarginChangePp:f.operatingMarginChangePp,fcfMarginPct:f.fcfMarginPct,
    earningsRevision30dPct:revisions.length?revision:0,guidance:g?.guidance??'MIXED',
    dilutionRisk:f.dilutionRisk,evToSales:v.evToSales,forwardPE:v.forwardPE,peg:v.peg},
    provenance:{fundamentals:f.sourceVendor+':'+f.sourceRecordId,valuation:v.sourceVendor+':'+v.sourceRecordId,
      earningsRevisions:revisions.map(x=>x.sourceVendor+':'+x.sourceRecordId).join(',')||'none',
      guidance:g?g.sourceVendor+':'+g.sourceRecordId:'none'}};
}
function catalystAsOf(rows:PITCatalystEvent[],asOf:string,permanentId:string){
  const candidates=rows.filter(x=>x.permanentId===permanentId&&x.status!=='CANCELLED'&&time(x.availableAt)<=time(asOf)&&time(x.publishedAt)<=time(asOf)&&time(x.ingestedAt)<=time(asOf)&&time(x.eventDate)>=time(asOf)&&time(x.eventDate)<=time(asOf)+365*86400000)
    .sort((a,b)=>time(a.eventDate)-time(b.eventDate));
  const c=candidates[0];return c?{daysAway:Math.ceil((time(c.eventDate)-time(asOf))/86400000),importance:c.importance,evidence:c.evidence}:undefined;
}
function wilson(w:number,n:number):[number,number]{if(!n)return[0,0];const z=1.959963984540054,p=w/n,d=1+z*z/n,c=(p+z*z/(2*n))/d,h=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;return[Math.max(0,c-h)*100,Math.min(1,c+h)*100];}
function quantile(a:number[],p:number){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y),i=(s.length-1)*p,l=Math.floor(i),h=Math.ceil(i);return s[l]+(s[h]-s[l])*(i-l);}
function summarizeReturns(returns:number[]){
  const wins=returns.filter(x=>x>0).length,gain=returns.filter(x=>x>0).reduce((a,b)=>a+b,0),loss=-returns.filter(x=>x<0).reduce((a,b)=>a+b,0);
  let eq=1,peak=1,dd=0;for(const r of returns){eq*=1+r;peak=Math.max(peak,eq);dd=Math.min(dd,eq/peak-1);}
  const avg=mean(returns),vol=returns.length>1?Math.sqrt(mean(returns.map(x=>(x-avg)**2))):0;
  return {observations:returns.length,totalReturnPct:(eq-1)*100,annualizedReturnPct:returns.length?((eq**(252/returns.length))-1)*100:0,
    annualizedVolatilityPct:vol*Math.sqrt(252)*100,sharpe:vol?avg/vol*Math.sqrt(252):null,
    hitRatePct:returns.length?wins/returns.length*100:0,hitRateWilson95:wilson(wins,returns.length),
    averageDailyReturnPct:avg*100,profitFactor:loss?gain/loss:gain?null:0,maxDrawdownPct:dd*100,
    returnP05Pct:quantile(returns,.05)*100,returnP50Pct:quantile(returns,.5)*100,returnP95Pct:quantile(returns,.95)*100};
}
export function backtestCompositeSetupSelection(input:CompositeBacktestInput){
  const benchmark=input.benchmarkBars;assertChronological(benchmark,'Benchmark');
  const initial=input.initialCapital??100000,topN=input.topN??10,rebalance=input.rebalanceEveryBars??20;
  const cost=input.transactionCostBpsPerSide??5,slippage=input.slippageBpsPerSide??5,maxWeight=input.maximumPositionWeight??0.15,maxSectorWeight=input.maximumSectorWeight??0.35,minScore=input.minimumSetupScore??55;
  const start=input.startIndex??180,end=input.endIndex??benchmark.length-1;
  if(!finite(initial)||initial<=0||!Number.isInteger(topN)||topN<1||topN>50||!Number.isInteger(rebalance)||rebalance<5||rebalance>126||
    ![cost,slippage].every(x=>finite(x)&&x>=0&&x<=200)||!finite(maxWeight)||maxWeight<=0||maxWeight>1||!finite(maxSectorWeight)||maxSectorWeight<maxWeight||maxSectorWeight>1||!finite(minScore)||minScore<0||minScore>100||
    !Number.isInteger(start)||!Number.isInteger(end)||start<60||end>=benchmark.length||end-start<60)throw new Error('Invalid composite backtest configuration.');
  if(input.securities.length<5||input.securities.length>1000)throw new Error('Provide 5–1,000 security histories.');
  const bySymbol=new Map(input.securities.map(s=>[s.symbol.toUpperCase(),s]));
  if(bySymbol.size!==input.securities.length)throw new Error('Security histories must have unique symbols.');
  const memberBySymbol=new Map<string,UniverseMembership[]>();
  for(const m of input.universe){const k=m.symbol.toUpperCase();if(!bySymbol.has(k)||!m.permanentId||!m.sector||!m.exchange||!m.sourceVendor?.trim()||!m.sourceRecordId?.trim()||![m.validFrom,m.publishedAt,m.ingestedAt].every(x=>Number.isFinite(time(x)))||(m.validTo!==null&&!Number.isFinite(time(m.validTo)))||(m.delistedAt!==null&&!Number.isFinite(time(m.delistedAt)))||(m.finalSettlementPrice!==null&&(!finite(m.finalSettlementPrice)||m.finalSettlementPrice<=0))||(m.supersededAt&&!Number.isFinite(time(m.supersededAt)))||(m.validTo&&time(m.validTo)<=time(m.validFrom))||(m.supersededAt&&time(m.supersededAt)<=Math.max(time(m.publishedAt),time(m.ingestedAt)))||(m.delistedAt&&(!finite(m.finalSettlementPrice??NaN)||!(m.finalSettlementPrice!>0))))throw new Error('Invalid point-in-time universe membership record.');memberBySymbol.set(k,[...(memberBySymbol.get(k)??[]),m]);}
  if(input.universe.length<5)throw new Error('Universe membership archive must include at least five securities, including delisted names where applicable.');
  for(const [symbol,s] of bySymbol){
    assertChronological(s.bars,symbol+' price history');
    if(s.bars.length!==benchmark.length||s.bars.some((b,i)=>b.time!==benchmark[i].time))throw new Error(symbol+' bars must align exactly to benchmark timestamps.');
    if(s.sectorBars&&(s.sectorBars.length!==benchmark.length||s.sectorBars.some((b,i)=>b.time!==benchmark[i].time)))throw new Error(symbol+' sector bars must align exactly to benchmark timestamps.');
    if(!s.sourceVendor.trim()||!s.sourceDatasetId.trim())throw new Error('Price history provenance is missing for '+symbol+'.');
    validateArchive(s.fundamentals,'Fundamental');validateArchive(s.valuations,'Valuation');validateArchive(s.earningsRevisions,'Estimate revision');validateArchive(s.guidanceEvents,'Guidance');validateArchive(s.catalysts,'Catalyst');
    if(s.priceAdjustment!=='SPLIT_AND_DISTRIBUTION_ADJUSTED')throw new Error(symbol+' price history must be verified split-and-distribution-adjusted for total-return research.');
    if(!(memberBySymbol.get(symbol)?.length))throw new Error('Missing point-in-time universe membership for '+symbol+'.');
  }
  const validateMembershipOverlap=(records:UniverseMembership[],label:string)=>{
    for(let i=0;i<records.length;i++)for(let j=i+1;j<records.length;j++){
      const a=records[i],b=records[j];
      const effectiveStart=Math.max(time(a.validFrom),time(b.validFrom));
      const effectiveEnd=Math.min(time(a.validTo??'9999-12-31'),time(b.validTo??'9999-12-31'));
      const knownStart=Math.max(time(a.publishedAt),time(a.ingestedAt),time(b.publishedAt),time(b.ingestedAt));
      const knownEnd=Math.min(time(a.supersededAt??'9999-12-31'),time(b.supersededAt??'9999-12-31'));
      if(effectiveStart<effectiveEnd&&knownStart<knownEnd)throw new Error('Overlapping bitemporal universe membership intervals for '+label+'.');
    }
  };
  for(const [symbol,records] of memberBySymbol)validateMembershipOverlap(records,symbol);
  const byPermanentId=new Map<string,UniverseMembership[]>();for(const m of input.universe)byPermanentId.set(m.permanentId,[...(byPermanentId.get(m.permanentId)??[]),m]);
  for(const [permanentId,records] of byPermanentId)validateMembershipOverlap(records,'permanent security '+permanentId);
  for(const records of memberBySymbol.values())for(const m of records)if(m.delistedAt&&(!finite(m.finalSettlementPrice??NaN)||!(m.finalSettlementPrice!>0)))throw new Error('Delisted membership requires an explicit positive final settlement price.');
  const friction=estimateFixedFrictionBps(cost,slippage)/10000;
  let cash=initial;const holdings=new Map<string,Holding>();const nav:number[]=[],dailyReturns:number[]=[],rebalanceLog:any[]=[],equityCurve:Array<{time:string;nav:number;cash:number;invested:number}>=[];
  const allScoreRows:Array<{time:string;symbol:string;score:number;confidence:number;rank:number;researchStatus:string;featureProvenance:Record<string,string>}>=[];
  let previousNav=initial;
  const coverageRows:Array<{date:string;eligible:number;active:number}> = [];
  let pending:{signalDate:string;selected:Array<{symbol:string;score:number;confidence:number;status:string;sector:string;provenance:Record<string,string>}>;eligible:number}|null=null;
  const settlementAt=(symbol:string,date:string)=>{
    const m=(memberBySymbol.get(symbol)??[]).find(x=>x.delistedAt&&time(x.delistedAt)<=time(date)&&time(x.publishedAt)<=time(date)&&time(x.ingestedAt)<=time(date)&&(!x.supersededAt||time(x.supersededAt)>time(date))&&x.finalSettlementPrice!==null);
    return m?.finalSettlementPrice??null;
  };
  const executionPrice=(symbol:string,i:number)=>{
    const settlement=settlementAt(symbol,benchmark[i].time);if(settlement!==null)return settlement;
    const bar=bySymbol.get(symbol)!.bars[i];return bar?.open??holdings.get(symbol)?.lastMark??0;
  };
  const markPrice=(symbol:string,i:number)=>{
    const settlement=settlementAt(symbol,benchmark[i].time);if(settlement!==null)return settlement;
    const bar=bySymbol.get(symbol)!.bars[i];return bar?.close??holdings.get(symbol)?.lastMark??0;
  };
  const scoreAtClose=(i:number)=>{
    const date=benchmark[i].time;
    const scored:Array<{symbol:string;score:number;confidence:number;status:string;sector:string;provenance:Record<string,string>}>=[];
    for(const [symbol,s] of bySymbol){
      const memberships=memberBySymbol.get(symbol)??[];
      const member=memberships.find(m=>time(m.validFrom)<=time(date)&&(!m.validTo||time(date)<time(m.validTo))&&time(m.publishedAt)<=time(date)&&time(m.ingestedAt)<=time(date)&&(!m.supersededAt||time(m.supersededAt)>time(date)));
      if(!member||member.delistedAt&&time(member.delistedAt)<=time(date))continue;
      const f=asOfFundamentals(s,date,member.permanentId);if(!f)continue;
      const history=s.bars.slice(0,i+1),benchmarkHistory=benchmark.slice(0,i+1),sector=s.sectorBars?.slice(0,i+1);
      if(history.length<61)continue;
      const recentCatalyst=catalystAsOf(s.catalysts,date,member.permanentId);
      const regimeScore=pct(benchmark[i].close,benchmark[Math.max(0,i-50)].close)>0?65:35;
      const avgDollarVolume20d=mean(history.slice(-20).map(b=>b.close*b.volume));
      const recent=history.slice(-61,-1),last=history.at(-1)!;
      const priorHigh=Math.max(...recent.map(b=>b.high));
      const trueRanges=history.slice(-14).map((b,j)=>{const prev=history[history.length-14+j-1]??b;return Math.max(b.high-b.low,Math.abs(b.high-prev.close),Math.abs(b.low-prev.close));});
      const atrPct=mean(trueRanges)/last.close*100;
      const upsidePct=Math.max(1,(Math.max(priorHigh,last.close+2*atrPct/100*last.close)/last.close-1)*100);
      const downsidePct=Math.max(1,1.5*atrPct);
      const result=analyzeStockSelection({symbol,bars:history,benchmarkBars:benchmarkHistory,sectorBars:sector,
        fundamentals:f.fundamentals,avgDollarVolume20d,catalyst:recentCatalyst,riskReward:{upsidePct,downsidePct},
        marketRegimeScore:regimeScore,dataQuality:{pointInTimeFundamentals:true,corporateActionAdjustedBars:true,source:s.sourceVendor,asOf:date}});
      scored.push({symbol,score:result.setupSpotting.score,confidence:result.setupSpotting.confidence,status:result.setupSpotting.researchStatus,sector:member.sector,
        provenance:{...f.provenance,catalyst:s.catalysts.filter(x=>x.permanentId===member.permanentId&&time(x.availableAt)<=time(date)&&time(x.publishedAt)<=time(date)&&time(x.ingestedAt)<=time(date)).map(x=>x.sourceVendor+':'+x.sourceRecordId).join(',')||'none',price:s.sourceVendor+':'+s.sourceDatasetId,universe:member.permanentId+':'+member.sourceVendor+':'+member.sourceRecordId}});
    }
    scored.sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol));
    const activeCount=input.universe.filter(m=>time(m.validFrom)<=time(date)&&(!m.validTo||time(date)<time(m.validTo))&&time(m.publishedAt)<=time(date)&&time(m.ingestedAt)<=time(date)&&(!m.supersededAt||time(m.supersededAt)>time(date))).length;
    coverageRows.push({date,eligible:scored.length,active:activeCount});
    for(let r=0;r<scored.length;r++)allScoreRows.push({time:date,symbol:scored[r].symbol,score:scored[r].score,confidence:scored[r].confidence,rank:r+1,researchStatus:scored[r].status,featureProvenance:scored[r].provenance});
    const selected:Array<typeof scored[number]>=[];
    for(const candidate of scored){if(candidate.score<minScore||selected.length>=topN)continue;
      const tentativeCount=selected.length+1,weight=Math.min(maxWeight,1/tentativeCount);
      const sameSector=selected.filter(x=>x.sector===candidate.sector).length+1;
      if(sameSector*weight<=maxSectorWeight+1e-9)selected.push(candidate);
    }
    return {eligible:scored.length,selected};
  };
  for(let i=start;i<=end;i++){
    const date=benchmark[i].time;
    // Execute yesterday's close signal at today's open before marking today's NAV.
    if(pending){
      const navAtOpen=cash+[...holdings.values()].reduce((sum,h)=>sum+h.shares*executionPrice(h.symbol,i),0);
      const targetGross=Math.min(1,maxWeight*pending.selected.length);
      const targetWeight=pending.selected.length?targetGross/pending.selected.length:0;
      const targetValues=new Map<string,number>();
      for(const candidate of pending.selected){
        if(settlementAt(candidate.symbol,date)!==null||!bySymbol.get(candidate.symbol)!.bars[i]?.open)continue;
        targetValues.set(candidate.symbol,navAtOpen*targetWeight*(1-friction));
      }
      let tradedNotional=0;
      // Sell reductions and exits first so their net proceeds fund additions.
      for(const [symbol,h] of [...holdings]){
        const px=executionPrice(symbol,i);if(px<=0)continue;
        const targetValue=targetValues.get(symbol)??0,currentValue=h.shares*px;
        if(targetValue<currentValue){
          const sharesToSell=(currentValue-targetValue)/px;
          cash+=sharesToSell*px*(1-friction);tradedNotional+=sharesToSell*px;
          const remaining=h.shares-sharesToSell;
          if(remaining*px<1e-8)holdings.delete(symbol);
          else holdings.set(symbol,{...h,shares:remaining,lastMark:px});
        }
      }
      // Additions and top-ups are executed only at the next session open.
      for(const [symbol,targetValue] of targetValues){
        const px=bySymbol.get(symbol)!.bars[i]!.open;
        const existing=holdings.get(symbol),currentShares=existing?.shares??0;
        const targetShares=targetValue/px,sharesToBuy=Math.max(0,targetShares-currentShares);
        const required=sharesToBuy*px*(1+friction);
        if(required<=cash&&sharesToBuy>0){
          cash-=required;tradedNotional+=sharesToBuy*px;
          holdings.set(symbol,{symbol,shares:currentShares+sharesToBuy,lastMark:px});
        }
      }
      rebalanceLog.push({signalDate:pending.signalDate,executionDate:date,eligibleSecurities:pending.eligible,
        selected:pending.selected.map(x=>({symbol:x.symbol,score:x.score,confidence:x.confidence,sector:x.sector,featureProvenance:x.provenance})),
        grossExposureTargetPct:targetGross*100,navBeforeExecution:navAtOpen,tradedNotional,turnoverPct:navAtOpen>0?tradedNotional/navAtOpen*100:0,
        sectorTargetWeights:Object.fromEntries([...new Set(pending.selected.map(x=>x.sector))].map(sector=>[sector,pending!.selected.filter(x=>x.sector===sector).length*targetWeight*100]))});
      pending=null;
    }
    let invested=0;
    for(const [symbol,h] of holdings){const px=markPrice(symbol,i);if(px>0){h.lastMark=px;invested+=h.shares*px;}}
    const currentNav=cash+invested;nav.push(currentNav);if(nav.length>1)dailyReturns.push(currentNav/previousNav-1);previousNav=currentNav;
    equityCurve.push({time:date,nav:currentNav,cash,invested});
    // Generate a new signal only after today's close; it cannot fill before the next session.
    if((i-start)%rebalance===0&&i<end){
      const scored=scoreAtClose(i);
      pending={signalDate:date,selected:scored.selected,eligible:scored.eligible};
    }
  }
  const sectorCounts:Record<string,number>={};for(const r of rebalanceLog)for(const p of r.selected)sectorCounts[p.sector]=(sectorCounts[p.sector]??0)+1;
  const scoresByDate=new Map<string,number[]>();for(const row of allScoreRows){const arr=scoresByDate.get(row.time)??[];arr.push(row.score);scoresByDate.set(row.time,arr);}
  const scoreDistribution=coverageRows.map(({date,eligible,active})=>{const scores=scoresByDate.get(date)??[];return{date,eligible,activeUniverse:active,coveragePct:active?eligible/active*100:0,meanScore:mean(scores),p90Score:quantile(scores,.9)};});
  const finalNav=nav.at(-1)??initial;
  const benchmarkReturns:number[]=[];
  for(let i=start+1;i<=end;i++)benchmarkReturns.push(benchmark[i].close/benchmark[i-1].close-1);
  const activeReturns=dailyReturns.map((r,i)=>r-(benchmarkReturns[i]??0));
  const meanStrategy=mean(dailyReturns),meanBenchmark=mean(benchmarkReturns);
  const varianceBenchmark=mean(benchmarkReturns.map(x=>(x-meanBenchmark)**2));
  const covariance=dailyReturns.length>1?mean(dailyReturns.map((x,i)=>(x-meanStrategy)*((benchmarkReturns[i]??0)-meanBenchmark))):0;
  const activeVol=activeReturns.length>1?Math.sqrt(mean(activeReturns.map(x=>(x-mean(activeReturns))**2))):0;
  const strategyVol=dailyReturns.length>1?Math.sqrt(mean(dailyReturns.map(x=>(x-meanStrategy)**2))):0;
  const benchmarkVol=benchmarkReturns.length>1?Math.sqrt(mean(benchmarkReturns.map(x=>(x-meanBenchmark)**2))):0;
  const correlation=strategyVol>0&&benchmarkVol>0?covariance/(strategyVol*benchmarkVol):null;
  const benchmarkTotalReturnPct=(benchmark[end].close/benchmark[start].close-1)*100;
  return {methodology:{model:'100-point composite Setup Spotting',selection:'Point-in-time cross-sectional rank; highest eligible scores selected at each rebalance.',execution:'Signal after close; existing holdings liquidated and new holdings entered at next session open.',weighting:'Equal weight subject to maximumPositionWeight; residual capital remains in cash.',costs:{transactionCostBpsPerSide:cost,slippageBpsPerSide:slippage,chargedOnBothSides:true},rebalanceEveryBars:rebalance,topN,minimumSetupScore:minScore,maximumPositionWeight:maxWeight,maximumSectorWeight:maxSectorWeight,
      riskRewardProxy:'Upside distance to prior 60-session high (or 2 ATR when above it) divided by 1.5 ATR downside; included only as a disclosed technical proxy.',pointInTimeJoin:'Fundamental, valuation, estimate revision, guidance and catalyst records are eligible only when publishedAt, availableAt and ingestedAt are all no later than the signal timestamp.',universe:'Membership is bitemporal: effective validFrom/validTo and knowledge publishedAt/ingestedAt/supersededAt intervals are both evaluated; permanent IDs preserve identity across ticker changes.'},
    data:{benchmarkObservations:benchmark.length,securities:bySymbol.size,universeMembershipRecords:input.universe.length,periodStart:benchmark[start].time,periodEnd:benchmark[end].time,
      allPriceHistoriesAligned:true,allPriceHistoriesAdjusted:true,pointInTimeFundamentalCoveragePct:mean(scoreDistribution.map(x=>x.coveragePct)),coverageNote:'Coverage is the average proportion of point-in-time active universe members with eligible fundamental and valuation records at rebalance dates.'},
    performance:{initialCapital:initial,finalNAV:finalNav,totalReturnPct:(finalNav/initial-1)*100,dailyMetrics:summarizeReturns(dailyReturns),
      benchmark:{totalReturnPct:benchmarkTotalReturnPct,dailyMetrics:summarizeReturns(benchmarkReturns),excessReturnPct:(finalNav/initial-1)*100-benchmarkTotalReturnPct,
        beta:varianceBenchmark>0?covariance/varianceBenchmark:null,correlation,trackingErrorAnnualizedPct:activeVol*Math.sqrt(252)*100,
        informationRatio:activeVol>0?mean(activeReturns)/activeVol*Math.sqrt(252):null},exposurePct:nav.length?mean(equityCurve.map(x=>x.invested/x.nav*100)):0,averageCashPct:mean(equityCurve.map(x=>x.cash/x.nav*100)),sectorSelectionCounts:sectorCounts},
    diagnostics:{rebalanceCount:rebalanceLog.length,rebalanceLog,scoreDistribution,topSelectionsByDate:rebalanceLog.map(x=>({signalDate:x.signalDate,selected:x.selected})),
      warnings:['Composite score is a deterministic heuristic, not a calibrated probability or forecast.',
        'This backtest is only as reliable as the supplied survivorship-free universe and vendor archives; schema validation cannot independently certify licensing or completeness.',
        'All timestamps are checked for look-ahead using publishedAt, availableAt and ingestedAt; corrections arriving later are excluded from earlier decisions.',
        'Corporate-action adjustment is asserted by metadata; independently reconcile raw prices, splits, dividends, mergers and delisting consideration before research use.',
        'The simulation uses equal-weight target allocations and next-open executions; market impact, borrow, taxes, partial fills and intraday liquidity are not modeled.',
        'Missing point-in-time fundamental or valuation records exclude a security from that rebalance rather than imputing current values.',
        'Final settlement values are only used when explicitly supplied for a delisted security; no synthetic delisting return is inferred.']},
    equityCurve,finalHoldings:[...holdings.values()].map(h=>({symbol:h.symbol,shares:h.shares,lastMark:h.lastMark,marketValue:h.shares*h.lastMark})),scoreHistory:allScoreRows};
}
