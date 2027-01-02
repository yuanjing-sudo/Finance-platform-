import { and, desc, eq, lte } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import { corporateActions, delistedSecurities, pitFundamentals } from '../../src/db/schema.ts';

export interface LicensedVendorStatus {
  vendor: string;
  dataset: string;
  envVar: string;
  configured: boolean;
  status: 'Active' | 'Public Free' | 'License Required';
  notes: string;
}

const REFERENCE_DELISTED_SECURITIES = [
  {
    ticker: 'SIVB',
    companyName: 'SVB Financial Group',
    sector: 'Financials',
    exchange: 'NASDAQ',
    ipoDate: '1987-10-25',
    delistDate: '2023-03-28',
    delistReason: 'Bankruptcy',
    finalPrice: 0.42,
    peakMarketCapB: 44.6,
    cumulativeReturnPct: -99.9,
    successorTicker: null,
    sourceVendor: 'Reference Survivorship Archive',
    notes: 'Included for survivorship-bias-free banking stress tests; receivership & Chapter 11 restructuring.',
  },
  {
    ticker: 'FRCB',
    companyName: 'First Republic Bank',
    sector: 'Financials',
    exchange: 'NYSE',
    ipoDate: '2010-12-09',
    delistDate: '2023-05-02',
    delistReason: 'Regulatory',
    finalPrice: 0.25,
    peakMarketCapB: 39.8,
    cumulativeReturnPct: -99.8,
    successorTicker: 'JPM',
    sourceVendor: 'Reference Survivorship Archive',
    notes: 'Seized by FDIC and acquired in assisted transaction by JPMorgan Chase.',
  },
  {
    ticker: 'TWTR',
    companyName: 'Twitter Inc.',
    sector: 'Communication Services',
    exchange: 'NYSE',
    ipoDate: '2013-11-07',
    delistDate: '2022-10-28',
    delistReason: 'Take-Private',
    finalPrice: 54.2,
    peakMarketCapB: 62.1,
    cumulativeReturnPct: 20.7,
    successorTicker: null,
    sourceVendor: 'Reference Survivorship Archive',
    notes: 'Acquired at $54.20/share cash; removed from S&P 500 prior to delisting.',
  },
  {
    ticker: 'ATVI',
    companyName: 'Activision Blizzard Inc.',
    sector: 'Communication Services',
    exchange: 'NASDAQ',
    ipoDate: '1993-10-22',
    delistDate: '2023-10-13',
    delistReason: 'Acquisition',
    finalPrice: 95.0,
    peakMarketCapB: 80.5,
    cumulativeReturnPct: 1840.0,
    successorTicker: 'MSFT',
    sourceVendor: 'Reference Survivorship Archive',
    notes: 'All-cash acquisition by Microsoft at $95.00/share following CMA/FTC clearance.',
  },
  {
    ticker: 'VMW',
    companyName: 'VMware Inc.',
    sector: 'Technology',
    exchange: 'NYSE',
    ipoDate: '2007-08-14',
    delistDate: '2023-11-22',
    delistReason: 'Merger',
    finalPrice: 142.5,
    peakMarketCapB: 78.2,
    cumulativeReturnPct: 455.2,
    successorTicker: 'AVGO',
    sourceVendor: 'Reference Survivorship Archive',
    notes: 'Cash-and-stock merger into Broadcom (AVGO); 0.2520 AVGO shares or $142.50 cash election.',
  },
  {
    ticker: 'SPLK',
    companyName: 'Splunk Inc.',
    sector: 'Cybersecurity',
    exchange: 'NASDAQ',
    ipoDate: '2012-04-19',
    delistDate: '2024-03-18',
    delistReason: 'Acquisition',
    finalPrice: 157.0,
    peakMarketCapB: 36.1,
    cumulativeReturnPct: 342.8,
    successorTicker: 'CSCO',
    sourceVendor: 'Reference Survivorship Archive',
    notes: 'Acquired by Cisco Systems at $157.00/share cash.',
  },
  {
    ticker: 'PXD',
    companyName: 'Pioneer Natural Resources',
    sector: 'Energy',
    exchange: 'NYSE',
    ipoDate: '1997-08-08',
    delistDate: '2024-05-03',
    delistReason: 'Merger',
    finalPrice: 266.2,
    peakMarketCapB: 66.4,
    cumulativeReturnPct: 682.1,
    successorTicker: 'XOM',
    sourceVendor: 'Reference Survivorship Archive',
    notes: 'All-stock acquisition by ExxonMobil (2.3234 XOM shares per PXD share).',
  },
  {
    ticker: 'BBBY',
    companyName: 'Bed Bath & Beyond Inc.',
    sector: 'Consumer Discretionary',
    exchange: 'NASDAQ',
    ipoDate: '1992-06-05',
    delistDate: '2023-05-03',
    delistReason: 'Bankruptcy',
    finalPrice: 0.08,
    peakMarketCapB: 17.1,
    cumulativeReturnPct: -99.8,
    successorTicker: null,
    sourceVendor: 'Reference Survivorship Archive',
    notes: 'Chapter 11 liquidation; critical negative control against survivorship bias in retail screens.',
  },
];

const REFERENCE_CORPORATE_ACTIONS = [
  {
    id: 'ca-nvda-split-2024',
    ticker: 'NVDA',
    actionType: 'SPLIT',
    exDate: '2024-06-10',
    recordDate: '2024-06-06',
    ratio: 10.0,
    cashAmount: null,
    adjustmentFactor: 0.1,
    description: '10-for-1 forward stock split',
    sourceVendor: 'Reference / Public Exchange Notice',
  },
  {
    id: 'ca-avgo-split-2024',
    ticker: 'AVGO',
    actionType: 'SPLIT',
    exDate: '2024-07-15',
    recordDate: '2024-07-11',
    ratio: 10.0,
    cashAmount: null,
    adjustmentFactor: 0.1,
    description: '10-for-1 forward stock split',
    sourceVendor: 'Reference / Public Exchange Notice',
  },
  {
    id: 'ca-cmg-split-2024',
    ticker: 'CMG',
    actionType: 'SPLIT',
    exDate: '2024-06-26',
    recordDate: '2024-06-18',
    ratio: 50.0,
    cashAmount: null,
    adjustmentFactor: 0.02,
    description: '50-for-1 forward stock split',
    sourceVendor: 'Reference / Public Exchange Notice',
  },
  {
    id: 'ca-ge-spinoff-2024',
    ticker: 'GE',
    actionType: 'SPINOFF',
    exDate: '2024-04-02',
    recordDate: '2024-03-19',
    ratio: 0.25,
    cashAmount: null,
    adjustmentFactor: 0.81,
    description: 'Spin-off of GE Vernova (GEV) — 1 GEV share per 4 GE shares',
    sourceVendor: 'Reference / SEC Form 10',
  },
  {
    id: 'ca-avgo-merger-vmw',
    ticker: 'VMW',
    actionType: 'MERGER',
    exDate: '2023-11-22',
    recordDate: '2023-11-21',
    ratio: 0.252,
    cashAmount: 142.5,
    adjustmentFactor: 1.0,
    description: 'Broadcom acquisition of VMware ($142.50 cash or 0.2520 AVGO shares)',
    sourceVendor: 'Reference / SEC 8-K',
  },
  {
    id: 'ca-sivb-delist-2023',
    ticker: 'SIVB',
    actionType: 'DELISTING',
    exDate: '2023-03-28',
    recordDate: null,
    ratio: null,
    cashAmount: 0.42,
    adjustmentFactor: 0.0,
    description: 'NASDAQ delisting following FDIC receivership and Chapter 11 filing',
    sourceVendor: 'Reference Survivorship Archive',
  },
  {
    id: 'ca-msft-div-2026',
    ticker: 'MSFT',
    actionType: 'DIVIDEND',
    exDate: '2026-11-19',
    recordDate: '2026-11-19',
    ratio: null,
    cashAmount: 0.91,
    adjustmentFactor: 0.9979,
    description: 'Quarterly cash dividend ($0.91 per share)',
    sourceVendor: 'Reference / Public Exchange Notice',
  },
  {
    id: 'ca-lly-div-2026',
    ticker: 'LLY',
    actionType: 'DIVIDEND',
    exDate: '2026-11-14',
    recordDate: '2026-11-14',
    ratio: null,
    cashAmount: 1.5,
    adjustmentFactor: 0.9982,
    description: 'Quarterly cash dividend ($1.50 per share)',
    sourceVendor: 'Reference / Public Exchange Notice',
  },
];

const REFERENCE_PIT_FUNDAMENTALS = [
  {
    id: 'pit-nvda-2025q4-r1',
    ticker: 'NVDA',
    fiscalPeriod: 'FY2026 Q1',
    reportDate: '2025-04-27',
    filingDate: '2025-05-28',
    knowledgeDate: '2025-05-28',
    revisionNumber: 1,
    revenueM: 44062,
    epsDiluted: 0.81,
    grossMarginPct: 60.5,
    operatingMarginPct: 49.1,
    freeCashFlowM: 26100,
    sharesDilutedM: 24560,
    sourceVendor: 'Reference PIT Filing Ledger',
    isRestated: false,
    restatementNote: null,
  },
  {
    id: 'pit-nvda-2025q4-r2',
    ticker: 'NVDA',
    fiscalPeriod: 'FY2026 Q1',
    reportDate: '2025-04-27',
    filingDate: '2025-08-27',
    knowledgeDate: '2025-08-27',
    revisionNumber: 2,
    revenueM: 44062,
    epsDiluted: 0.82,
    grossMarginPct: 60.8,
    operatingMarginPct: 49.4,
    freeCashFlowM: 26240,
    sharesDilutedM: 24520,
    sourceVendor: 'Reference PIT Filing Ledger',
    isRestated: true,
    restatementNote: 'Illustrative H20 export reserve reclassification & updated diluted share count.',
  },
  {
    id: 'pit-nvda-2026q2-r1',
    ticker: 'NVDA',
    fiscalPeriod: 'FY2026 Q2',
    reportDate: '2025-07-27',
    filingDate: '2025-08-28',
    knowledgeDate: '2025-08-28',
    revisionNumber: 1,
    revenueM: 46743,
    epsDiluted: 1.05,
    grossMarginPct: 72.4,
    operatingMarginPct: 60.8,
    freeCashFlowM: 28400,
    sharesDilutedM: 24480,
    sourceVendor: 'Reference PIT Filing Ledger',
    isRestated: false,
    restatementNote: null,
  },
  {
    id: 'pit-crdo-2025q4-r1',
    ticker: 'CRDO',
    fiscalPeriod: 'FY2026 Q1',
    reportDate: '2025-08-02',
    filingDate: '2025-09-05',
    knowledgeDate: '2025-09-05',
    revisionNumber: 1,
    revenueM: 223.1,
    epsDiluted: 0.52,
    grossMarginPct: 67.2,
    operatingMarginPct: 24.1,
    freeCashFlowM: 58.4,
    sharesDilutedM: 184.2,
    sourceVendor: 'Reference PIT Filing Ledger',
    isRestated: false,
    restatementNote: null,
  },
  {
    id: 'pit-crdo-2026q2-r1',
    ticker: 'CRDO',
    fiscalPeriod: 'FY2026 Q2',
    reportDate: '2025-11-01',
    filingDate: '2025-12-04',
    knowledgeDate: '2025-12-04',
    revisionNumber: 1,
    revenueM: 268.0,
    epsDiluted: 0.67,
    grossMarginPct: 68.1,
    operatingMarginPct: 27.6,
    freeCashFlowM: 76.2,
    sharesDilutedM: 185.0,
    sourceVendor: 'Reference PIT Filing Ledger',
    isRestated: false,
    restatementNote: null,
  },
  {
    id: 'pit-avgo-2025q3-r1',
    ticker: 'AVGO',
    fiscalPeriod: 'FY2025 Q3',
    reportDate: '2025-08-03',
    filingDate: '2025-09-09',
    knowledgeDate: '2025-09-09',
    revisionNumber: 1,
    revenueM: 15952,
    epsDiluted: 1.69,
    grossMarginPct: 78.4,
    operatingMarginPct: 55.2,
    freeCashFlowM: 7020,
    sharesDilutedM: 4820,
    sourceVendor: 'Reference PIT Filing Ledger',
    isRestated: false,
    restatementNote: null,
  },
  {
    id: 'pit-vrt-2025q3-r1',
    ticker: 'VRT',
    fiscalPeriod: 'FY2025 Q3',
    reportDate: '2025-09-30',
    filingDate: '2025-10-28',
    knowledgeDate: '2025-10-28',
    revisionNumber: 1,
    revenueM: 2675,
    epsDiluted: 1.24,
    grossMarginPct: 37.8,
    operatingMarginPct: 21.1,
    freeCashFlowM: 448,
    sharesDilutedM: 386,
    sourceVendor: 'Reference PIT Filing Ledger',
    isRestated: false,
    restatementNote: null,
  },
  {
    id: 'pit-msft-2025q4-r1',
    ticker: 'MSFT',
    fiscalPeriod: 'FY2026 Q1',
    reportDate: '2025-09-30',
    filingDate: '2025-10-29',
    knowledgeDate: '2025-10-29',
    revisionNumber: 1,
    revenueM: 77673,
    epsDiluted: 3.72,
    grossMarginPct: 69.1,
    operatingMarginPct: 46.8,
    freeCashFlowM: 25680,
    sharesDilutedM: 7468,
    sourceVendor: 'Reference PIT Filing Ledger',
    isRestated: false,
    restatementNote: null,
  },
  {
    id: 'pit-lly-2025q3-r1',
    ticker: 'LLY',
    fiscalPeriod: 'FY2025 Q3',
    reportDate: '2025-09-30',
    filingDate: '2025-10-30',
    knowledgeDate: '2025-10-30',
    revisionNumber: 1,
    revenueM: 17601,
    epsDiluted: 7.02,
    grossMarginPct: 82.9,
    operatingMarginPct: 44.3,
    freeCashFlowM: 3840,
    sharesDilutedM: 904,
    sourceVendor: 'Reference PIT Filing Ledger',
    isRestated: false,
    restatementNote: null,
  },
];

let seededOnce = false;

export async function ensurePitReferenceSeeded(force = false): Promise<{
  pitRows: number;
  corpActionRows: number;
  delistedRows: number;
}> {
  if (!seededOnce || force) {
    for (const row of REFERENCE_DELISTED_SECURITIES) {
      await db.insert(delistedSecurities).values(row).onConflictDoNothing();
    }
    for (const row of REFERENCE_CORPORATE_ACTIONS) {
      await db.insert(corporateActions).values(row).onConflictDoNothing();
    }
    for (const row of REFERENCE_PIT_FUNDAMENTALS) {
      await db.insert(pitFundamentals).values({
        ...row,
        permanentId: 'LEGACY:' + row.ticker,
        publishedAt: new Date(row.filingDate + 'T00:00:00.000Z'),
        availableAt: new Date(row.knowledgeDate + 'T00:00:00.000Z'),
        ingestedAt: new Date(),
        sourceRecordId: row.id,
      }).onConflictDoNothing();
    }
    seededOnce = true;
  }

  const [p, c, d] = await Promise.all([
    db.select().from(pitFundamentals),
    db.select().from(corporateActions),
    db.select().from(delistedSecurities),
  ]);
  return { pitRows: p.length, corpActionRows: c.length, delistedRows: d.length };
}

export function getPitVendorLicensingStatus(): LicensedVendorStatus[] {
  const hasSharadar = Boolean(process.env.SHARADAR_API_KEY);
  const hasPolygon = Boolean(process.env.POLYGON_API_KEY);
  const hasCrsp = Boolean(process.env.CRSP_API_KEY);
  const hasCompustat = Boolean(process.env.COMPUSTAT_API_KEY);
  const hasTwelveData = Boolean(process.env.TWELVE_DATA_API_KEY);

  return [
    {
      vendor: 'Yahoo Finance Corporate Events',
      dataset: 'Live Splits & Cash Dividends (5Y)',
      envVar: 'None required',
      configured: true,
      status: 'Public Free',
      notes: 'Synced live on demand via Yahoo Finance events=div,splits and persisted into corporate_actions.',
    },
    {
      vendor: 'SEC EDGAR Submissions',
      dataset: 'Official 10-K / 10-Q / 8-K Filing Dates',
      envVar: 'SEC_EDGAR_USER_AGENT',
      configured: true,
      status: 'Public Free',
      notes: 'Official SEC filing acceptance timestamps eliminate look-ahead bias on filing dates.',
    },
    {
      vendor: 'Twelve Data',
      dataset: 'Cross-Verified Quotes & Time Series',
      envVar: 'TWELVE_DATA_API_KEY',
      configured: hasTwelveData,
      status: hasTwelveData ? 'Active' : 'License Required',
      notes: hasTwelveData
        ? 'API key detected in server environment.'
        : 'Add TWELVE_DATA_API_KEY in Settings > Secrets.',
    },
    {
      vendor: 'Nasdaq Data Link (Sharadar SF1/SEP)',
      dataset: 'Point-in-Time Fundamentals & Delisted Equities',
      envVar: 'SHARADAR_API_KEY',
      configured: hasSharadar,
      status: hasSharadar ? 'Active' : 'License Required',
      notes: 'Commercial license required for full historical Sharadar SF1 restated filings and delisted prices.',
    },
    {
      vendor: 'Polygon.io Reference',
      dataset: 'Ticker History, Splits, Dividends & Delisted Roster',
      envVar: 'POLYGON_API_KEY',
      configured: hasPolygon,
      status: hasPolygon ? 'Active' : 'License Required',
      notes: 'Requires paid Polygon Stocks Starter/Developer tier for historical delisted reference tickers.',
    },
    {
      vendor: 'CRSP / Compustat (WRDS)',
      dataset: 'Institutional Survivorship-Bias-Free Equity Master',
      envVar: 'CRSP_API_KEY / COMPUSTAT_API_KEY',
      configured: hasCrsp || hasCompustat,
      status: hasCrsp || hasCompustat ? 'Active' : 'License Required',
      notes: 'Institutional academic/fund subscription required; schema is pre-aligned for direct ingestion.',
    },
  ];
}

/**
 * Look-ahead-free Point-in-Time query:
 * Returns ONLY the latest revision known on or before `asOfDate` for each fiscal period.
 */
export async function queryPitFundamentals(params: {
  ticker?: string;
  asOfDate?: string;
  includeAllRevisions?: boolean;
}) {
  await ensurePitReferenceSeeded();
  const asOf = params.asOfDate || new Date().toISOString().slice(0, 10);

  const conditions = [lte(pitFundamentals.knowledgeDate, asOf)];
  if (params.ticker) {
    conditions.push(eq(pitFundamentals.ticker, params.ticker.toUpperCase()));
  }

  const rows = await db
    .select()
    .from(pitFundamentals)
    .where(and(...conditions))
    .orderBy(desc(pitFundamentals.reportDate), desc(pitFundamentals.revisionNumber));

  if (params.includeAllRevisions) {
    return { asOfDate: asOf, rows };
  }

  // Deduplicate by (ticker, fiscalPeriod), keeping strictly the highest revision known <= asOf
  const latestMap = new Map<string, typeof rows[number]>();
  for (const r of rows) {
    const key = `${r.ticker}|${r.fiscalPeriod}`;
    if (!latestMap.has(key)) latestMap.set(key, r);
  }
  return { asOfDate: asOf, rows: [...latestMap.values()] };
}

export async function queryCorporateActions(ticker?: string) {
  await ensurePitReferenceSeeded();
  const rows = ticker
    ? await db
        .select()
        .from(corporateActions)
        .where(eq(corporateActions.ticker, ticker.toUpperCase()))
        .orderBy(desc(corporateActions.exDate))
    : await db.select().from(corporateActions).orderBy(desc(corporateActions.exDate));
  return rows;
}

/**
 * Live fetch of real stock split and cash dividend corporate actions from Yahoo Finance,
 * upserting them directly into PostgreSQL `corporate_actions`.
 */
export async function syncYahooCorporateActions(ticker: string): Promise<{
  ticker: string;
  synced: number;
  source: string;
  actions: Awaited<ReturnType<typeof queryCorporateActions>>;
}> {
  const sym = ticker.toUpperCase().replace(/[^A-Z0-9.-]/g, '');
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5y&interval=1d&events=div,splits`;
  let synced = 0;

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 MeridianTerminal/2.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      const json = (await res.json()) as {
        chart?: {
          result?: Array<{
            events?: {
              dividends?: Record<string, { amount: number; date: number }>;
              splits?: Record<string, { numerator: number; denominator: number; date: number; splitRatio?: string }>;
            };
          }>;
        };
      };
      const events = json.chart?.result?.[0]?.events;

      if (events?.splits) {
        for (const sp of Object.values(events.splits)) {
          if (!sp.date || !sp.numerator || !sp.denominator) continue;
          const exDate = new Date(sp.date * 1000).toISOString().slice(0, 10);
          const ratio = sp.numerator / sp.denominator;
          await db
            .insert(corporateActions)
            .values({
              id: `yf-split-${sym}-${exDate}`,
              ticker: sym,
              actionType: 'SPLIT',
              exDate,
              recordDate: null,
              ratio: Number(ratio.toFixed(4)),
              cashAmount: null,
              adjustmentFactor: Number((1 / Math.max(ratio, 1e-6)).toFixed(6)),
              description: `${sp.splitRatio || `${sp.numerator}:${sp.denominator}`} stock split`,
              sourceVendor: 'Yahoo Finance Live Events',
            })
            .onConflictDoNothing();
          synced++;
        }
      }

      if (events?.dividends) {
        const divEntries = Object.values(events.dividends)
          .sort((a, b) => b.date - a.date)
          .slice(0, 12);
        for (const dv of divEntries) {
          if (!dv.date || !Number.isFinite(dv.amount)) continue;
          const exDate = new Date(dv.date * 1000).toISOString().slice(0, 10);
          await db
            .insert(corporateActions)
            .values({
              id: `yf-div-${sym}-${exDate}`,
              ticker: sym,
              actionType: 'DIVIDEND',
              exDate,
              recordDate: null,
              ratio: null,
              cashAmount: Number(dv.amount.toFixed(4)),
              adjustmentFactor: 1.0,
              description: `Cash dividend ($${dv.amount.toFixed(4)} / share)`,
              sourceVendor: 'Yahoo Finance Live Events',
            })
            .onConflictDoNothing();
          synced++;
        }
      }
    }
  } catch (err) {
    console.warn(`Yahoo corporate actions sync skipped for ${sym}:`, err instanceof Error ? err.message : 'unknown');
  }

  const actions = await queryCorporateActions(sym);
  return {
    ticker: sym,
    synced,
    source: synced > 0 ? 'Yahoo Finance Live Events + PostgreSQL' : 'PostgreSQL Cached Ledger',
    actions,
  };
}

export async function queryDelistedSecurities(sector?: string) {
  await ensurePitReferenceSeeded();
  const rows = sector
    ? await db
        .select()
        .from(delistedSecurities)
        .where(eq(delistedSecurities.sector, sector))
        .orderBy(desc(delistedSecurities.delistDate))
    : await db.select().from(delistedSecurities).orderBy(desc(delistedSecurities.delistDate));
  return rows;
}
