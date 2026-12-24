export type FeedStatus = 'LIVE' | 'SIMULATED' | 'STALE' | 'UNKNOWN';
export type ProviderFeedStatus = FeedStatus | 'DEGRADED' | 'UNAVAILABLE';

export interface FeedHealthInput {
  sourceLabel: string;
  snapshotTimestamp: string;
  verifiedSource?: boolean;
  now?: number;
  staleAfterMs?: number;
}
export interface FeedHealth {
  status: FeedStatus;
  sourceLabel: string;
  snapshotTimestamp: string;
  ageMs: number | null;
  isFresh: boolean;
  liveSignalsEligible: boolean;
  reason: string;
}
export interface ProviderFeedHealthInput {
  providerId: string;
  providerName: string;
  providerStatus: string;
  lastSync: string | null;
  recordsLoaded: number;
  now?: number;
  staleAfterMs?: number;
}
export interface ProviderFeedHealth {
  providerId: string;
  providerName: string;
  providerStatus: string;
  status: ProviderFeedStatus;
  lastSync: string | null;
  ageMs: number | null;
  recordsLoaded: number;
  isFresh: boolean;
  liveSignalsEligible: boolean;
  reason: string;
}

const DEFAULT_STALE_AFTER_MS = 15 * 60 * 1000;
const FUTURE_CLOCK_SKEW_TOLERANCE_MS = 60 * 1000;

function getAgeMs(timestamp: string | null, now: number): number | null {
  if (!timestamp) return null;
  const parsed = Date.parse(timestamp);
  if (!Number.isFinite(parsed)) return null;
  const age = now - parsed;
  if (age < -FUTURE_CLOCK_SKEW_TOLERANCE_MS) return null;
  return Math.max(0, age);
}

/** A timestamp or self-reported label alone never proves that a feed is live. */
export function getFeedHealth(input: FeedHealthInput): FeedHealth {
  const now = input.now ?? Date.now();
  const staleAfterMs = input.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  const ageMs = getAgeMs(input.snapshotTimestamp, now);
  const isFresh = ageMs !== null && ageMs <= staleAfterMs;
  const isSimulated = /simulat|mock|fixture|demo|reference snapshot/i.test(input.sourceLabel);
  let status: FeedStatus = 'UNKNOWN';
  let reason = 'The source, provenance or timestamp could not be independently verified.';

  if (isSimulated) {
    status = 'SIMULATED';
    reason = 'This dataset is explicitly labelled simulated and is not live market data.';
  } else if (ageMs === null) {
    reason = 'The timestamp is missing, invalid or materially in the future.';
  } else if (!isFresh) {
    status = 'STALE';
    reason = 'The latest snapshot is older than the freshness threshold.';
  } else if (input.verifiedSource === true && input.sourceLabel.trim().length > 0) {
    status = 'LIVE';
    reason = 'The source and provenance were verified and the snapshot is fresh.';
  }

  return {
    status,
    sourceLabel: input.sourceLabel,
    snapshotTimestamp: input.snapshotTimestamp,
    ageMs,
    isFresh,
    liveSignalsEligible: status === 'LIVE' && isFresh,
    reason,
  };
}

/** A provider is LIVE only after a successful sync, accepted records and a fresh timestamp. */
export function assessProviderFeedHealth(input: ProviderFeedHealthInput): ProviderFeedHealth {
  const now = input.now ?? Date.now();
  const staleAfterMs = input.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  const ageMs = getAgeMs(input.lastSync, now);
  const isFresh = ageMs !== null && ageMs <= staleAfterMs;
  const recordsLoaded = Number.isFinite(input.recordsLoaded) ? Math.max(0, input.recordsLoaded) : 0;
  let status: ProviderFeedStatus = 'UNKNOWN';
  let reason = 'No successful provider sync with accepted records has been confirmed.';

  if (/simulat|mock|fixture|demo/i.test(input.providerName)) {
    status = 'SIMULATED';
    reason = 'The provider is marked as simulated.';
  } else if (input.providerStatus === 'Unreachable' || input.providerStatus === 'Key Required' || input.providerStatus === 'Commercial License' || input.providerStatus === 'Not Integrated') {
    status = 'UNAVAILABLE';
    reason = input.providerStatus === 'Not Integrated'
      ? 'No adapter is implemented for this provider in the current build.'
      : 'The provider is unavailable or not configured.';
  } else if (input.providerStatus === 'Degraded') {
    status = 'DEGRADED';
    reason = 'The provider reported a degraded or partial response.';
  } else if (ageMs === null) {
    reason = 'The provider has no valid successful-sync timestamp.';
  } else if (!isFresh) {
    status = 'STALE';
    reason = 'The provider’s last successful sync is older than the freshness threshold.';
  } else if (input.providerStatus !== 'Live') {
    reason = 'The provider is not in a confirmed live state.';
  } else if (recordsLoaded <= 0) {
    reason = 'The provider has not returned any accepted records.';
  } else {
    status = 'LIVE';
    reason = 'The provider is live, has accepted records and its last sync is fresh.';
  }

  return {
    providerId: input.providerId,
    providerName: input.providerName,
    providerStatus: input.providerStatus,
    status,
    lastSync: input.lastSync,
    ageMs,
    recordsLoaded,
    isFresh,
    liveSignalsEligible: status === 'LIVE',
    reason,
  };
}
