import crypto from 'node:crypto';
import { pool } from '../../src/db/index.ts';
import { resolveSecurityPermanentId } from './liveMarketService.ts';

type JsonRecord = Record<string, any>;
type Snapshot = { dataset_id: string; source_record_id: string; observed_at: Date | string; available_at: Date | string; payload: unknown };
const API_ROOT = 'https://financialmodelingprep.com/stable';
const syncCache = new Map<string, number>();
let calendarCacheRows: JsonRecord[] = [];
let calendarCacheAt = 0;
let calendarCacheObservedAt: string | null = null;
let activeSync: Promise<FmpPITSyncResult> | null = null;

export interface FmpPITSyncResult {
  available: boolean;
  symbolsVisited: number;
  snapshotsInserted: number;
  annualEstimateSnapshots: number;
  quarterlyEstimateSnapshots: number;
  earningsCalendarSnapshots: number;
  errors: Array<{ ticker: string; message: string }>;
  reason?: string;
}

function finiteOrNull(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (value === '' || value === null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function parsePayload(value: unknown): any {
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value;
}
function dateOnly(value: string): string {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw new Error('FMP snapshot time must be valid.');
  return parsed.toISOString().slice(0, 10);
}
function payloadHash(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 20);
}
function nearestEstimate(payload: unknown, asOf: string): JsonRecord | null {
  const rows = Array.isArray(parsePayload(payload)) ? parsePayload(payload) as JsonRecord[] : [];
  const cutoff = dateOnly(asOf);
  return rows.filter(row => typeof row.date === 'string' && row.date > cutoff &&
      (finiteOrNull(row.revenueAvg) !== null || finiteOrNull(row.epsAvg) !== null))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))[0] ?? null;
}
function pctChange(current: number | null, previous: number | null): number | null {
  return current === null || previous === null || Math.abs(previous) < 1e-12 ? null : current / previous - 1;
}

/** Pure transformation for reproducible tests; all inputs must already be PIT-filtered snapshots. */
export function buildFmpPITFeatureValues(input: {
  annualCurrent?: unknown;
  annualPrior?: unknown;
  quarterlyCurrent?: unknown;
  calendarCurrent?: unknown;
  asOf: string;
}) {
  const current = nearestEstimate(input.annualCurrent, input.asOf);
  const prior = current ? (Array.isArray(parsePayload(input.annualPrior))
    ? (parsePayload(input.annualPrior) as JsonRecord[]).find(row => row.date === current.date) ?? null
    : null) : null;
  const revenue = finiteOrNull(current?.revenueAvg);
  const eps = finiteOrNull(current?.epsAvg);
  const revenueLow = finiteOrNull(current?.revenueLow);
  const revenueHigh = finiteOrNull(current?.revenueHigh);
  const revenuePrior = finiteOrNull(prior?.revenueAvg);
  const epsPrior = finiteOrNull(prior?.epsAvg);
  const analystsRevenue = finiteOrNull(current?.numAnalystsRevenue);
  const analystsEps = finiteOrNull(current?.numAnalystsEps);
  const dispersion = revenue !== null && revenue !== 0 && revenueLow !== null && revenueHigh !== null
    ? (revenueHigh - revenueLow) / Math.abs(revenue) * 100 : null;
  const quarter = nearestEstimate(input.quarterlyCurrent, input.asOf);
  const quarterEps = finiteOrNull(quarter?.epsAvg);
  const calendar = Array.isArray(parsePayload(input.calendarCurrent))
    ? parsePayload(input.calendarCurrent) as JsonRecord[] : [];
  const cutoff = new Date(input.asOf).getTime();
  const nextEarnings = calendar.filter(row => typeof row.date === 'string' &&
      Number.isFinite(Date.parse(row.date + 'T00:00:00.000Z')) &&
      Date.parse(row.date + 'T00:00:00.000Z') >= cutoff)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))[0] ?? null;
  const daysToEarnings = nextEarnings
    ? (Date.parse(nextEarnings.date + 'T00:00:00.000Z') - cutoff) / 86_400_000 : null;
  return {
    fmpAnalystEstimatesAvailable: current ? 1 : 0,
    fmpForwardRevenueConsensus: revenue,
    fmpForwardEpsConsensus: eps,
    fmpForwardRevenueRevision: pctChange(revenue, revenuePrior),
    fmpForwardEpsRevision: pctChange(eps, epsPrior),
    fmpAnalystCount: analystsRevenue === null && analystsEps === null
      ? null : Math.max(analystsRevenue ?? 0, analystsEps ?? 0),
    fmpRevenueEstimateDispersionPct: dispersion,
    fmpNextQuarterEpsConsensus: quarterEps,
    fmpDaysToNextEarnings: daysToEarnings,
    fmpNextEarningsDate: nextEarnings?.date ?? null,
    fmpCatalystType: nextEarnings ? 'EARNINGS' : null,
  } satisfies Record<string, number | string | null>;
}

async function requestFmp(path: string, params: Record<string, string>, apiKey: string): Promise<unknown> {
  const url = new URL(API_ROOT + '/' + path);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set('apikey', apiKey);
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error('FMP ' + path + ' returned HTTP ' + response.status + '.');
  const data = await response.json();
  if (data && typeof data === 'object' && !Array.isArray(data) && ('Error Message' in data || 'error' in data)) {
    throw new Error('FMP rejected the request or plan entitlement: ' + String((data as JsonRecord)['Error Message'] ?? (data as JsonRecord).error).slice(0, 240));
  }
  return data;
}

async function insertSnapshot(input: {
  permanentId: string; ticker: string; datasetId: string; observedAt: string; payload: unknown;
}) {
  const hash = payloadHash(input.payload);
  const sourceRecordId = input.ticker + ':' + input.datasetId + ':' + dateOnly(input.observedAt) + ':' + hash;
  const id = crypto.createHash('sha256').update('FMP|' + input.permanentId + '|' + sourceRecordId).digest('hex');
  const result = await pool.query(
    'INSERT INTO pit_external_source_snapshots ' +
    '(id,permanent_id,ticker,vendor,dataset_id,source_record_id,observed_at,available_at,payload) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,statement_timestamp(),statement_timestamp(),$7::jsonb) ' +
    'ON CONFLICT (vendor,dataset_id,permanent_id,source_record_id) DO NOTHING RETURNING id',
    [id, input.permanentId, input.ticker, 'FMP', input.datasetId, sourceRecordId, JSON.stringify(input.payload)],
  );
  return result.rowCount ?? 0;
}

/** Store prospective daily snapshots. Vendor data is never backdated before first observation by this app. */
export async function syncFmpPITSnapshots(tickers: string[], asOf = new Date().toISOString()): Promise<FmpPITSyncResult> {
  const apiKey = process.env.FMP_API_KEY?.trim();
  if (!apiKey) return {
    available: false, symbolsVisited: 0, snapshotsInserted: 0,
    annualEstimateSnapshots: 0, quarterlyEstimateSnapshots: 0, earningsCalendarSnapshots: 0,
    errors: [], reason: 'FMP_API_KEY is not configured; SEC fundamentals remain available, while analyst consensus and earnings-calendar features are null.',
  };
  const observed = new Date(asOf);
  if (!Number.isFinite(observed.getTime()) || observed.getTime() > Date.now() + 5_000) throw new Error('FMP asOf must be a valid non-future timestamp.');
  if (activeSync) return activeSync;
  activeSync = (async () => {
    const errors: Array<{ ticker: string; message: string }> = [];
    let snapshotsInserted = 0, annualEstimateSnapshots = 0, quarterlyEstimateSnapshots = 0, earningsCalendarSnapshots = 0;
    const today = dateOnly(asOf);
    const to = new Date(observed.getTime() + 89 * 86_400_000).toISOString().slice(0, 10);
    let calendarRows: JsonRecord[] = calendarCacheRows;
    let calendarObservedAt: string | null = calendarCacheObservedAt;
    let calendarError: string | null = null;
    if (!calendarObservedAt || Date.now() - calendarCacheAt >= 20 * 60 * 60 * 1000) {
      try {
        const data = await requestFmp('earnings-calendar', { from: today, to, page: '0', includeReportTimes: 'false' }, apiKey);
        calendarRows = Array.isArray(data) ? data as JsonRecord[] : [];
        calendarObservedAt = new Date().toISOString();
        calendarCacheRows = calendarRows;
        calendarCacheObservedAt = calendarObservedAt;
        calendarCacheAt = Date.now();
      } catch (error) {
        calendarError = error instanceof Error ? error.message : 'FMP earnings calendar failed.';
      }
    }
    let next = 0;
    const workers = Array.from({ length: 3 }, async () => {
      while (next < tickers.length) {
        const ticker = tickers[next++].trim().toUpperCase();
        if (!ticker) continue;
        if (Date.now() - (syncCache.get(ticker) ?? 0) < 20 * 60 * 60 * 1000) continue;
        try {
          const identity = await resolveSecurityPermanentId(ticker);
          if (identity.identity !== 'SEC_CIK' || !identity.permanentId) continue;
          const prior = await pool.query(
            'SELECT dataset_id, MAX(observed_at) AS latest FROM pit_external_source_snapshots ' +
            'WHERE permanent_id=$1 AND vendor=$2 AND dataset_id IN ($3,$4) GROUP BY dataset_id',
            [identity.permanentId, 'FMP', 'analyst-estimates-annual', 'analyst-estimates-quarterly'],
          );
          const recentByDataset = new Map<string, number>();
          for (const row of prior.rows ?? []) recentByDataset.set(row.dataset_id, row.latest ? new Date(row.latest).getTime() : 0);
          const estimatesRecent = ['analyst-estimates-annual', 'analyst-estimates-quarterly']
            .every(dataset => Date.now() - (recentByDataset.get(dataset) ?? 0) < 20 * 60 * 60 * 1000);
          if (!estimatesRecent) {
            const [annual, quarterly] = await Promise.all([
              requestFmp('analyst-estimates', { symbol: ticker, period: 'annual', page: '0', limit: '10' }, apiKey),
              requestFmp('analyst-estimates', { symbol: ticker, period: 'quarter', page: '0', limit: '10' }, apiKey),
            ]);
            if (!Array.isArray(annual) || !Array.isArray(quarterly)) throw new Error('FMP analyst-estimates response was not an array.');
            const estimateObservedAt = new Date().toISOString();
            snapshotsInserted += await insertSnapshot({ permanentId: identity.permanentId, ticker, datasetId: 'analyst-estimates-annual', observedAt: estimateObservedAt, payload: annual });
            annualEstimateSnapshots++;
            snapshotsInserted += await insertSnapshot({ permanentId: identity.permanentId, ticker, datasetId: 'analyst-estimates-quarterly', observedAt: estimateObservedAt, payload: quarterly });
            quarterlyEstimateSnapshots++;
          }
          if (!calendarError && calendarObservedAt) {
            const events = calendarRows.filter(row => String(row.symbol ?? '').toUpperCase() === ticker);
            snapshotsInserted += await insertSnapshot({ permanentId: identity.permanentId, ticker, datasetId: 'earnings-calendar', observedAt: calendarObservedAt, payload: events });
            earningsCalendarSnapshots++;
          }
          syncCache.set(ticker, Date.now());
            continue;
          }
          const [annual, quarterly] = await Promise.all([
            requestFmp('analyst-estimates', { symbol: ticker, period: 'annual', page: '0', limit: '10' }, apiKey),
            requestFmp('analyst-estimates', { symbol: ticker, period: 'quarter', page: '0', limit: '10' }, apiKey),
          ]);
          if (!Array.isArray(annual) || !Array.isArray(quarterly)) throw new Error('FMP analyst-estimates response was not an array.');
          const estimateObservedAt = new Date().toISOString();
          snapshotsInserted += await insertSnapshot({ permanentId: identity.permanentId, ticker, datasetId: 'analyst-estimates-annual', observedAt: estimateObservedAt, payload: annual });
          annualEstimateSnapshots++;
          snapshotsInserted += await insertSnapshot({ permanentId: identity.permanentId, ticker, datasetId: 'analyst-estimates-quarterly', observedAt: estimateObservedAt, payload: quarterly });
          quarterlyEstimateSnapshots++;
          if (!calendarError && calendarObservedAt) {
            const events = calendarRows.filter(row => String(row.symbol ?? '').toUpperCase() === ticker);
            snapshotsInserted += await insertSnapshot({ permanentId: identity.permanentId, ticker, datasetId: 'earnings-calendar', observedAt: calendarObservedAt, payload: events });
            earningsCalendarSnapshots++;
          }
          syncCache.set(ticker, Date.now());
        } catch (error) {
          errors.push({ ticker, message: error instanceof Error ? error.message : 'FMP ingestion failed.' });
        }
      }
    });
    await Promise.all(workers);
    if (calendarError) errors.push({ ticker: '*', message: calendarError });
    return {
      available: true, symbolsVisited: tickers.length, snapshotsInserted,
      annualEstimateSnapshots, quarterlyEstimateSnapshots, earningsCalendarSnapshots, errors,
      ...(calendarError ? { reason: 'Analyst estimates may be available, but earnings calendar ingestion failed.' } : {}),
    };
  })();
  try { return await activeSync; } finally { activeSync = null; }
}

/** Read only snapshots observed no later than asOf; prior snapshots are used for genuine prospective revision deltas. */
export async function loadLatestFmpPITFeatures(
  permanentId: string, ticker: string, asOf: string,
): Promise<{ features: Record<string, number | string | null>; sourceRecordId: string | null; availableAt: string | null }> {
  let result: { rows: any[] };
  try {
    const result = await pool.query(
      'SELECT dataset_id, source_record_id, observed_at, available_at, payload ' +
      'FROM pit_external_source_snapshots WHERE permanent_id=$1 AND vendor=$2 ' +
      'AND dataset_id IN ($3,$4,$5) AND observed_at <= $6::timestamptz ' +
      'ORDER BY dataset_id, observed_at DESC, ingested_at DESC, source_record_id DESC LIMIT 90',
      [permanentId, 'FMP', 'analyst-estimates-annual', 'analyst-estimates-quarterly', 'earnings-calendar', asOf],
    );
  
  } catch {
    return {
      features: buildFmpPITFeatureValues({ asOf, annualCurrent: [], quarterlyCurrent: [], calendarCurrent: [] }),
      sourceRecordId: null, availableAt: null,
    };
  }
  const grouped = new Map<string, Snapshot[]>();
  for (const row of result.rows ?? []) {
    const item: Snapshot = row;
    grouped.set(item.dataset_id, [...(grouped.get(item.dataset_id) ?? []), item]);
  }
  const annual = grouped.get('analyst-estimates-annual') ?? [];
  const quarterly = grouped.get('analyst-estimates-quarterly') ?? [];
  const calendar = grouped.get('earnings-calendar') ?? [];
  const cutoff = new Date(asOf).getTime();
  const priorCutoff = cutoff - 25 * 86_400_000;
  const priorAnnual = annual.find(row => new Date(row.observed_at).getTime() <= priorCutoff);
  const latestAnnual = annual[0];
  const latestQuarterly = quarterly[0];
  const latestCalendar = calendar[0];
  const features = buildFmpPITFeatureValues({
    annualCurrent: latestAnnual?.payload,
    annualPrior: priorAnnual?.payload,
    quarterlyCurrent: latestQuarterly?.payload,
    calendarCurrent: latestCalendar?.payload,
    asOf,
  });
  const snapshots = [latestAnnual, priorAnnual, latestQuarterly, latestCalendar].filter((row): row is Snapshot => Boolean(row));
  const availableAt = snapshots.length
    ? new Date(Math.max(...snapshots.map(row => new Date(row.available_at).getTime()))).toISOString()
    : null;
  const sourceRecordId = snapshots.length
    ? snapshots.map(row => row.source_record_id).sort().join('|').slice(0, 240)
    : null;
  return { features, sourceRecordId, availableAt };
}
