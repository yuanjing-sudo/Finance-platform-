import assert from 'node:assert/strict';
import {
  fetchWithResilience,
  getProviderResilienceSnapshot,
  ProviderCircuitOpenError,
  resetProviderResilienceForTests,
} from '../server/data/providerResilience.ts';

const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
const unavailable = () => new Response('upstream unavailable', { status: 503 });

resetProviderResilienceForTests();
let attempts = 0;
const recovered = await fetchWithResilience(
  'https://provider.example/quote',
  {},
  { providerId: 'retry-test', maxAttempts: 2, retryBaseMs: 0 },
  async () => {
    attempts += 1;
    return attempts === 1 ? unavailable() : ok();
  },
);
assert.equal(recovered.status, 200);
assert.equal(attempts, 2);
assert.equal(getProviderResilienceSnapshot()[0].state, 'CLOSED');

resetProviderResilienceForTests();
for (let i = 0; i < 2; i += 1) {
  const response = await fetchWithResilience(
    'https://provider.example/quote',
    {},
    { providerId: 'breaker-test', maxAttempts: 1, failureThreshold: 2, resetAfterMs: 60_000 },
    async () => unavailable(),
  );
  assert.equal(response.status, 503);
}
const openState = getProviderResilienceSnapshot()[0];
assert.equal(openState.state, 'OPEN');
assert.equal(openState.totalFailures, 2);
await assert.rejects(
  () => fetchWithResilience(
    'https://provider.example/quote',
    {},
    { providerId: 'breaker-test', maxAttempts: 1, failureThreshold: 2, resetAfterMs: 60_000 },
    async () => ok(),
  ),
  ProviderCircuitOpenError,
);

resetProviderResilienceForTests();
const clientError = await fetchWithResilience(
  'https://provider.example/quote',
  {},
  { providerId: 'client-error', maxAttempts: 2 },
  async () => new Response('not found', { status: 404 }),
);
assert.equal(clientError.status, 404);
assert.equal(getProviderResilienceSnapshot()[0].state, 'CLOSED');

console.log('✓ Provider resilience tests passed (retry, breaker and non-retryable responses).');


resetProviderResilienceForTests();
await assert.rejects(() => fetchWithResilience('https://provider.example/quote', {}, {
  providerId: 'invalid-options', maxAttempts: Number.NaN,
}, async () => ok()), /maxAttempts must be an integer/);
await assert.rejects(() => fetchWithResilience('https://provider.example/quote', {}, {
  providerId: 'invalid-timeout', timeoutMs: -1,
}, async () => ok()), /timeoutMs must be an integer/);
await assert.rejects(() => fetchWithResilience('https://provider.example/quote', {}, {
  providerId: '   ',
}, async () => ok()), /providerId must be a non-empty identifier/);
assert.equal(getProviderResilienceSnapshot().length, 0, 'invalid options must be rejected before acquiring or mutating a circuit');


resetProviderResilienceForTests();
const cancelled = new AbortController();
cancelled.abort(new Error('caller cancelled request'));
await assert.rejects(
  () => fetchWithResilience('https://provider.example/quote', { signal: cancelled.signal }, {
    providerId: 'caller-cancelled', maxAttempts: 1,
  }, async (_input, init) => {
    if (init?.signal?.aborted) throw init.signal.reason;
    return ok();
  }),
  /caller cancelled request/,
);
const cancelledSnapshot = getProviderResilienceSnapshot()[0];
assert.equal(cancelledSnapshot.state, 'CLOSED');
assert.equal(cancelledSnapshot.totalFailures, 0, 'caller cancellations must not count as provider failures');
