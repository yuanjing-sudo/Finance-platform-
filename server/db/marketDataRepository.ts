import { createHash } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { reconcileOhlcvBatch, type NormalizedMarketBar } from "../data/normalizedOhlcv.ts";
import { fundamentalObservationSchema, type FundamentalObservation } from "../data/pointInTimeFundamentals.ts";

let pool:Pool|undefined;
function getPool():Pool{
 if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL is not configured.");
 if(!pool)pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DATABASE_SSL==="true"?{rejectUnauthorized:true}:undefined,max:10,connectionTimeoutMillis:5000,idleTimeoutMillis:30000,statement_timeout:10000});
 return pool;
}
async function inTransaction<T>(work:(client:PoolClient)=>Promise<T>):Promise<T>{
 const client=await getPool().connect();
 try{await client.query("BEGIN");const result=await work(client);await client.query("COMMIT");return result;}
 catch(error){await client.query("ROLLBACK");throw error;}
 finally{client.release();}
}
const sha256=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

export interface PersistBarsResult { accepted:number; inserted:number; unchanged:number; revisions:number; rejected:Array<{index:number;reason:string}>; gaps:ReturnType<typeof reconcileOhlcvBatch>["gaps"]; }
/** Persist validated bars as immutable revisions; the current pointer changes atomically. */
export async function persistOhlcvBatch(input:unknown[]):Promise<PersistBarsResult>{
 const batch=reconcileOhlcvBatch(input);
 let inserted=0,unchanged=0,revisions=0;
 await inTransaction(async client=>{
  for(const bar of batch.accepted){
   const key=[bar.provider.toLowerCase(),bar.symbol,bar.interval,bar.time].join("|");
   await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[key]);
   const prior=await client.query<{revision:number;payload_hash:string}>(
    "SELECT revision,payload_hash FROM market_bars WHERE provider=$1 AND symbol=$2 AND interval=$3 AND bar_time=$4 AND is_current FOR UPDATE",
    [bar.provider,bar.symbol,bar.interval,bar.time]);
   const hash=sha256(bar);
   if(prior.rows[0]?.payload_hash===hash){unchanged++;continue;}
   const revision=(prior.rows[0]?.revision??0)+1;
   if(prior.rows[0]){await client.query("UPDATE market_bars SET is_current=FALSE WHERE provider=$1 AND symbol=$2 AND interval=$3 AND bar_time=$4 AND is_current",[bar.provider,bar.symbol,bar.interval,bar.time]);revisions++;}
   await client.query(`INSERT INTO market_bars(provider,symbol,interval,bar_time,currency,open,high,low,close,volume,observed_at,ingested_at,source_record_id,revision,is_current,payload_hash)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE,$15)`,
    [bar.provider,bar.symbol,bar.interval,bar.time,bar.currency,bar.open,bar.high,bar.low,bar.close,bar.volume,bar.observedAt,bar.ingestedAt,bar.sourceRecordId??null,revision,hash]);
   inserted++;
  }
 });
 return{accepted:batch.accepted.length,inserted,unchanged,revisions,rejected:batch.rejected,gaps:batch.gaps};
}

export interface PersistFundamentalsResult { accepted:number; inserted:number; unchanged:number; revisions:number; rejected:Array<{index:number;reason:string}>; }
/** Persist fundamental restatements without overwriting their prior vintages. */
export async function persistFundamentalBatch(input:unknown[]):Promise<PersistFundamentalsResult>{
 const accepted:FundamentalObservation[]=[],rejected:PersistFundamentalsResult["rejected"]=[];
 input.forEach((candidate,index)=>{const parsed=fundamentalObservationSchema.safeParse(candidate);if(parsed.success)accepted.push(parsed.data);else rejected.push({index,reason:parsed.error.issues.map(x=>x.message).join("; ")});});
 let inserted=0,unchanged=0,revisions=0;
 await inTransaction(async client=>{
  for(const item of accepted){
   const key=[item.ticker,item.metric,item.periodEnd,item.source].join("|");
   await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[key]);
   const prior=await client.query<{revision:number;payload_hash:string}>(
    "SELECT revision,payload_hash FROM fundamental_observations WHERE ticker=$1 AND metric=$2 AND period_end=$3 AND source=$4 AND is_current FOR UPDATE",
    [item.ticker,item.metric,item.periodEnd,item.source]);
   const hash=sha256(item);
   if(prior.rows[0]?.payload_hash===hash){unchanged++;continue;}
   const revision=(prior.rows[0]?.revision??0)+1;
   if(prior.rows[0]){await client.query("UPDATE fundamental_observations SET is_current=FALSE WHERE ticker=$1 AND metric=$2 AND period_end=$3 AND source=$4 AND is_current",[item.ticker,item.metric,item.periodEnd,item.source]);revisions++;}
   await client.query(`INSERT INTO fundamental_observations(ticker,metric,period_end,published_at,ingested_at,source,accession_number,value,unit,revision,is_current,payload_hash)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,$11)`,
    [item.ticker,item.metric,item.periodEnd,item.publishedAt,item.ingestedAt,item.source,item.accessionNumber??null,item.value,item.unit,revision,hash]);
   inserted++;
  }
 });
 return{accepted:accepted.length,inserted,unchanged,revisions,rejected};
}

/** Query facts using both public availability and system ingestion cut-offs. */
export async function queryFundamentalsAsOf(asOf:string,ticker?:string):Promise<FundamentalObservation[]>{
 if(!Number.isFinite(Date.parse(asOf)))throw new Error("asOf must be a valid timestamp.");
 const values:unknown[]=[asOf];let tickerClause="";
 if(ticker){values.push(ticker.trim().toUpperCase());tickerClause=" AND ticker=$2";}
 const result=await getPool().query<Record<string,unknown>>(`SELECT DISTINCT ON(ticker,metric,period_end,unit)
  ticker,metric,period_end,published_at,ingested_at,source,value,unit,accession_number
  FROM fundamental_observations
  WHERE published_at <= $1 AND ingested_at <= $1${tickerClause}
  ORDER BY ticker,metric,period_end,unit,published_at DESC,ingested_at DESC,revision DESC`,values);
 return result.rows.map(row=>({
  ticker:String(row.ticker),metric:String(row.metric),periodEnd:new Date(String(row.period_end)).toISOString(),
  publishedAt:new Date(String(row.published_at)).toISOString(),ingestedAt:new Date(String(row.ingested_at)).toISOString(),
  source:String(row.source),value:Number(row.value),unit:String(row.unit),
  ...(row.accession_number?{accessionNumber:String(row.accession_number)}:{})
 }));
}
export async function closeMarketDataPool():Promise<void>{if(pool){const current=pool;pool=undefined;await current.end();}}
