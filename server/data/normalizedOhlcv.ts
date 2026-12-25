import { z } from 'zod';

const validTimestamp = (value: string) => Number.isFinite(Date.parse(value));
const timestampSchema = z.string().refine(validTimestamp, 'Must be a valid ISO-8601 timestamp');
const positive = z.number().finite().positive();

export const marketBarSchema = z.object({
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9.-]{1,15}$/),
  provider: z.string().trim().min(1).max(80),
  interval: z.enum(['1m', '5m', '15m', '1h', '1d', '1w']),
  time: timestampSchema,
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3,8}$/),
  open: positive,
  high: positive,
  low: positive,
  close: positive,
  volume: z.number().finite().nonnegative(),
  observedAt: timestampSchema,
  ingestedAt: timestampSchema,
  sourceRecordId: z.string().trim().min(1).max(160).optional(),
}).superRefine((bar, ctx) => {
  if (bar.high < Math.max(bar.open, bar.close, bar.low)) {
    ctx.addIssue({ code: 'custom', path: ['high'], message: 'High must be >= open, close and low' });
  }
  if (bar.low > Math.min(bar.open, bar.close, bar.high)) {
    ctx.addIssue({ code: 'custom', path: ['low'], message: 'Low must be <= open, close and high' });
  }
  if (Date.parse(bar.observedAt) > Date.parse(bar.ingestedAt) + 60_000) {
    ctx.addIssue({ code: 'custom', path: ['observedAt'], message: 'Observed time cannot materially exceed ingestion time' });
  }
});

export type NormalizedMarketBar = z.infer<typeof marketBarSchema>;

export interface BarBatchResult {
  accepted: NormalizedMarketBar[];
  rejected: Array<{ index: number; reason: string }>;
  duplicateCount: number;
  replacedRevisionCount: number;
  gaps: Array<{ symbol: string; interval: NormalizedMarketBar['interval']; after: string; before: string; missingIntervals: number }>;
}

const intervalMs: Record<NormalizedMarketBar['interval'], number> = {
  '1m': 60_000, '5m': 300_000, '15m': 900_000,
  '1h': 3_600_000, '1d': 86_400_000, '1w': 604_800_000,
};

function naturalKey(bar: NormalizedMarketBar): string {
  return [bar.provider.toLowerCase(), bar.symbol, bar.interval, bar.time].join('|');
}

/**
 * Validates, idempotently deduplicates and orders provider bars.
 * A later-ingested revision wins for a provider/symbol/interval/time key.
 * This is an in-memory ingestion boundary, not durable persistence.
 */
export function reconcileOhlcvBatch(input: unknown[]): BarBatchResult {
  const rejected: BarBatchResult['rejected'] = [];
  const byKey = new Map<string, NormalizedMarketBar>();
  let duplicateCount = 0;
  let replacedRevisionCount = 0;

  input.forEach((candidate, index) => {
    const parsed = marketBarSchema.safeParse(candidate);
    if (!parsed.success) {
      rejected.push({ index, reason: parsed.error.issues.map((issue) => issue.message).join('; ') });
      return;
    }
    const bar = parsed.data;
    const key = naturalKey(bar);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, bar);
      return;
    }
    duplicateCount += 1;
    if (Date.parse(bar.ingestedAt) > Date.parse(existing.ingestedAt)) {
      byKey.set(key, bar);
      replacedRevisionCount += 1;
    }
  });

  const accepted = [...byKey.values()].sort((a, b) =>
    a.symbol.localeCompare(b.symbol) ||
    a.interval.localeCompare(b.interval) ||
    a.provider.localeCompare(b.provider) ||
    Date.parse(a.time) - Date.parse(b.time)
  );

  const gaps: BarBatchResult['gaps'] = [];
  const groups = new Map<string, NormalizedMarketBar[]>();
  for (const bar of accepted) {
    const key = [bar.symbol, bar.interval, bar.provider].join('|');
    const group = groups.get(key) ?? [];
    group.push(bar);
    groups.set(key, group);
  }
  for (const bars of groups.values()) {
    for (let i = 1; i < bars.length; i += 1) {
      const delta = Date.parse(bars[i].time) - Date.parse(bars[i - 1].time);
      const step = intervalMs[bars[i].interval];
      if (delta > step * 1.5) {
        gaps.push({
          symbol: bars[i].symbol,
          interval: bars[i].interval,
          after: bars[i - 1].time,
          before: bars[i].time,
          missingIntervals: Math.max(1, Math.round(delta / step) - 1),
        });
      }
    }
  }

  return { accepted, rejected, duplicateCount, replacedRevisionCount, gaps };
}
