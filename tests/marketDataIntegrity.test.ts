import assert from 'node:assert/strict';
import { normalizeQuoteCandidate, validPositivePrices } from '../server/data/marketDataIntegrity.ts';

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
