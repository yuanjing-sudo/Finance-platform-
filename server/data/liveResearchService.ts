import { invalidateQuantCache } from '../engines/quantEngine.ts';
import { LIVE_RESEARCH_UNIVERSE } from './liveResearchUniverse.ts';
import { GENERATED_BARS_CACHE, SPY_BARS } from './marketData.ts';
import { getLiveDataSourceLabel, getLiveTimestamp, isTickerLive, isBenchmarkLive, resolveSecurityPermanentId, syncLiveEquitiesAndIndices, getLiveStatusSummary } from './liveMarketService.ts';
import { persistLiveResearchArchive } from './researchArchiveService.ts';
import { querySecFundamentalContexts } from './secFundamentalsIngestion.ts';
import { syncFmpPITSnapshots, type FmpPITSyncResult } from './fmpPITIngestion.ts';
import { scoreLiveSetup, type LiveSetup, type ScanBar } from '../quant/liveSetupScanner.ts';
import { persistLiveTechnicalFeatureSnapshots, materializeDuePITModelLabels } from '../quant/pitFeatureStore.ts';
import { LIVE_MODEL_FEATURE_SCHEMA, LIVE_MODEL_TARGET, type LiveModelResearchSummary } from '../quant/liveModelResearch.ts';

const CACHE_TTL_MS=14*60_000;
const FEED_REFRESH_COOLDOWN_MS=60_000;
let cached:LiveSetupScan|null=null;
let cachedAt=0;
let lastFeedRefreshAt=0;
let inFlight:Promise<LiveSetupScan>|null=null;
const priorScores=new Map<string,number>();
let fmpSyncInFlight: Promise<FmpPITSyncResult> | null = null;
let latestFmpSync: FmpPITSyncResult | null = null;
function startFmpSnapshotSync(tickers: string[]) {
  if (!process.env.FMP_API_KEY?.trim() || fmpSyncInFlight) return;
  fmpSyncInFlight = syncFmpPITSnapshots(tickers)
    .then(result => { latestFmpSync = result; return result; })
    .catch(error => {
      const result: FmpPITSyncResult = {
        available: false, symbolsVisited: 0, snapshotsInserted: 0,
        annualEstimateSnapshots: 0, quarterlyEstimateSnapshots: 0,
        earningsCalendarSnapshots: 0, errors: [],
        reason: error instanceof Error ? error.message : 'FMP point-in-time sync failed.',
      };
      latestFmpSync = result;
      return result;
    })
    .finally(() => { fmpSyncInFlight = null; });
}


export interface LiveSetupScan {
  generatedAt:string;marketAsOf:string;source:string;marketRegime:'BULL'|'BEAR'|'SIDEWAYS'|'UNAVAILABLE';
  coverage:{universe:number;live:number;fresh:number;qualified:number;provisionalIdentity:number;fundamentalsVerified:number};
  archive:{available:boolean;priceRowsUpserted:number;signalRowsUpserted:number;reason?:string};
  modelArchive:{featureSchemaVersion:string;featureSnapshotsInserted:number;eligiblePermanentIds:number;labelsInserted:number;targetDefinitionVersion:string;externalSources?:Pick<FmpPITSyncResult,'available'|'snapshotsInserted'|'annualEstimateSnapshots'|'quarterlyEstimateSnapshots'|'earningsCalendarSnapshots'|'errors'|'reason'>;reason?:string};
  modelResearch:LiveModelResearchSummary;
  setups:LiveSetup[];
  warnings:string[];
}
function asScanBars(bars:typeof SPY_BARS):ScanBar[]{return bars.map(b=>({time:b.time,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume}));}
function regimeFromBenchmark(bars:ScanBar[]):LiveSetupScan['marketRegime']{
  if(bars.length<200)return 'UNAVAILABLE';
  const closes=bars.map(b=>b.close),last=closes.at(-1)!;
  const avg=(x:number[])=>x.reduce((a,b)=>a+b,0)/x.length;
  const s50=avg(closes.slice(-50)),s200=avg(closes.slice(-200));
  return last>s50&&s50>s200?'BULL':last<s50&&s50<s200?'BEAR':'SIDEWAYS';
}
export async function getLiveSetupScan(force=false,refreshFeeds=true):Promise<LiveSetupScan>{
  if(!force&&cached&&Date.now()-cachedAt<CACHE_TTL_MS)return cached;
  if(inFlight)return inFlight;
  inFlight=(async()=>{
    const tickers=LIVE_RESEARCH_UNIVERSE.map(s=>s.ticker);
    if(refreshFeeds&&Date.now()-lastFeedRefreshAt>=FEED_REFRESH_COOLDOWN_MS){
      await syncLiveEquitiesAndIndices(tickers,invalidateQuantCache);
      lastFeedRefreshAt=Date.now();
    }
    const fetchedAt=getLiveTimestamp();
    const benchmark=asScanBars(SPY_BARS);
    const benchmarkLive=isBenchmarkLive()&&benchmark.length>=61;
    const candidates:LiveSetup[]=[];
    const barsBySymbol:Record<string,ScanBar[]>={};
    if(benchmarkLive)barsBySymbol.SPY=benchmark;
    for(const seed of LIVE_RESEARCH_UNIVERSE){
      if(!benchmarkLive||!isTickerLive(seed.ticker))continue;
      const raw=GENERATED_BARS_CACHE[seed.ticker]??[];
      if(raw.length<61)continue;
      const bars=asScanBars(raw);
      const identity=await resolveSecurityPermanentId(seed.ticker);
      try{
        const result=scoreLiveSetup({
          symbol:seed.ticker,company:seed.company,sector:seed.sector,bars,benchmarkBars:benchmark,
          source:'Yahoo Finance adjusted daily OHLCV',fetchedAt,identity:identity.identity,
        });
        if(result.dataQuality.status!=='LIVE')continue;
        const previous=priorScores.get(seed.ticker);
        result.scoreDelta=previous===undefined?null:result.score-previous;
        candidates.push(result);
        barsBySymbol[seed.ticker]=bars;
      }catch{
        // Exclude symbols whose history is incomplete, stale, or not aligned to the benchmark session.
      }
    }
    const fundamentalContexts=await querySecFundamentalContexts(candidates.map(setup=>setup.symbol),new Date());
    for(const setup of candidates)setup.fundamentals=fundamentalContexts[setup.symbol];
    startFmpSnapshotSync(candidates.map(setup=>setup.symbol));
    const externalSources: FmpPITSyncResult = latestFmpSync ?? {
      available: false, symbolsVisited: 0, snapshotsInserted: 0, annualEstimateSnapshots: 0,
      quarterlyEstimateSnapshots: 0, earningsCalendarSnapshots: 0, errors: [],
      reason: process.env.FMP_API_KEY?.trim() ? 'FMP snapshot refresh is running in the background.' : 'FMP_API_KEY is not configured.',
    };
    const archive=await persistLiveResearchArchive({barsBySymbol,setups:candidates,fetchedAt});
    let modelArchive:LiveSetupScan['modelArchive']={
      featureSchemaVersion:LIVE_MODEL_FEATURE_SCHEMA,
      featureSnapshotsInserted:0,eligiblePermanentIds:0,labelsInserted:0,
      targetDefinitionVersion:LIVE_MODEL_TARGET,
      externalSources: { available: externalSources.available, snapshotsInserted: externalSources.snapshotsInserted,
        annualEstimateSnapshots: externalSources.annualEstimateSnapshots, quarterlyEstimateSnapshots: externalSources.quarterlyEstimateSnapshots,
        earningsCalendarSnapshots: externalSources.earningsCalendarSnapshots, errors: externalSources.errors.slice(0, 10),
        ...(externalSources.reason ? { reason: externalSources.reason } : {}) },
    };
    if(archive.available&&benchmark.length){
      try{
        const features=await persistLiveTechnicalFeatureSnapshots({
          setups:candidates,benchmarkClose:benchmark.at(-1)!.close,marketRegime:regimeFromBenchmark(benchmark),fetchedAt,
        });
        const labels=await materializeDuePITModelLabels();
        modelArchive={
          featureSchemaVersion:LIVE_MODEL_FEATURE_SCHEMA,
          featureSnapshotsInserted:features.inserted,
          eligiblePermanentIds:features.eligiblePermanentIds,
          labelsInserted:labels.labelsInserted,
          targetDefinitionVersion:labels.targetDefinitionVersion,
          externalSources: modelArchive.externalSources,
        };
      }catch(error){
        modelArchive={...modelArchive,reason:error instanceof Error?error.message:'Point-in-time model archive update failed.'};
      }
    }else{
      modelArchive={...modelArchive,reason:archive.reason??'Price archive persistence is unavailable.'};
    }
    for(const setup of candidates){
      const previous=archive.previousScores[setup.symbol]??priorScores.get(setup.symbol);
      if(previous!==undefined)setup.scoreDelta=setup.score-previous;
      priorScores.set(setup.symbol,setup.score);
    }
    const setups=candidates.sort((a,b)=>{
      const rank=(s:LiveSetup)=>s.status==='HIGH_PRIORITY_RESEARCH'?0:s.status==='WATCH_FOR_CONFIRMATION'?1:2;
      const researchRank=(s:LiveSetup)=>s.modelSignal?.researchRankScore??s.score;
      return rank(a)-rank(b)||researchRank(b)-researchRank(a)||b.score-a.score||b.metrics.relativeStrength20Pct-a.metrics.relativeStrength20Pct;
    });
    const status=getLiveStatusSummary();
    const fresh=setups.filter(s=>s.dataQuality.status==='LIVE').length;
    const qualified=setups.filter(s=>s.status!=='NOT_QUALIFIED').length;
    const scan:LiveSetupScan={
      generatedAt:new Date().toISOString(),marketAsOf:benchmarkLive?(benchmark.at(-1)?.time??''):'Unavailable - live SPY benchmark not verified',
      source:getLiveDataSourceLabel(),marketRegime:regimeFromBenchmark(benchmark),
      coverage:{universe:tickers.length,live:status.liveEquitiesCount,fresh,qualified,provisionalIdentity:setups.filter(s=>s.dataQuality.identity==='PROVISIONAL_TICKER').length,fundamentalsVerified:setups.filter(s=>s.fundamentals?.status==='VERIFIED_SEC').length},
      archive:{available:archive.available,priceRowsUpserted:archive.priceRowsUpserted,signalRowsUpserted:archive.signalRowsUpserted,...(archive.reason?{reason:archive.reason}:{})},
      modelArchive,
      modelResearch:{
        status:'INSUFFICIENT_HISTORY',featureSchemaVersion:LIVE_MODEL_FEATURE_SCHEMA,
        targetDefinitionVersion:LIVE_MODEL_TARGET,evaluatedAt:new Date().toISOString(),
        trainingObservations:0,distinctTrainingDates:0,positiveClassPct:null,validatedModels:0,
        warning:'Tenant-scoped repeated walk-forward model validation is attached by the authenticated live research route.',
      },
      setups,
      warnings:[
        ...(!benchmarkLive?['Live SPY benchmark unavailable; all candidates are suppressed rather than compared with a synthetic index.']:[]),
        'This is a live technical research screen, not a personalized buy/sell recommendation or an order instruction.',
        'SEC annual filing features and price-derived valuation factors enter the model feature contract when available. Prospective FMP analyst estimates and earnings events require FMP_API_KEY and eligible plan access; numeric management guidance is not yet sourced and remains null.',
        'Only securities with a live, session-aligned price history are scored. Reference/simulated bars are excluded.',
        'The live scanner covers a curated 119-security universe, not the entire US market or a complete survivorship-free historical universe.',
        ...(status.liveEquitiesCount<tickers.length?['Live market coverage is partial; unrefreshed tickers are omitted.']:[]),
        ...(!archive.available?['SQL archive persistence is unavailable: '+(archive.reason??'unknown reason')]:[]),
        ...(modelArchive.reason?['Point-in-time model feature archive: '+modelArchive.reason]:[]),
        ...(modelArchive.externalSources?.reason?['External point-in-time data: '+modelArchive.externalSources.reason]:[]),
        'Model target: probability of positive 20-session excess return versus SPY, not probability of a positive absolute return or profit.',
      ],
    };
    cached=scan;cachedAt=Date.now();return scan;
  })();
  try{return await inFlight;}finally{inFlight=null;}
}
