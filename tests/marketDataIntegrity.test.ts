import assert from 'node:assert/strict';
import { assessCrossVenueConsensus, normalizeQuoteCandidate, validPositivePrices } from '../server/data/marketDataIntegrity.ts';

const valid = normalizeQuoteCandidate({
  symbol: 'btc', source: 'Coinbase', price: '42000.50', bid: '41999.50', ask: '42001.50',
});
assert.ok(valid);
assert.equal(valid.symbol, 'BTC');
assert.equal(valid.price, 42000.5);
assert.equal(valid.spreadBps, 0.48);

assert.equal(normalizeQuoteCandidate({ symbol: 'ETH', source: 'CoinGecko', price: 0 }), null);
assert.equal(normalizeQuoteCandidate({ symbol: 'ETH', source: 'CoinGecko', price: 'NaN' }), null);
assert.equal(normalizeQuoteCandidate({ symbol: 'bad symbol', source: 'CoinGecko', price: 10 }), null);
assert.equal(normalizeQuoteCandidate({ symbol: 'ETH', source: 'Coinbase', price: 10, bid: 11, ask: 10 }), null);
assert.equal(normalizeQuoteCandidate({ symbol: 'ETH', source: 'Coinbase', price: 10, bid: 'bad' }), null);
assert.deepEqual(validPositivePrices([10, 0, -1, Number.NaN, null, 12]), [10, 12]);

console.log('✓ Market data integrity tests passed (numeric, symbol and order-book validation).');

const consensus = assessCrossVenueConsensus([
  { source: 'CoinGecko', price: 100 },
  { source: 'Coinbase', price: 100.2 },
  { source: 'Binance', price: 99.9 },
  { source: 'Bad venue', price: 125 },
]);
assert.equal(consensus.qualityStatus, 'VERIFIED');
assert.equal(consensus.outlierSources[0], 'Bad venue');
assert.equal(consensus.acceptedSources.length, 3);
assert.ok(consensus.consensusPrice !== null && consensus.consensusPrice > 99 && consensus.consensusPrice < 101);

const singleVenue = assessCrossVenueConsensus([{ source: 'Only venue', price: 100 }]);
assert.equal(singleVenue.qualityStatus, 'LIMITED');
assert.equal(singleVenue.consensusPrice, 100);

const emptyVenues = assessCrossVenueConsensus([{ source: 'Bad', price: Number.NaN }]);
assert.equal(emptyVenues.qualityStatus, 'UNAVAILABLE');
assert.equal(emptyVenues.consensusPrice, null);

const twoVenueDisagreement = assessCrossVenueConsensus([
  { source: 'Venue A', price: 100 },
  { source: 'Venue B', price: 110 },
]);
assert.equal(twoVenueDisagreement.qualityStatus, 'WARNING');
assert.equal(twoVenueDisagreement.acceptedSources.length, 2);
assert.equal(twoVenueDisagreement.outlierSources.length, 0);


const hugePriceQuote = normalizeQuoteCandidate({
  symbol: 'BTC', source: 'Large-number venue', price: Number.MAX_VALUE,
  bid: Number.MAX_VALUE * .99, ask: Number.MAX_VALUE,
});
assert.ok(hugePriceQuote);
assert.ok(Number.isFinite(hugePriceQuote.spreadBps!));
const repeatedProvider = assessCrossVenueConsensus([
  { source: 'SameVenue', price: 100 },
  { source: 'samevenue', price: 100.1 },
  { source: 'OtherVenue', price: 100.05 },
]);
assert.equal(repeatedProvider.acceptedSources.length, 2, 'repeated observations from one provider must not count as independent venues');
assert.equal(repeatedProvider.acceptedSources.filter(source => source.toLowerCase() === 'samevenue').length, 1);
assert.throws(() => assessCrossVenueConsensus([], Number.NaN), /minimumOutlierThresholdBps/);
