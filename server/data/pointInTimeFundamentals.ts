import { z } from 'zod';

const timestampPattern = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
const validTimestamp = (value: string) => {
  if (!timestampPattern.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const datePart = value.slice(0, 10);
  const dateTimestamp = Date.parse(datePart + 'T00:00:00.000Z');
  const offset = value.match(/[+-](\d{2}):(\d{2})$/);
  return Number.isFinite(dateTimestamp) && new Date(dateTimestamp).toISOString().slice(0, 10) === datePart &&
    (!offset || Number(offset[1]) < 14 || Number(offset[2]) === 0);
};
const timestamp = z.string().refine(validTimestamp, 'Must be a valid ISO-8601 timestamp with an explicit timezone');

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
}).superRefine((item, ctx) => {
  if (Date.parse(item.periodEnd) > Date.parse(item.publishedAt)) {
    ctx.addIssue({ code: 'custom', path: ['periodEnd'], message: 'Fiscal period end cannot be after the public publication timestamp.' });
  }
  if (Date.parse(item.publishedAt) > Date.parse(item.ingestedAt)) {
    ctx.addIssue({ code: 'custom', path: ['publishedAt'], message: 'Publication cannot be after the system ingestion timestamp.' });
  }
});

export type FundamentalObservation = z.infer<typeof fundamentalObservationSchema>;

export interface PointInTimeFundamentalsResult {
  asOf: string;
  observations: FundamentalObservation[];
  excludedFutureInformation: number;
  supersededVersions: number;
  rejectedRecords: number;
  rejectionExamples: string[];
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
  if (!Array.isArray(input) || input.length > 100_000) throw new Error('Fundamental input must be an array of at most 100,000 observations.');
  const asOfResult = timestamp.safeParse(asOf);
  if (!asOfResult.success) throw new Error('asOf must be a valid ISO-8601 timestamp with an explicit timezone');
  const asOfMs = Date.parse(asOf);
  const normalizedTicker = ticker?.trim().toUpperCase();

  const parsed: FundamentalObservation[] = [];
  let rejectedRecords = 0;
  const rejectionExamples: string[] = [];
  for (const candidate of input) {
    const result = fundamentalObservationSchema.safeParse(candidate);
    if (!result.success) {
      rejectedRecords++;
      if (rejectionExamples.length < 10) rejectionExamples.push(result.error.issues.map(issue => issue.message).join('; '));
      continue;
    }
    if (!normalizedTicker || result.data.ticker === normalizedTicker) parsed.push(result.data);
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
    rejectedRecords,
    rejectionExamples,
  };
}
