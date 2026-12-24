export type FeedStatus = 'LIVE' | 'SIMULATED' | 'STALE' | 'UNKNOWN';

export interface FeedHealthInput { sourceLabel: string; snapshotTimestamp: string; now?: number; staleAfterMs?: number; }
export interface FeedHealth { status: FeedStatus; sourceLabel: string; snapshotTimestamp: string; ageMs: number | null; isFresh: boolean; liveSignalsEligible: boolean; reason: string; }

/** Fail-closed classification: a timestamp alone never proves a feed is live. */
export function getFeedHealth(input: FeedHealthInput): FeedHealth {
  const now = input.now ?? Date.now();
  const staleAfterMs = input.staleAfterMs ?? 15 * 60 * 1000;
  const parsed = Date.parse(input.snapshotTimestamp);
  const ageMs = Number.isFinite(parsed) ? Math.max(0, now - parsed) : null;
  const isFresh = ageMs !== null && ageMs <= staleAfterMs;
  const isSimulated = /simulat|mock|fixture|demo|reference snapshot/i.test(input.sourceLabel);
  let status: FeedStatus = 'UNKNOWN';
  let reason = 'The feed source or timestamp could not be verified.';
  if (isSimulated) {
    status = 'SIMULATED';
    reason = 'This feed is explicitly labelled simulated; it must not be treated as live market data.';
  } else if (ageMs === null) {
    status = 'UNKNOWN';
  } else if (!isFresh) {
    status = 'STALE';
    reason = 'The latest market snapshot is older than the freshness threshold.';
  } else if (input.sourceLabel.trim().length > 0) {
    status = 'LIVE';
    reason = 'The source is labelled non-simulated and the snapshot is within the freshness threshold.';
  }
  return { status, sourceLabel: input.sourceLabel, snapshotTimestamp: input.snapshotTimestamp, ageMs, isFresh, liveSignalsEligible: status === 'LIVE' && isFresh, reason };
}
