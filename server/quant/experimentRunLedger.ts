import { createHash } from 'node:crypto';

export const EXPERIMENT_RUN_METADATA_MAX_BYTES = 128 * 1024;

export function isValidExperimentTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const pattern = /^\\d{4}-\\d{2}-\\d{2}T(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d{1,9})?(?:Z|[+-](?:0\\d|1[0-4]):[0-5]\\d)$/;
  if (!pattern.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const datePart = value.slice(0, 10);
  const day = Date.parse(datePart + 'T00:00:00.000Z');
  const offset = value.match(/[+-](\\d{2}):(\\d{2})$/);
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === datePart &&
    (!offset || Number(offset[1]) < 14 || Number(offset[2]) === 0);
}

export function canonicalizeExperimentValue(value: unknown): unknown {
  const state = { nodes: 0 };
  const stack = new Set<object>();
  const visit = (item: unknown, depth: number, inArray = false): unknown => {
    if (++state.nodes > 20_000 || depth > 32) throw new Error('Experiment metadata exceeds canonical JSON depth/node limits.');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw new Error('Experiment metadata numbers must be finite.');
      return item;
    }
    if (typeof item === 'undefined') {
      if (inArray) throw new Error('Experiment metadata arrays must contain only JSON-compatible values; undefined is not allowed.');
      return undefined;
    }
    if (Array.isArray(item)) {
      if (item.length > 10_000) throw new Error('Experiment metadata arrays exceed the 10,000-item limit.');
      if (stack.has(item)) throw new Error('Experiment metadata must not contain circular references.');
      stack.add(item);
      const result = item.map(value => visit(value, depth + 1, true));
      stack.delete(item);
      return result;
    }
    if (typeof item === 'object') {
      const prototype = Object.getPrototypeOf(item);
      if (prototype !== Object.prototype && prototype !== null) throw new Error('Experiment metadata must contain plain JSON objects only.');
      if (stack.has(item)) throw new Error('Experiment metadata must not contain circular references.');
      stack.add(item);
      const entries = Object.entries(item as Record<string, unknown>);
      if (entries.length > 5_000) throw new Error('Experiment metadata objects exceed the 5,000-key limit.');
      entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      const result: Record<string, unknown> = Object.create(null);
      for (const [key, child] of entries) {
        const normalized = visit(child, depth + 1, false);
        if (normalized !== undefined) result[key] = normalized;
      }
      stack.delete(item);
      return result;
    }
    throw new Error('Experiment metadata must be JSON-compatible.');
  };
  return visit(value, 0, true);
}

export function serializeExperimentValue(value: unknown): string {
  const serialized = JSON.stringify(canonicalizeExperimentValue(value));
  if (typeof serialized !== 'string') throw new Error('Experiment metadata could not be serialized.');
  return serialized;
}

export function fingerprintExperimentValue(value: unknown): string {
  return createHash('sha256').update(serializeExperimentValue(value), 'utf8').digest('hex');
}

export interface ExperimentRunHashInput {
  dataFingerprints: unknown;
  parameters: unknown;
  tags: unknown;
  status: string;
  startedAt: string;
  finishedAt: string;
  codeRevision: string;
  metrics: unknown;
  artifacts: unknown;
  warnings: unknown;
  summary: string;
}
export function computeExperimentRunHashes(input: ExperimentRunHashInput) {
  const startedAt = new Date(input.startedAt);
  const finishedAt = new Date(input.finishedAt);
  if (!Number.isFinite(startedAt.getTime()) || !Number.isFinite(finishedAt.getTime())) {
    throw new Error('Experiment run timestamps must be valid ISO instants.');
  }
  return {
    dataManifestSha256: fingerprintExperimentValue(input.dataFingerprints),
    configSha256: fingerprintExperimentValue({ parameters: input.parameters, tags: input.tags }),
    resultSha256: fingerprintExperimentValue({
      status: input.status, startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(),
      codeRevision: input.codeRevision, metrics: input.metrics, artifacts: input.artifacts,
      warnings: input.warnings, summary: input.summary,
    }),
  };
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return JSON.parse(value);
}
export function verifyExperimentRunIntegrity(row: Record<string, unknown>): boolean {
  try {
    if (Number(row.hash_version) !== 2) return false;
    const hashes = computeExperimentRunHashes({
      dataFingerprints: parseJsonValue(row.data_fingerprints_json),
      parameters: parseJsonValue(row.parameters_json),
      tags: parseJsonValue(row.tags_json),
      status: String(row.status),
      startedAt: row.started_at instanceof Date ? row.started_at.toISOString() : String(row.started_at),
      finishedAt: row.finished_at instanceof Date ? row.finished_at.toISOString() : String(row.finished_at),
      codeRevision: String(row.code_revision),
      metrics: parseJsonValue(row.metrics_json),
      artifacts: parseJsonValue(row.artifacts_json),
      warnings: parseJsonValue(row.warnings_json),
      summary: String(row.summary ?? ''),
    });
    return hashes.dataManifestSha256 === row.data_manifest_sha256 &&
      hashes.configSha256 === row.config_sha256 && hashes.resultSha256 === row.result_sha256;
  } catch {
    return false;
  }
}
