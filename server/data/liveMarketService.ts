import type {
  CrossVenueCryptoQuote,
  LiveCryptoAsset,
  LiveCryptoResponse,
  LiveProviderStatus,
  LiveStatusSummary,
  OHLCVBar,
  SecEdgarFiling,
  SecEdgarResponse,
} from '../../src/types/terminal.ts';
import {
  DATA_SOURCE_LABEL,
  GENERATED_BARS_CACHE,
  MARKET_INDICES,
  SECTOR_ROTATION,
  SPY_BARS,
} from './marketData.ts';
import { getTwelveDataMeta, isTwelveDataConfigured } from './twelveDataService.ts';
import { assessCrossVenueConsensus, normalizeQuoteCandidate, validPositivePrices } from './marketDataIntegrity.ts';
import { fetchWithResilience } from './providerResilience.ts';
import { persistYahooDailyBars } from './yahooBarPersistence.ts';

const YF_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; MeridianTerminal/2.0)',
  Accept: 'application/json',
};

const SEC_UA = process.env.SEC_EDGAR_USER_AGENT || 'MeridianTerminal research@meridianterminal.local';

// Fixed allowlisted symbol mapping for Yahoo Finance index quotes
const INDEX_YF_MAP: Record<string, string> = {
  SPY: 'SPY',
  QQQ: 'QQQ',
  IWM: 'IWM',
  DIA: 'DIA',
  VIX: '^VIX',
  TNX: '^TNX',
  DXY: 'DX-Y.NYB',
};

const CRYPTO_PAIRS: Array<{ symbol: string; cgId: string; cbProduct: string; bnSymbol: string }> = [
  { symbol: 'BTC', cgId: 'bitcoin', cbProduct: 'BTC-USD', bnSymbol: 'BTCUSDT' },
  { symbol: 'ETH', cgId: 'ethereum', cbProduct: 'ETH-USD', bnSymbol: 'ETHUSDT' },
  { symbol: 'SOL', cgId: 'solana', cbProduct: 'SOL-USD', bnSymbol: 'SOLUSDT' },
  { symbol: 'XRP', cgId: 'ripple', cbProduct: 'XRP-USD', bnSymbol: 'XRPUSDT' },
  { symbol: 'DOGE', cgId: 'dogecoin', cbProduct: 'DOGE-USD', bnSymbol: 'DOGEUSDT' },
  { symbol: 'LINK', cgId: 'chainlink', cbProduct: 'LINK-USD', bnSymbol: 'LINKUSDT' },
  { symbol: 'AVAX', cgId: 'avalanche-2', cbProduct: 'AVAX-USD', bnSymbol: 'AVAXUSDT' },
];

// Fast static CIK seed map for core equities (fallback dynamically resolves via sec.gov company_tickers.json)
const STATIC_CIK_MAP: Record<string, string> = {
  NVDA: '0001045810',
  AVGO: '0001730168',
  MSFT: '0000789019',
  AAPL: '0000320193',
  META: '0001326801',
  AMZN: '0001018724',
  GOOGL: '0001652044',
  AMD: '0000002488',
  CRWD: '0001535527',
  PANW: '0001327567',
  PLTR: '0001321655',
  LLY: '0000059478',
  VRT: '0001674101',
  VST: '0001692819',
  CEG: '0001868275',
  CRDO: '0001807794',
  MRVL: '0001835632',
  KLAC: '0000319201',
  ASML: '0000937966',
  TSM: '0001046179',
  DDOG: '0001561550',
  MDB: '0001441816',
  ZS: '0001713683',
  NET: '0001477333',
  ETN: '0001551182',
  GEV: '0001996810',
  ISRG: '0001035267',
  BSX: '0000885725',
  GS: '0000886982',
  HOOD: '0001783879',
  LMT: '0000936468',
  LNG: '0000003570',
  WMT: '0000104169',
  IONQ: '0001824920',
  APP: '0001751008',
  ANET: '0001596532',
  AXON: '0001069183',
  ALAB: '0001736297',
  OKLO: '0001849056',
  HIMS: '0001773751',
  VKTX: '0001607678',
  RKLB: '0001819994',
  COIN: '0001679788',
  MSTR: '0001050446',
};

interface YahooChartMeta {
  regularMarketPrice?: number;
  regularMarketVolume?: number;
  currency?: string;
  exchangeName?: string;
}

interface YahooChartResult {
  meta?: YahooChartMeta;
  timestamp?: number[];
  indicators?: {
    quote?: Array<{
      open?: Array<number | null>;
      high?: Array<number | null>;
      low?: Array<number | null>;
      close?: Array<number | null>;
      volume?: Array<number | null>;
    }>;
  };
}

let activeDataSource = DATA_SOURCE_LABEL;
let lastEquitySync: string | null = null;
let lastCryptoSync: string | null = null;
let liveEquitiesCount = 0;
let liveIndicesCount = 0;
let totalEquitiesTracked = 41;
let isSyncing = false;
let liveSyncedTickers = new Set<string>();
let liveIndexSymbols = new Set<string>();
let liveTimestamp = new Date().toISOString();

let cryptoCache: { data: LiveCryptoResponse; fetchedAt: number } | null = null;
const secCache = new Map<string, { data: SecEdgarResponse; fetchedAt: number }>();
let cikDirectoryCache: { map: Record<string, string>; fetchedAt: number } | null = null;

const providerRegistry = new Map<string, LiveProviderStatus>([
  [
    'yahoo',
    {
      id: 'yahoo',
      name: 'Yahoo Finance',
      coverage: 'US Equities, ETFs, Indices, VIX, 10Y Yield, DXY & 1Y OHLCV',
      status: 'Syncing',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: 'Public chart API (no key required)',
    },
  ],
  [
    'coingecko',
    {
      id: 'coingecko',
      name: 'CoinGecko',
      coverage: 'Global Crypto Market Cap, Dominance, Top 25 Coins & History',
      status: 'Syncing',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: 'Public REST v3 API (no key required)',
    },
  ],
  [
    'coinbase',
    {
      id: 'coinbase',
      name: 'Coinbase Exchange',
      coverage: 'Real-Time USD Crypto Spot, Bid/Ask & Spread Verification',
      status: 'Syncing',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: 'Public Exchange Ticker API',
    },
  ],
  [
    'binance',
    {
      id: 'binance',
      name: 'Binance',
      coverage: '24h Liquidity & Cross-Venue Crypto Price Cross-Check',
      status: 'Syncing',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: 'Public REST 24hr Ticker API',
    },
  ],
  [
    'sec_edgar',
    {
      id: 'sec_edgar',
      name: 'SEC EDGAR',
      coverage: 'Official 10-K, 10-Q, 8-K, DEF 14A & Form 4 Filings',
      status: 'Syncing',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: 'Official data.sec.gov submissions API; awaiting first successful request',
    },
  ],
  [
    'coincap',
    {
      id: 'coincap',
      name: 'CoinCap',
      coverage: 'Secondary Crypto Pricing Backup',
      status: 'Unreachable',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: 'api.coincap.io/v2 unreachable from container; covered by CoinGecko/Coinbase/Binance',
    },
  ],
  [
    'coinmarketcap',
    {
      id: 'coinmarketcap',
      name: 'CoinMarketCap Pro',
      coverage: 'Commercial Crypto Quotes & Metadata',
      status: process.env.COINMARKETCAP_API_KEY ? 'Syncing' : 'Key Required',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: 'Set COINMARKETCAP_API_KEY in Secrets to enable live CMC verification',
    },
  ],
  [
    'finnhub',
    {
      id: 'finnhub',
      name: 'Finnhub / Polygon / FRED',
      coverage: 'Institutional Tick, News, Options & Macro Series',
      status: 'Not Integrated',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: 'Reserved provider slots only; these API adapters are not wired into this build.',
    },
  ],
  [
    'twelvedata',
    {
      id: 'twelvedata',
      name: 'Twelve Data',
      coverage: 'Real-Time Equities, ETFs, Crypto & Intraday OHLCV Cross-Check',
      status: isTwelveDataConfigured() ? 'Syncing' : 'Key Required',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: isTwelveDataConfigured()
        ? 'API key configured; awaiting a successful quote or series response'
        : 'Set TWELVE_DATA_API_KEY in Secrets to enable live Twelve Data quotes',
    },
  ],
  [
    'bloomberg',
    {
      id: 'bloomberg',
      name: 'Bloomberg Enterprise (BLPAPI)',
      coverage: 'Licensed Institutional Terminal Feed',
      status: 'Commercial License',
      latencyMs: null,
      lastSync: null,
      recordsLoaded: 0,
      note: 'Requires licensed Bloomberg Terminal / B-PIPE credentials (not simulated)',
    },
  ],
]);

function updateProvider(id: string, patch: Partial<LiveProviderStatus>) {
  const curr = providerRegistry.get(id);
  if (curr) providerRegistry.set(id, { ...curr, ...patch });
}

export function getLiveDataSourceLabel(): string {
  return activeDataSource;
}

export function getLiveTimestamp(): string {
  return liveTimestamp;
}

export function isTickerLive(ticker: string): boolean {
  return liveSyncedTickers.has(ticker.trim().toUpperCase());
}

export function isBenchmarkLive(): boolean {
  return liveIndexSymbols.has('SPY');
}

export async function resolveSecurityPermanentId(ticker: string): Promise<{ permanentId: string; identity: 'SEC_CIK' | 'PROVISIONAL_TICKER' }> {
  const symbol = ticker.trim().toUpperCase();
  const cik = await resolveCik(symbol);
  return cik
    ? { permanentId: `CIK:${cik}`, identity: 'SEC_CIK' }
    : { permanentId: `TICKER:${symbol}`, identity: 'PROVISIONAL_TICKER' };
}

export function getLiveStatusSummary(): LiveStatusSummary {
  const td = getTwelveDataMeta();
  const freshnessWindowMs = 15 * 60 * 1000;
  const twelveDataAge = td.lastSync ? Date.now() - Date.parse(td.lastSync) : Number.POSITIVE_INFINITY;
  const twelveDataHasFreshRecords = td.cachedSymbols > 0 && Number.isFinite(twelveDataAge) && twelveDataAge >= 0 && twelveDataAge <= freshnessWindowMs;
  updateProvider('twelvedata', {
    status: !td.configured ? 'Key Required' : twelveDataHasFreshRecords ? 'Live' : 'Syncing',
    latencyMs: td.latencyMs,
    lastSync: td.lastSync,
    recordsLoaded: td.cachedSymbols,
    note: !td.configured
      ? 'Set TWELVE_DATA_API_KEY in Secrets to enable Twelve Data.'
      : twelveDataHasFreshRecords && td.usage
      ? `Live (${td.usage.planCategory}) · ${td.usage.dailyUsage}/${td.usage.planDailyLimit} daily credits used`
      : twelveDataHasFreshRecords
      ? 'Successful quote or series response cached server-side.'
      : 'API key configured; awaiting a successful quote or series response.',
  });

  const providers = Array.from(providerRegistry.values());
  const equitySyncAge = lastEquitySync ? Date.now() - Date.parse(lastEquitySync) : Number.POSITIVE_INFINITY;
  const hasLiveEquities = liveEquitiesCount > 0 && Number.isFinite(equitySyncAge) && equitySyncAge >= 0 && equitySyncAge <= freshnessWindowMs;
  const hasLiveCrypto = Boolean(cryptoCache && Date.now() - cryptoCache.fetchedAt <= freshnessWindowMs);
  const mode: LiveStatusSummary['mode'] =
    hasLiveEquities && liveEquitiesCount >= Math.floor(totalEquitiesTracked * 0.6)
      ? 'Live'
      : hasLiveEquities || hasLiveCrypto
      ? 'Hybrid'
      : 'Reference Fallback';

  return {
    mode,
    activeDataSource: twelveDataHasFreshRecords && !activeDataSource.includes('Twelve Data')
      ? `${activeDataSource} + Twelve Data`
      : activeDataSource,
    lastEquitySync,
    lastCryptoSync,
    liveEquitiesCount,
    totalEquitiesCount: totalEquitiesTracked,
    liveIndicesCount,
    isSyncing,
    providers,
  };
}

function parseYahooBars(result: YahooChartResult): { bars: OHLCVBar[]; latestPrice: number; prevClose: number; changePct: number } | null {
  const timestamps = result.timestamp;
  const quote = result.indicators?.quote?.[0];
  if (!timestamps || !quote || !quote.close || timestamps.length < 2) return null;

  const byDate = new Map<string, OHLCVBar>();
  for (let i = 0; i < timestamps.length; i++) {
    const o = quote.open?.[i];
    const h = quote.high?.[i];
    const l = quote.low?.[i];
    const c = quote.close?.[i];
    const v = quote.volume?.[i] ?? 0;
    if (o == null || h == null || l == null || c == null || h <= 0 || l <= 0 || c <= 0) continue;
    const dateStr = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
    const high = Math.max(h, o, c);
    const low = Math.min(l, o, c);
    byDate.set(dateStr, {
      time: dateStr,
      open: Number(o.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(c.toFixed(2)),
      volume: Math.max(0, Math.round(v)),
      vwap: Number(((high + low + c) / 3).toFixed(2)),
    });
  }

  const bars = Array.from(byDate.values()).sort((a, b) => a.time.localeCompare(b.time));
  if (bars.length < 2) return null;

  const lastBar = bars[bars.length - 1];
  const prevBar = bars[bars.length - 2];
  const latestPrice = result.meta?.regularMarketPrice && result.meta.regularMarketPrice > 0
    ? Number(result.meta.regularMarketPrice.toFixed(2))
    : lastBar.close;

  // Keep final bar aligned with live regular market price
  lastBar.close = latestPrice;
  if (latestPrice > lastBar.high) lastBar.high = latestPrice;
  if (latestPrice < lastBar.low) lastBar.low = latestPrice;

  const prevClose = prevBar.close;
  const changePct = prevClose > 0 ? Number((((latestPrice - prevClose) / prevClose) * 100).toFixed(2)) : 0;

  return { bars, latestPrice, prevClose, changePct };
}

export async function fetchYahooChart(symbol: string, range = '1y'): Promise<{ bars: OHLCVBar[]; latestPrice: number; prevClose: number; changePct: number } | null> {
  const safeSymbol = symbol.trim().toUpperCase();
  if (!/^[A-Z0-9^.=/-]{1,12}$/.test(safeSymbol)) return null;

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(safeSymbol)}?range=${encodeURIComponent(range)}&interval=1d`;
  const resp = await fetchWithResilience(url, { headers: YF_HEADERS }, { providerId: 'yahoo', timeoutMs: 7_000, maxAttempts: 2 });
  if (!resp.ok) return null;
  const json = (await resp.json()) as { chart?: { result?: YahooChartResult[] } };
  const result = json.chart?.result?.[0];
  if (!result) return null;
  return parseYahooBars(result);
}

async function runWithConcurrency<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const current = items[idx++];
      try {
        await fn(current);
      } catch {
        // Individual ticker error does not abort batch sync
      }
    }
  });
  await Promise.all(workers);
}

export async function syncLiveEquitiesAndIndices(
  tickers: string[],
  onUpdated?: () => void
): Promise<{ equitiesSynced: number; indicesSynced: number }> {
  if (isSyncing) return { equitiesSynced: liveEquitiesCount, indicesSynced: liveIndicesCount };
  isSyncing = true;
  liveIndexSymbols.clear();
  totalEquitiesTracked = tickers.length;
  const t0 = Date.now();
  let equitiesSynced = 0;
  let indicesSynced = 0;
  let barsPersisted = 0;
  let persistenceFailures = 0;

  try {
    // 1. Sync indices & SPY benchmark
    const indexSymbols = Object.keys(INDEX_YF_MAP);
    await runWithConcurrency(indexSymbols, 4, async (sym) => {
      const yfSym = INDEX_YF_MAP[sym];
      const parsed = await fetchYahooChart(yfSym, '1y');
      if (!parsed) return;
      liveIndexSymbols.add(sym);

      const idxEntry = MARKET_INDICES.find((m) => m.symbol === sym);
      if (idxEntry) {
        idxEntry.price = parsed.latestPrice;
        idxEntry.changePct = parsed.changePct;
        const closes = parsed.bars.map((b) => b.close);
        const sma50 = closes.slice(-50).reduce((a, b) => a + b, 0) / Math.min(50, closes.length);
        idxEntry.trend = sym === 'VIX'
          ? parsed.latestPrice < 18 ? 'Bullish' : parsed.latestPrice > 24 ? 'Bearish' : 'Neutral'
          : parsed.latestPrice >= sma50 ? 'Bullish' : 'Bearish';
        if (closes.length >= 21) {
          const ret20 = ((closes[closes.length - 1] - closes[closes.length - 21]) / closes[closes.length - 21]) * 100;
          idxEntry.rs20d = Number(ret20.toFixed(2));
        }
      }

      if (sym === 'SPY' && parsed.bars.length >= 60) {
        SPY_BARS.splice(0, SPY_BARS.length, ...parsed.bars.slice(-210));
      }
      indicesSynced++;
    });

    // 2. Sync sector ETF performance from Yahoo Finance
    const spyBarsLen = SPY_BARS.length;
    await runWithConcurrency(SECTOR_ROTATION, 4, async (sec) => {
      const parsed = await fetchYahooChart(sec.etf, '3mo');
      if (!parsed || parsed.bars.length < 22) return;
      const closes = parsed.bars.map((b) => b.close);
      const last = closes[closes.length - 1];
      const prev1 = closes[closes.length - 2];
      const prev5 = closes[Math.max(0, closes.length - 6)];
      const prev21 = closes[Math.max(0, closes.length - 22)];
      sec.change1d = Number((((last - prev1) / prev1) * 100).toFixed(2));
      sec.change1w = Number((((last - prev5) / prev5) * 100).toFixed(2));
      sec.change1m = Number((((last - prev21) / prev21) * 100).toFixed(2));
      sec.flowRegime = sec.change1m > 1.5 ? 'Accumulation' : sec.change1m < -1.5 ? 'Distribution' : 'Neutral';
    });
    // Re-rank sectors by 1M return
    const ranked = [...SECTOR_ROTATION].sort((a, b) => b.change1m - a.change1m);
    ranked.forEach((s, i) => {
      const orig = SECTOR_ROTATION.find((x) => x.etf === s.etf);
      if (orig) orig.rsRank = i + 1;
    });

    // 3. Sync all equity OHLCV bars (210 trailing trading days)
    await runWithConcurrency(tickers, 6, async (ticker) => {
      const parsed = await fetchYahooChart(ticker, '1y');
      if (!parsed || parsed.bars.length < 30) return;
      try {
        const persisted = await persistYahooDailyBars({ symbol: ticker, bars: parsed.bars });
        if (persisted) barsPersisted += persisted.inserted + persisted.unchanged;
      } catch {
        // Keep provider availability separate from persistence health; readiness reports DB failure.
        persistenceFailures++;
      }
      GENERATED_BARS_CACHE[ticker] = parsed.bars.slice(-Math.max(210, Math.min(252, spyBarsLen || 210)));
      liveSyncedTickers.add(ticker.toUpperCase());
      equitiesSynced++;
    });

    const elapsed = Date.now() - t0;
    const nowIso = new Date().toISOString();
    liveEquitiesCount = equitiesSynced;
    liveIndicesCount = indicesSynced;
    if (equitiesSynced > 0 || indicesSynced > 0) {
      lastEquitySync = nowIso;
      liveTimestamp = nowIso;
      activeDataSource = `Live Yahoo Finance (${equitiesSynced}/${tickers.length} equities)`;
      updateProvider('yahoo', {
        status: equitiesSynced >= Math.floor(tickers.length * 0.6) ? 'Live' : 'Degraded',
        latencyMs: Math.round(elapsed / Math.max(1, equitiesSynced + indicesSynced)),
        lastSync: nowIso,
        recordsLoaded: equitiesSynced + indicesSynced + SECTOR_ROTATION.length,
        note: `${equitiesSynced}/${tickers.length} equities, ${indicesSynced} indices, ${SECTOR_ROTATION.length} sector ETFs live; ${barsPersisted} daily bars persisted${persistenceFailures ? `; ${persistenceFailures} persistence batches failed` : ''}${!process.env.DATABASE_URL ? '; PostgreSQL persistence disabled (DATABASE_URL missing)' : ''}`,
      });
      if (onUpdated) onUpdated();
    } else {
      updateProvider('yahoo', {
        status: 'Unreachable',
        latencyMs: elapsed,
        note: 'Yahoo Finance request failed; serving reference snapshot fallback',
      });
    }
  } finally {
    isSyncing = false;
  }

  return { equitiesSynced, indicesSynced };
}

export async function syncSingleSecurityLive(ticker: string, onUpdated?: () => void): Promise<boolean> {
  const tk = ticker.trim().toUpperCase();
  const parsed = await fetchYahooChart(tk, '1y');
  if (!parsed || parsed.bars.length < 30) return false;
  if (process.env.DATABASE_URL) {
    try { await persistYahooDailyBars({ symbol: tk, bars: parsed.bars }); }
    catch { updateProvider('yahoo', { note: `Live ${tk} data received, but PostgreSQL persistence failed.` }); }
  }
  GENERATED_BARS_CACHE[tk] = parsed.bars.slice(-210);
  liveSyncedTickers.add(tk);
  liveEquitiesCount = liveSyncedTickers.size;
  liveTimestamp = new Date().toISOString();
  lastEquitySync = liveTimestamp;
  updateProvider('yahoo', {
    status: 'Live',
    lastSync: liveTimestamp,
    recordsLoaded: liveSyncedTickers.size,
    note: `${liveSyncedTickers.size} individual equity quotes/bars verified`,
  });
  if (onUpdated) onUpdated();
  return true;
}

export async function fetchLiveCrypto(force = false): Promise<LiveCryptoResponse> {
  const ttlMs = 60_000;
  if (!force && cryptoCache && Date.now() - cryptoCache.fetchedAt < ttlMs) {
    return cryptoCache.data;
  }

  const nowIso = new Date().toISOString();
  const sourcesActive: string[] = [];

  // 1. CoinGecko global + top 25 markets
  let globalData: LiveCryptoResponse['global'] = null;
  let assets: LiveCryptoAsset[] = [];
  const cgStart = Date.now();
  try {
    const [gRes, mRes] = await Promise.all([
      fetchWithResilience('https://api.coingecko.com/api/v3/global', {}, { providerId: 'coingecko', timeoutMs: 7_000, maxAttempts: 2 }),
      fetchWithResilience(
        'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=25&page=1&sparkline=true&price_change_percentage=24h,7d',
        {},
        { providerId: 'coingecko', timeoutMs: 8_000, maxAttempts: 2 },
      ),
    ]);
    if (gRes.ok) {
      const gj = (await gRes.json()) as {
        data?: {
          total_market_cap?: { usd?: number };
          total_volume?: { usd?: number };
          market_cap_percentage?: { btc?: number; eth?: number };
          market_cap_change_percentage_24h_usd?: number;
          active_cryptocurrencies?: number;
        };
      };
      if (gj.data) {
        globalData = {
          totalMarketCapUsd: gj.data.total_market_cap?.usd ?? 0,
          totalVolume24hUsd: gj.data.total_volume?.usd ?? 0,
          btcDominancePct: Number((gj.data.market_cap_percentage?.btc ?? 0).toFixed(2)),
          ethDominancePct: Number((gj.data.market_cap_percentage?.eth ?? 0).toFixed(2)),
          marketCapChange24hPct: Number((gj.data.market_cap_change_percentage_24h_usd ?? 0).toFixed(2)),
          activeCryptos: gj.data.active_cryptocurrencies ?? 0,
        };
      }
    }
    if (mRes.ok) {
      const list = (await mRes.json()) as Array<{
        id: string;
        symbol: string;
        name: string;
        image: string;
        current_price: number;
        market_cap: number;
        market_cap_rank: number;
        total_volume: number;
        price_change_percentage_24h?: number;
        price_change_percentage_7d_in_currency?: number;
        high_24h?: number;
        low_24h?: number;
        ath?: number;
        ath_change_percentage?: number;
        circulating_supply?: number;
        sparkline_in_7d?: { price?: number[] };
      }>;
      assets = list
        .map((c) => {
          const quote = normalizeQuoteCandidate({ symbol: c.symbol, source: 'CoinGecko', price: c.current_price });
          if (!quote) return null;
          return {
            id: c.id,
            symbol: quote.symbol,
            name: c.name,
            image: c.image,
            price: quote.price,
            marketCap: c.market_cap ?? 0,
            marketCapRank: c.market_cap_rank ?? 0,
            volume24h: c.total_volume ?? 0,
            change24hPct: Number((c.price_change_percentage_24h ?? 0).toFixed(2)),
            change7dPct: Number((c.price_change_percentage_7d_in_currency ?? 0).toFixed(2)),
            high24h: c.high_24h ?? 0,
            low24h: c.low_24h ?? 0,
            ath: c.ath ?? 0,
            athChangePct: Number((c.ath_change_percentage ?? 0).toFixed(2)),
            circulatingSupply: Math.round(c.circulating_supply ?? 0),
            sparkline7d: (c.sparkline_in_7d?.price ?? []).filter((_, idx) => idx % 4 === 0),
            source: 'CoinGecko' as const,
          };
        })
        .filter((asset): asset is LiveCryptoAsset => asset !== null);
      sourcesActive.push('CoinGecko');
      updateProvider('coingecko', {
        status: 'Live',
        latencyMs: Date.now() - cgStart,
        lastSync: nowIso,
        recordsLoaded: assets.length,
        note: `Top ${assets.length} coins & global dominance live`,
      });
    } else {
      updateProvider('coingecko', {
        status: 'Degraded',
        latencyMs: Date.now() - cgStart,
        note: `HTTP ${mRes.status} from CoinGecko (rate limited?)`,
      });
    }
  } catch (err) {
    updateProvider('coingecko', {
      status: 'Unreachable',
      note: err instanceof Error ? err.message : 'CoinGecko fetch failed',
    });
  }

  // 2. Coinbase Exchange & Binance cross-venue spot check
  const cbPrices = new Map<string, { price: number; bid: number; ask: number }>();
  const bnPrices = new Map<string, { price: number; change24h: number }>();
  const cmcPrices = new Map<string, number>();

  const cbStart = Date.now();
  await Promise.all(
    CRYPTO_PAIRS.map(async (pair) => {
      try {
        const r = await fetchWithResilience(`https://api.exchange.coinbase.com/products/${pair.cbProduct}/ticker`, {
          headers: { 'User-Agent': 'MeridianTerminal/2.0' },
        }, { providerId: 'coinbase', timeoutMs: 5_000, maxAttempts: 2 });
        if (!r.ok) return;
        const j = (await r.json()) as { price?: string; bid?: string; ask?: string };
        const quote = normalizeQuoteCandidate({
          symbol: pair.symbol, source: 'Coinbase', price: j.price,
          bid: j.bid ?? j.price, ask: j.ask ?? j.price,
        });
        if (quote) {
          cbPrices.set(pair.symbol, {
            price: quote.price,
            bid: quote.bid ?? quote.price,
            ask: quote.ask ?? quote.price,
          });
        }
      } catch {
        // Ignore single pair error
      }
    })
  );
  if (cbPrices.size > 0) {
    sourcesActive.push('Coinbase');
    updateProvider('coinbase', {
      status: 'Live',
      latencyMs: Date.now() - cbStart,
      lastSync: nowIso,
      recordsLoaded: cbPrices.size,
      note: `${cbPrices.size}/${CRYPTO_PAIRS.length} USD orderbook tickers live`,
    });
  } else {
    updateProvider('coinbase', { status: 'Unreachable', note: 'Coinbase ticker requests failed' });
  }

  const bnStart = Date.now();
  await Promise.all(
    CRYPTO_PAIRS.map(async (pair) => {
      try {
        const r = await fetchWithResilience(`https://api.binance.com/api/v3/ticker/24hr?symbol=${pair.bnSymbol}`, {}, {
          providerId: 'binance', timeoutMs: 5_000, maxAttempts: 2,
        });
        if (!r.ok) return;
        const j = (await r.json()) as { lastPrice?: string; priceChangePercent?: string };
        const quote = normalizeQuoteCandidate({ symbol: pair.symbol, source: 'Binance', price: j.lastPrice });
        if (quote) {
          const change24h = Number(j.priceChangePercent ?? 0);
          bnPrices.set(pair.symbol, {
            price: quote.price,
            change24h: Number.isFinite(change24h) ? change24h : 0,
          });
        }
      } catch {
        // Ignore single pair error
      }
    })
  );
  if (bnPrices.size > 0) {
    sourcesActive.push('Binance');
    updateProvider('binance', {
      status: 'Live',
      latencyMs: Date.now() - bnStart,
      lastSync: nowIso,
      recordsLoaded: bnPrices.size,
      note: `${bnPrices.size}/${CRYPTO_PAIRS.length} USDT 24h liquidity feeds live`,
    });
  } else {
    updateProvider('binance', { status: 'Unreachable', note: 'Binance ticker requests failed' });
  }

  // 3. Optional CoinMarketCap Pro verification (when API key is provided)
  const cmcKey = process.env.COINMARKETCAP_API_KEY;
  if (cmcKey) {
    const cmcStart = Date.now();
    try {
      const syms = CRYPTO_PAIRS.map((p) => p.symbol).join(',');
      const r = await fetchWithResilience(`https://pro-api.coinmarketcap.com/v1/cryptocurrency/quotes/latest?symbol=${syms}&convert=USD`, {
        headers: { 'X-CMC_PRO_API_KEY': cmcKey, Accept: 'application/json' },
      }, { providerId: 'coinmarketcap', timeoutMs: 6_000, maxAttempts: 2 });
      if (r.ok) {
        const j = (await r.json()) as { data?: Record<string, { quote?: { USD?: { price?: number } } }> };
        for (const p of CRYPTO_PAIRS) {
          const val = j.data?.[p.symbol]?.quote?.USD?.price;
          const quote = normalizeQuoteCandidate({ symbol: p.symbol, source: 'CoinMarketCap', price: val });
          if (quote) cmcPrices.set(p.symbol, quote.price);
        }
        sourcesActive.push('CoinMarketCap');
        updateProvider('coinmarketcap', {
          status: cmcPrices.size > 0 ? 'Live' : 'Degraded',
          latencyMs: Date.now() - cmcStart,
          lastSync: nowIso,
          recordsLoaded: cmcPrices.size,
          note: cmcPrices.size > 0 ? `${cmcPrices.size} quotes accepted via CoinMarketCap Pro` : 'No valid quote records returned by CoinMarketCap Pro',
        });
      } else {
        updateProvider('coinmarketcap', { status: 'Degraded', note: `HTTP ${r.status} from CoinMarketCap Pro` });
      }
    } catch (err) {
      updateProvider('coinmarketcap', { status: 'Unreachable', note: err instanceof Error ? err.message : 'CMC error' });
    }
  }

  const crossVenue: CrossVenueCryptoQuote[] = CRYPTO_PAIRS.map((pair) => {
    const cg = assets.find((a) => a.id === pair.cgId)?.price ?? null;
    const cb = cbPrices.get(pair.symbol) ?? null;
    const bn = bnPrices.get(pair.symbol) ?? null;
    const cmc = cmcPrices.get(pair.symbol) ?? null;
    const prices = validPositivePrices([cg, cb?.price ?? null, bn?.price ?? null, cmc]);
    let maxSpreadBps: number | null = null;
    if (prices.length >= 2) {
      const minP = Math.min(...prices);
      const maxP = Math.max(...prices);
      maxSpreadBps = Number((((maxP - minP) / minP) * 10000).toFixed(1));
    }
    const consensus = assessCrossVenueConsensus([
      { source: 'CoinGecko', price: cg },
      { source: 'Coinbase', price: cb?.price ?? null },
      { source: 'Binance', price: bn?.price ?? null },
      { source: 'CoinMarketCap', price: cmc },
    ]);
    return {
      symbol: pair.symbol,
      coinGeckoPrice: cg,
      coinbasePrice: cb?.price ?? null,
      coinbaseBid: cb?.bid ?? null,
      coinbaseAsk: cb?.ask ?? null,
      binancePrice: bn?.price ?? null,
      binanceChange24hPct: bn?.change24h ?? null,
      coinMarketCapPrice: cmc,
      maxSpreadBps,
      ...consensus,
      updatedAt: nowIso,
    };
  });

  const payload: LiveCryptoResponse = {
    global: globalData,
    assets,
    crossVenue,
    sourcesActive,
    updatedAt: nowIso,
  };

  if (assets.length > 0 || cbPrices.size > 0 || bnPrices.size > 0) {
    lastCryptoSync = nowIso;
    cryptoCache = { data: payload, fetchedAt: Date.now() };
  } else if (cryptoCache) {
    return cryptoCache.data;
  }

  return payload;
}

export async function fetchCryptoChart(coinId: string, days = 30): Promise<Array<{ date: string; price: number; volume: number }>> {
  const safeId = coinId.trim().toLowerCase();
  if (!/^[a-z0-9-]{2,40}$/.test(safeId)) return [];
  const safeDays = [7, 30, 90, 180, 365].includes(days) ? days : 30;
  const r = await fetchWithResilience(`https://api.coingecko.com/api/v3/coins/${safeId}/market_chart?vs_currency=usd&days=${safeDays}`, {}, {
    providerId: 'coingecko', timeoutMs: 8_000, maxAttempts: 2,
  });
  if (!r.ok) return [];
  const j = (await r.json()) as { prices?: Array<[number, number]>; total_volumes?: Array<[number, number]> };
  const prices = j.prices ?? [];
  const vols = j.total_volumes ?? [];
  const stride = Math.max(1, Math.floor(prices.length / 90));
  const out: Array<{ date: string; price: number; volume: number }> = [];
  for (let i = 0; i < prices.length; i += stride) {
    const [ts, p] = prices[i];
    out.push({
      date: new Date(ts).toISOString().slice(0, safeDays <= 7 ? 16 : 10),
      price: Number(p.toFixed(p >= 10 ? 2 : 4)),
      volume: Math.round((vols[i]?.[1] ?? 0) / 1_000_000),
    });
  }
  return out;
}

async function resolveCik(ticker: string): Promise<string | null> {
  const tk = ticker.trim().toUpperCase();
  if (STATIC_CIK_MAP[tk]) return STATIC_CIK_MAP[tk];

  if (!cikDirectoryCache || Date.now() - cikDirectoryCache.fetchedAt > 86_400_000) {
    try {
      const r = await fetch('https://www.sec.gov/files/company_tickers.json', {
        headers: { 'User-Agent': SEC_UA },
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) {
        const j = (await r.json()) as Record<string, { cik_str: number; ticker: string }>;
        const map: Record<string, string> = {};
        for (const entry of Object.values(j)) {
          map[entry.ticker.toUpperCase()] = String(entry.cik_str).padStart(10, '0');
        }
        cikDirectoryCache = { map, fetchedAt: Date.now() };
      }
    } catch {
      return null;
    }
  }
  return cikDirectoryCache?.map[tk] ?? null;
}

export async function fetchSecEdgarFilings(ticker: string): Promise<SecEdgarResponse> {
  const tk = ticker.trim().toUpperCase();
  const cached = secCache.get(tk);
  if (cached && Date.now() - cached.fetchedAt < 300_000) {
    return cached.data;
  }

  const nowIso = new Date().toISOString();
  const cik = await resolveCik(tk);
  if (!cik) {
    return {
      ticker: tk,
      cik: null,
      entityName: null,
      sicDescription: null,
      filings: [],
      source: 'SEC EDGAR (data.sec.gov)',
      updatedAt: nowIso,
      error: `CIK not found in SEC EDGAR directory for ${tk}`,
    };
  }

  const t0 = Date.now();
  try {
    const r = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
      headers: { 'User-Agent': SEC_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      throw new Error(`SEC EDGAR returned HTTP ${r.status}`);
    }
    const j = (await r.json()) as {
      name?: string;
      sicDescription?: string;
      filings?: {
        recent?: {
          form?: string[];
          filingDate?: string[];
          reportDate?: string[];
          accessionNumber?: string[];
          primaryDocument?: string[];
          primaryDocDescription?: string[];
          isXBRL?: number[];
        };
      };
    };

    const rec = j.filings?.recent;
    const forms = rec?.form ?? [];
    const cikNum = String(Number(cik));
    const interesting = new Set(['10-K', '10-Q', '8-K', 'DEF 14A', 'S-3', '4', '13F-HR', '20-F', '6-K']);
    const filings: SecEdgarFiling[] = [];

    for (let i = 0; i < forms.length && filings.length < 18; i++) {
      const form = forms[i];
      if (!interesting.has(form)) continue;
      const acc = rec?.accessionNumber?.[i] ?? '';
      const accNoDash = acc.replace(/-/g, '');
      const doc = rec?.primaryDocument?.[i] ?? '';
      const url = doc
        ? `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accNoDash}/${doc}`
        : `https://www.sec.gov/edgar/browse/?CIK=${cik}`;
      filings.push({
        form,
        filingDate: rec?.filingDate?.[i] ?? '',
        reportDate: rec?.reportDate?.[i] ?? '',
        accessionNumber: acc,
        primaryDocument: doc,
        description: rec?.primaryDocDescription?.[i] || `${form} filing`,
        url,
        isXBRL: Boolean(rec?.isXBRL?.[i]),
      });
    }

    const result: SecEdgarResponse = {
      ticker: tk,
      cik,
      entityName: j.name ?? null,
      sicDescription: j.sicDescription ?? null,
      filings,
      source: 'SEC EDGAR (data.sec.gov)',
      updatedAt: nowIso,
    };
    secCache.set(tk, { data: result, fetchedAt: Date.now() });
    updateProvider('sec_edgar', {
      status: 'Live',
      latencyMs: Date.now() - t0,
      lastSync: nowIso,
      recordsLoaded: filings.length,
      note: `Official SEC EDGAR submissions verified (${tk})`,
    });
    return result;
  } catch (err) {
    updateProvider('sec_edgar', {
      status: 'Degraded',
      note: err instanceof Error ? err.message : 'SEC EDGAR request failed',
    });
    return {
      ticker: tk,
      cik,
      entityName: null,
      sicDescription: null,
      filings: [],
      source: 'SEC EDGAR (data.sec.gov)',
      updatedAt: nowIso,
      error: err instanceof Error ? err.message : 'SEC EDGAR fetch error',
    };
  }
}
