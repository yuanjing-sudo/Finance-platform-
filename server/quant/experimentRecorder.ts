import { pool } from '../../src/db/index.ts';
import {
  canonicalizeExperimentValue, computeExperimentRunHashes, EXPERIMENT_RUN_METADATA_MAX_BYTES,
  fingerprintExperimentValue, isValidExperimentTimestamp, serializeExperimentValue, verifyExperimentRunIntegrity,
} from './experimentRunLedger.ts';

export interface ExperimentDataFingerprint {
  datasetId: string; source: string; sha256: string; asOf: string; recordCount?: number;
}
export interface ExperimentArtifactManifest {
  name: string; mediaType: string; bytes: number; sha256: string;
}
export interface RecordExperimentRunInput {
  tenantId: string; experimentId: string; userId: string;
  runKey: string; status: 'COMPLETED' | 'FAILED' | 'CANCELLED';
  startedAt: string; finishedAt: string; codeRevision: string;
  dataFingerprints: ExperimentDataFingerprint[];
  parameters: Record<string, unknown>; metrics: Record<string, number>;
  artifacts: ExperimentArtifactManifest[]; warnings: string[]; tags: string[]; summary: string;
}
export class ExperimentRecorderError extends Error {
  constructor(public readonly statusCode: number, message: string) { super(message); this.name = 'ExperimentRecorderError'; }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function assertCanonicalJsonValue(value: unknown, stack = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Research fingerprint values must contain only finite numbers.');
    return;
  }
  if (typeof value !== 'object') throw new Error('Research fingerprint values must be JSON-compatible.');
  if (stack.has(value)) throw new Error('Research fingerprint values must not contain circular references.');
  if (!Array.isArray(value) && !isPlainRecord(value)) throw new Error('Research fingerprint values must use plain JSON objects.');
  stack.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertCanonicalJsonValue(item, stack);
  } else {
    for (const item of Object.values(value as Record<string, unknown>)) {
      if (item !== undefined) assertCanonicalJsonValue(item, stack);
    }
  }
  stack.delete(value);
}
export function canonicalizeResearchValue(value: unknown): unknown {
  return canonicalizeExperimentValue(value);
}
export function fingerprintCanonicalResearchValue(value: unknown): string {
  return fingerprintExperimentValue(value);
}

export async function recordExperimentRun(input: RecordExperimentRunInput) {
  if (!/^[A-Za-z0-9._:-]{8,120}$/.test(input.runKey) ||
      !/^[0-9a-f]{7,64}$/.test(input.codeRevision) ||
      !['COMPLETED','FAILED','CANCELLED'].includes(input.status)) {
    throw new ExperimentRecorderError(400, 'Invalid run key, code revision or terminal run status.');
  }
  const startedMs = Date.parse(input.startedAt), finishedMs = Date.parse(input.finishedAt);
  if (!isValidExperimentTimestamp(input.startedAt) || !isValidExperimentTimestamp(input.finishedAt) ||
      !Number.isFinite(startedMs) || !Number.isFinite(finishedMs) || startedMs > finishedMs) {
    throw new ExperimentRecorderError(400, 'Run timestamps must be valid and finishedAt must not precede startedAt.');
  }
  if (![input.tenantId, input.experimentId, input.userId].every(value => typeof value === 'string' && value.trim().length > 0 && value.length <= 160)) {
    throw new ExperimentRecorderError(400, 'Tenant, experiment and user identifiers are required.');
  }
  if (!Array.isArray(input.dataFingerprints) || input.dataFingerprints.length < 1 || input.dataFingerprints.length > 100 ||
      input.dataFingerprints.some(item => !item || typeof item.datasetId !== 'string' || !item.datasetId.trim() || item.datasetId.length > 160 ||
        typeof item.source !== 'string' || !item.source.trim() || item.source.length > 160 ||
        !/^[0-9a-f]{64}$/.test(item.sha256) || typeof item.asOf !== 'string' || !isValidExperimentTimestamp(item.asOf) ||
        (item.recordCount !== undefined && (!Number.isInteger(item.recordCount) || item.recordCount < 0)))) {
    throw new ExperimentRecorderError(400, 'Data fingerprints must contain 1–100 valid source-vintage records.');
  }
  if (!isPlainRecord(input.parameters) || !isPlainRecord(input.metrics) ||
      Object.values(input.metrics).some(value => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new ExperimentRecorderError(400, 'Experiment parameters and metrics must be plain JSON objects; metrics must be finite numbers.');
  }
  if (!Array.isArray(input.artifacts) || input.artifacts.length > 100 ||
      input.artifacts.some(item => !item || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 200 ||
        typeof item.mediaType !== 'string' || !item.mediaType.trim() || item.mediaType.length > 120 ||
        !Number.isSafeInteger(item.bytes) || item.bytes < 0 || !/^[0-9a-f]{64}$/.test(item.sha256))) {
    throw new ExperimentRecorderError(400, 'Artifacts must contain valid names, media types, byte sizes and SHA-256 digests.');
  }
  if (!Array.isArray(input.warnings) || input.warnings.length > 100 ||
      input.warnings.some(value => typeof value !== 'string' || value.length > 1000) ||
      !Array.isArray(input.tags) || input.tags.length > 100 ||
      input.tags.some(value => typeof value !== 'string' || !value.trim() || value.length > 80) ||
      typeof input.summary !== 'string' || input.summary.length > 4000) {
    throw new ExperimentRecorderError(400, 'Warnings, tags or summary exceed the experiment metadata contract.');
  }
  try {
    assertCanonicalJsonValue(input.parameters);
    assertCanonicalJsonValue(input.metrics);
    assertCanonicalJsonValue(input.dataFingerprints);
    assertCanonicalJsonValue(input.artifacts);
  } catch {
    throw new ExperimentRecorderError(400, 'Experiment metadata must contain only finite, acyclic JSON values.');
  }
  let serialized: string;
  let hashes: ReturnType<typeof computeExperimentRunHashes>;
  try {
    serialized = serializeExperimentValue(input);
    hashes = computeExperimentRunHashes({
      dataFingerprints: input.dataFingerprints, parameters: input.parameters, tags: input.tags,
      status: input.status, startedAt: input.startedAt, finishedAt: input.finishedAt,
      codeRevision: input.codeRevision, metrics: input.metrics, artifacts: input.artifacts,
      warnings: input.warnings, summary: input.summary,
    });
  } catch (error) {
    throw new ExperimentRecorderError(400, error instanceof Error ? error.message : 'Experiment metadata is not bounded canonical JSON.');
  }
  const payloadBytes = Buffer.byteLength(serialized, 'utf8');
  if (payloadBytes > EXPERIMENT_RUN_METADATA_MAX_BYTES) throw new ExperimentRecorderError(413, 'Experiment run metadata exceeds the 128 KiB limit.');
  const { dataManifestSha256, configSha256, resultSha256 } = hashes;
  let client: import('pg').PoolClient;
  try { client = await pool.connect(); }
  catch { throw new ExperimentRecorderError(503, 'Research run storage is unavailable.'); }
  try {
    await client.query('BEGIN');
    const experiment = await client.query(
      'SELECT id FROM quant_research_experiments WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
      [input.tenantId, input.experimentId],
    );
    if (!experiment.rowCount) throw new ExperimentRecorderError(404, 'Research experiment not found.');
    const existing = await client.query(
      `SELECT id,run_number,status,started_at,finished_at,created_by,code_revision,data_manifest_sha256,config_sha256,result_sha256,hash_version,
              data_fingerprints_json,parameters_json,metrics_json,artifacts_json,warnings_json,tags_json,summary,recorded_at
         FROM quant_research_experiment_runs
        WHERE tenant_id=$1 AND experiment_id=$2 AND run_key=$3`,
      [input.tenantId, input.experimentId, input.runKey],
    );
    if (existing.rowCount) {
      const prior = existing.rows[0];
      if (Number(prior.hash_version) === 2 && !verifyExperimentRunIntegrity(prior)) {
        await client.query('COMMIT');
        throw new ExperimentRecorderError(409, 'Stored run failed its immutable payload integrity check.');
      }
      const priorStartedMs = prior.started_at instanceof Date
        ? prior.started_at.getTime() : Date.parse(String(prior.started_at));
      const priorFinishedMs = prior.finished_at instanceof Date
        ? prior.finished_at.getTime() : Date.parse(String(prior.finished_at));
      const samePayload = prior.data_manifest_sha256 === dataManifestSha256 &&
        prior.config_sha256 === configSha256 && prior.result_sha256 === resultSha256 &&
        prior.code_revision === input.codeRevision && prior.status === input.status &&
        priorStartedMs === startedMs && priorFinishedMs === finishedMs &&
        prior.created_by === input.userId;
      await client.query('COMMIT');
      if (!samePayload) throw new ExperimentRecorderError(409, 'runKey was already used for a different immutable run payload.');
      return { run: prior, integrityStatus: Number(prior.hash_version) === 1 ? 'LEGACY_UNVERIFIED' : 'VERIFIED', idempotentReplay: true };
    }
    const sequence = await client.query(
      'SELECT COALESCE(MAX(run_number),0)::INTEGER + 1 AS next_run_number FROM quant_research_experiment_runs WHERE tenant_id=$1 AND experiment_id=$2',
      [input.tenantId, input.experimentId],
    );
    const runNumber = Number(sequence.rows[0].next_run_number);
    const inserted = await client.query(
      `INSERT INTO quant_research_experiment_runs (
        tenant_id,experiment_id,run_key,run_number,status,started_at,finished_at,
        code_revision,data_manifest_sha256,config_sha256,result_sha256,
        data_fingerprints_json,parameters_json,metrics_json,artifacts_json,
        warnings_json,tags_json,summary,created_by,hash_version
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,
        $15::jsonb,$16::jsonb,$17::jsonb,$18,$19,2
      ) RETURNING id,run_number,run_key,status,started_at,finished_at,recorded_at,
        code_revision,data_manifest_sha256,config_sha256,result_sha256,hash_version,
        data_fingerprints_json,parameters_json,metrics_json,artifacts_json,
        warnings_json,tags_json,summary,created_by`,
      [
        input.tenantId, input.experimentId, input.runKey, runNumber, input.status,
        input.startedAt, input.finishedAt, input.codeRevision, dataManifestSha256, configSha256, resultSha256,
        JSON.stringify(input.dataFingerprints), JSON.stringify(input.parameters), JSON.stringify(input.metrics),
        JSON.stringify(input.artifacts), JSON.stringify(input.warnings), JSON.stringify(input.tags),
        input.summary, input.userId,
      ],
    );
    await client.query('COMMIT');
    return { run: inserted.rows[0], integrityStatus: verifyExperimentRunIntegrity(inserted.rows[0]) ? 'VERIFIED' : 'CORRUPT', idempotentReplay: false };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof ExperimentRecorderError) throw error;
    if ((error as { code?: string })?.code === '23505') throw new ExperimentRecorderError(409, 'A conflicting run number or idempotency key was recorded; retry with a new runKey.');
    throw new ExperimentRecorderError(503, 'Research run could not be persisted.');
  } finally { client.release(); }
}
