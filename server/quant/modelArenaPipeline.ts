import crypto from 'node:crypto';
import { pool } from '../../src/db/index.ts';
import type { OHLCVBar } from '../../src/types/terminal.ts';
import { fetchYahooChart } from '../data/liveMarketService.ts';
import { LIVE_RESEARCH_UNIVERSE } from '../data/liveResearchUniverse.ts';
import { ARENA_MODELS, calculateArenaWeights, type ArenaRealization } from './modelArena.ts';
import { ARENA_MODEL_SPECS, fitArenaModel, type ModelForecastInput, type ModelForecastOutput } from './arenaModelAdapters.ts';
import { buildArenaPanel, type ArenaSeriesInput } from './modelArenaPipelineMath.ts';

const HORIZON_DAYS=20;
const TARGET_DEFINITION='EXCESS_RETURN_20_CALENDAR_DAY_V1';
const BENCHMARK='SPY';
const BASE_CURRENCY='USD';
const DATA_RANGE='2y';
const MAX_FORECAST_UNIVERSE=20;
const MAX_PENDING_RECONCILIATION=12000;
const DAY=86_400_000;
type ForecastRecord={modelId:string;modelVersion:string;targetDefinition:string;benchmarkId:string;baseCurrency:string;sourceFingerprint:string;codeRevision:string;instrument:string;horizonDays:number;forecastAt:string;expectedExcessReturnPct:number;probabilityPositive:number;predictiveStdPct:number;interval90Pct:[number,number];diagnostics:ModelForecastOutput['diagnostics']};
function sha256(value:unknown):string{return 'sha256:'+crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function validRevision(value:string):boolean{return /^[0-9a-f]{7,64}$/i.test(value);}
async function mapLimit<T,R>(items:T[],limit:number,fn:(item:T)=>Promise<R>):Promise<R[]>{
  const out:R[]=[];let cursor=0;
  const workers=Array.from({length:Math.min(limit,items.length)},async()=>{while(true){const i=cursor++;if(i>=items.length)return;try{out[i]=await fn(items[i]);}catch(error){out[i]=({__error:error instanceof Error?error.message:String(error)} as unknown) as R;}}});
  await Promise.all(workers);return out;
}
function isFailure<T>(v:T):v is T&{__error:string}{return Boolean(v&&typeof v==='object'&&'__error' in (v as object));}
function completedBars(bars:OHLCVBar[]):OHLCVBar[]{
  const today=new Date().toISOString().slice(0,10);
  return bars.filter(b=>b.time<today&&Number.isFinite(b.close)&&b.close>0).sort((a,b)=>a.time.localeCompare(b.time));
}
function avgDollarVolume(bars:OHLCVBar[]):number{
  const recent=bars.slice(-20);return recent.length?recent.reduce((s,b)=>s+b.close*Math.max(0,b.volume||0),0)/recent.length:0;
}
function realizedExcessReturn(assetBars:OHLCVBar[],benchmarkBars:OHLCVBar[],forecastAt:string,horizonDays:number):{actual:number;realizedAt:string}|null{
  const asset=new Map(completedBars(assetBars).map(b=>[b.time,b.close])),benchmark=new Map(completedBars(benchmarkBars).map(b=>[b.time,b.close]));
  const dates=[...asset.keys()].filter(d=>benchmark.has(d)).sort();
  const entryDate=new Date(forecastAt).toISOString().slice(0,10),entry=dates.indexOf(entryDate);
  if(entry<0)return null;
  const targetMs=Date.parse(entryDate+'T00:00:00.000Z')+horizonDays*DAY;
  const exit=dates.findIndex((d,i)=>i>entry&&Date.parse(d+'T00:00:00.000Z')>=targetMs);
  if(exit<0)return null;
  const startAsset=asset.get(dates[entry])!,endAsset=asset.get(dates[exit])!,startBench=benchmark.get(dates[entry])!,endBench=benchmark.get(dates[exit])!;
  const actual=(endAsset/startAsset-1)*100-(endBench/startBench-1)*100;
  return Number.isFinite(actual)?{actual:Number(actual.toFixed(6)),realizedAt:dates[exit]+'T23:59:59.000Z'}:null;
}
async function fetchPriceUniverse():Promise<{benchmarkBars:OHLCVBar[];allSeries:ArenaSeriesInput[];selected:ArenaSeriesInput[];failedSymbols:string[]}>{
  const benchmarkResult=await fetchYahooChart(BENCHMARK,DATA_RANGE);
  if(!benchmarkResult)throw new Error('Yahoo Finance did not return a usable SPY benchmark history.');
  const symbols=[...new Map(LIVE_RESEARCH_UNIVERSE.map(s=>[s.ticker.toUpperCase(),s])).values()];
  const fetched=await mapLimit(symbols,6,async security=>{
    const result=await fetchYahooChart(security.ticker,DATA_RANGE);
    if(!result||result.bars.length<180)throw new Error('Fewer than 180 daily observations or provider returned no chart.');
    return {symbol:security.ticker.toUpperCase(),sector:security.sector,bars:completedBars(result.bars)};
  });
  const allSeries:ArenaSeriesInput[]=[],failedSymbols:string[]=[];
  fetched.forEach((row,index)=>{if(isFailure(row))failedSymbols.push(symbols[index].ticker+': '+row.__error);else if(row.bars.length>=180)allSeries.push(row);else failedSymbols.push(symbols[index].ticker+': insufficient completed bars');});
  const selected=[...allSeries].sort((a,b)=>avgDollarVolume(b.bars)-avgDollarVolume(a.bars)).slice(0,MAX_FORECAST_UNIVERSE);
  if(selected.length<8)throw new Error('Fewer than eight securities have sufficient completed daily history.');
  return {benchmarkBars:completedBars(benchmarkResult.bars),allSeries,selected,failedSymbols};
}
async function reconcileMatured(tenantIds:string[],series:Map<string,OHLCVBar[]>,benchmarkBars:OHLCVBar[]):Promise<number>{
  if(!tenantIds.length)return 0;
  const pending=await pool.query(`SELECT f.id AS "forecastId",f.tenant_id AS "tenantId",f.instrument,f.forecast_at AS "forecastAt",f.horizon_days AS "horizonDays"
    FROM model_arena_forecasts f LEFT JOIN model_arena_realizations r ON r.tenant_id=f.tenant_id AND r.forecast_id=f.id
    WHERE f.tenant_id=ANY($1::text[]) AND f.horizon_days=$2 AND f.target_definition=$3 AND f.benchmark_id=$4 AND f.base_currency=$5
      AND r.id IS NULL AND f.forecast_at+(f.horizon_days*INTERVAL '1 day')<=NOW()
    ORDER BY f.forecast_at ASC LIMIT $6`,[tenantIds,HORIZON_DAYS,TARGET_DEFINITION,BENCHMARK,BASE_CURRENCY,MAX_PENDING_RECONCILIATION]);
  let inserted=0;
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    for(const row of pending.rows){
      const bars=series.get(String(row.instrument).toUpperCase());if(!bars)continue;
      const outcome=realizedExcessReturn(bars,benchmarkBars,new Date(row.forecastAt).toISOString(),Number(row.horizonDays));if(!outcome)continue;
      const saved=await client.query(`INSERT INTO model_arena_realizations(tenant_id,forecast_id,actual_excess_return_pct,realized_at)
        VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,forecast_id) DO NOTHING RETURNING id`,
        [row.tenantId,row.forecastId,outcome.actual,outcome.realizedAt]);
      inserted+=saved.rowCount??0;
    }
    await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  return inserted;
}
async function loadTenantHistory(tenantId:string):Promise<ArenaRealization[]>{
  const result=await pool.query(`SELECT f.model_id AS "modelId",f.model_version AS "modelVersion",f.target_definition AS "targetDefinition",f.benchmark_id AS "benchmarkId",f.base_currency AS "baseCurrency",f.source_fingerprint AS "sourceFingerprint",f.code_revision AS "codeRevision",f.instrument,f.horizon_days AS "horizonDays",f.forecast_at AS "forecastAt",f.expected_excess_return_pct AS "expectedExcessReturnPct",f.probability_positive AS "probabilityPositive",r.actual_excess_return_pct AS "actualExcessReturnPct",r.realized_at AS "realizedAt"
    FROM model_arena_forecasts f JOIN model_arena_realizations r ON r.tenant_id=f.tenant_id AND r.forecast_id=f.id
    WHERE f.tenant_id=$1 AND f.horizon_days=$2 AND f.target_definition=$3 AND f.benchmark_id=$4 AND f.base_currency=$5
    ORDER BY r.realized_at DESC LIMIT 20000`,[tenantId,HORIZON_DAYS,TARGET_DEFINITION,BENCHMARK,BASE_CURRENCY]);
  return result.rows.map((r:any)=>({...r,forecastAt:new Date(r.forecastAt).toISOString(),realizedAt:new Date(r.realizedAt).toISOString(),horizonDays:Number(r.horizonDays)}));
}
async function publishForecasts(tenantIds:string[],forecasts:ForecastRecord[]):Promise<{inserted:number;duplicates:number;conflicts:number;diagnosticsInserted:number}>{
  let inserted=0,duplicates=0,conflicts=0,diagnosticsInserted=0;
  for(const tenantId of tenantIds){
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      for(const f of forecasts){
        const result=await client.query(`INSERT INTO model_arena_forecasts
          (tenant_id,model_id,model_version,target_definition,benchmark_id,base_currency,source_fingerprint,code_revision,instrument,horizon_days,forecast_at,expected_excess_return_pct,probability_positive)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
          ON CONFLICT(tenant_id,model_id,model_version,instrument,horizon_days,forecast_at) DO NOTHING RETURNING id`,
          [tenantId,f.modelId,f.modelVersion,f.targetDefinition,f.benchmarkId,f.baseCurrency,f.sourceFingerprint,f.codeRevision,f.instrument,f.horizonDays,f.forecastAt,f.expectedExcessReturnPct,f.probabilityPositive]);
        let forecastId:string|null=result.rows[0]?.id??null;
        if(forecastId)inserted++;
        else{
          const prior=await client.query(`SELECT id,expected_excess_return_pct,probability_positive,target_definition,benchmark_id,base_currency,source_fingerprint,code_revision
            FROM model_arena_forecasts WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 AND instrument=$4 AND horizon_days=$5 AND forecast_at=$6`,
            [tenantId,f.modelId,f.modelVersion,f.instrument,f.horizonDays,f.forecastAt]);
          const p=prior.rows[0];
          if(p&&Number(p.expected_excess_return_pct)===f.expectedExcessReturnPct&&Number(p.probability_positive)===f.probabilityPositive&&p.target_definition===f.targetDefinition&&p.benchmark_id===f.benchmarkId&&p.base_currency===f.baseCurrency&&p.source_fingerprint===f.sourceFingerprint&&p.code_revision===f.codeRevision){duplicates++;forecastId=p.id;}
          else conflicts++;
        }
        if(forecastId){
          const diagnostic=await client.query(`INSERT INTO model_arena_forecast_diagnostics
            (tenant_id,forecast_id,model_id,model_version,algorithm,predictive_std_pct,interval_lower_pct,interval_upper_pct,training_rows,feature_count,selected_features,regularization,warnings)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb)
            ON CONFLICT(tenant_id,forecast_id) DO NOTHING RETURNING forecast_id`,
            [tenantId,forecastId,f.modelId,f.modelVersion,f.diagnostics.algorithm,f.predictiveStdPct,f.interval90Pct[0],f.interval90Pct[1],f.diagnostics.trainingRows,f.diagnostics.featureCount,JSON.stringify(f.diagnostics.selectedFeatures),JSON.stringify(f.diagnostics.regularization),JSON.stringify(f.diagnostics.warnings)]);
          diagnosticsInserted+=diagnostic.rowCount??0;
        }
      }
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  return {inserted,duplicates,conflicts,diagnosticsInserted};
}
async function snapshotWeights(tenantIds:string[],codeRevision:string,asOf:string,sourceFingerprint:string):Promise<number>{
  let count=0;
  for(const tenantId of tenantIds){
    const history=await loadTenantHistory(tenantId);
    const versions=await pool.query(`SELECT DISTINCT ON(model_id) model_id AS "modelId",model_version AS "modelVersion" FROM model_arena_forecasts
      WHERE tenant_id=$1 AND horizon_days=$2 AND target_definition=$3 AND benchmark_id=$4 AND base_currency=$5 ORDER BY model_id,created_at DESC`,
      [tenantId,HORIZON_DAYS,TARGET_DEFINITION,BENCHMARK,BASE_CURRENCY]);
    const modelVersions=Object.fromEntries(versions.rows.map((r:any)=>[r.modelId,r.modelVersion]));
    const allocation=calculateArenaWeights(history,asOf,{modelVersions});
    const saved=await pool.query(`INSERT INTO model_arena_weight_snapshots
      (tenant_id,horizon_days,target_definition,benchmark_id,base_currency,as_of,code_revision,source_fingerprint,allocation,total_matured_observations,status)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)
      ON CONFLICT(tenant_id,horizon_days,target_definition,benchmark_id,base_currency,as_of) DO NOTHING RETURNING id`,
      [tenantId,HORIZON_DAYS,TARGET_DEFINITION,BENCHMARK,BASE_CURRENCY,asOf,codeRevision,sourceFingerprint,JSON.stringify(allocation),allocation.totalMaturedObservations,allocation.status]);
    count+=saved.rowCount??0;
  }
  return count;
}

export async function runAlphaArenaRefresh(input:{codeRevision:string;trigger?:string}):Promise<Record<string,unknown>>{
  if(!validRevision(input.codeRevision))throw new Error('A real 7–64 character Git commit SHA is required for forecast lineage.');
  const lock=await pool.connect();let runId:string|null=null;
  try{
    const got=await lock.query("SELECT pg_try_advisory_lock(hashtext('alpha-arena-refresh-v1')) AS locked");
    if(!got.rows[0]?.locked)return {status:'SKIPPED_LOCKED',reason:'Another Alpha Arena refresh owns the database advisory lock.'};
    try{
      const created=await pool.query(`INSERT INTO model_arena_pipeline_runs(status,trigger,code_revision,horizon_days,benchmark_id,base_currency)
        VALUES('RUNNING',$1,$2,$3,$4,$5) RETURNING id`,[input.trigger??'scheduled',input.codeRevision,HORIZON_DAYS,BENCHMARK,BASE_CURRENCY]);
      runId=created.rows[0].id as string;
      const market=await fetchPriceUniverse();
      const benchmarkBars=market.benchmarkBars;
      const barsBySymbol=new Map(market.allSeries.map(s=>[s.symbol,s.bars]));
      const tenantResult=await pool.query('SELECT id FROM tenants ORDER BY id');
      const tenantIds=tenantResult.rows.map((r:any)=>String(r.id));
      const reconciled=await reconcileMatured(tenantIds,barsBySymbol,benchmarkBars);
      const selected=market.selected;
      const panel=buildArenaPanel({securities:selected,benchmarkBars,horizonDays:HORIZON_DAYS,maxCohorts:24});
      const sourceFingerprint=sha256({provider:'Yahoo Finance chart API',benchmark:benchmarkBars.map(b=>[b.time,b.close,b.volume]),securities:selected.map(s=>({symbol:s.symbol,bars:s.bars.map(b=>[b.time,b.close,b.volume])}))});
      const forecasts:ForecastRecord[]=[],skipped:Record<string,number>={},skipReasons:Record<string,string>={};
      const trainingRows=panel.trainingRows;
      for(const current of panel.currentInputs){
        const history=panel.targetHistoryByInstrument.get(current.instrument)??[];
        for(let i=0;i<ARENA_MODEL_SPECS.length;i++){
          const spec=ARENA_MODEL_SPECS[i];
          if(spec.id==='quality_momentum'){
            skipped[spec.id]=(skipped[spec.id]??0)+1;
            skipReasons[spec.id]='No point-in-time accounting snapshots are connected to this price-only pipeline; fundamental inputs are not fabricated.';
            continue;
          }
          try{
            const output=fitArenaModel(spec.id,trainingRows,current as ModelForecastInput,{seed:parseInt(crypto.createHash('sha256').update(input.codeRevision+current.instrument+spec.id).digest('hex').slice(0,8),16),targetHistory:history});
            forecasts.push({modelId:output.modelId,modelVersion:output.modelVersion,targetDefinition:TARGET_DEFINITION,benchmarkId:BENCHMARK,baseCurrency:BASE_CURRENCY,sourceFingerprint,codeRevision:input.codeRevision,instrument:current.instrument,horizonDays:HORIZON_DAYS,forecastAt:current.asOf,expectedExcessReturnPct:output.expectedExcessReturnPct,probabilityPositive:output.probabilityPositive,predictiveStdPct:output.predictiveStdPct,interval90Pct:output.interval90Pct,diagnostics:output.diagnostics});
          }catch(error){
            skipped[spec.id]=(skipped[spec.id]??0)+1;
            skipReasons[spec.id]=error instanceof Error?error.message:String(error);
          }
        }
      }
      if(!forecasts.length)throw new Error('No specialist produced a valid forecast; no empty or synthetic forecasts were published.');
      const published=await publishForecasts(tenantIds,forecasts);
      const snapshots=await snapshotWeights(tenantIds,input.codeRevision,new Date().toISOString(),sourceFingerprint);
      const executionAttempts=panel.currentInputs.length*ARENA_MODEL_SPECS.length;
      const partial=market.failedSymbols.length>0||Object.keys(skipped).length>0||published.conflicts>0||tenantIds.length===0;
      const status=partial?'PARTIAL':'SUCCEEDED';
      const metadata={trainingCohorts:panel.trainingCohorts,availableInstruments:panel.availableInstruments,forecastInstruments:new Set(forecasts.map(f=>f.instrument)).size,modelCount:ARENA_MODELS.length,modelsWithForecasts:[...new Set(forecasts.map(f=>f.modelId))],skippedModelCounts:skipped,skipReasons,duplicates:published.duplicates,immutableConflicts:published.conflicts,diagnosticsInserted:published.diagnosticsInserted,weightSnapshots:snapshots,reconciledOutcomes:reconciled,tenantCount:tenantIds.length};
      await pool.query(`UPDATE model_arena_pipeline_runs SET status=$2,completed_at=NOW(),forecast_at=$3,universe_requested=$4,universe_loaded=$5,training_rows=$6,forecast_attempts=$7,forecasts_inserted=$8,realized_outcomes=$9,skipped_models=$10::jsonb,failed_symbols=$11::jsonb,warnings=$12::jsonb,source_fingerprint=$13,metadata=$14::jsonb
        WHERE id=$1`,[runId,status,panel.asOf,LIVE_RESEARCH_UNIVERSE.length,market.selected.length,trainingRows.length,executionAttempts,published.inserted,reconciled,JSON.stringify(skipped),JSON.stringify(market.failedSymbols),JSON.stringify(panel.warnings),sourceFingerprint,JSON.stringify(metadata)]);
      return {runId,status,forecastAt:panel.asOf,universeRequested:LIVE_RESEARCH_UNIVERSE.length,universeLoaded:market.selected.length,trainingRows:trainingRows.length,forecastAttempts:executionAttempts,forecastOutputs:forecasts.length,forecastsInserted:published.inserted,diagnosticsInserted:published.diagnosticsInserted,duplicateForecasts:published.duplicates,immutableConflicts:published.conflicts,realizedOutcomes:reconciled,weightSnapshots:snapshots,skippedModels:skipped,skipReasons,failedSymbols:market.failedSymbols,warnings:panel.warnings,sourceFingerprint,tenantCount:tenantIds.length};
    }catch(error){
      if(runId)await pool.query("UPDATE model_arena_pipeline_runs SET status='FAILED',completed_at=NOW(),error=$2 WHERE id=$1",[runId,(error instanceof Error?error.message:String(error)).slice(0,2000)]);
      throw error;
    }
  }finally{
    try{await lock.query("SELECT pg_advisory_unlock(hashtext('alpha-arena-refresh-v1'))");}catch{}
    lock.release();
  }
}
