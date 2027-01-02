import { z } from 'zod';

const timestampPattern = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
const validTimestamp = (value: string) => {
  if (!timestampPattern.test(value)) return false;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return false;
  const datePart = value.slice(0, 10);
  const dateTimestamp = Date.parse(datePart + 'T00:00:00.000Z');
  if (!Number.isFinite(dateTimestamp) || new Date(dateTimestamp).toISOString().slice(0, 10) !== datePart) return false;
  const offset = value.match(/[+-](\d{2}):(\d{2})$/);
  return !offset || Number(offset[1]) < 14 || Number(offset[2]) === 0;
};
const timestampSchema = z.string().refine(validTimestamp, 'Must be a valid ISO-8601 timestamp with an explicit timezone');
const positive = z.number().finite().positive();

export const marketBarSchema = z.object({
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9.-]{1,15}$/),
  provider: z.string().trim().toLowerCase().min(1).max(80),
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
  if (Date.parse(bar.time) > Date.parse(bar.observedAt) + 60_000) {
    ctx.addIssue({ code: 'custom', path: ['time'], message: 'A market bar cannot be timestamped materially after it was observed' });
  }
});

export type NormalizedMarketBar = z.infer<typeof marketBarSchema>;

export interface BarBatchResult {
  accepted: NormalizedMarketBar[];
  rejected: Array<{ index: number; reason: string }>;
  duplicateCount: number;
  replacedRevisionCount: number;
  gaps: Array<{ symbol: string; interval: NormalizedMarketBar['interval']; after: string; before: string; missingIntervals: number }>;
  gapBasis: 'wall-clock intervals; exchange sessions and holidays are not modeled';
}

const intervalMs: Record<NormalizedMarketBar['interval'], number> = {
  '1m': 60_000, '5m': 300_000, '15m': 900_000,
  '1h': 3_600_000, '1d': 86_400_000, '1w': 604_800_000,
};

function naturalKey(bar: NormalizedMarketBar): string {
  return [bar.provider.toLowerCase(), bar.symbol, bar.interval, new Date(Date.parse(bar.time)).toISOString(), bar.currency].join('|');
}

/**
 * Validates, idempotently deduplicates and orders provider bars.
 * A later-ingested revision wins for a provider/symbol/interval/time key.
 * This is an in-memory ingestion boundary, not durable persistence.
 */
export function reconcileOhlcvBatch(input: unknown[]): BarBatchResult {
  if (!Array.isArray(input) || input.length > 100_000) {
    throw new Error('OHLCV batch must be an array of at most 100,000 records.');
  }
  const rejected: BarBatchResult['rejected'] = [];
  const groups = new Map<string, Array<{ bar: NormalizedMarketBar; index: number }>>();

  input.forEach((candidate, index) => {
    const parsed = marketBarSchema.safeParse(candidate);
    if (!parsed.success) {
      rejected.push({ index, reason: parsed.error.issues.map((issue) => issue.message).join('; ') });
      return;
    }
    const bar = parsed.data;
    const key = naturalKey(bar);
    const group = groups.get(key) ?? [];
    group.push({ bar, index });
    groups.set(key, group);
  });

  const accepted: NormalizedMarketBar[] = [];
  let duplicateCount = 0;
  let replacedRevisionCount = 0;
  for (const [key, versions] of groups) {
    duplicateCount += Math.max(0, versions.length - 1);
    const latestIngestion = Math.max(...versions.map(({ bar }) => Date.parse(bar.ingestedAt)));
    const latest = versions.filter(({ bar }) => Date.parse(bar.ingestedAt) === latestIngestion);
    replacedRevisionCount += versions.length - latest.length;
    const comparable = (bar: NormalizedMarketBar) => {
      const { sourceRecordId: _sourceRecordId, ...marketData } = bar;
      return JSON.stringify(marketData);
    };
    const payloads = new Set(latest.map(({ bar }) => comparable(bar)));
    if (payloads.size > 1) {
      for (const version of latest) rejected.push({
        index: version.index,
        reason: 'Conflicting latest revisions share the same ingestion timestamp for key ' + key + '.',
      });
      continue;
    }
    latest.sort((a, b) => (a.bar.sourceRecordId ?? '').localeCompare(b.bar.sourceRecordId ?? '') || a.index - b.index);
    accepted.push(latest[0].bar);
  }

  accepted.sort((a, b) =>
    a.symbol.localeCompare(b.symbol) ||
    a.interval.localeCompare(b.interval) ||
    a.provider.localeCompare(b.provider) ||
    Date.parse(a.time) - Date.parse(b.time)
  );

  const gaps: BarBatchResult['gaps'] = [];
  const groupsBySeries = new Map<string, NormalizedMarketBar[]>();
  for (const bar of accepted) {
    const key = [bar.symbol, bar.interval, bar.provider, bar.currency].join('|');
    const group = groupsBySeries.get(key) ?? [];
    group.push(bar);
    groupsBySeries.set(key, group);
  }
  for (const bars of groupsBySeries.values()) {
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

  return { accepted, rejected, duplicateCount, replacedRevisionCount, gaps, gapBasis: 'wall-clock intervals; exchange sessions and holidays are not modeled' };
}
