export interface QuoteCandidate {
  symbol: string;
  source: string;
  price: unknown;
  bid?: unknown;
  ask?: unknown;
}
export interface NormalizedQuote {
  symbol: string;
  source: string;
  price: number;
  bid: number | null;
  ask: number | null;
  spreadBps: number | null;
}
function positiveFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
/** Reject malformed prices, symbols and crossed books instead of coercing them to zero. */
export function normalizeQuoteCandidate(input: QuoteCandidate): NormalizedQuote | null {
  if (typeof input.symbol !== 'string' || typeof input.source !== 'string') return null;
  const symbol = input.symbol.trim().toUpperCase();
  const source = input.source.trim();
  if (!/^[A-Z0-9.-]{1,15}$/.test(symbol) || source.length === 0) return null;
  const price = positiveFiniteNumber(input.price);
  if (price === null) return null;
  const hasBid = input.bid !== undefined && input.bid !== null && input.bid !== '';
  const hasAsk = input.ask !== undefined && input.ask !== null && input.ask !== '';
  const bid = hasBid ? positiveFiniteNumber(input.bid) : null;
  const ask = hasAsk ? positiveFiniteNumber(input.ask) : null;
  if ((hasBid && bid === null) || (hasAsk && ask === null)) return null;
  if (bid !== null && ask !== null && ask < bid) return null;
  // Half-summing avoids overflow when both sides are large finite prices.
  const midpoint = bid !== null && ask !== null ? bid / 2 + ask / 2 : null;
  const spreadBps = bid !== null && ask !== null && midpoint !== null
    ? Number((((ask - bid) / midpoint) * 10000).toFixed(2))
    : null;
  return { symbol, source, price, bid, ask, spreadBps };
}
export function validPositivePrices(values: Array<number | null | undefined>): number[] {
  return values.filter((value): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
  );
}

export interface VenuePriceCandidate {
  source: string;
  price: number | null | undefined;
}
export type VenueQualityStatus = 'VERIFIED' | 'WARNING' | 'LIMITED' | 'UNAVAILABLE';
export interface CrossVenueConsensus {
  consensusPrice: number | null;
  acceptedSources: string[];
  outlierSources: string[];
  maxDeviationBps: number | null;
  qualityStatus: VenueQualityStatus;
}

/** Median-based robust consensus; isolated venue prints are flagged, never silently averaged in. */
export function assessCrossVenueConsensus(
  candidates: VenuePriceCandidate[],
  minimumOutlierThresholdBps = 100,
): CrossVenueConsensus {
  if (!Array.isArray(candidates) || candidates.length > 1_000) {
    throw new Error('Cross-venue consensus accepts an array of at most 1,000 candidates.');
  }
  if (!Number.isFinite(minimumOutlierThresholdBps) || minimumOutlierThresholdBps < 0 || minimumOutlierThresholdBps > 10_000) {
    throw new Error('minimumOutlierThresholdBps must be between 0 and 10,000.');
  }
  const bySource = new Map<string, { display: string; prices: number[] }>();
  for (const item of candidates) {
    if (!item || typeof item.source !== 'string' || !item.source.trim() ||
        typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price <= 0) continue;
    const display = item.source.trim();
    const key = display.toLowerCase();
    const group = bySource.get(key) ?? { display, prices: [] };
    group.prices.push(item.price);
    bySource.set(key, group);
  }
  const medianOf = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  // Repeated observations from one provider are collapsed to one provider-level median.
  const valid = [...bySource.values()].map((group) => ({ source: group.display, price: medianOf(group.prices) }));
  if (valid.length === 0) {
    return { consensusPrice: null, acceptedSources: [], outlierSources: [], maxDeviationBps: null, qualityStatus: 'UNAVAILABLE' };
  }
  if (valid.length < 3) {
    const prices = valid.map((item) => item.price).sort((a, b) => a - b);
    const consensusPrice = medianOf(prices);
    const maxDeviationBps = Number(
      (Math.max(...prices.map((price) => Math.abs(price - consensusPrice))) / consensusPrice * 10_000).toFixed(1)
    );
    return {
      consensusPrice,
      acceptedSources: valid.map((item) => item.source),
      outlierSources: [],
      maxDeviationBps,
      qualityStatus: valid.length === 1 ? 'LIMITED' : maxDeviationBps > minimumOutlierThresholdBps ? 'WARNING' : 'VERIFIED',
    };
  }
  const sorted = valid.map((item) => item.price).sort((a, b) => a - b);
  const initialMedian = medianOf(sorted);
  const deviations = sorted.map((price) => Math.abs(price - initialMedian));
  const mad = medianOf(deviations);
  const robustThresholdBps = Math.max(
    minimumOutlierThresholdBps,
    initialMedian > 0 ? (3.5 * 1.4826 * mad / initialMedian) * 10_000 : minimumOutlierThresholdBps,
  );
  const accepted = valid.filter((item) =>
    (Math.abs(item.price - initialMedian) / initialMedian) * 10_000 <= robustThresholdBps
  );
  const outliers = valid.filter((item) => !accepted.includes(item));
  const acceptedPrices = accepted.map((item) => item.price).sort((a, b) => a - b);
  const consensusPrice = acceptedPrices.length ? medianOf(acceptedPrices) : null;
  const maxDeviationBps = consensusPrice === null ? null : Number(
    (Math.max(...acceptedPrices.map((price) => Math.abs(price - consensusPrice))) / consensusPrice * 10_000).toFixed(1)
  );
  const qualityStatus: VenueQualityStatus = accepted.length === 0
    ? 'UNAVAILABLE'
    : accepted.length === 1
    ? 'LIMITED'
    : (maxDeviationBps ?? 0) > minimumOutlierThresholdBps
    ? 'WARNING'
    : 'VERIFIED';
  return {
    consensusPrice,
    acceptedSources: accepted.map((item) => item.source),
    outlierSources: outliers.map((item) => item.source),
    maxDeviationBps,
    qualityStatus,
  };
}
