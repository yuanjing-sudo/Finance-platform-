import type { OHLCVBar } from '../../src/types/terminal.ts';

export interface TwelveDataQuote {
  symbol: string;
  name: string;
  exchange: string;
  micCode: string;
  currency: string;
  datetime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  previousClose: number;
  change: number;
  percentChange: number;
  volume: number;
  fiftyTwoWeekLow: number;
  fiftyTwoWeekHigh: number;
  isMarketOpen: boolean;
  source: 'Twelve Data';
  fetchedAt: string;
}

export interface TwelveDataUsage {
  timestamp: string;
  currentUsage: number;
  planLimit: number;
  dailyUsage: number;
  planDailyLimit: number;
  planCategory: string;
}

const TD_BASE = 'https://api.twelvedata.com';

const quoteCache = new Map<string, { data: TwelveDataQuote; fetchedAt: number }>();
const seriesCache = new Map<string, { data: OHLCVBar[]; fetchedAt: number }>();
let usageCache: { data: TwelveDataUsage; fetchedAt: number } | null = null;
let lastLatencyMs: number | null = null;
let lastSyncIso: string | null = null;
let totalVerifiedSymbols = 0;

const QUOTE_TTL_MS = 180_000; // 3 min cache to respect 8 req/min basic tier
const SERIES_TTL_MS = 300_000; // 5 min cache
const USAGE_TTL_MS = 60_000;

export function isTwelveDataConfigured(): boolean {
  return Boolean(process.env.TWELVE_DATA_API_KEY && process.env.TWELVE_DATA_API_KEY.trim().length > 8);
}

function getApiKey(): string {
  const key = process.env.TWELVE_DATA_API_KEY?.trim();
  if (!key) {
    throw new Error('TWELVE_DATA_API_KEY is not configured. Add it in Settings > Secrets.');
  }
  return key;
}

function isSafeSymbol(symbol: string): boolean {
  return /^[A-Z0-9^.=/-]{1,14}$/.test(symbol);
}

function parseQuoteObj(raw: Record<string, unknown>, fetchedAt: string): TwelveDataQuote | null {
  if (!raw || raw.code || raw.status === 'error' || !raw.symbol) return null;
  const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const wk52 = (raw.fifty_two_week as Record<string, unknown> | undefined) ?? {};
  return {
    symbol: String(raw.symbol),
    name: String(raw.name ?? raw.symbol),
    exchange: String(raw.exchange ?? ''),
    micCode: String(raw.mic_code ?? ''),
    currency: String(raw.currency ?? 'USD'),
    datetime: String(raw.datetime ?? fetchedAt.slice(0, 10)),
    open: Number(num(raw.open).toFixed(4)),
    high: Number(num(raw.high).toFixed(4)),
    low: Number(num(raw.low).toFixed(4)),
    close: Number(num(raw.close).toFixed(4)),
    previousClose: Number(num(raw.previous_close).toFixed(4)),
    change: Number(num(raw.change).toFixed(4)),
    percentChange: Number(num(raw.percent_change).toFixed(2)),
    volume: Math.round(num(raw.volume)),
    fiftyTwoWeekLow: Number(num(wk52.low).toFixed(4)),
    fiftyTwoWeekHigh: Number(num(wk52.high).toFixed(4)),
    isMarketOpen: Boolean(raw.is_market_open),
    source: 'Twelve Data',
    fetchedAt,
  };
}

export async function fetchTwelveDataQuote(symbol: string, force = false): Promise<TwelveDataQuote | null> {
  const sym = symbol.trim().toUpperCase();
  if (!isSafeSymbol(sym)) return null;

  const cached = quoteCache.get(sym);
  if (!force && cached && Date.now() - cached.fetchedAt < QUOTE_TTL_MS) {
    return cached.data;
  }

  const results = await fetchTwelveDataQuotesBatch([sym], force);
  return results[sym] ?? null;
}

export async function fetchTwelveDataQuotesBatch(
  symbols: string[],
  force = false
): Promise<Record<string, TwelveDataQuote>> {
  const apiKey = getApiKey();
  const cleanSymbols = Array.from(
    new Set(symbols.map((s) => s.trim().toUpperCase()).filter(isSafeSymbol))
  ).slice(0, 8); // Respect basic tier per-minute limit

  const out: Record<string, TwelveDataQuote> = {};
  const toFetch: string[] = [];

  for (const sym of cleanSymbols) {
    const cached = quoteCache.get(sym);
    if (!force && cached && Date.now() - cached.fetchedAt < QUOTE_TTL_MS) {
      out[sym] = cached.data;
    } else {
      toFetch.push(sym);
    }
  }

  if (toFetch.length === 0) return out;

  const t0 = Date.now();
  const url = `${TD_BASE}/quote?symbol=${encodeURIComponent(toFetch.join(','))}&apikey=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) {
    throw new Error(`Twelve Data returned HTTP ${resp.status}`);
  }
  const json = (await resp.json()) as Record<string, unknown>;
  if (json.status === 'error' && json.message) {
    throw new Error(`Twelve Data error: ${String(json.message)}`);
  }

  const fetchedAt = new Date().toISOString();
  lastLatencyMs = Date.now() - t0;
  lastSyncIso = fetchedAt;

  if (toFetch.length === 1) {
    const parsed = parseQuoteObj(json, fetchedAt);
    if (parsed) {
      quoteCache.set(parsed.symbol.toUpperCase(), { data: parsed, fetchedAt: Date.now() });
      out[parsed.symbol.toUpperCase()] = parsed;
    }
  } else {
    for (const sym of toFetch) {
      const sub = json[sym] as Record<string, unknown> | undefined;
      if (!sub) continue;
      const parsed = parseQuoteObj(sub, fetchedAt);
      if (parsed) {
        quoteCache.set(sym, { data: parsed, fetchedAt: Date.now() });
        out[sym] = parsed;
      }
    }
  }

  totalVerifiedSymbols = quoteCache.size;
  return out;
}

export async function fetchTwelveDataTimeSeries(
  symbol: string,
  interval: '5min' | '15min' | '1h' | '1day' = '1day',
  outputsize = 60
): Promise<OHLCVBar[]> {
  const apiKey = getApiKey();
  const sym = symbol.trim().toUpperCase();
  if (!isSafeSymbol(sym)) return [];
  const safeSize = Math.max(5, Math.min(250, Math.round(outputsize)));
  const cacheKey = `${sym}_${interval}_${safeSize}`;
  const cached = seriesCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < SERIES_TTL_MS) {
    return cached.data;
  }

  const t0 = Date.now();
  const url = `${TD_BASE}/time_series?symbol=${encodeURIComponent(sym)}&interval=${interval}&outputsize=${safeSize}&apikey=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) {
    throw new Error(`Twelve Data time_series HTTP ${resp.status}`);
  }
  const json = (await resp.json()) as {
    status?: string;
    message?: string;
    values?: Array<{
      datetime: string;
      open: string;
      high: string;
      low: string;
      close: string;
      volume?: string;
    }>;
  };
  if (json.status === 'error' || !Array.isArray(json.values)) {
    throw new Error(json.message || 'Twelve Data time series unavailable');
  }

  lastLatencyMs = Date.now() - t0;
  lastSyncIso = new Date().toISOString();

  const bars: OHLCVBar[] = json.values
    .map((v) => {
      const o = Number(v.open);
      const h = Number(v.high);
      const l = Number(v.low);
      const c = Number(v.close);
      const vol = Number(v.volume ?? 0);
      return {
        time: v.datetime,
        open: Number(o.toFixed(4)),
        high: Number(h.toFixed(4)),
        low: Number(l.toFixed(4)),
        close: Number(c.toFixed(4)),
        volume: Math.max(0, Math.round(vol)),
        vwap: Number(((h + l + c) / 3).toFixed(4)),
      };
    })
    .reverse();

  seriesCache.set(cacheKey, { data: bars, fetchedAt: Date.now() });
  return bars;
}

export async function fetchTwelveDataUsage(force = false): Promise<TwelveDataUsage> {
  if (!force && usageCache && Date.now() - usageCache.fetchedAt < USAGE_TTL_MS) {
    return usageCache.data;
  }
  const apiKey = getApiKey();
  const t0 = Date.now();
  const resp = await fetch(`${TD_BASE}/api_usage?apikey=${encodeURIComponent(apiKey)}`, {
    signal: AbortSignal.timeout(7000),
  });
  if (!resp.ok) {
    throw new Error(`Twelve Data api_usage HTTP ${resp.status}`);
  }
  const j = (await resp.json()) as {
    timestamp?: string;
    current_usage?: number;
    plan_limit?: number;
    daily_usage?: number;
    plan_daily_limit?: number;
    plan_category?: string;
    message?: string;
  };
  if (j.message && typeof j.plan_limit !== 'number') {
    throw new Error(j.message);
  }
  lastLatencyMs = Date.now() - t0;
  lastSyncIso = new Date().toISOString();

  const data: TwelveDataUsage = {
    timestamp: j.timestamp ?? lastSyncIso,
    currentUsage: j.current_usage ?? 0,
    planLimit: j.plan_limit ?? 8,
    dailyUsage: j.daily_usage ?? 0,
    planDailyLimit: j.plan_daily_limit ?? 800,
    planCategory: j.plan_category ?? 'basic',
  };
  usageCache = { data, fetchedAt: Date.now() };
  return data;
}

export function getTwelveDataMeta() {
  return {
    configured: isTwelveDataConfigured(),
    latencyMs: lastLatencyMs,
    lastSync: lastSyncIso,
    cachedSymbols: totalVerifiedSymbols,
    usage: usageCache?.data ?? null,
  };
}
