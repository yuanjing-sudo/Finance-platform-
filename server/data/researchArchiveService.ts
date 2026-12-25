import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import { researchPriceBars, researchSignalSnapshots } from '../../src/db/schema.ts';
import type { LiveSetup } from '../quant/liveSetupScanner.ts';
import { isUsRegularSessionOpen, type ScanBar } from '../quant/liveSetupScanner.ts';
import { resolveSecurityPermanentId } from './liveMarketService.ts';

const MODEL_VERSION = 'live-technical-v1';
const SOURCE_VENDOR = 'Yahoo Finance Chart API';

export interface ArchiveWriteSummary {
  available: boolean;
  priceRowsUpserted: number;
  signalRowsUpserted: number;
  previousScores: Record<string, number>;
  reason?: string;
}
function databaseConfigured(): boolean {
  return Boolean(process.env.SQL_HOST && process.env.SQL_USER && process.env.SQL_PASSWORD && process.env.SQL_DB_NAME);
}
function dateAtUtc(time: string): Date { return new Date(time + 'T00:00:00.000Z'); }

export async function persistLiveResearchArchive(input: {
  barsBySymbol: Record<string, ScanBar[]>;
  setups: LiveSetup[];
  fetchedAt: string;
}): Promise<ArchiveWriteSummary> {
  if (!databaseConfigured()) return { available:false, priceRowsUpserted:0, signalRowsUpserted:0, previousScores:{}, reason:'PostgreSQL connection settings are not configured.' };
  const previousScores: Record<string,number> = {};
  let priceRowsUpserted = 0, signalRowsUpserted = 0;
  try {
    // One immutable adjustment vintage per UTC ingestion day prevents 15-minute scans from multiplying 210 bars per ticker.
    const adjustmentAsOf = new Date(input.fetchedAt.slice(0,10)+'T00:00:00.000Z');
    for (const [symbol,bars] of Object.entries(input.barsBySymbol)) {
      if (!bars.length) continue;
      const identity = await resolveSecurityPermanentId(symbol);
      // Do not archive an in-progress daily candle; it would be overwritten repeatedly during the session.
      const archiveBars=isUsRegularSessionOpen(bars.at(-1)!.time)?bars.slice(0,-1):bars;
      if(!archiveBars.length)continue;
      const existing=await db.selectDistinctOn([researchPriceBars.barTime]).from(researchPriceBars)
        .where(and(eq(researchPriceBars.permanentId,identity.permanentId),eq(researchPriceBars.sourceVendor,SOURCE_VENDOR),eq(researchPriceBars.adjustmentBasis,'SPLIT_AND_DISTRIBUTION_ADJUSTED')))
        .orderBy(desc(researchPriceBars.barTime),desc(researchPriceBars.adjustmentAsOf)).limit(archiveBars.length);
      const existingByDate=new Map(existing.map(row=>[row.barTime.toISOString().slice(0,10),row]));
      const values=archiveBars.map((bar)=>({
        id:[identity.permanentId,bar.time,SOURCE_VENDOR,adjustmentAsOf.toISOString()].join('|'),
        permanentId:identity.permanentId,ticker:symbol,barTime:dateAtUtc(bar.time),
        open:bar.open,high:bar.high,low:bar.low,close:bar.close,volume:bar.volume,
        adjustmentBasis:'SPLIT_AND_DISTRIBUTION_ADJUSTED',adjustmentAsOf,
        sourceVendor:SOURCE_VENDOR,sourceDatasetId:'yahoo-chart-1y-daily-adjusted',
        sourceRecordId:symbol+':'+bar.time+':'+adjustmentAsOf.toISOString(),ingestedAt:new Date(),
      }));
      const changed=values.filter(row=>{
        const old=existingByDate.get(row.barTime.toISOString().slice(0,10));
        return !old||Math.abs(old.open-row.open)>0.0001||Math.abs(old.high-row.high)>0.0001||Math.abs(old.low-row.low)>0.0001||Math.abs(old.close-row.close)>0.0001||old.volume!==row.volume;
      });
      if(!changed.length)continue;
      const written=await db.insert(researchPriceBars).values(changed).onConflictDoUpdate({
        target:[researchPriceBars.permanentId,researchPriceBars.barTime,researchPriceBars.sourceVendor,researchPriceBars.adjustmentAsOf],
        set:{open:sql\`excluded.open\`,high:sql\`excluded.high\`,low:sql\`excluded.low\`,close:sql\`excluded.close\`,volume:sql\`excluded.volume\`,
          sourceDatasetId:sql\`excluded.source_dataset_id\`,sourceRecordId:sql\`excluded.source_record_id\`,ingestedAt:sql\`excluded.ingested_at\`},
      }).returning({id:researchPriceBars.id});
      priceRowsUpserted+=written.length;
    }
    for (const setup of input.setups) {
      const identity = await resolveSecurityPermanentId(setup.symbol);
      const prior = await db.select({score:researchSignalSnapshots.score})
        .from(researchSignalSnapshots)
        .where(and(eq(researchSignalSnapshots.symbol,setup.symbol),eq(researchSignalSnapshots.modelVersion,MODEL_VERSION)))
        .orderBy(desc(researchSignalSnapshots.barTime)).limit(1);
      if (prior[0]) previousScores[setup.symbol] = prior[0].score;
      const barTime = dateAtUtc(setup.asOf);
      await db.insert(researchSignalSnapshots).values({
        id: 'signal|' + setup.symbol + '|' + MODEL_VERSION + '|' + setup.asOf,
        symbol: setup.symbol, permanentId: identity.permanentId, modelVersion: MODEL_VERSION,
        barTime, score: setup.score, status: setup.status, state: setup.state, price: setup.price,
        triggerPrice: setup.setup.triggerPrice, invalidationReference: setup.setup.invalidationReference,
        target2R: setup.setup.illustrativeTarget2R, target3R: setup.setup.illustrativeTarget3R,
        payload: setup as unknown as Record<string,unknown>, sourceVendor: setup.source,
      }).onConflictDoUpdate({
        target:[researchSignalSnapshots.symbol,researchSignalSnapshots.modelVersion,researchSignalSnapshots.barTime],
        set:{score:setup.score,status:setup.status,state:setup.state,price:setup.price,
          triggerPrice:setup.setup.triggerPrice,invalidationReference:setup.setup.invalidationReference,
          target2R:setup.setup.illustrativeTarget2R,target3R:setup.setup.illustrativeTarget3R,
          payload:setup as unknown as Record<string,unknown>,sourceVendor:setup.source},
      });
      signalRowsUpserted++;
    }
    return {available:true,priceRowsUpserted,signalRowsUpserted,previousScores};
  } catch (error) {
    return {available:false,priceRowsUpserted,signalRowsUpserted,previousScores,reason:error instanceof Error?error.message:'Research archive write failed.'};
  }
}

export async function queryResearchPriceArchive(params: {
  ticker:string; limit?:number; asOf?:string;
}): Promise<{ticker:string;permanentId:string;source:string;adjustmentBasis:string;asOf:string;bars:ScanBar[]}> {
  const symbol=params.ticker.trim().toUpperCase();
  if(!/^[A-Z0-9.\-]{1,20}$/.test(symbol))throw new Error('Invalid ticker.');
  if(!databaseConfigured())throw new Error('PostgreSQL connection settings are not configured.');
  const identity=await resolveSecurityPermanentId(symbol);
  const limit=Math.max(61,Math.min(1000,Math.floor(params.limit??252)));
  const asOf=params.asOf?new Date(params.asOf):new Date();
  if(!Number.isFinite(asOf.getTime()))throw new Error('Invalid archive as-of timestamp.');
  const selected=await db.selectDistinctOn([researchPriceBars.barTime]).from(researchPriceBars)
    .where(and(eq(researchPriceBars.permanentId,identity.permanentId),eq(researchPriceBars.adjustmentBasis,'SPLIT_AND_DISTRIBUTION_ADJUSTED'),lte(researchPriceBars.barTime,asOf),lte(researchPriceBars.adjustmentAsOf,asOf),lte(researchPriceBars.ingestedAt,asOf)))
    .orderBy(desc(researchPriceBars.barTime),desc(researchPriceBars.adjustmentAsOf)).limit(limit);
  selected.sort((a,b)=>a.barTime.getTime()-b.barTime.getTime());
  return {ticker:symbol,permanentId:identity.permanentId,source:SOURCE_VENDOR,
    adjustmentBasis:'SPLIT_AND_DISTRIBUTION_ADJUSTED',asOf:asOf.toISOString(),
    bars:selected.map(row=>({time:row.barTime.toISOString().slice(0,10),open:row.open,high:row.high,low:row.low,close:row.close,volume:row.volume}))};
}
