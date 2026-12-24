import { z } from 'zod';

const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)), 'Invalid timestamp');

export const fundamentalObservationSchema = z.object({
  ticker: z.string().trim().toUpperCase().regex(/^[A-Z0-9.-]{1,15}$/),
  metric: z.string().trim().min(1).max(80),
  periodEnd: timestamp,
  publishedAt: timestamp,
  ingestedAt: timestamp,
  source: z.string().trim().min(1).max(120),
  value: z.number().finite(),
  unit: z.string().trim().min(1).max(24),
  accessionNumber: z.string().trim().max(40).optional(),
});

export type FundamentalObservation = z.infer<typeof fundamentalObservationSchema>;

export interface PointInTimeFundamentalsResult {
  asOf: string;
  observations: FundamentalObservation[];
  excludedFutureInformation: number;
  supersededVersions: number;
}

/**
 * Returns only facts both publicly published and ingested by the requested
 * decision timestamp. Restatements supersede earlier versions only after
 * their own publication/ingestion time; original observations remain valid
 * for earlier historical decisions.
 */
export function selectPointInTimeFundamentals(
  input: unknown[],
  asOf: string,
  ticker?: string,
): PointInTimeFundamentalsResult {
  const asOfMs = Date.parse(asOf);
  if (!Number.isFinite(asOfMs)) throw new Error('asOf must be a valid timestamp');

  const parsed: FundamentalObservation[] = [];
  for (const candidate of input) {
    const result = fundamentalObservationSchema.safeParse(candidate);
    if (result.success && (!ticker || result.data.ticker === ticker.trim().toUpperCase())) {
      parsed.push(result.data);
    }
  }

  const available = parsed.filter((item) =>
    Date.parse(item.publishedAt) <= asOfMs && Date.parse(item.ingestedAt) <= asOfMs
  );
  const excludedFutureInformation = parsed.length - available.length;
  const latestByPeriod = new Map<string, FundamentalObservation>();
  for (const item of available) {
    const key = [item.ticker, item.metric, item.periodEnd, item.unit].join('|');
    const prior = latestByPeriod.get(key);
    if (!prior || Date.parse(item.publishedAt) > Date.parse(prior.publishedAt) ||
      (item.publishedAt === prior.publishedAt && Date.parse(item.ingestedAt) > Date.parse(prior.ingestedAt))) {
      latestByPeriod.set(key, item);
    }
  }
  const observations = [...latestByPeriod.values()].sort((a, b) =>
    a.ticker.localeCompare(b.ticker) ||
    a.metric.localeCompare(b.metric) ||
    Date.parse(a.periodEnd) - Date.parse(b.periodEnd)
  );
  return {
    asOf,
    observations,
    excludedFutureInformation,
    supersededVersions: available.length - observations.length,
  };
}
