import assert from 'node:assert/strict';
import { normalizeCopilotToolArgs } from '../server/engines/geminiService.ts';

assert.deepEqual(normalizeCopilotToolArgs('getTopSetups', { limit: 6, sector: 'Technology' }), {
  limit: 6, sector: 'Technology', maxMarketCapTier: '',
});
assert.deepEqual(normalizeCopilotToolArgs('getSecurityDetail', { ticker: ' aapl ' }), { ticker: 'AAPL' });
assert.deepEqual(normalizeCopilotToolArgs('getUpcomingCatalysts', {}), { daysWindow: 35 });
assert.deepEqual(normalizeCopilotToolArgs('searchSemanticUniverse', { query: 'AI infrastructure' }), { query: 'AI infrastructure' });
assert.throws(() => normalizeCopilotToolArgs('getTopSetups', { limit: 10_000 }), /limit must be an integer/);
assert.throws(() => normalizeCopilotToolArgs('getUpcomingCatalysts', { daysWindow: -1 }), /daysWindow must be an integer/);
assert.throws(() => normalizeCopilotToolArgs('getSecurityDetail', { ticker: 'TOO-LONG-TICKER-123' }), /valid 1–12 character/);
assert.throws(() => normalizeCopilotToolArgs('searchSemanticUniverse', { query: ' ' }), /1–1,000 characters/);
assert.throws(() => normalizeCopilotToolArgs('unknown', {}), /Unknown or unregistered/);
console.log('Copilot tool argument validation tests passed.');
