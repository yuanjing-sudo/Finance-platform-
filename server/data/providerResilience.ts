export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface ProviderResilienceSnapshot {
  providerId: string;
  state: CircuitState;
  consecutiveFailures: number;
  totalRequests: number;
  totalFailures: number;
  lastFailureAt: string | null;
  lastSuccessAt: string | null;
  openUntil: string | null;
  probeInFlight: boolean;
}

interface CircuitRecord {
  state: CircuitState;
  consecutiveFailures: number;
  totalRequests: number;
  totalFailures: number;
  lastFailureAt: number | null;
  lastSuccessAt: number | null;
  openUntil: number | null;
  probeInFlight: boolean;
}

export interface ResilientFetchOptions {
  providerId: string;
  timeoutMs?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
  failureThreshold?: number;
  resetAfterMs?: number;
}

const DEFAULTS = {
  timeoutMs: 8_000,
  maxAttempts: 2,
  retryBaseMs: 180,
  failureThreshold: 4,
  resetAfterMs: 20_000,
} as const;

const circuits = new Map<string, CircuitRecord>();

function recordFor(providerId: string): CircuitRecord {
  let record = circuits.get(providerId);
  if (!record) {
    record = {
      state: 'CLOSED',
      consecutiveFailures: 0,
      totalRequests: 0,
      totalFailures: 0,
      lastFailureAt: null,
      lastSuccessAt: null,
      openUntil: null,
      probeInFlight: false,
    };
    circuits.set(providerId, record);
  }
  return record;
}

export class ProviderCircuitOpenError extends Error {
  readonly providerId: string;
  readonly retryAt: string | null;

  constructor(providerId: string, retryAt: number | null) {
    super(`Provider circuit is open for ${providerId}; request suppressed until cooldown expires.`);
    this.name = 'ProviderCircuitOpenError';
    this.providerId = providerId;
    this.retryAt = retryAt === null ? null : new Date(retryAt).toISOString();
  }
}

function acquire(providerId: string, now: number): { record: CircuitRecord; halfOpenProbe: boolean } {
  const record = recordFor(providerId);
  if (record.state === 'OPEN') {
    if (record.openUntil !== null && now < record.openUntil) {
      throw new ProviderCircuitOpenError(providerId, record.openUntil);
    }
    record.state = 'HALF_OPEN';
  }
  if (record.state === 'HALF_OPEN') {
    if (record.probeInFlight) throw new ProviderCircuitOpenError(providerId, record.openUntil);
    record.probeInFlight = true;
    return { record, halfOpenProbe: true };
  }
  return { record, halfOpenProbe: false };
}

function releaseHalfOpenProbe(record: CircuitRecord): void {
  if (record.state === 'HALF_OPEN') record.probeInFlight = false;
}

function markSuccess(record: CircuitRecord, now: number): void {
  record.state = 'CLOSED';
  record.consecutiveFailures = 0;
  record.lastSuccessAt = now;
  record.openUntil = null;
  record.probeInFlight = false;
}

function markFailure(record: CircuitRecord, now: number, threshold: number, resetAfterMs: number): void {
  record.totalFailures += 1;
  record.consecutiveFailures += 1;
  record.lastFailureAt = now;
  record.probeInFlight = false;
  if (record.state === 'HALF_OPEN' || record.consecutiveFailures >= threshold) {
    record.state = 'OPEN';
    record.openUntil = now + resetAfterMs;
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status === 500 ||
    status === 502 || status === 503 || status === 504;
}

function retryDelay(response: Response | null, attempt: number, baseMs: number): number {
  const retryAfter = response?.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const dateDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(dateDelay) && dateDelay > 0) return Math.min(dateDelay, 3_000);
  }
  return Math.min(baseMs * 2 ** attempt, 1_500);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Fetch with bounded timeout/retries and a per-provider circuit breaker. */
export async function fetchWithResilience(
  input: string | URL,
  init: RequestInit,
  options: ResilientFetchOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!options || typeof options.providerId !== 'string' || !options.providerId.trim() || options.providerId.trim().length > 80) {
    throw new Error('providerId must be a non-empty identifier of at most 80 characters.');
  }
  const providerId = options.providerId.trim();
  const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;
  const maxAttempts = options.maxAttempts ?? DEFAULTS.maxAttempts;
  const baseMs = options.retryBaseMs ?? DEFAULTS.retryBaseMs;
  const threshold = options.failureThreshold ?? DEFAULTS.failureThreshold;
  const resetAfterMs = options.resetAfterMs ?? DEFAULTS.resetAfterMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new Error('timeoutMs must be an integer between 100 and 60,000.');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3) {
    throw new Error('maxAttempts must be an integer between 1 and 3.');
  }
  if (!Number.isInteger(baseMs) || baseMs < 0 || baseMs > 10_000) {
    throw new Error('retryBaseMs must be an integer between 0 and 10,000.');
  }
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 20) {
    throw new Error('failureThreshold must be an integer between 1 and 20.');
  }
  if (!Number.isInteger(resetAfterMs) || resetAfterMs < 1_000 || resetAfterMs > 300_000) {
    throw new Error('resetAfterMs must be an integer between 1,000 and 300,000.');
  }
  const now = Date.now();
  const { record } = acquire(providerId, now);
  record.totalRequests += 1;

  let lastResponse: Response | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error('Provider request timed out')), timeoutMs);
    const externalSignal = init.signal;
    const abortFromCaller = () => controller.abort(externalSignal?.reason);
    if (externalSignal?.aborted) controller.abort(externalSignal.reason);
    else externalSignal?.addEventListener('abort', abortFromCaller, { once: true });
    try {
      const response = await fetchImpl(input, { ...init, signal: controller.signal });
      lastResponse = response;
      if (response.ok) {
        markSuccess(record, Date.now());
        return response;
      }
      if (!isRetryableStatus(response.status) || attempt === maxAttempts - 1) {
        if (isRetryableStatus(response.status)) markFailure(record, Date.now(), threshold, resetAfterMs);
        else markSuccess(record, Date.now());
        return response;
      }
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      lastError = error;
      if (externalSignal?.aborted) {
        // Caller cancellation is not evidence of provider failure. Release a
        // half-open probe so another caller can test the provider later.
        releaseHalfOpenProbe(record);
        throw error;
      }
      if (attempt === maxAttempts - 1) {
        markFailure(record, Date.now(), threshold, resetAfterMs);
        throw error;
      }
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener('abort', abortFromCaller);
    }
    await sleep(retryDelay(lastResponse, attempt, baseMs));
  }
  if (lastResponse) return lastResponse;
  throw lastError instanceof Error ? lastError : new Error('Provider request failed.');
}

export function getProviderResilienceSnapshot(): ProviderResilienceSnapshot[] {
  return Array.from(circuits.entries()).map(([providerId, record]) => ({
    providerId,
    state: record.state,
    consecutiveFailures: record.consecutiveFailures,
    totalRequests: record.totalRequests,
    totalFailures: record.totalFailures,
    lastFailureAt: record.lastFailureAt === null ? null : new Date(record.lastFailureAt).toISOString(),
    lastSuccessAt: record.lastSuccessAt === null ? null : new Date(record.lastSuccessAt).toISOString(),
    openUntil: record.openUntil === null ? null : new Date(record.openUntil).toISOString(),
    probeInFlight: record.probeInFlight,
  }));
}

/** Test-only reset hook; never call from a request handler. */
export function resetProviderResilienceForTests(): void {
  circuits.clear();
}
