import { createHash } from "node:crypto";
import { calculateSelectionInference } from "./statisticalInference.ts";
import { buildResearchRobustness } from "./researchRobustness.ts";
import { estimateFixedFrictionBps, estimateOrderCapacity, estimateSquareRootImpactBps, estimateMultiDayLiquidationCost } from "./executionCostModel.ts";
/**
 * End-to-end nested, point-in-time portfolio research engine.
 *
 * Every inner validation and outer test segment independently rebuilds signals,
 * cross-sectional weights and the open-auction execution proxy from raw OHLCV.
 * Candidate selection is confined to inner validation folds inside each outer
 * training window. No precomputed candidate return stream is accepted.
 *
 * This is a deterministic research simulator, not a broker execution system.
 */
export interface ResearchSession { openTime: string; closeTime: string }
export interface ResearchBar {
  sessionTime: string;
  open: number; high: number; low: number; close: number; volume: number;
  currency: string; adjustmentBasis: "TOTAL_RETURN_ADJUSTED_OHLC";
  adjustmentAsOf: string;
  openAvailableAt: string; openIngestedAt: string;
  closeAvailableAt: string; closeIngestedAt: string;
  source: string; sourceDatasetId: string; sourceRecordId: string;
}
export interface ResearchMembership {
  effectiveFrom: string; effectiveTo: string | null; knownAt: string;
  isMember: boolean; source: string; sourceRecordId: string;
}
export interface ResearchAsset {
  permanentId: string; symbol: string; sector: string; currency: string;
  bars: ResearchBar[]; memberships: ResearchMembership[];
}
export interface ResearchCandidate {
  id: string; momentumLookback: number; volatilityLookback: number;
  topK: number; minimumMomentum: number; maximumWeight: number;
  maximumGrossExposure: number; rebalanceEvery: number; minimumAverageDollarVolume: number;
}
export interface EndToEndNestedInput {
  sessions: ResearchSession[];
  assets: ResearchAsset[];
  benchmark: { symbol: string; currency: string; bars: ResearchBar[] };
  candidates: ResearchCandidate[];
  outer: { trainWindow: number; testWindow: number; step: number; purge: number };
  inner: { minimumTrainingObservations: number; validationWindow: number; step: number };
  periodsPerYear: number; annualRiskFreeRate: number;
  transactionCostBpsPerSide: number; slippageBpsPerSide: number;
  initialCapital: number; maximumParticipationPct: number; impactCoefficient: number;
  drawdownPenalty?: number;
}
type ParsedSession = { open: number; close: number; openMs: number; closeMs: number };
type Feature = { symbol: string; momentum: number; volatility: number; averageDollarVolume: number; score: number };
type SimResult = { returns: number[]; turnover: number[]; costs: number[]; selectedCounts: Map<string,number>; requestedOrderNotional: number; filledOrderNotional: number; partialFillCount: number; terminalLiquidationNotional: number; terminalLiquidationCostNotional: number; terminalLiquidationCostPct: number; terminalLiquidationDays: number; terminalLiquidationSessions: number };

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const MAX_RESEARCH_WORK_UNITS = 25_000_000;
const INFERENCE_BOOTSTRAP_REPLICATES = 500;
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => [key, canonicalize(v)]));
  }
  return value;
}
function fingerprintInput(input: EndToEndNestedInput): string {
  return createHash("sha256").update(JSON.stringify(canonicalize(input))).digest("hex");
}

function ms(value: string, label: string): number {
  const n = Date.parse(value);
  if (!Number.isFinite(n) || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(value))
    throw new Error(label + " must be a timezone-qualified ISO-8601 timestamp.");
  return n;
}
function mean(x: number[]): number { return x.length ? x.reduce((a,b)=>a+b,0)/x.length : 0; }
function variance(x: number[]): number {
  if (x.length < 2) return 0;
  const m=mean(x); return x.reduce((s,v)=>s+(v-m)**2,0)/(x.length-1);
}
function quantile(x: number[], p: number): number {
  const a=[...x].sort((u,v)=>u-v), k=(a.length-1)*p, lo=Math.floor(k), hi=Math.ceil(k);
  return a[lo]+(a[hi]-a[lo])*(k-lo);
}
function metrics(returns: number[], periods: number, annualRf: number) {
  if (!returns.length) throw new Error("A validation/test segment produced no daily returns.");
  if (returns.some(x=>!finite(x)||x<=-1)) throw new Error("Simulation produced an invalid daily return.");
  let nav=1, peak=1, maxDd=0;
  const navPath=[1];
  for(const r of returns){nav*=1+r;if(!finite(nav)||nav<=0)throw new Error('Portfolio NAV overflowed or became non-positive.');peak=Math.max(peak,nav);maxDd=Math.min(maxDd,nav/peak-1);navPath.push(nav);}
  const vol=Math.sqrt(variance(returns)), rf=Math.pow(1+annualRf,1/periods)-1;
  const excess=returns.map(x=>x-rf), excessVol=Math.sqrt(variance(excess));
  const gains=returns.filter(x=>x>0).reduce((s,x)=>s+x,0);
  const losses=-returns.filter(x=>x<0).reduce((s,x)=>s+x,0);
  return {
    observations:returns.length, totalReturnPct:(nav-1)*100,
    cagrPct:(Math.pow(nav,periods/returns.length)-1)*100,
    annualizedVolatilityPct:vol*Math.sqrt(periods)*100,
    annualizedSharpe:excessVol>0?mean(excess)/excessVol*Math.sqrt(periods):null,
    maxDrawdownPct:-maxDd*100, hitRatePct:returns.filter(x=>x>0).length/returns.length*100,
    profitFactor:losses>0?gains/losses:gains>0?null:0,
    bestDayPct:Math.max(...returns)*100, worstDayPct:Math.min(...returns)*100,
    dailyReturnP05Pct:quantile(returns,.05)*100, dailyReturnP95Pct:quantile(returns,.95)*100,
    endingNav:nav, navPath,
  };
}
function capWeights(features: Feature[], candidate: ResearchCandidate): Map<string,number> {
  const selected=features.slice(0,candidate.topK);
  const result=new Map<string,number>();
  if(!selected.length)return result;
  const total=Math.min(candidate.maximumGrossExposure,selected.length*candidate.maximumWeight);
  const raw=selected.map(f=>1/Math.max(f.volatility,1e-6));
  let remaining=total, active=selected.map((_,i)=>i);
  while(active.length&&remaining>1e-12){
    const activeRaw=active.reduce((s,i)=>s+raw[i],0);
    const capped=active.filter(i=>remaining*raw[i]/activeRaw>=candidate.maximumWeight-1e-12);
    if(!capped.length){
      for(const i of active)result.set(selected[i].symbol,remaining*raw[i]/activeRaw);
      remaining=0;
    }else{
      for(const i of capped)result.set(selected[i].symbol,candidate.maximumWeight);
      remaining-=candidate.maximumWeight*capped.length;
      active=active.filter(i=>!capped.includes(i));
    }
  }
  return result;
}
function validateCandidate(c: ResearchCandidate) {
  if(!c.id.trim()||c.id.length>80||
    !Number.isInteger(c.momentumLookback)||c.momentumLookback<5||c.momentumLookback>252||
    !Number.isInteger(c.volatilityLookback)||c.volatilityLookback<5||c.volatilityLookback>126||
    !Number.isInteger(c.topK)||c.topK<1||c.topK>20||
    !finite(c.minimumMomentum)||c.minimumMomentum<-.95||c.minimumMomentum>5||
    !finite(c.maximumWeight)||c.maximumWeight<=0||c.maximumWeight>1||
    !finite(c.maximumGrossExposure)||c.maximumGrossExposure<=0||c.maximumGrossExposure>1||
    !Number.isInteger(c.rebalanceEvery)||c.rebalanceEvery<1||c.rebalanceEvery>63||
    !finite(c.minimumAverageDollarVolume)||c.minimumAverageDollarVolume<0||c.minimumAverageDollarVolume>1e13)
    throw new Error("Candidate " + c.id + " contains invalid strategy parameters.");
}
function validateBar(bar: ResearchBar, session: ParsedSession, label: string, currency: string) {
  const oa=ms(bar.openAvailableAt,label+" openAvailableAt"), oi=ms(bar.openIngestedAt,label+" openIngestedAt");
  const ca=ms(bar.closeAvailableAt,label+" closeAvailableAt"), ci=ms(bar.closeIngestedAt,label+" closeIngestedAt");
  const vintage=ms(bar.adjustmentAsOf,label+" adjustmentAsOf"), barTime=ms(bar.sessionTime,label+" sessionTime");
  if(barTime!==session.close||bar.currency!==currency||bar.adjustmentBasis!=="TOTAL_RETURN_ADJUSTED_OHLC"||
    !bar.source.trim()||!bar.sourceDatasetId.trim()||!bar.sourceRecordId.trim()||
    ![bar.open,bar.high,bar.low,bar.close,bar.volume].every(finite)||
    bar.open<=0||bar.high<=0||bar.low<=0||bar.close<=0||bar.volume<0||
    bar.high<Math.max(bar.open,bar.close,bar.low)||bar.low>Math.min(bar.open,bar.close)||
    oa>session.open||oi>session.open||ca>session.close||ci>session.close||
    oa<session.open-60_000||ca<session.close-60_000||oi<oa||ci<ca||vintage>session.open)
    throw new Error(label+" violates OHLC, currency, lineage, adjustment-vintage or point-in-time availability requirements.");
}
function membershipAt(asset: ResearchAsset, decision: number): boolean {
  const applicable=asset.memberships.filter(m=>ms(m.knownAt,"membership knownAt")<=decision&&
    ms(m.effectiveFrom,"membership effectiveFrom")<=decision&&
    (m.effectiveTo===null||decision<=ms(m.effectiveTo,"membership effectiveTo")));
  if(!applicable.length)return false;
  applicable.sort((a,b)=>ms(b.knownAt,"membership knownAt")-ms(a.knownAt,"membership knownAt"));
  if(applicable.length>1&&ms(applicable[0].knownAt,"membership knownAt")===ms(applicable[1].knownAt,"membership knownAt"))
    throw new Error("Conflicting point-in-time universe membership records for "+asset.symbol+".");
  return applicable[0].isMember;
}
function buildFeatures(
  assets: ResearchAsset[], barMaps: Map<string,Map<number,ResearchBar>>, sessions: ParsedSession[],
  decisionIndex: number, candidate: ResearchCandidate,
): Feature[] {
  const decision=sessions[decisionIndex].close;
  const out:Feature[]=[];
  for(const asset of assets){
    if(!membershipAt(asset,decision))continue;
    const map=barMaps.get(asset.permanentId)!;
    const first=decisionIndex-Math.max(candidate.momentumLookback,candidate.volatilityLookback,20);
    if(first<0)continue;
    const window:ResearchBar[]=[];
    let complete=true;
    for(let j=first;j<=decisionIndex;j++){
      const bar=map.get(j);
      if(!bar){complete=false;break;}
      if(ms(bar.closeAvailableAt,"closeAvailableAt")>decision||
         ms(bar.closeIngestedAt,"closeIngestedAt")>decision||
         ms(bar.adjustmentAsOf,"adjustmentAsOf")>decision){complete=false;break;}
      window.push(bar);
    }
    if(!complete)continue;
    const momentumStart=window.length-1-candidate.momentumLookback;
    const momentum=window.at(-1)!.close/window[momentumStart].close-1;
    const returns:number[]=[];
    for(let j=window.length-candidate.volatilityLookback;j<window.length;j++)
      returns.push(window[j].close/window[j-1].close-1);
    const volatility=Math.sqrt(variance(returns));
    const averageDollarVolume=mean(window.slice(-20).map(b=>b.close*b.volume));
    if(!finite(momentum)||!finite(volatility)||volatility<=0||!finite(averageDollarVolume)||
      averageDollarVolume<candidate.minimumAverageDollarVolume||momentum<candidate.minimumMomentum)continue;
    out.push({symbol:asset.symbol,momentum,volatility,averageDollarVolume,score:momentum/volatility});
  }
  return out.sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol));
}
function validOpen(bar:ResearchBar|undefined, session:ParsedSession): bar is ResearchBar {
  return !!bar&&ms(bar.openAvailableAt,"openAvailableAt")<=session.open&&
    ms(bar.openIngestedAt,"openIngestedAt")<=session.open&&ms(bar.adjustmentAsOf,"adjustmentAsOf")<=session.open;
}
function trailingLiquidity(map:Map<number,ResearchBar>,decisionIndex:number,decisionTime:number) {
  if(decisionIndex<19)return null;
  const bars:ResearchBar[]=[];
  for(let i=decisionIndex-19;i<=decisionIndex;i++){
    const b=map.get(i);
    if(!b||ms(b.closeAvailableAt,"closeAvailableAt")>decisionTime||
      ms(b.closeIngestedAt,"closeIngestedAt")>decisionTime||
      ms(b.adjustmentAsOf,"adjustmentAsOf")>decisionTime)return null;
    bars.push(b);
  }
  const adv=mean(bars.map(b=>b.close*b.volume));
  const dailyReturns=bars.slice(1).map((b,i)=>b.close/bars[i].close-1);
  const dailyVolatility=Math.sqrt(variance(dailyReturns));
  return finite(adv)&&adv>0&&finite(dailyVolatility)?{averageDollarVolume:adv,dailyVolatility}:null;
}
function simulate(
  start:number,endExclusive:number,candidate:ResearchCandidate,assets:ResearchAsset[],
  barMaps:Map<string,Map<number,ResearchBar>>,sessions:ParsedSession[],execution:EndToEndNestedInput,
):SimResult {
  if(start<1||endExclusive>sessions.length||endExclusive-start<5)throw new Error("Invalid simulation segment.");
  const assetBySymbol=new Map(assets.map(a=>[a.symbol,a]));
  let closeWeights=new Map<string,number>(),cashWeight=1;
  const returns:number[]=[],turnovers:number[]=[],costs:number[]=[];
  const selectedCounts=new Map<string,number>();
  let nav=1,requestedOrderNotional=0,filledOrderNotional=0,partialFillCount=0;
  const baseCostBps=estimateFixedFrictionBps(execution.transactionCostBpsPerSide,execution.slippageBpsPerSide);
  for(let i=start;i<endExclusive;i++){
    const current=sessions[i],decisionIndex=i-1,decisionTime=sessions[decisionIndex].close;
    let openFactor=cashWeight;
    const preTrade=new Map<string,number>();
    for(const [symbol,weight] of closeWeights){
      const asset=assetBySymbol.get(symbol)!;
      const map=barMaps.get(asset.permanentId)!;
      const prior=map.get(i-1),today=map.get(i);
      if(!prior||!today||!validOpen(today,current))
        throw new Error("Missing point-in-time executable open for held position "+symbol+" at "+new Date(current.open).toISOString()+". No stale-price forward fill is permitted.");
      const overnight=today.open/prior.close;
      if(!finite(overnight)||overnight<=0)throw new Error("Invalid overnight price ratio for "+symbol+".");
      const value=weight*overnight;
      preTrade.set(symbol,value);openFactor+=value;
    }
    if(!finite(openFactor)||openFactor<=0)throw new Error("Portfolio value became non-positive before open execution.");
    for(const [symbol,value] of preTrade)preTrade.set(symbol,value/openFactor);
    const rebalance=(i-start)%candidate.rebalanceEvery===0;
    const desired=rebalance
      ? capWeights(buildFeatures(assets,barMaps,sessions,decisionIndex,candidate),candidate)
      : new Map(preTrade);
    const desiredBeforeOpenChecks=new Map(desired);
    // A new order without an available opening print is rejected; existing holdings
    // without a valid mark were already failed above rather than forward-filled.
    for(const symbol of [...desired.keys()]){
      const asset=assetBySymbol.get(symbol)!;
      if(!validOpen(barMaps.get(asset.permanentId)!.get(i),current)){
        if(!preTrade.has(symbol))partialFillCount++;
        desired.delete(symbol);
      }
    }
    const capitalAtOpen=execution.initialCapital*nav*openFactor;
    if(!finite(capitalAtOpen)||capitalAtOpen<=0)throw new Error('Portfolio capital overflowed before execution.');
    const requestedAtThisOpen=[...new Set([...preTrade.keys(),...desiredBeforeOpenChecks.keys()])]
      .reduce((s,symbol)=>s+Math.abs((desiredBeforeOpenChecks.get(symbol)??0)-(preTrade.get(symbol)??0))*capitalAtOpen,0);
    requestedOrderNotional+=requestedAtThisOpen;
    if(!finite(requestedOrderNotional))throw new Error('Requested order notional overflowed the numeric range.');
    const actual=new Map(preTrade);
    let filledAtThisOpen=0,executionCostNotional=0;
    const symbols=[...new Set([...preTrade.keys(),...desired.keys()])];
    // Process sells before buys so sale proceeds fund purchases without leverage.
    const orders=symbols.map(symbol=>({symbol,current:preTrade.get(symbol)??0,target:desired.get(symbol)??0}))
      .sort((a,b)=>Number(b.target<b.current)-Number(a.target<a.current)||a.symbol.localeCompare(b.symbol));
    for(const order of orders){
      const delta=order.target-order.current;
      if(Math.abs(delta)<1e-12)continue;
      const asset=assetBySymbol.get(order.symbol)!;
      const liquidity=trailingLiquidity(barMaps.get(asset.permanentId)!,decisionIndex,decisionTime);
      const adv=liquidity?.averageDollarVolume??0;
      const requestedNotional=Math.abs(delta)*capitalAtOpen;
      const maxNotional=adv>0?estimateOrderCapacity({orderNotional:requestedNotional,averageDailyDollarVolume:adv,maxParticipationPct:execution.maximumParticipationPct}).maximumDailyFillNotional:0;
      const maxWeight=capitalAtOpen>0?maxNotional/capitalAtOpen:0;
      let fill=0;
      if(delta<0)fill=-Math.min(-delta,maxWeight);
      else{
        const currentGross=[...actual.values()].reduce((s,x)=>s+x,0);
        const availableCash=Math.max(0,1-currentGross);
        fill=Math.min(delta,maxWeight,availableCash);
      }
      const next=(actual.get(order.symbol)??0)+fill;
      if(next>1e-12)actual.set(order.symbol,next);else actual.delete(order.symbol);
      const notional=Math.abs(fill)*capitalAtOpen;
      filledAtThisOpen+=notional;
      if(Math.abs(fill)+1e-10<Math.abs(delta))partialFillCount++;
      if(notional>0){
        const participation=adv>0?notional/adv:1;
        const volatility=liquidity?.dailyVolatility??0;
        const impactBps=estimateSquareRootImpactBps(volatility,participation,execution.impactCoefficient);
        executionCostNotional+=notional*(baseCostBps+impactBps)/10000;
      }
    }
    filledOrderNotional+=filledAtThisOpen;
    if(!finite(filledOrderNotional))throw new Error('Filled order notional overflowed the numeric range.');
    const target=actual;
    if(rebalance)for(const symbol of target.keys())selectedCounts.set(symbol,(selectedCounts.get(symbol)??0)+1);
    const targetGross=[...target.values()].reduce((s,x)=>s+x,0);
    if(targetGross>1+1e-9)throw new Error("Portfolio construction exceeded 100% gross exposure.");
    const targetCash=1-targetGross;
    let absoluteWeightChange=0;
    for(const symbol of new Set([...preTrade.keys(),...target.keys()]))
      absoluteWeightChange+=Math.abs((target.get(symbol)??0)-(preTrade.get(symbol)??0));
    const turnover=absoluteWeightChange/2;
    const costFraction=executionCostNotional/capitalAtOpen;
    if(!finite(costFraction)||costFraction>=1)throw new Error("Execution friction consumes the entire portfolio value.");
    const navAtOpen=nav*openFactor*(1-costFraction);
    let intradayFactor=targetCash;
    for(const [symbol,weight] of target){
      const asset=assetBySymbol.get(symbol)!;
      const bar=barMaps.get(asset.permanentId)!.get(i)!;
      if(!validOpen(bar,current)||ms(bar.closeAvailableAt,"closeAvailableAt")>current.close||
         ms(bar.closeIngestedAt,"closeIngestedAt")>current.close)
        throw new Error("Missing point-in-time open/close mark for "+symbol+".");
      intradayFactor+=weight*(bar.close/bar.open);
    }
    if(!finite(intradayFactor)||intradayFactor<=0)throw new Error("Invalid intraday portfolio valuation.");
    const newNav=navAtOpen*intradayFactor;
    const dailyReturn=newNav/nav-1;
    if(!finite(dailyReturn)||dailyReturn<=-1)throw new Error("Invalid or total-loss daily portfolio return.");
    const nextWeights=new Map<string,number>();
    for(const [symbol,weight] of target){
      const bar=barMaps.get(assetBySymbol.get(symbol)!.permanentId)!.get(i)!;
      const drifted=weight*(bar.close/bar.open)/intradayFactor;
      if(drifted>1e-12)nextWeights.set(symbol,drifted);
    }
    closeWeights=nextWeights;cashWeight=targetCash/intradayFactor;nav=newNav;
    returns.push(dailyReturn);turnovers.push(turnover);costs.push(costFraction);
  }
  // A fold boundary is an explicit capacity-constrained liquidation, not a free reset to cash.
  // Each asset's exit is spread over estimated ADV participation sessions; the
  // static-price assumption is explicit because no post-fold price path is available.
  const grossAtEnd=[...closeWeights.values()].reduce((s,x)=>s+x,0);
  const terminalCapital=execution.initialCapital*nav;
  let terminalCostNotional=0,terminalLiquidationNotional=0,terminalLiquidationDays=0,terminalLiquidationSessions=0;
  for(const [symbol,weight] of closeWeights){
    const asset=assetBySymbol.get(symbol)!;
    const liquidity=trailingLiquidity(barMaps.get(asset.permanentId)!,endExclusive-1,sessions[endExclusive-1].close);
    const notional=weight*terminalCapital,adv=liquidity?.averageDollarVolume??0;
    if(!finite(adv)||adv<=0)throw new Error('Terminal position '+symbol+' has no positive trailing ADV and cannot be capacity-liquidated.');
    const estimate=estimateMultiDayLiquidationCost({
      orderNotional:notional,averageDailyDollarVolume:adv,maxParticipationPct:execution.maximumParticipationPct,
      dailyVolatilityDecimal:liquidity?.dailyVolatility??0,
      commissionBpsPerSide:execution.transactionCostBpsPerSide,
      fixedSlippageBpsPerSide:execution.slippageBpsPerSide,impactCoefficient:execution.impactCoefficient,
    });
    terminalCostNotional+=estimate.estimatedOneWayCost;
    terminalLiquidationNotional+=notional;
    terminalLiquidationDays=Math.max(terminalLiquidationDays,estimate.estimatedLiquidationDays);
    terminalLiquidationSessions=Math.max(terminalLiquidationSessions,estimate.estimatedLiquidationSessions);
  }
  if(!finite(terminalCapital)||terminalCapital<=0||!finite(terminalCostNotional)||!finite(terminalLiquidationNotional))throw new Error('Terminal portfolio valuation overflowed.');
  const liquidationCost=terminalCostNotional/terminalCapital;
  const terminalLiquidationCostPct=liquidationCost*100;
  if(!finite(liquidationCost)||liquidationCost>=1)throw new Error("Terminal liquidation friction consumes the entire portfolio value.");
  if(returns.length&&liquidationCost>0){
    const priorNav=nav/(1+returns[returns.length-1]);
    nav*=1-liquidationCost;
    returns[returns.length-1]=nav/priorNav-1;
    turnovers[turnovers.length-1]+=grossAtEnd/2;
    costs[costs.length-1]+=liquidationCost;
  }
  return {returns,turnover:turnovers,costs,selectedCounts,requestedOrderNotional,filledOrderNotional,partialFillCount,
    terminalLiquidationNotional,terminalLiquidationCostNotional:terminalCostNotional,terminalLiquidationCostPct,
    terminalLiquidationDays,terminalLiquidationSessions};
}
function benchmarkReturns(start:number,end:number,benchmark:ResearchBar[],sessions:ParsedSession[]):number[] {
  const map=new Map(benchmark.map((b,i)=>[i,b]));
  const result:number[]=[];
  for(let i=start;i<end;i++){
    const prior=map.get(i-1),current=map.get(i);
    if(!prior||!current||ms(current.closeAvailableAt,"benchmark close availability")>sessions[i].close||
      ms(current.closeIngestedAt,"benchmark close ingestion")>sessions[i].close)
      throw new Error("Benchmark is missing a point-in-time close in an OOS session.");
    result.push(i===start?current.close/current.open-1:current.close/prior.close-1);
  }
  return result;
}
function correlation(a:number[],b:number[]):number|null{
  if(a.length!==b.length||a.length<2)return null;
  const ma=mean(a),mb=mean(b),cov=mean(a.map((x,i)=>(x-ma)*(b[i]-mb)));
  const va=mean(a.map(x=>(x-ma)**2)),vb=mean(b.map(x=>(x-mb)**2));
  return va>0&&vb>0?cov/Math.sqrt(va*vb):null;
}

/**
 * Nested evaluation:
 * 1. For each outer fold, form an inner walk-forward on outer-training history.
 * 2. Re-simulate each candidate's features, rankings, weights and open executions
 *    in every inner validation fold; select solely on inner net Sharpe.
 * 3. Rebuild the selected candidate from cash in the untouched outer test fold.
 * 4. Concatenate only non-overlapping outer OOS daily returns for final metrics.
 */
export function runEndToEndNestedResearch(input:EndToEndNestedInput) {
  const {sessions,assets,benchmark,candidates}=input;
  if(!Array.isArray(sessions)||sessions.length<300||sessions.length>5000||
    !Array.isArray(assets)||assets.length<2||assets.length>100||
    !Array.isArray(candidates)||candidates.length<2||candidates.length>30)
    throw new Error("Supply 300–5,000 sessions, 2–100 assets and 2–30 candidate strategies.");
  if(new Set(candidates.map(c=>c.id)).size!==candidates.length)throw new Error("Candidate IDs must be unique.");
  candidates.forEach(validateCandidate);
  if(new Set(assets.map(a=>a.permanentId)).size!==assets.length||
    new Set(assets.map(a=>a.symbol.toUpperCase())).size!==assets.length)
    throw new Error("Permanent security IDs and symbols must be unique in the research universe.");
  const currency=benchmark.currency;
  if(!/^[A-Z]{3}$/.test(currency)||!benchmark.symbol.trim())throw new Error("Benchmark requires an ISO currency and symbol.");
  if(assets.some(a=>a.currency!==currency||!/^[A-Z]{3}$/.test(a.currency)))throw new Error("All assets and the benchmark must share one reporting currency; FX conversion is not silently assumed.");
  const parsed:ParsedSession[]=sessions.map((s,i)=>{
    const open=ms(s.openTime,"session openTime"),close=ms(s.closeTime,"session closeTime");
    const priorClose=i>0?ms(sessions[i-1].closeTime,"prior closeTime"):-Infinity;
    if(open>=close||(i>0&&(open<=priorClose||close<=priorClose)))
      throw new Error("Exchange sessions must be strictly chronological and non-overlapping with open before close.");
    return {open,close,openMs:open,closeMs:close};
  });
  const sessionIndex=new Map(parsed.map((s,i)=>[s.close,i]));
  const allRecordIds=new Set<string>();
  const validateSeries=(bars:ResearchBar[],label:string,assetCurrency:string)=>{
    if(!Array.isArray(bars)||bars.length<1||bars.length>sessions.length)
      throw new Error(label+" must provide 1–sessionCount observations aligned to the session calendar.");
    const map=new Map<number,ResearchBar>();let prior=-1;
    for(const b of bars){
      const t=ms(b.sessionTime,label+" sessionTime"),idx=sessionIndex.get(t);
      if(idx===undefined||idx<=prior)throw new Error(label+" bars must be unique and strictly aligned to the supplied exchange calendar.");
      validateBar(b,parsed[idx],label+" "+b.sessionTime,assetCurrency);
      const recordKey=b.source+"|"+b.sourceDatasetId+"|"+b.sourceRecordId;
      if(allRecordIds.has(recordKey))throw new Error("Duplicate source record identity: "+recordKey);
      allRecordIds.add(recordKey);map.set(idx,b);prior=idx;
    }
    return map;
  };
  const barMaps=new Map<string,Map<number,ResearchBar>>();
  for(const a of assets){
    if(!a.permanentId.trim()||!a.symbol.trim()||!a.sector.trim())throw new Error("Every asset requires a permanent ID, symbol and sector.");
    if(!Array.isArray(a.memberships)||!a.memberships.length)throw new Error(a.symbol+" requires point-in-time universe membership history.");
    const membershipIds=new Set<string>();
    for(const m of a.memberships){
      const from=ms(m.effectiveFrom,"membership effectiveFrom"),known=ms(m.knownAt,"membership knownAt");
      const to=m.effectiveTo===null?Infinity:ms(m.effectiveTo,"membership effectiveTo");
      if(from>to||!m.source.trim()||!m.sourceRecordId.trim()||membershipIds.has(m.sourceRecordId))
        throw new Error("Invalid or duplicate membership provenance for "+a.symbol+".");
      membershipIds.add(m.sourceRecordId);
      // Membership records are versioned facts; future-known revisions are retained but never used early.
      void known;
    }
    barMaps.set(a.permanentId,validateSeries(a.bars,a.symbol,a.currency));
  }
  const benchmarkMap=validateSeries(benchmark.bars,"Benchmark",currency);
  if(benchmarkMap.size!==sessions.length)throw new Error("Benchmark must cover every supplied exchange session.");
  if(!Number.isInteger(input.periodsPerYear)||input.periodsPerYear<1||input.periodsPerYear>366||
    !finite(input.annualRiskFreeRate)||input.annualRiskFreeRate<=-1||input.annualRiskFreeRate>1||
    !finite(input.transactionCostBpsPerSide)||input.transactionCostBpsPerSide<0||input.transactionCostBpsPerSide>500||
    !finite(input.slippageBpsPerSide)||input.slippageBpsPerSide<0||input.slippageBpsPerSide>500||
    !finite(input.initialCapital)||input.initialCapital<=0||input.initialCapital>1e12||
    !finite(input.maximumParticipationPct)||input.maximumParticipationPct<=0||input.maximumParticipationPct>50||
    !finite(input.impactCoefficient)||input.impactCoefficient<=0||input.impactCoefficient>3||
    !Number.isInteger(input.outer.trainWindow)||input.outer.trainWindow<120||
    !Number.isInteger(input.outer.testWindow)||input.outer.testWindow<20||
    !Number.isInteger(input.outer.step)||input.outer.step!==input.outer.testWindow||
    !Number.isInteger(input.outer.purge)||input.outer.purge<0||input.outer.purge>252||
    !Number.isInteger(input.inner.minimumTrainingObservations)||input.inner.minimumTrainingObservations<60||
    !Number.isInteger(input.inner.validationWindow)||input.inner.validationWindow<15||
    !Number.isInteger(input.inner.step)||input.inner.step<input.inner.validationWindow)
    throw new Error("Invalid nested train/test, purge, inner-validation, risk-free or execution-friction settings.");
  const maxLookback=Math.max(20,...candidates.map(c=>Math.max(c.momentumLookback,c.volatilityLookback)));
  if(input.inner.minimumTrainingObservations<maxLookback+2)throw new Error("Inner training history must exceed every candidate feature lookback.");
  const penalty=input.drawdownPenalty??0.25;
  if(!finite(penalty)||penalty<0||penalty>10)throw new Error("drawdownPenalty must be finite and between 0 and 10.");

  // Bound worst-case work before beginning any simulation. The estimate deliberately
  // over-counts outer-test candidate work so an untrusted request cannot monopolize
  // the research worker with a huge candidate × fold × universe Cartesian product.
  const estimatedOuterFolds=Math.floor((sessions.length-input.outer.trainWindow-input.outer.purge)/input.outer.testWindow);
  const estimatedInnerFolds=Math.floor((input.outer.trainWindow-input.inner.minimumTrainingObservations-input.inner.validationWindow)/input.inner.step)+1;
  const estimatedFeatureWorkUnits=estimatedOuterFolds*candidates.length*
    (estimatedInnerFolds*input.inner.validationWindow+input.outer.testWindow)*assets.length*maxLookback;
  const estimatedInferenceWorkUnits=estimatedOuterFolds*INFERENCE_BOOTSTRAP_REPLICATES*
    candidates.length*estimatedInnerFolds*input.inner.validationWindow;
  const estimatedWorkUnits=estimatedFeatureWorkUnits+estimatedInferenceWorkUnits;
  if(!Number.isSafeInteger(estimatedWorkUnits)||estimatedWorkUnits>MAX_RESEARCH_WORK_UNITS)
    throw new Error(`Research request exceeds the deterministic compute budget (${estimatedWorkUnits.toLocaleString()} estimated feature and inference operations; maximum ${MAX_RESEARCH_WORK_UNITS.toLocaleString()}). Reduce the universe, candidate grid or validation windows.`);
  if(estimatedOuterFolds<3||estimatedInnerFolds<2)
    throw new Error("The requested windows cannot produce at least three outer folds and two inner validation folds.");

  const inputFingerprint=fingerprintInput(input);
  const candidateFamilySha256=createHash("sha256").update(JSON.stringify(canonicalize(candidates))).digest("hex");
  const outerFolds:any[]=[],robustnessFolds:any[]=[],allOos:number[]=[],allBenchmark:number[]=[],allOosDates:string[]=[],allTurnover:number[]=[],allCosts:number[]=[];
  let testStart=input.outer.trainWindow+input.outer.purge;
  while(testStart+input.outer.testWindow<=sessions.length){
    const trainStart=Math.max(0,testStart-input.outer.purge-input.outer.trainWindow);
    const trainEnd=testStart-input.outer.purge; // exclusive; purge interval is never used for selection
    const innerStarts:number[]=[];
    for(let v=trainStart+input.inner.minimumTrainingObservations;
        v+input.inner.validationWindow<=trainEnd;v+=input.inner.step)innerStarts.push(v);
    if(innerStarts.length<2)throw new Error("Each outer fold needs at least two inner validation folds; enlarge the outer training window or shorten inner windows.");
    const innerReturnStreams:Record<string,number[]>={};
    const benchmarkBars=[...benchmarkMap.entries()].sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
    const innerBenchmarkReturns=innerStarts.flatMap(vStart=>
      benchmarkReturns(vStart,vStart+input.inner.validationWindow,benchmarkBars,parsed));
    const candidateScores=candidates.map(candidate=>{
      const foldScores:number[]=[],foldDrawdowns:number[]=[];
      const candidateReturns:number[]=[];
      for(const vStart of innerStarts){
        const sim=simulate(vStart,vStart+input.inner.validationWindow,candidate,assets,barMaps,parsed,input);
        candidateReturns.push(...sim.returns);
        const m=metrics(sim.returns,input.periodsPerYear,input.annualRiskFreeRate);
        foldScores.push(m.annualizedSharpe??-10);foldDrawdowns.push(m.maxDrawdownPct);
      }
      innerReturnStreams[candidate.id]=candidateReturns;
      const meanSharpe=mean(foldScores),worstDrawdownPct=Math.max(...foldDrawdowns);
      return {candidateId:candidate.id,innerFoldCount:innerStarts.length,innerFoldSharpes:foldScores,
        meanInnerSharpe:meanSharpe,worstInnerDrawdownPct:worstDrawdownPct,
        selectionScore:meanSharpe-penalty*worstDrawdownPct/100};
    }).sort((a,b)=>b.selectionScore-a.selectionScore||a.candidateId.localeCompare(b.candidateId));
    const winner=candidates.find(c=>c.id===candidateScores[0].candidateId)!;
    const testEnd=testStart+input.outer.testWindow;
    const test=simulate(testStart,testEnd,winner,assets,barMaps,parsed,input);
    const benchmarkReturnsForFold=benchmarkReturns(testStart,testEnd,benchmarkBars,parsed);
    const statisticalInference=calculateSelectionInference({
      candidateReturns:innerReturnStreams,benchmarkReturns:innerBenchmarkReturns,
      annualRiskFreeRate:input.annualRiskFreeRate,periodsPerYear:input.periodsPerYear,
      bootstrapReplicates:INFERENCE_BOOTSTRAP_REPLICATES,
      seed:Number.parseInt(inputFingerprint.slice(0,8),16)
    });
    const m=metrics(test.returns,input.periodsPerYear,input.annualRiskFreeRate);
    const bm=metrics(benchmarkReturnsForFold,input.periodsPerYear,input.annualRiskFreeRate);
    const fold={fold:outerFolds.length+1,selectedCandidate:winner.id,
      trainingStart:sessions[trainStart].closeTime,trainingEnd:sessions[trainEnd-1].closeTime,
      purgeStart:input.outer.purge?sessions[trainEnd].closeTime:null,
      purgeEnd:input.outer.purge?sessions[testStart-1].closeTime:null,
      testStart:sessions[testStart].openTime,testEnd:sessions[testEnd-1].closeTime,
      innerValidationWindows:innerStarts.map(s=>({start:sessions[s].openTime,end:sessions[s+input.inner.validationWindow-1].closeTime})),
      candidateRanking:candidateScores,statisticalInference,performance:m,benchmark:bm,
      excessTotalReturnPct:m.totalReturnPct-bm.totalReturnPct,
      averageDailyTurnoverPct:mean(test.turnover)*100,totalEstimatedTradingCostPct:test.costs.reduce((s,x)=>s+x,0)*100,
      requestedOrderNotional:test.requestedOrderNotional,filledOrderNotional:test.filledOrderNotional,
      fillRatioPct:test.requestedOrderNotional>0?test.filledOrderNotional/test.requestedOrderNotional*100:null,
      partialFillCount:test.partialFillCount,
      terminalLiquidationNotional:test.terminalLiquidationNotional,
      terminalLiquidationCostNotional:test.terminalLiquidationCostNotional,
      terminalLiquidationCostPct:test.terminalLiquidationCostPct,
      terminalLiquidationDays:test.terminalLiquidationDays,
      terminalLiquidationSessions:test.terminalLiquidationSessions,
      selectedSymbols:[...test.selectedCounts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(([symbol,rebalances])=>({symbol,rebalances})),
      executionModel:"Next-session open execution proxy; per-side friction, ADV-capped partial fills, square-root impact and capacity-constrained multi-session terminal liquidation. Terminal liquidation assumes static prices/volatility and charges total exit cost at the fold boundary."
    };
    outerFolds.push(fold);
    robustnessFolds.push({fold:fold.fold,selectedCandidate:winner.id,strategyReturns:[...test.returns],benchmarkReturns:[...benchmarkReturnsForFold],candidateRanking:candidateScores.map(c=>({candidateId:c.candidateId,selectionScore:c.selectionScore,worstDrawdownPct:c.worstInnerDrawdownPct}))});
    allOos.push(...test.returns);allBenchmark.push(...benchmarkReturnsForFold);
    allOosDates.push(...Array.from({length:test.returns.length},(_,i)=>sessions[testStart+i].closeTime));
    allTurnover.push(...test.turnover);allCosts.push(...test.costs);
    testStart+=input.outer.step;
  }
  if(outerFolds.length<3)throw new Error("At least three non-overlapping outer OOS folds are required.");
  const aggregate=metrics(allOos,input.periodsPerYear,input.annualRiskFreeRate);
  const benchmarkAggregate=metrics(allBenchmark,input.periodsPerYear,input.annualRiskFreeRate);
  const active=allOos.map((x,i)=>x-allBenchmark[i]);
  const covariance=allOos.length>1?allOos.reduce((s,x,i)=>s+(x-mean(allOos))*(allBenchmark[i]-mean(allBenchmark)),0)/(allOos.length-1):0;
  const benchmarkVariance=variance(allBenchmark);
  const robustness=buildResearchRobustness(robustnessFolds,candidates,input.periodsPerYear,input.annualRiskFreeRate,Number.parseInt(inputFingerprint.slice(8,16),16));
  return {
    methodology:"Nested chronological walk-forward. Inner validation selects a fixed candidate per outer fold; features, membership, weights and execution are regenerated from point-in-time OHLCV in every inner and outer simulation.",
    reproducibility:{engineVersion:"nested-research-v3",inputSha256:inputFingerprint,candidateFamilySha256,deterministic:true,hashMethod:"SHA-256 over canonical JSON input with recursively sorted object keys; array order preserved."},
    computeBudget:{estimatedTotalOperations:estimatedWorkUnits,estimatedFeatureWindowAssetSessionOperations:estimatedFeatureWorkUnits,
      estimatedBootstrapOperations:estimatedInferenceWorkUnits,maximumOperations:MAX_RESEARCH_WORK_UNITS,
      bootstrapReplicates:INFERENCE_BOOTSTRAP_REPLICATES,maximumFeatureLookback:maxLookback,estimatedOuterFolds,estimatedInnerFolds},
    foldCount:outerFolds.length,outerFolds,robustness,
    crossMarketRobustness:{status:"not_evaluated",reason:"This run contains one market panel. Use analyzeIndependentMarketExperiments with separate completed engine outputs to evaluate cross-market consistency.",candidateFamilySha256},
    outOfSample:{...aggregate,dailyReturns:allOos,benchmarkDailyReturns:allBenchmark,observationCloseTimes:allOosDates,benchmarkTotalReturnPct:benchmarkAggregate.totalReturnPct,
      excessTotalReturnPct:aggregate.totalReturnPct-benchmarkAggregate.totalReturnPct,
      dailyActiveReturnMeanBps:mean(active)*10000,
      informationRatio:Math.sqrt(variance(active))>0?mean(active)/Math.sqrt(variance(active))*Math.sqrt(input.periodsPerYear):null,
      beta:benchmarkVariance>0?covariance/benchmarkVariance:null,
      correlation:correlation(allOos,allBenchmark),
      averageDailyTurnoverPct:mean(allTurnover)*100,
      totalEstimatedTradingCostPct:allCosts.reduce((s,x)=>s+x,0)*100,
      requestedOrderNotional:outerFolds.reduce((s,f)=>s+f.requestedOrderNotional,0),
      filledOrderNotional:outerFolds.reduce((s,f)=>s+f.filledOrderNotional,0),
      fillRatioPct:outerFolds.reduce((s,f)=>s+f.requestedOrderNotional,0)>0?
        outerFolds.reduce((s,f)=>s+f.filledOrderNotional,0)/outerFolds.reduce((s,f)=>s+f.requestedOrderNotional,0)*100:null,
      partialFillCount:outerFolds.reduce((s,f)=>s+f.partialFillCount,0),
      terminalLiquidationNotional:outerFolds.reduce((s,f)=>s+f.terminalLiquidationNotional,0),
      terminalLiquidationCostNotional:outerFolds.reduce((s,f)=>s+f.terminalLiquidationCostNotional,0),
      meanTerminalLiquidationCostPct:mean(outerFolds.map(f=>f.terminalLiquidationCostPct)),
      maximumTerminalLiquidationDays:Math.max(...outerFolds.map(f=>f.terminalLiquidationDays)),
      maximumTerminalLiquidationSessions:Math.max(...outerFolds.map(f=>f.terminalLiquidationSessions))},
    benchmark:{symbol:benchmark.symbol,currency,performance:benchmarkAggregate},
    candidateSelectionCounts:candidates.map(c=>({candidateId:c.id,outerFoldsSelected:outerFolds.filter(f=>f.selectedCandidate===c.id).length})),
    dataLineage:{assetCount:assets.length,sessionCount:sessions.length,barCount:assets.reduce((s,a)=>s+a.bars.length,0)+benchmark.bars.length,
      sourceDatasetIds:[...new Set([...assets.flatMap(a=>a.bars.map(b=>b.sourceDatasetId)),...benchmark.bars.map(b=>b.sourceDatasetId)])].sort(),
      pointInTimeMembershipRequired:true,sourceRecordIdentityValidated:true,currency},
    assumptions:{outer:input.outer,inner:input.inner,periodsPerYear:input.periodsPerYear,
      annualRiskFreeRate:input.annualRiskFreeRate,initialCapital:input.initialCapital,
      transactionCostBpsPerSide:input.transactionCostBpsPerSide,slippageBpsPerSide:input.slippageBpsPerSide,
      maximumParticipationPct:input.maximumParticipationPct,impactCoefficient:input.impactCoefficient,drawdownPenalty:penalty},
    warnings:[
      "This is a deterministic research simulator, not broker execution. Total-return-adjusted OHLC open prices are synthetic proxies; raw fills, split processing and dividend cash ledgers require a corporate-action-aware execution feed.",
      "Partial fills and terminal exits are capped by trailing 20-session average dollar volume participation. Terminal liquidation spreads fills across estimated sessions using static price/volatility, then charges total exit cost at the fold boundary; post-fold price gaps, order-book depth, halts, borrow, funding and taxes remain excluded. Square-root impact is a stylised coefficient model, not calibrated market impact.",
      "Point-in-time membership and vendor lineage are validated as supplied, not independently authenticated. Licensed delisted-security and historical-universe coverage remains a data-vendor responsibility.",
      "The candidate grid and strategy family are researcher-specified. Nested validation reduces but does not eliminate data-snooping, regime and model-selection risk.",
      "Only one reporting currency is supported. FX translation, cash yield, financing and corporate-action cash flows are not modelled.",
      "The output is research evidence, not an investment recommendation or guarantee of future performance."
    ]
  };
}
