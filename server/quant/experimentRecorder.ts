import { createHash } from 'node:crypto';
import { pool } from '../../src/db/index.ts';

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

export function canonicalizeResearchValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeResearchValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonicalizeResearchValue(item)]));
  }
  return value;
}
export function fingerprintCanonicalResearchValue(value: unknown): string {
  const canonical = JSON.stringify(canonicalizeResearchValue(value));
  if (canonical === undefined) throw new Error('Research fingerprint input is not JSON serializable.');
  return createHash('sha256').update(canonical).digest('hex');
}

export async function recordExperimentRun(input: RecordExperimentRunInput) {
  if (!/^[A-Za-z0-9._:-]{8,120}$/.test(input.runKey) ||
      !/^[0-9a-f]{7,64}$/.test(input.codeRevision) ||
      !['COMPLETED','FAILED','CANCELLED'].includes(input.status)) {
    throw new ExperimentRecorderError(400, 'Invalid run key, code revision or terminal run status.');
  }
  const startedMs = Date.parse(input.startedAt), finishedMs = Date.parse(input.finishedAt);
  if (!Number.isFinite(startedMs) || !Number.isFinite(finishedMs) || startedMs > finishedMs) {
    throw new ExperimentRecorderError(400, 'Run timestamps must be valid and finishedAt must not precede startedAt.');
  }
  if (!Array.isArray(input.dataFingerprints) || input.dataFingerprints.length < 1 || input.dataFingerprints.length > 100 ||
      input.dataFingerprints.some(item => !item.datasetId || !item.source || !/^[0-9a-f]{64}$/.test(item.sha256) || !Number.isFinite(Date.parse(item.asOf)))) {
    throw new ExperimentRecorderError(400, 'Data fingerprints must contain 1–100 valid source-vintage records.');
  }
  if (Object.values(input.metrics).some(value => !Number.isFinite(value))) {
    throw new ExperimentRecorderError(400, 'Experiment metrics must be finite numbers.');
  }
  let serialized: string;
  try {
    const serializedValue = JSON.stringify({
      dataFingerprints: input.dataFingerprints, parameters: input.parameters, metrics: input.metrics,
      artifacts: input.artifacts, warnings: input.warnings, tags: input.tags, summary: input.summary,
    });
    if (typeof serializedValue !== 'string') throw new Error('JSON serialization returned no content.');
    serialized = serializedValue;
  } catch {
    throw new ExperimentRecorderError(400, 'Experiment run metadata must be JSON serializable.');
  }
  const payloadBytes = Buffer.byteLength(serialized, 'utf8');
  if (payloadBytes > 131072) throw new ExperimentRecorderError(413, 'Experiment run metadata exceeds the 128 KiB limit.');
  const dataManifestSha256 = fingerprintCanonicalResearchValue(input.dataFingerprints);
  const configSha256 = fingerprintCanonicalResearchValue({ parameters: input.parameters, tags: input.tags });
  const resultSha256 = fingerprintCanonicalResearchValue({
    status: input.status, metrics: input.metrics, artifacts: input.artifacts,
    warnings: input.warnings, summary: input.summary,
  });
  let client: import('pg').PoolClient;
  try { client = await pool.connect(); }
  catch { throw new ExperimentRecorderError(503, 'Research run storage is unavailable.'); }
  try {
    await client.query('BEGIN');
    const experiment = await client.query(
      'SELECT id FROM research_experiments WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
      [input.tenantId, input.experimentId],
    );
    if (!experiment.rowCount) throw new ExperimentRecorderError(404, 'Research experiment not found.');
    const existing = await client.query(
      `SELECT id,run_number,status,code_revision,data_manifest_sha256,config_sha256,result_sha256,recorded_at
         FROM research_experiment_runs
        WHERE tenant_id=$1 AND experiment_id=$2 AND run_key=$3`,
      [input.tenantId, input.experimentId, input.runKey],
    );
    if (existing.rowCount) {
      const prior = existing.rows[0];
      const samePayload = prior.data_manifest_sha256 === dataManifestSha256 &&
        prior.config_sha256 === configSha256 && prior.result_sha256 === resultSha256 &&
        prior.code_revision === input.codeRevision && prior.status === input.status;
      await client.query('COMMIT');
      if (!samePayload) throw new ExperimentRecorderError(409, 'runKey was already used for a different immutable run payload.');
      return { run: prior, idempotentReplay: true };
    }
    const sequence = await client.query(
      'SELECT COALESCE(MAX(run_number),0)::INTEGER + 1 AS next_run_number FROM research_experiment_runs WHERE tenant_id=$1 AND experiment_id=$2',
      [input.tenantId, input.experimentId],
    );
    const runNumber = Number(sequence.rows[0].next_run_number);
    const inserted = await client.query(
      `INSERT INTO research_experiment_runs (
        tenant_id,experiment_id,run_key,run_number,status,started_at,finished_at,
        code_revision,data_manifest_sha256,config_sha256,result_sha256,
        data_fingerprints_json,parameters_json,metrics_json,artifacts_json,
        warnings_json,tags_json,summary,created_by
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,
        $15::jsonb,$16::jsonb,$17::jsonb,$18,$19
      ) RETURNING id,run_number,run_key,status,started_at,finished_at,recorded_at,
        code_revision,data_manifest_sha256,config_sha256,result_sha256,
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
    return { run: inserted.rows[0], idempotentReplay: false };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof ExperimentRecorderError) throw error;
    if ((error as { code?: string })?.code === '23505') throw new ExperimentRecorderError(409, 'A conflicting run number or idempotency key was recorded; retry with a new runKey.');
    throw new ExperimentRecorderError(503, 'Research run could not be persisted.');
  } finally { client.release(); }
}
