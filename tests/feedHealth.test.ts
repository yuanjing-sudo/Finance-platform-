import assert from 'node:assert/strict';
import { assessProviderFeedHealth, getFeedHealth } from '../server/data/feedHealth.ts';

const now = Date.parse('2026-12-24T15:00:00.000Z');
const fresh = '2026-12-24T14:59:00.000Z';

const simulated = getFeedHealth({
  sourceLabel: 'Reference Market Snapshot (Simulated Feed)',
  snapshotTimestamp: fresh,
  verifiedSource: true,
  now,
});
assert.equal(simulated.status, 'SIMULATED');
assert.equal(simulated.liveSignalsEligible, false);

const unverified = getFeedHealth({ sourceLabel: 'Example Exchange WebSocket', snapshotTimestamp: fresh, now });
assert.equal(unverified.status, 'UNKNOWN');
assert.equal(unverified.liveSignalsEligible, false);

const verified = getFeedHealth({
  sourceLabel: 'Example Exchange WebSocket',
  snapshotTimestamp: fresh,
  verifiedSource: true,
  now,
});
assert.equal(verified.status, 'LIVE');
assert.equal(verified.liveSignalsEligible, true);

const stale = getFeedHealth({
  sourceLabel: 'Example Exchange REST',
  snapshotTimestamp: '2026-12-24T14:00:00.000Z',
  verifiedSource: true,
  now,
});
assert.equal(stale.status, 'STALE');
assert.equal(stale.liveSignalsEligible, false);

const invalid = getFeedHealth({
  sourceLabel: 'Example Provider',
  snapshotTimestamp: 'not-a-date',
  verifiedSource: true,
  now,
});
assert.equal(invalid.status, 'UNKNOWN');

const liveProvider = assessProviderFeedHealth({
  providerId: 'coinbase', providerName: 'Coinbase Exchange', providerStatus: 'Live',
  lastSync: fresh, recordsLoaded: 7, now,
});
assert.equal(liveProvider.status, 'LIVE');
assert.equal(liveProvider.liveSignalsEligible, true);

const configuredOnly = assessProviderFeedHealth({
  providerId: 'twelvedata', providerName: 'Twelve Data', providerStatus: 'Live',
  lastSync: null, recordsLoaded: 0, now,
});
assert.equal(configuredOnly.status, 'UNKNOWN');
assert.equal(configuredOnly.liveSignalsEligible, false);

const noRecords = assessProviderFeedHealth({
  providerId: 'yahoo', providerName: 'Yahoo Finance', providerStatus: 'Live',
  lastSync: fresh, recordsLoaded: 0, now,
});
assert.equal(noRecords.status, 'UNKNOWN');

const degraded = assessProviderFeedHealth({
  providerId: 'coingecko', providerName: 'CoinGecko', providerStatus: 'Degraded',
  lastSync: fresh, recordsLoaded: 5, now,
});
assert.equal(degraded.status, 'DEGRADED');
assert.equal(degraded.liveSignalsEligible, false);

const notIntegrated = assessProviderFeedHealth({
  providerId: 'finnhub', providerName: 'Finnhub / Polygon / FRED', providerStatus: 'Not Integrated',
  lastSync: fresh, recordsLoaded: 12, now,
});
assert.equal(notIntegrated.status, 'UNAVAILABLE');
assert.equal(notIntegrated.liveSignalsEligible, false);

const staleProvider = assessProviderFeedHealth({
  providerId: 'binance', providerName: 'Binance', providerStatus: 'Live',
  lastSync: '2026-12-24T14:00:00.000Z', recordsLoaded: 7, now,
});
assert.equal(staleProvider.status, 'STALE');

const futureProvider = assessProviderFeedHealth({
  providerId: 'future', providerName: 'Future Provider', providerStatus: 'Live',
  lastSync: '2026-12-24T16:00:00.000Z', recordsLoaded: 1, now,
});
assert.equal(futureProvider.status, 'UNKNOWN');

console.log('✓ Feed health tests passed (provenance, provider state, records and freshness).');
