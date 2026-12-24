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
  const spreadBps = bid !== null && ask !== null
    ? Number((((ask - bid) / ((ask + bid) / 2)) * 10000).toFixed(2))
    : null;
  return { symbol, source, price, bid, ask, spreadBps };
}
export function validPositivePrices(values: Array<number | null | undefined>): number[] {
  return values.filter((value): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
  );
}
