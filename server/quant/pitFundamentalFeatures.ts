import crypto from 'node:crypto';
import { ingestPITFeatureSnapshots, type PITFeatureInput } from './pitFeatureStore.ts';

export interface PITSourceVintage<T> {
  vendor: string;
  datasetId: string;
  sourceRecordId: string;
  availableAt: string;
  sourceIngestedAt: string;
  values: T;
}
export interface PITFundamentals {
  marketCap?: number | null; enterpriseValue?: number | null; price?: number | null;
  revenueTtm?: number | null; priorRevenueTtm?: number | null;
  grossProfitTtm?: number | null; operatingIncomeTtm?: number | null;
  netIncomeTtm?: number | null; freeCashFlowTtm?: number | null;
  totalDebt?: number | null; cashAndEquivalents?: number | null;
  dilutedShares?: number | null; epsDiluted?: number | null; bookValuePerShare?: number | null;
}
export interface PITAnalystEstimates {
  revenueConsensus?: number | null; revenueConsensus30dAgo?: number | null;
  epsConsensus?: number | null; epsConsensus30dAgo?: number | null;
  targetPriceMean?: number | null; targetPriceMean30dAgo?: number | null;
  estimateCount?: number | null; estimateDispersionPct?: number | null;
}
export interface PITGuidance {
  revenueGuidanceMidpoint?: number | null; priorRevenueGuidanceMidpoint?: number | null;
  epsGuidanceMidpoint?: number | null; priorEpsGuidanceMidpoint?: number | null;
}
export interface PITCatalyst {
  nextEarningsDate?: string | null; nextKnownCatalystDate?: string | null;
  catalystType?: string | null; catalystSeverity?: number | null;
}
export interface PITFundamentalSnapshot {
  permanentId: string;
  ticker: string;
  observedAt: string;
  fundamentals?: PITSourceVintage<PITFundamentals>;
  estimates?: PITSourceVintage<PITAnalystEstimates>;
  guidance?: PITSourceVintage<PITGuidance>;
  catalyst?: PITSourceVintage<PITCatalyst>;
}

function validTime(value: string, field: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || !/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) throw new Error(field + ' must be an offset-aware timestamp.');
  return parsed;
}
function numberOrNull(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(field + ' must be finite or null.');
  return value;
}
function ratio(numerator: number | null, denominator: number | null): number | null {
  return numerator === null || denominator === null || Math.abs(denominator) < 1e-12 ? null : numerator / denominator;
}
function growth(current: number | null, prior: number | null): number | null {
  return prior === null || Math.abs(prior) < 1e-12 || current === null ? null : current / prior - 1;
}
function safeDays(date: string | null | undefined, observedAt: number): number | null {
  if (!date) return null;
  const time = validTime(date, 'catalyst date');
  return (time - observedAt) / 86_400_000;
}
function sourceAvailable<T>(source: PITSourceVintage<T> | undefined, observedAt: number, name: string): source is PITSourceVintage<T> {
  if (!source) return false;
  const available = validTime(source.availableAt, name + '.availableAt');
  const ingested = validTime(source.sourceIngestedAt, name + '.sourceIngestedAt');
  if (!source.vendor.trim() || !source.datasetId.trim() || !source.sourceRecordId.trim()) throw new Error(name + ' requires vendor, datasetId and sourceRecordId.');
  if (ingested < available) throw new Error(name + '.sourceIngestedAt cannot precede vendor availability.');
  return available <= observedAt && ingested <= observedAt;
}

/** Build an explicitly point-in-time, multi-domain factor row from source vintages. */
export function buildPITFundamentalFeatures(input: PITFundamentalSnapshot): PITFeatureInput {
  const observed = validTime(input.observedAt, 'observedAt');
  const fundamentals = sourceAvailable(input.fundamentals, observed, 'fundamentals') ? input.fundamentals.values : undefined;
  const estimates = sourceAvailable(input.estimates, observed, 'estimates') ? input.estimates.values : undefined;
  const guidance = sourceAvailable(input.guidance, observed, 'guidance') ? input.guidance.values : undefined;
  const catalyst = sourceAvailable(input.catalyst, observed, 'catalyst') ? input.catalyst.values : undefined;
  const sourceCandidates: Array<PITSourceVintage<unknown> | undefined> = [
    input.fundamentals as PITSourceVintage<unknown> | undefined,
    input.estimates as PITSourceVintage<unknown> | undefined,
    input.guidance as PITSourceVintage<unknown> | undefined,
    input.catalyst as PITSourceVintage<unknown> | undefined,
  ];
  const sources = sourceCandidates.filter((source): source is PITSourceVintage<unknown> => {
    if (!source) return false;
    const available = validTime(source.availableAt, 'source.availableAt');
    const ingested = validTime(source.sourceIngestedAt, 'source.sourceIngestedAt');
    if (!source.vendor.trim() || !source.datasetId.trim() || !source.sourceRecordId.trim()) {
      throw new Error('Every source vintage requires vendor, datasetId and sourceRecordId.');
    }
    return available <= observed && ingested <= observed;
  });
  if (!sources.length) throw new Error('At least one source vintage must have been available by observedAt.');
  const f = fundamentals ?? {};
  const e = estimates ?? {};
  const g = guidance ?? {};
  const c = catalyst ?? {};
  const n = (value: unknown, field: string) => numberOrNull(value, field);
  const revenue = n(f.revenueTtm, 'revenueTtm');
  const priorRevenue = n(f.priorRevenueTtm, 'priorRevenueTtm');
  const grossProfit = n(f.grossProfitTtm, 'grossProfitTtm');
  const operatingIncome = n(f.operatingIncomeTtm, 'operatingIncomeTtm');
  const netIncome = n(f.netIncomeTtm, 'netIncomeTtm');
  const freeCashFlow = n(f.freeCashFlowTtm, 'freeCashFlowTtm');
  const enterpriseValue = n(f.enterpriseValue, 'enterpriseValue');
  const marketCap = n(f.marketCap, 'marketCap');
  const debt = n(f.totalDebt, 'totalDebt');
  const cash = n(f.cashAndEquivalents, 'cashAndEquivalents');
  const revenueConsensus = n(e.revenueConsensus, 'revenueConsensus');
  const revenueConsensusPrior = n(e.revenueConsensus30dAgo, 'revenueConsensus30dAgo');
  const epsConsensus = n(e.epsConsensus, 'epsConsensus');
  const epsConsensusPrior = n(e.epsConsensus30dAgo, 'epsConsensus30dAgo');
  const targetPrice = n(e.targetPriceMean, 'targetPriceMean');
  const targetPricePrior = n(e.targetPriceMean30dAgo, 'targetPriceMean30dAgo');
  const revenueGuidance = n(g.revenueGuidanceMidpoint, 'revenueGuidanceMidpoint');
  const revenueGuidancePrior = n(g.priorRevenueGuidanceMidpoint, 'priorRevenueGuidanceMidpoint');
  const epsGuidance = n(g.epsGuidanceMidpoint, 'epsGuidanceMidpoint');
  const epsGuidancePrior = n(g.priorEpsGuidanceMidpoint, 'priorEpsGuidanceMidpoint');
  const availableTimes = sources.map(source => validTime(source.availableAt, 'source.availableAt'));
  const sourceIngestTimes = sources.map(source => validTime(source.sourceIngestedAt, 'source.sourceIngestedAt'));
  const features: Record<string, number | string | null> = {
    logMarketCap: marketCap !== null && marketCap > 0 ? Math.log(marketCap) : null,
    logEnterpriseValue: enterpriseValue !== null && enterpriseValue > 0 ? Math.log(enterpriseValue) : null,
    revenueGrowthTtm: growth(revenue, priorRevenue),
    grossMarginTtm: ratio(grossProfit, revenue),
    operatingMarginTtm: ratio(operatingIncome, revenue),
    netMarginTtm: ratio(netIncome, revenue),
    freeCashFlowMarginTtm: ratio(freeCashFlow, revenue),
    freeCashFlowYield: ratio(freeCashFlow, marketCap),
    enterpriseValueToRevenue: ratio(enterpriseValue, revenue),
    enterpriseValueToOperatingIncome: ratio(enterpriseValue, operatingIncome),
    priceToBook: ratio(n(f.price, 'price'), n(f.bookValuePerShare, 'bookValuePerShare')),
    netDebtToOperatingIncome: ratio(debt === null || cash === null ? null : debt - cash, operatingIncome),
    dilutedEps: n(f.epsDiluted, 'epsDiluted'),
    dilutedShares: n(f.dilutedShares, 'dilutedShares'),
    analystRevenueRevision30d: growth(revenueConsensus, revenueConsensusPrior),
    analystEpsRevision30d: growth(epsConsensus, epsConsensusPrior),
    analystTargetRevision30d: growth(targetPrice, targetPricePrior),
    analystEstimateCount: n(e.estimateCount, 'estimateCount'),
    analystEstimateDispersionPct: n(e.estimateDispersionPct, 'estimateDispersionPct'),
    revenueGuidanceRevision: growth(revenueGuidance, revenueGuidancePrior),
    epsGuidanceRevision: growth(epsGuidance, epsGuidancePrior),
    revenueGuidanceVsConsensus: ratio(revenueGuidance === null || revenueConsensus === null ? null : revenueGuidance - revenueConsensus, revenueConsensus),
    epsGuidanceVsConsensus: ratio(epsGuidance === null || epsConsensus === null ? null : epsGuidance - epsConsensus, epsConsensus === null ? null : Math.abs(epsConsensus)),
    daysToNextEarnings: safeDays(c.nextEarningsDate, observed),
    daysToKnownCatalyst: safeDays(c.nextKnownCatalystDate, observed),
    catalystType: c.catalystType ?? null,
    catalystSeverity: n(c.catalystSeverity, 'catalystSeverity'),
    hasFundamentals: fundamentals ? 1 : 0,
    hasAnalystEstimates: estimates ? 1 : 0,
    hasGuidance: guidance ? 1 : 0,
    hasKnownCatalyst: catalyst ? 1 : 0,
    fundamentalsVendor: fundamentals ? input.fundamentals!.vendor : null,
    fundamentalsDatasetId: fundamentals ? input.fundamentals!.datasetId : null,
    fundamentalsSourceRecordId: fundamentals ? input.fundamentals!.sourceRecordId : null,
    fundamentalsAvailableAt: fundamentals ? input.fundamentals!.availableAt : null,
    fundamentalsSourceIngestedAt: fundamentals ? input.fundamentals!.sourceIngestedAt : null,
    estimatesVendor: estimates ? input.estimates!.vendor : null,
    estimatesDatasetId: estimates ? input.estimates!.datasetId : null,
    estimatesSourceRecordId: estimates ? input.estimates!.sourceRecordId : null,
    estimatesAvailableAt: estimates ? input.estimates!.availableAt : null,
    estimatesSourceIngestedAt: estimates ? input.estimates!.sourceIngestedAt : null,
    guidanceVendor: guidance ? input.guidance!.vendor : null,
    guidanceDatasetId: guidance ? input.guidance!.datasetId : null,
    guidanceSourceRecordId: guidance ? input.guidance!.sourceRecordId : null,
    guidanceAvailableAt: guidance ? input.guidance!.availableAt : null,
    guidanceSourceIngestedAt: guidance ? input.guidance!.sourceIngestedAt : null,
    catalystVendor: catalyst ? input.catalyst!.vendor : null,
    catalystDatasetId: catalyst ? input.catalyst!.datasetId : null,
    catalystSourceRecordId: catalyst ? input.catalyst!.sourceRecordId : null,
    catalystAvailableAt: catalyst ? input.catalyst!.availableAt : null,
    catalystSourceIngestedAt: catalyst ? input.catalyst!.sourceIngestedAt : null,
  };
  const sourceIdentity = sources.map(source => [
    source.vendor, source.datasetId, source.sourceRecordId,
    source.availableAt, source.sourceIngestedAt,
  ]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const sourceRecordId = 'pit-fundamental:' + crypto.createHash('sha256')
    .update(JSON.stringify(sourceIdentity)).digest('hex');
  return {
    permanentId: input.permanentId,
    ticker: input.ticker,
    observedAt: new Date(observed).toISOString(),
    featureAvailableAt: new Date(Math.max(...availableTimes)).toISOString(),
    sourceIngestedAt: new Date(Math.max(...sourceIngestTimes)).toISOString(),
    sourceRecordId,
    features,
  };
}

export async function persistPITFundamentalSnapshots(rows: PITFundamentalSnapshot[]) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) throw new Error('Provide 1–500 PIT fundamental snapshots.');
  const prepared = rows.map(buildPITFundamentalFeatures);
  return ingestPITFeatureSnapshots({
    featureSchemaVersion: 'pit-multidomain-v1',
    sourceVendor: 'NORMALIZED_PIT_SOURCE_ADAPTER',
    sourceDatasetId: 'fundamental-valuation-revisions-guidance-catalysts-v1',
    rows: prepared,
  });
}
