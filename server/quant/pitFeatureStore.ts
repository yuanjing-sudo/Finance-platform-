import crypto from 'node:crypto';
import { pool } from '../../src/db/index.ts';

export interface PITFeatureInput {
  permanentId: string; ticker: string; featureAvailableAt: string;
  sourceRecordId: string; features: Record<string, number | string | null>;
}
export interface PITLabelInput {
  snapshotId: string; target: 0 | 1; labelAvailableAt: string; sourceRecordId: string;
}
const isOffsetTime = (v: string) => Number.isFinite(Date.parse(v)) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(v);
const normalizeTicker = (v: string) => v.trim().toUpperCase();

export function validatePITFeatureInput(row: PITFeatureInput): void {
  if (!row.permanentId.trim() || row.permanentId.length > 120) throw new Error('permanentId must contain 1–120 characters.');
  if (!/^[A-Z0-9.\-]{1,20}$/.test(normalizeTicker(row.ticker))) throw new Error('ticker must be a valid 1–20 character symbol.');
  if (!isOffsetTime(row.featureAvailableAt)) throw new Error('featureAvailableAt must be an offset-aware ISO-8601 timestamp.');
  if (!row.sourceRecordId.trim() || row.sourceRecordId.length > 240) throw new Error('sourceRecordId must contain 1–240 characters.');
  const entries = Object.entries(row.features ?? {});
  if (!entries.length || entries.length > 100) throw new Error('Provide 1–100 model features.');
  for (const [key, value] of entries) {
    if (!key.trim() || key.length > 80) throw new Error('Feature names must contain 1–80 characters.');
    if (typeof value === 'boolean') throw new Error('Boolean feature values are not accepted: ' + key);
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite feature value: ' + key);
    if (typeof value === 'string' && value.length > 120) throw new Error('Categorical feature value exceeds 120 characters: ' + key);
    if (value !== null && typeof value !== 'number' && typeof value !== 'string') throw new Error('Feature values must be numeric, categorical strings or null.');
  }
}
export function validatePITLabelInput(row: PITLabelInput): void {
  if (!row.snapshotId.trim() || row.snapshotId.length > 160) throw new Error('snapshotId must contain 1–160 characters.');
  if (row.target !== 0 && row.target !== 1) throw new Error('target must be binary 0 or 1.');
  if (!isOffsetTime(row.labelAvailableAt)) throw new Error('labelAvailableAt must be an offset-aware ISO-8601 timestamp.');
  if (!row.sourceRecordId.trim() || row.sourceRecordId.length > 240) throw new Error('sourceRecordId must contain 1–240 characters.');
}

/** Append-only snapshots. Observation and ingestion times are assigned by PostgreSQL. */
export async function ingestPITFeatureSnapshots(input: {
  featureSchemaVersion: string; sourceVendor: string; sourceDatasetId: string; rows: PITFeatureInput[];
}) {
  if (!input.featureSchemaVersion.trim() || input.featureSchemaVersion.length > 80 ||
      !input.sourceVendor.trim() || input.sourceVendor.length > 120 ||
      !input.sourceDatasetId.trim() || input.sourceDatasetId.length > 240) throw new Error('Invalid feature schema or source metadata.');
  if (!input.rows.length || input.rows.length > 500) throw new Error('Provide 1–500 feature snapshots per batch.');
  input.rows.forEach(validatePITFeatureInput);
  const client = await pool.connect();
  let inserted = 0;
  const snapshots: Array<{ sourceRecordId: string; snapshotId: string }> = [];
  try {
    await client.query('BEGIN');
    for (const row of input.rows) {
      const result = await client.query(
        'INSERT INTO pit_model_feature_snapshots (id,permanent_id,ticker,observed_at,feature_available_at,ingested_at,feature_schema_version,feature_payload,source_vendor,source_dataset_id,source_record_id) ' +
        'SELECT $1,$2,$3,stamp.ts,$4,stamp.ts,$5,$6::jsonb,$7,$8,$9 FROM (SELECT statement_timestamp() AS ts) stamp ' +
        'WHERE $4::timestamptz <= stamp.ts ON CONFLICT (permanent_id,feature_schema_version,source_vendor,source_record_id) DO NOTHING RETURNING id',
        [crypto.randomUUID(), row.permanentId.trim(), normalizeTicker(row.ticker), row.featureAvailableAt,
          input.featureSchemaVersion, JSON.stringify(row.features), input.sourceVendor, input.sourceDatasetId, row.sourceRecordId],
      );
      inserted += result.rowCount ?? 0;
      let snapshotId = result.rows[0]?.id as string | undefined;
      if (!snapshotId) {
        const existing = await client.query(
          'SELECT id FROM pit_model_feature_snapshots WHERE permanent_id=$1 AND feature_schema_version=$2 AND source_vendor=$3 AND source_record_id=$4 LIMIT 1',
          [row.permanentId.trim(), input.featureSchemaVersion, input.sourceVendor, row.sourceRecordId],
        );
        snapshotId = existing.rows[0]?.id as string | undefined;
      }
      if (snapshotId) snapshots.push({ sourceRecordId: row.sourceRecordId, snapshotId });
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK'); throw error;
  } finally { client.release(); }
  return { received: input.rows.length, inserted, duplicatesOrFutureFeatures: input.rows.length - inserted, featureSchemaVersion: input.featureSchemaVersion, snapshots };
}

/** Labels are separate immutable records and are eligible only after their availability timestamp. */
export async function ingestPITModelLabels(input: {
  targetDefinitionVersion: string; sourceVendor: string; rows: PITLabelInput[];
}) {
  if (!input.targetDefinitionVersion.trim() || input.targetDefinitionVersion.length > 100 ||
      !input.sourceVendor.trim() || input.sourceVendor.length > 120) throw new Error('Invalid label target or source metadata.');
  if (!input.rows.length || input.rows.length > 1000) throw new Error('Provide 1–1,000 labels per batch.');
  input.rows.forEach(validatePITLabelInput);
  const client = await pool.connect();
  let inserted = 0;
  try {
    await client.query('BEGIN');
    for (const row of input.rows) {
      const result = await client.query(
        'INSERT INTO pit_model_labels (id,snapshot_id,target,label_available_at,target_definition_version,source_vendor,source_record_id,ingested_at) ' +
        'SELECT $1,f.id,$3,$4,$5,$6,$7,statement_timestamp() FROM pit_model_feature_snapshots f ' +
        'WHERE f.id=$2 AND $4::timestamptz>f.observed_at AND $4::timestamptz<=statement_timestamp() ' +
        'ON CONFLICT (snapshot_id,target_definition_version,source_vendor,source_record_id) DO NOTHING',
        [crypto.randomUUID(), row.snapshotId, row.target, row.labelAvailableAt,
          input.targetDefinitionVersion, input.sourceVendor, row.sourceRecordId],
      );
      inserted += result.rowCount ?? 0;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK'); throw error;
  } finally { client.release(); }
  return { received: input.rows.length, inserted, rejectedOrDuplicate: input.rows.length - inserted, targetDefinitionVersion: input.targetDefinitionVersion };
}

export async function loadPITModelTrainingRows(input: {
  featureSchemaVersion: string; targetDefinitionVersion: string; evaluationCutoff: string; limit?: number;
}) {
  if (!isOffsetTime(input.evaluationCutoff) || Date.parse(input.evaluationCutoff) > Date.now()) throw new Error('evaluationCutoff must be a valid timestamp no later than now.');
  const result = await pool.query(
    'SELECT f.permanent_id AS "permanentId", f.ticker AS symbol, f.observed_at AS "asOf", ' +
    'f.feature_available_at AS "featureAvailableAt", l.label_available_at AS "labelAvailableAt", ' +
    'l.target::int AS target, f.feature_payload AS features ' +
    'FROM pit_model_feature_snapshots f JOIN pit_model_labels l ON l.snapshot_id=f.id ' +
    'WHERE f.feature_schema_version=$1 AND l.target_definition_version=$2 ' +
    'AND f.observed_at<$3::timestamptz AND f.feature_available_at<=f.observed_at ' +
    'AND f.ingested_at<=f.observed_at AND l.label_available_at>f.observed_at ' +
    'AND l.label_available_at<=$3::timestamptz AND l.ingested_at<=$3::timestamptz ' +
    'ORDER BY f.observed_at DESC,f.permanent_id ASC LIMIT $4',
    [input.featureSchemaVersion, input.targetDefinitionVersion, input.evaluationCutoff, Math.min(10000, Math.max(100, input.limit ?? 10000))],
  );
  return result.rows.map((row: any) => ({
    permanentId: row.permanentId, symbol: row.symbol,
    asOf: new Date(row.asOf).toISOString(), featureAvailableAt: new Date(row.featureAvailableAt).toISOString(),
    labelAvailableAt: new Date(row.labelAvailableAt).toISOString(), target: Number(row.target) as 0 | 1,
    features: row.features as Record<string, number | string | null>,
  })).reverse();
}

export async function saveModelValidationRun(input: {
  tenantId: string; featureSchemaVersion: string; targetDefinitionVersion: string;
  evaluationCutoff: string; trainingFingerprint: string; result: Record<string, unknown>;
}) {
  const id = crypto.randomUUID();
  await pool.query(
    'INSERT INTO model_validation_runs (id,tenant_id,model_family,model_version,feature_schema_version,target_definition_version,evaluation_cutoff,training_fingerprint,result_payload) ' +
    "VALUES ($1,$2,'TREE_ENSEMBLE',$3,$4,$5,$6,$7,$8::jsonb)",
    [id, input.tenantId, 'tree-ensemble-walk-forward-1.0.0', input.featureSchemaVersion,
      input.targetDefinitionVersion, input.evaluationCutoff, input.trainingFingerprint, JSON.stringify(input.result)],
  );
  return id;
}
