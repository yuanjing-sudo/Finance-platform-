import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import { pitFundamentals } from '../../src/db/schema.ts';
import { resolveSecurityPermanentId } from './liveMarketService.ts';
import { ALL_SECURITY_SEEDS } from '../engines/quantEngine.ts';

type Fact={accn:string;filed:string;form:string;end:string;start?:string;val:number;fy?:number;fp?:string;frame?:string};
type CompanyFacts={facts?:{ 'us-gaap'?:Record<string,{units?:Record<string,Fact[]>}> }};
type FactRow={tag:string;fact:Fact};
type PitFundamentalRow=typeof pitFundamentals.$inferSelect;
const REVENUE_TAGS=['RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','SalesRevenueNet','RevenueFromContractWithCustomerIncludingAssessedTax','SalesRevenueGoodsNet'];
const EPS_TAGS=['EarningsPerShareDiluted'];
const GROSS_TAGS=['GrossProfit'];
const OPERATING_TAGS=['OperatingIncomeLoss'];
const CFO_TAGS=['NetCashProvidedByUsedInOperatingActivities'];
const CAPEX_TAGS=['PaymentsToAcquirePropertyPlantAndEquipment'];
const DILUTED_SHARES_TAGS=['WeightedAverageNumberOfDilutedSharesOutstanding'];
const SEC_UA=process.env.SEC_EDGAR_USER_AGENT?.trim()||'';
const syncCache=new Map<string,number>();
let activeSync:Promise<SecFundamentalSyncResult>|null=null;
export interface SecFundamentalSyncResult {available:boolean;symbolsVisited:number;symbolsWithFacts:number;rowsInserted:number;skippedIncomplete:number;errors:Array<{ticker:string;message:string}>;reason?:string}
function dbConfigured(){return Boolean(process.env.SQL_HOST&&process.env.SQL_USER&&process.env.SQL_PASSWORD&&process.env.SQL_DB_NAME);}
function factsFor(data:CompanyFacts,tags:string[],units:string[]):FactRow[]{
  const gaap=data.facts?.['us-gaap']??[];
  const out:FactRow[]=[];
  for(const tag of tags){
    const entry=(gaap as Record<string,{units?:Record<string,Fact[]>}>)[tag];
    if(!entry?.units)continue;
    for(const unit of units){for(const fact of entry.units[unit]??[])if(Number.isFinite(fact.val))out.push({tag,fact});}
  }
  return out;
}
function durationDays(f:Fact){return f.start?Math.round((Date.parse(f.end)-Date.parse(f.start))/86_400_000):0;}
function matchDuration(rows:FactRow[],base:Fact):number|null{
  const matches=rows.filter(x=>x.fact.accn===base.accn&&x.fact.end===base.end&&x.fact.start===base.start&&x.fact.form===base.form&&x.fact.filed===base.filed)
    .sort((a,b)=>a.tag.localeCompare(b.tag));
  return matches.length?matches[0].fact.val:null;
}
function matchShares(rows:FactRow[],base:Fact):number|null{
  const matches=rows.filter(x=>x.fact.accn===base.accn&&x.fact.end===base.end&&x.fact.form===base.form&&x.fact.filed===base.filed)
    .sort((a,b)=>Number(Boolean(a.fact.start))-Number(Boolean(b.fact.start)));
  return matches.length?matches[0].fact.val:null;
}
function fiscalPeriod(f:Fact){
  const year=Number(f.end.slice(0,4));
  if(f.form.startsWith('10-K'))return 'FY'+year;
  const q=f.fp&&/^Q[1-4]$/.test(f.fp)?f.fp:'Q'+Math.ceil(Number(f.end.slice(5,7))/3);
  return year+q;
}
function nextDayIso(date:string){const d=new Date(date+'T00:00:00.000Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString();}
async function ingestTicker(ticker:string,force:boolean):Promise<{inserted:number;skipped:number;hasFacts:boolean}>{
  if(!force&&Date.now()-(syncCache.get(ticker)??0)<86_400_000)return {inserted:0,skipped:0,hasFacts:true};
  const identity=await resolveSecurityPermanentId(ticker);
  if(identity.identity!=='SEC_CIK')return {inserted:0,skipped:0,hasFacts:false};
  const cik=identity.permanentId.slice(4);
  const response=await fetch('https://data.sec.gov/api/xbrl/companyfacts/CIK'+cik+'.json',{
    headers:{'User-Agent':SEC_UA,Accept:'application/json'},signal:AbortSignal.timeout(12_000),
  });
  if(!response.ok)throw new Error('SEC CompanyFacts HTTP '+response.status);
  const data=await response.json() as CompanyFacts;
  const revenue=factsFor(data,REVENUE_TAGS,['USD']).filter(({fact})=>{
    if(!fact.start||!fact.accn||!fact.filed||!fact.end||!/^10-[KQ](?:\/A)?$/.test(fact.form))return false;
    const days=durationDays(fact);
    return fact.form.startsWith('10-K')?days>=250&&days<=380:days>=70&&days<=110;
  });
  const eps=factsFor(data,EPS_TAGS,['USD/shares','USD / shares']);
  const gross=factsFor(data,GROSS_TAGS,['USD']);
  const operating=factsFor(data,OPERATING_TAGS,['USD']);
  const cfo=factsFor(data,CFO_TAGS,['USD']);
  const capex=factsFor(data,CAPEX_TAGS,['USD']);
  const shares=factsFor(data,DILUTED_SHARES_TAGS,['shares']);
  const existing=await db.select().from(pitFundamentals).where(eq(pitFundamentals.permanentId,identity.permanentId));
  const processedRows:Array<{period:string;revenueM:number;epsDiluted:number;grossMarginPct:number;operatingMarginPct:number;freeCashFlowM:number;sharesDilutedM:number;revisionNumber:number}> = [];
  let inserted=0,skipped=0;
  const unique=new Map<string,FactRow>();
  for(const row of revenue){const key=[row.fact.accn,row.fact.start,row.fact.end].join('|');if(!unique.has(key))unique.set(key,row);}
  for(const {tag,fact} of [...unique.values()].sort((a,b)=>a.fact.filed.localeCompare(b.fact.filed)||a.fact.end.localeCompare(b.fact.end))){
    const epsValue=matchDuration(eps,fact),grossValue=matchDuration(gross,fact),operatingValue=matchDuration(operating,fact);
    const cfoValue=matchDuration(cfo,fact),capexValue=matchDuration(capex,fact),sharesValue=matchShares(shares,fact);
    if(!(fact.val>0)||epsValue===null||grossValue===null||operatingValue===null||cfoValue===null||capexValue===null||sharesValue===null||sharesValue<=0){skipped++;continue;}
    const period=fiscalPeriod(fact);
    const sourceRecordId=[fact.accn,fact.start,fact.end,tag].join('|');
    if(existing.some(row=>row.sourceRecordId===sourceRecordId))continue;
    const priorRows=existing.filter(row=>row.fiscalPeriod===period);
    const processedPeriod=processedRows.filter(row=>row.period===period);
    const revenueM=fact.val/1e6;
    const grossMarginPct=grossValue/fact.val*100;
    const operatingMarginPct=operatingValue/fact.val*100;
    const freeCashFlowM=(cfoValue-capexValue)/1e6;
    const same=priorRows.some(row=>Math.abs(row.revenueM-revenueM)<0.0001&&Math.abs(row.epsDiluted-epsValue)<0.0001&&Math.abs(row.grossMarginPct-grossMarginPct)<0.001&&Math.abs(row.operatingMarginPct-operatingMarginPct)<0.001&&Math.abs(row.freeCashFlowM-freeCashFlowM)<0.0001&&Math.abs(row.sharesDilutedM-sharesValue/1e6)<0.0001)||processedPeriod.some(row=>Math.abs(row.revenueM-revenueM)<0.0001&&Math.abs(row.epsDiluted-epsValue)<0.0001&&Math.abs(row.grossMarginPct-grossMarginPct)<0.001&&Math.abs(row.operatingMarginPct-operatingMarginPct)<0.001&&Math.abs(row.freeCashFlowM-freeCashFlowM)<0.0001&&Math.abs(row.sharesDilutedM-sharesValue/1e6)<0.0001);
    if(same)continue;
    const revisionNumber=Math.max(0,...priorRows.map(row=>row.revisionNumber),...processedPeriod.map(row=>row.revisionNumber))+1;
    const publishedAt=new Date(fact.filed+'T00:00:00.000Z');
    const availableAt=new Date(nextDayIso(fact.filed));
    await db.insert(pitFundamentals).values({
      id:'sec-'+cik+'-'+fact.accn+'-'+fact.end+'-'+revisionNumber,
      ticker,permanentId:identity.permanentId,fiscalPeriod:period,reportDate:fact.end,filingDate:fact.filed,
      publishedAt,knowledgeDate:availableAt.toISOString().slice(0,10),availableAt,ingestedAt:new Date(),
      sourceRecordId,revenueM,epsDiluted:epsValue,grossMarginPct,operatingMarginPct,freeCashFlowM,
      sharesDilutedM:sharesValue/1e6,sourceVendor:'SEC CompanyFacts',revisionNumber,
      isRestated:priorRows.length>0||processedPeriod.length>0,restatementNote:priorRows.length||processedPeriod.length?'Later SEC filing contains revised comparative value.':null,
    }).onConflictDoNothing();
    processedRows.push({period,revenueM,epsDiluted:epsValue,grossMarginPct,operatingMarginPct,freeCashFlowM,sharesDilutedM:sharesValue/1e6,revisionNumber});
    inserted++;
  }
  syncCache.set(ticker,Date.now());
  return {inserted,skipped,hasFacts:revenue.length>0};
}
export async function syncSecCompanyFacts(force=false):Promise<SecFundamentalSyncResult>{
  if(!SEC_UA||!/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(SEC_UA)||/(example\.com|your-domain)/i.test(SEC_UA))return {available:false,symbolsVisited:0,symbolsWithFacts:0,rowsInserted:0,skippedIncomplete:0,errors:[],reason:'SEC_EDGAR_USER_AGENT must identify the application and provide a real monitored contact address; example placeholders are rejected.'};
  if(!dbConfigured())return {available:false,symbolsVisited:0,symbolsWithFacts:0,rowsInserted:0,skippedIncomplete:0,errors:[],reason:'PostgreSQL connection settings are not configured.'};
  if(activeSync)return activeSync;
  activeSync=(async()=>{
    const symbols=ALL_SECURITY_SEEDS.map(s=>s.ticker);
    let symbolsWithFacts=0,rowsInserted=0,skippedIncomplete=0;
    const errors:Array<{ticker:string;message:string}>=[];
    let next=0;
    const workers=Array.from({length:3},async()=>{
      while(next<symbols.length){
        const ticker=symbols[next++];
        try{const r=await ingestTicker(ticker,force);if(r.hasFacts)symbolsWithFacts++;rowsInserted+=r.inserted;skippedIncomplete+=r.skipped;}
        catch(error){errors.push({ticker,message:error instanceof Error?error.message:'SEC ingestion failed.'});}
      }
    });
    await Promise.all(workers);
    return {available:true,symbolsVisited:symbols.length,symbolsWithFacts,rowsInserted,skippedIncomplete,errors};
  })();
  try{return await activeSync;}finally{activeSync=null;}
}

export interface SecFundamentalContext {
  status:'VERIFIED_SEC'|'NOT_AVAILABLE';
  fiscalPeriod?:string;reportDate?:string;filingDate?:string;availableAt?:string;
  revenueGrowthYoYPct:number|null;epsGrowthYoYPct:number|null;
  grossMarginPct:number|null;operatingMarginPct:number|null;freeCashFlowMarginPct:number|null;
  source:'SEC CompanyFacts'|'Unavailable';sourceRecordId?:string;reason?:string;
}
function buildFundamentalContext(rows:PitFundamentalRow[]):SecFundamentalContext{
  const unavailable=(reason:string):SecFundamentalContext=>({status:'NOT_AVAILABLE',revenueGrowthYoYPct:null,epsGrowthYoYPct:null,grossMarginPct:null,operatingMarginPct:null,freeCashFlowMarginPct:null,source:'Unavailable',reason});
  const latest=rows[0];
  if(!latest)return unavailable('No complete SEC CompanyFacts period has been archived yet.');
  let priorPeriod:string;
  if(latest.fiscalPeriod.startsWith('FY'))priorPeriod='FY'+(Number(latest.fiscalPeriod.slice(2))-1);
  else {const m=latest.fiscalPeriod.match(/^(\\d{4})(Q[1-4])$/);priorPeriod=m?(Number(m[1])-1)+m[2]:'';}
  const prior=rows.find(row=>row.fiscalPeriod===priorPeriod);
  return {
    status:'VERIFIED_SEC',fiscalPeriod:latest.fiscalPeriod,reportDate:latest.reportDate,filingDate:latest.filingDate,
    availableAt:latest.availableAt.toISOString(),
    revenueGrowthYoYPct:prior&&prior.revenueM>0?(latest.revenueM/prior.revenueM-1)*100:null,
    epsGrowthYoYPct:prior&&prior.epsDiluted>0?(latest.epsDiluted/prior.epsDiluted-1)*100:null,
    grossMarginPct:latest.grossMarginPct,operatingMarginPct:latest.operatingMarginPct,
    freeCashFlowMarginPct:latest.revenueM>0?latest.freeCashFlowM/latest.revenueM*100:null,
    source:'SEC CompanyFacts',sourceRecordId:latest.sourceRecordId,
  };
}
export async function querySecFundamentalContexts(tickers:string[],asOf=new Date()):Promise<Record<string,SecFundamentalContext>>{
  const output:Record<string,SecFundamentalContext>={};
  const unavailable=(reason:string):SecFundamentalContext=>({status:'NOT_AVAILABLE',revenueGrowthYoYPct:null,epsGrowthYoYPct:null,grossMarginPct:null,operatingMarginPct:null,freeCashFlowMarginPct:null,source:'Unavailable',reason});
  for(const ticker of tickers)output[ticker]=unavailable('No SEC fundamental context is available.');
  if(!dbConfigured()){for(const ticker of tickers)output[ticker]=unavailable('PostgreSQL archive is not configured.');return output;}
  const identities=await Promise.all(tickers.map(async ticker=>({ticker,...await resolveSecurityPermanentId(ticker)})));
  const permanentIds=[...new Set(identities.filter(x=>x.identity==='SEC_CIK').map(x=>x.permanentId))];
  if(!permanentIds.length){for(const ticker of tickers)output[ticker]=unavailable('No SEC permanent identity is available for this ticker.');return output;}
  try{
    const rows=await db.select().from(pitFundamentals).where(and(
      inArray(pitFundamentals.permanentId,permanentIds),
      eq(pitFundamentals.sourceVendor,'SEC CompanyFacts'),
      lte(pitFundamentals.publishedAt,asOf),lte(pitFundamentals.availableAt,asOf),lte(pitFundamentals.ingestedAt,asOf),
    )).orderBy(desc(pitFundamentals.availableAt),desc(pitFundamentals.revisionNumber));
    const byPermanentId=new Map<string,typeof rows>();
    for(const row of rows)byPermanentId.set(row.permanentId,[...(byPermanentId.get(row.permanentId)??[]),row]);
    for(const identity of identities){
      if(identity.identity!=='SEC_CIK'){output[identity.ticker]=unavailable('No SEC permanent identity is available for this ticker.');continue;}
      output[identity.ticker]=buildFundamentalContext(byPermanentId.get(identity.permanentId)??[]);
    }
  }catch(error){for(const ticker of tickers)output[ticker]=unavailable(error instanceof Error?error.message:'SEC archive query failed.');}
  return output;
}
export async function querySecFundamentalContext(ticker:string,asOf=new Date()):Promise<SecFundamentalContext>{
  const results=await querySecFundamentalContexts([ticker],asOf);
  return results[ticker]??{status:'NOT_AVAILABLE',revenueGrowthYoYPct:null,epsGrowthYoYPct:null,grossMarginPct:null,operatingMarginPct:null,freeCashFlowMarginPct:null,source:'Unavailable',reason:'No SEC fundamental context is available.'};
}
