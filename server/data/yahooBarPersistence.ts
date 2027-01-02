import type { OHLCVBar } from "../../src/types/terminal.ts";
import { persistOhlcvBatch, type PersistBarsResult } from "../db/marketDataRepository.ts";

export interface YahooBarPersistenceInput {
  symbol: string;
  bars: OHLCVBar[];
  observedAt?: string;
}

export function toNormalizedYahooBars(input: YahooBarPersistenceInput, ingestedAt = new Date().toISOString()) {
  const symbol = input.symbol.trim().toUpperCase();
  const observedAt = input.observedAt ?? ingestedAt;
  return input.bars.map((bar) => {
    const time = /^\\d{4}-\\d{2}-\\d{2}$/.test(bar.time)
      ? new Date(`${bar.time}T00:00:00.000Z`).toISOString()
      : new Date(bar.time).toISOString();
    return {
      symbol,
      provider: "yahoo",
      interval: "1d" as const,
      time,
      currency: "USD",
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
      observedAt,
      ingestedAt,
      sourceRecordId: `${symbol}:${time}`,
    };
  });
}

/** Persist only real provider bars. Missing DB configuration is an explicit no-op;
 * configured-but-unavailable storage is surfaced to the caller for observability. */
export async function persistYahooDailyBars(input: YahooBarPersistenceInput): Promise<PersistBarsResult | null> {
  if (!process.env.DATABASE_URL?.trim() && !process.env.SQL_HOST?.trim()) return null;
  return persistOhlcvBatch(toNormalizedYahooBars(input));
}
