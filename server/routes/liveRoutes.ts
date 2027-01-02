import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { getLiveSetupScan } from '../data/liveResearchService.ts';
import { applyLiveModelResearch } from '../quant/liveModelResearch.ts';
import { optionalAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { queryResearchPriceArchive } from '../data/researchArchiveService.ts';
import { syncSecCompanyFacts } from '../data/secFundamentalsIngestion.ts';
import { LIVE_RESEARCH_UNIVERSE } from '../data/liveResearchUniverse.ts';
import {
  fetchCryptoChart,
  fetchLiveCrypto,
  fetchSecEdgarFilings,
  getLiveStatusSummary,
  syncLiveEquitiesAndIndices,
  syncSingleSecurityLive,
} from '../data/liveMarketService.ts';
import {
  getSecurityByTicker,
  invalidateQuantCache,
} from '../engines/quantEngine.ts';
import {
  fetchTwelveDataQuote,
  fetchTwelveDataQuotesBatch,
  fetchTwelveDataTimeSeries,
  fetchTwelveDataUsage,
  isTwelveDataConfigured,
} from '../data/twelveDataService.ts';

export const liveRouter = Router();

function validCronSecret(req: import('express').Request): boolean {
  const expected=process.env.CRON_SECRET??'';
  const supplied=String(req.header('X-Cron-Secret')??req.header('Authorization')?.replace(/^Bearer\s+/i,'')??'');
  if(expected.length<32||supplied.length!==expected.length)return false;
  return timingSafeEqual(Buffer.from(supplied),Buffer.from(expected));
}
liveRouter.post('/jobs/live-research-refresh',async(req,res)=>{
  if(!validCronSecret(req))return res.status(401).json({error:'Unauthorized scheduler request.'});
  try{
    const scan=await getLiveSetupScan(true,true);
    if(scan.coverage.live===0||scan.coverage.fresh===0||scan.marketRegime==='UNAVAILABLE')return res.status(503).json({ok:false,reason:'Live benchmark or equity coverage is unavailable.',coverage:scan.coverage,marketAsOf:scan.marketAsOf});
    res.json({ok:true,generatedAt:scan.generatedAt,marketAsOf:scan.marketAsOf,marketRegime:scan.marketRegime,coverage:scan.coverage,archive:scan.archive});
  }catch(error){res.status(502).json({error:error instanceof Error?error.message:'Scheduled live research refresh failed.'});}
});
liveRouter.post('/jobs/sec-fundamentals-sync',async(req,res)=>{
  if(!validCronSecret(req))return res.status(401).json({error:'Unauthorized scheduler request.'});
  try{
    const result=await syncSecCompanyFacts(true);
    const healthy=result.available&&result.symbolsWithFacts>0&&result.errors.length===0;
    res.status(healthy?200:503).json(result);
  }catch(error){res.status(502).json({error:error instanceof Error?error.message:'Scheduled SEC fundamentals sync failed.'});}
});

liveRouter.get('/research/live-setups', optionalAuth, async (req:AuthRequest,res) => {
  try {
    const force=req.query.refresh==='1';
    const scan=await getLiveSetupScan(force);
    // The technical scan is shared, but model validation reports are tenant-scoped.
    // Clone before attaching them so one tenant's validation cannot leak to another.
    const response=structuredClone(scan);
    response.modelResearch=await applyLiveModelResearch(response.setups,response.marketRegime,req.auth?.tenantId,req.auth?.role==='admin'||req.auth?.role==='analyst');
    if(response.modelResearch.warning)response.warnings.push(response.modelResearch.warning);
    const priority=(s:typeof response.setups[number])=>s.status==='HIGH_PRIORITY_RESEARCH'?0:s.status==='WATCH_FOR_CONFIRMATION'?1:2;
    response.setups.sort((a,b)=>priority(a)-priority(b)||
      (b.modelSignal?.researchRankScore??b.score)-(a.modelSignal?.researchRankScore??a.score)||
      b.score-a.score||b.metrics.relativeStrength20Pct-a.metrics.relativeStrength20Pct);
    res.setHeader('Cache-Control','no-store');
    res.json(response);
  } catch(error) {
    res.status(502).json({error:error instanceof Error?error.message:'Live research scan failed.'});
  }
});

liveRouter.get('/research/archive/:ticker', async (req,res) => {
  const ticker=String(req.params.ticker??'').trim().toUpperCase();
  if(!/^[A-Z0-9.\\-]{1,20}$/.test(ticker))return res.status(400).json({error:'Invalid ticker.'});
  const rawLimit=Number(req.query.limit??252);
  if(!Number.isFinite(rawLimit)||rawLimit<61||rawLimit>1000)return res.status(400).json({error:'limit must be between 61 and 1000.'});
  try {
    const result=await queryResearchPriceArchive({ticker,limit:rawLimit,asOf:typeof req.query.asOf==='string'?req.query.asOf:undefined});
    res.setHeader('Cache-Control','no-store');
    res.json(result);
  } catch(error) {
    res.status(503).json({error:error instanceof Error?error.message:'Research archive query failed.'});
  }
});

liveRouter.get('/live/status', (_req, res) => {
  res.json(getLiveStatusSummary());
});

liveRouter.post('/live/sync', async (_req, res) => {
  try {
    const tickers = LIVE_RESEARCH_UNIVERSE.map((s) => s.ticker);
    const [eqResult] = await Promise.all([
      syncLiveEquitiesAndIndices(tickers, invalidateQuantCache),
      fetchLiveCrypto(true),
    ]);
    res.json({
      ok: true,
      ...eqResult,
      status: getLiveStatusSummary(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Live sync failed' });
  }
});

liveRouter.get('/live/crypto', async (req, res) => {
  try {
    const force = req.query.refresh === '1';
    const data = await fetchLiveCrypto(force);
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load live crypto feeds' });
  }
});

liveRouter.get('/live/crypto/:id/chart', async (req, res) => {
  const id = String(req.params.id || '').trim().toLowerCase();
  if (!/^[a-z0-9-]{2,40}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid coin id' });
  }
  const daysRaw = Number(req.query.days ?? 30);
  const days = [7, 30, 90, 180, 365].includes(daysRaw) ? daysRaw : 30;
  try {
    const points = await fetchCryptoChart(id, days);
    res.json({ id, days, source: 'CoinGecko', points });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load crypto chart' });
  }
});

liveRouter.get('/live/sec/:ticker', async (req, res) => {
  const tk = String(req.params.ticker || '').trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,10}$/.test(tk)) {
    return res.status(400).json({ error: 'Invalid ticker symbol' });
  }
  try {
    const data = await fetchSecEdgarFilings(tk);
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load SEC EDGAR filings' });
  }
});

liveRouter.get('/live/quote/:ticker', async (req, res) => {
  const tk = String(req.params.ticker || '').trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,10}$/.test(tk)) {
    return res.status(400).json({ error: 'Invalid ticker symbol' });
  }
  try {
    const ok = await syncSingleSecurityLive(tk, invalidateQuantCache);
    if (!ok) return res.status(502).json({ error: `Unable to fetch live Yahoo Finance quote for ${tk}` });
    const sec = getSecurityByTicker(tk);
    res.json({
      ticker: tk,
      source: 'Yahoo Finance (Live Market Data)',
      price: sec?.price ?? null,
      changePct: sec?.changePct ?? null,
      lastUpdated: sec?.lastUpdated ?? new Date().toISOString(),
    });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Live quote fetch error' });
  }
});

// ---------- Twelve Data Live Provider Routes ----------
liveRouter.get('/live/twelvedata/usage', async (req, res) => {
  if (!isTwelveDataConfigured()) {
    return res.status(503).json({ error: 'TWELVE_DATA_API_KEY is not configured.' });
  }
  try {
    const usage = await fetchTwelveDataUsage(req.query.refresh === '1');
    res.json(usage);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Twelve Data usage error' });
  }
});

liveRouter.get('/live/twelvedata/quote/:symbol', async (req, res) => {
  if (!isTwelveDataConfigured()) {
    return res.status(503).json({ error: 'TWELVE_DATA_API_KEY is not configured.' });
  }
  const sym = String(req.params.symbol || '').trim().toUpperCase();
  if (!/^[A-Z0-9^.=/-]{1,14}$/.test(sym)) {
    return res.status(400).json({ error: 'Invalid ticker or pair symbol.' });
  }
  try {
    const quote = await fetchTwelveDataQuote(sym, req.query.refresh === '1');
    if (!quote) return res.status(404).json({ error: `Quote not found on Twelve Data for ${sym}` });
    const internal = getSecurityByTicker(sym);
    const spreadBps = internal && internal.price > 0
      ? Number(((Math.abs(quote.close - internal.price) / internal.price) * 10000).toFixed(1))
      : null;
    res.json({ quote, yahooPrice: internal?.price ?? null, spreadBps });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Twelve Data quote error' });
  }
});

liveRouter.get('/live/twelvedata/series/:symbol', async (req, res) => {
  if (!isTwelveDataConfigured()) {
    return res.status(503).json({ error: 'TWELVE_DATA_API_KEY is not configured.' });
  }
  const sym = String(req.params.symbol || '').trim().toUpperCase();
  if (!/^[A-Z0-9^.=/-]{1,14}$/.test(sym)) {
    return res.status(400).json({ error: 'Invalid ticker or pair symbol.' });
  }
  const allowedIntervals = new Set(['5min', '15min', '1h', '1day']);
  const intervalRaw = String(req.query.interval || '1day');
  const interval = (allowedIntervals.has(intervalRaw) ? intervalRaw : '1day') as '5min' | '15min' | '1h' | '1day';
  const outputsize = Number(req.query.outputsize ?? 60);
  try {
    const bars = await fetchTwelveDataTimeSeries(sym, interval, Number.isFinite(outputsize) ? outputsize : 60);
    res.json({ symbol: sym, interval, source: 'Twelve Data', bars });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Twelve Data time series error' });
  }
});

liveRouter.post('/live/twelvedata/verify', async (req, res) => {
  if (!isTwelveDataConfigured()) {
    return res.status(503).json({ error: 'TWELVE_DATA_API_KEY is not configured.' });
  }
  const raw = Array.isArray(req.body?.symbols) ? req.body.symbols : ['SPY', 'QQQ', 'NVDA', 'AVGO', 'MSFT'];
  const symbols = raw.map((x: unknown) => String(x)).slice(0, 6);
  try {
    const quotes = await fetchTwelveDataQuotesBatch(symbols, false);
    const usage = await fetchTwelveDataUsage(false).catch(() => null);
    res.json({ quotes, usage, source: 'Twelve Data' });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Twelve Data verify error' });
  }
});
