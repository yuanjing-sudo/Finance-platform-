import crypto from 'node:crypto';
import { pool } from '../../src/db/index.ts';
import { isUsRegularSessionOpen, type LiveSetup } from './liveSetupScanner.ts';
import { resolveSecurityPermanentId } from '../data/liveMarketService.ts';
import { loadLatestFmpPITFeatures } from '../data/fmpPITIngestion.ts';

export interface PITFeatureInput {
  permanentId: string; ticker: string; featureAvailableAt: string;
  observedAt?: string; sourceIngestedAt?: string;
  sourceRecordId: string; features: Record<string, number | string | null>;
}
export interface PITLabelInput {
  snapshotId: string; target: 0 | 1; realizedExcessReturn?: number; labelAvailableAt: string; sourceRecordId: string;
}
const isOffsetTime = (v: string) => Number.isFinite(Date.parse(v)) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(v);
const normalizeTicker = (v: string) => v.trim().toUpperCase();

export function validatePITFeatureInput(row: PITFeatureInput): void {
  if (!row.permanentId.trim() || row.permanentId.length > 120) throw new Error('permanentId must contain 1–120 characters.');
  if (!/^[A-Z0-9.\-]{1,20}$/.test(normalizeTicker(row.ticker))) throw new Error('ticker must be a valid 1–20 character symbol.');
  if (!isOffsetTime(row.featureAvailableAt)) throw new Error('featureAvailableAt must be an offset-aware ISO-8601 timestamp.');
  if (row.observedAt !== undefined && !isOffsetTime(row.observedAt)) throw new Error('observedAt must be an offset-aware ISO-8601 timestamp.');
  if (row.sourceIngestedAt !== undefined && !isOffsetTime(row.sourceIngestedAt)) throw new Error('sourceIngestedAt must be an offset-aware ISO-8601 timestamp.');
  if (row.observedAt !== undefined && Date.parse(row.featureAvailableAt) > Date.parse(row.observedAt)) throw new Error('Feature availability cannot follow observedAt.');
  if (row.observedAt !== undefined && row.sourceIngestedAt !== undefined && Date.parse(row.sourceIngestedAt) > Date.parse(row.observedAt)) throw new Error('Source ingestion cannot follow observedAt.');
  if (row.observedAt !== undefined && Date.parse(row.observedAt) > Date.now()) throw new Error('observedAt cannot be in the future.');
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
  if (row.realizedExcessReturn !== undefined && !Number.isFinite(row.realizedExcessReturn)) throw new Error('realizedExcessReturn must be finite when supplied.');
  if (row.realizedExcessReturn !== undefined && Number(row.target) !== Number(row.realizedExcessReturn > 0)) throw new Error('target must match the sign of realizedExcessReturn.');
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
        'INSERT INTO pit_model_feature_snapshots (id,permanent_id,ticker,observed_at,feature_available_at,ingested_at,source_ingested_at,feature_schema_version,feature_payload,source_vendor,source_dataset_id,source_record_id) ' +
        'SELECT $1,$2,$3,COALESCE($4::timestamptz,stamp.ts),$5,stamp.ts,COALESCE($6::timestamptz,COALESCE($4::timestamptz,stamp.ts)),$7,$8::jsonb,$9,$10,$11 FROM (SELECT statement_timestamp() AS ts) stamp ' +
        'WHERE $5::timestamptz <= COALESCE($4::timestamptz,stamp.ts) AND COALESCE($6::timestamptz,COALESCE($4::timestamptz,stamp.ts)) <= COALESCE($4::timestamptz,stamp.ts) AND COALESCE($4::timestamptz,stamp.ts) <= stamp.ts ' +
        'ON CONFLICT (permanent_id,feature_schema_version,source_vendor,source_dataset_id,source_record_id) DO NOTHING RETURNING id',
        [crypto.randomUUID(), row.permanentId.trim(), normalizeTicker(row.ticker), row.observedAt ?? null, row.featureAvailableAt,
          row.sourceIngestedAt ?? null, input.featureSchemaVersion, JSON.stringify(row.features), input.sourceVendor, input.sourceDatasetId, row.sourceRecordId],
      );
      inserted += result.rowCount ?? 0;
      let snapshotId = result.rows[0]?.id as string | undefined;
      if (!snapshotId) {
        const existing = await client.query(
          'SELECT id FROM pit_model_feature_snapshots WHERE permanent_id=$1 AND feature_schema_version=$2 AND source_vendor=$3 AND source_dataset_id=$4 AND source_record_id=$5 LIMIT 1',
          [row.permanentId.trim(), input.featureSchemaVersion, input.sourceVendor, input.sourceDatasetId, row.sourceRecordId],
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
        'INSERT INTO pit_model_labels (id,snapshot_id,target,realized_excess_return,label_available_at,target_definition_version,source_vendor,source_record_id,ingested_at) ' +
        'SELECT $1,f.id,$3,$4,$5,$6,$7,$8,statement_timestamp() FROM pit_model_feature_snapshots f ' +
        'WHERE f.id=$2 AND $5::timestamptz>f.observed_at AND $5::timestamptz<=statement_timestamp() ' +
        'ON CONFLICT (snapshot_id,target_definition_version,source_vendor,source_record_id) DO NOTHING',
        [crypto.randomUUID(), row.snapshotId, row.target, row.realizedExcessReturn ?? null, row.labelAvailableAt,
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
    'WITH eligible_raw AS (' +
    ' SELECT f.permanent_id, f.ticker, f.observed_at, f.feature_available_at, f.source_ingested_at, f.ingested_at, l.label_available_at, ' +
    ' l.target::int AS target, l.realized_excess_return AS realized_excess_return, f.feature_payload, ' +
    " (f.observed_at AT TIME ZONE 'UTC')::date AS session_date " +
    ' FROM pit_model_feature_snapshots f JOIN pit_model_labels l ON l.snapshot_id=f.id ' +
    ' WHERE f.feature_schema_version=$1 AND l.target_definition_version=$2 ' +
    ' AND f.observed_at<$3::timestamptz AND f.feature_available_at<=f.observed_at ' +
    ' AND f.source_ingested_at<=f.observed_at AND l.label_available_at>f.observed_at ' +
    ' AND l.label_available_at<=$3::timestamptz AND l.ingested_at<=$3::timestamptz ' +
    ' AND l.realized_excess_return IS NOT NULL' +
    '), deduplicated AS (' +
    ' SELECT eligible_raw.*, ROW_NUMBER() OVER (PARTITION BY permanent_id,session_date ' +
    ' ORDER BY observed_at DESC,ingested_at DESC) AS security_session_rank FROM eligible_raw' +
    '), eligible AS (' +
    ' SELECT deduplicated.*, ROW_NUMBER() OVER (PARTITION BY session_date ' +
    ' ORDER BY md5(permanent_id || session_date::text),permanent_id) AS session_rank ' +
    ' FROM deduplicated WHERE security_session_rank=1' +
    '), recent_sessions AS (' +
    ' SELECT session_date FROM (SELECT DISTINCT session_date FROM eligible) sessions ' +
    ' ORDER BY session_date DESC LIMIT 220' +
    ') ' +
    'SELECT e.permanent_id AS "permanentId", e.ticker AS symbol, e.observed_at AS "asOf", ' +
    'e.feature_available_at AS "featureAvailableAt", e.label_available_at AS "labelAvailableAt", ' +
    'e.realized_excess_return AS "realizedExcessReturn", ' +
    "e.target, (e.feature_payload - 'referenceClose' - 'referenceBenchmarkClose' - 'referenceBarTime' - 'referenceAdjustmentDate') AS features " +
    'FROM eligible e JOIN recent_sessions s ON s.session_date=e.session_date ' +
    'WHERE e.session_rank<=45 ORDER BY e.observed_at ASC,e.permanent_id ASC LIMIT $4',
    [input.featureSchemaVersion, input.targetDefinitionVersion, input.evaluationCutoff, Math.min(10000, Math.max(100, input.limit ?? 10000))],
  );
  return result.rows.map((row: any) => ({
    permanentId: row.permanentId, symbol: row.symbol,
    asOf: new Date(row.asOf).toISOString(), featureAvailableAt: new Date(row.featureAvailableAt).toISOString(),
    labelAvailableAt: new Date(row.labelAvailableAt).toISOString(), target: Number(row.target) as 0 | 1,
    realizedExcessReturn: Number(row.realizedExcessReturn), features: row.features as Record<string, number | string | null>,
  }));
}

export async function saveModelValidationRun(input: {
  tenantId: string; featureSchemaVersion: string; targetDefinitionVersion: string;
  evaluationCutoff: string; trainingFingerprint: string; result: Record<string, unknown>;
}) {
  const id = crypto.randomUUID();
  await pool.query(
    'INSERT INTO model_validation_runs (id,tenant_id,model_family,model_version,feature_schema_version,target_definition_version,evaluation_cutoff,training_fingerprint,result_payload) ' +
    "VALUES ($1,$2,'TREE_ENSEMBLE',$3,$4,$5,$6,$7,$8::jsonb)",
    [id, input.tenantId, 'tree-ensemble-walk-forward-3.2.0', input.featureSchemaVersion,
      input.targetDefinitionVersion, input.evaluationCutoff, input.trainingFingerprint, JSON.stringify(input.result)],
  );
  return id;
}


/** Exact model feature contract shared by archive ingestion and live inference. */
export function buildLiveTechnicalModelFeatures(setup: LiveSetup, marketRegime: string): Record<string, number | string | null> {
  return {
    momentum20Pct: setup.metrics.momentum20Pct,
    momentum60Pct: setup.metrics.momentum60Pct,
    relativeStrength20Pct: setup.metrics.relativeStrength20Pct,
    relativeStrength60Pct: setup.metrics.relativeStrength60Pct,
    relativeVolume: setup.metrics.relativeVolume,
    averageDollarVolume20d: setup.metrics.averageDollarVolume20d,
    atrPct: setup.metrics.atrPct,
    volatilityCompression: setup.metrics.volatilityCompression,
    distanceSma20Pct: setup.metrics.distanceSma20Pct,
    distanceSma50Pct: setup.metrics.distanceSma50Pct,
    breakoutProximityPct: setup.metrics.breakoutProximityPct,
    drawdownFromHigh20Pct: setup.metrics.drawdownFromHigh20Pct,
    sector: setup.sector,
    marketRegime,
  };
}

/** Load the latest annual SEC filing vintage that was public by the observation time. */
export async function loadLatestSecFundamentalFeatures(
  permanentId: string, price: number, asOf: string,
): Promise<{ features: Record<string, number | string | null>; sourceRecordId: string | null; availableAt: string | null }> {
  const cutoff = new Date(asOf);
  if (!Number.isFinite(cutoff.getTime()) || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(asOf)) {
    throw new Error('PIT fundamental asOf must be timezone-qualified.');
  }
  const result = await pool.query(
    'SELECT DISTINCT ON (fiscal_period) fiscal_period, available_at, source_record_id, source_vendor, ' +
    'revenue_m, eps_diluted, gross_margin_pct, operating_margin_pct, free_cash_flow_m, shares_diluted_m ' +
    'FROM pit_fundamentals WHERE permanent_id=$1 AND source_vendor=$3 ' +
    "AND fiscal_period ~ '^FY[0-9]{4}$' AND published_at <= $2::timestamptz AND available_at <= $2::timestamptz " +
    'ORDER BY fiscal_period, available_at DESC, revision_number DESC',
    [permanentId, asOf, 'SEC CompanyFacts'],
  );
  const rows = (result.rows ?? []).filter((row: any) => new Date(row.available_at).getTime() <= cutoff.getTime())
    .sort((a: any, b: any) => String(b.fiscal_period).localeCompare(String(a.fiscal_period)));
  const latest = rows[0];
  const year = latest ? Number(String(latest.fiscal_period).slice(2)) : NaN;
  const prior = rows.find((row: any) => row.fiscal_period === 'FY' + (year - 1));
  const revenue = latest ? Number(latest.revenue_m) : null;
  const eps = latest ? Number(latest.eps_diluted) : null;
  const fcf = latest ? Number(latest.free_cash_flow_m) : null;
  const shares = latest ? Number(latest.shares_diluted_m) : null;
  const marketCapM = Number.isFinite(price) && price > 0 && shares !== null && Number.isFinite(shares) ? price * shares : null;
  const validRatio = (a: number | null, b: number | null) =>
    a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b) && Math.abs(b) > 1e-12 ? a / b : null;
  const priorRevenue = prior ? Number(prior.revenue_m) : null;
  const priorEps = prior ? Number(prior.eps_diluted) : null;
  const priorShares = prior ? Number(prior.shares_diluted_m) : null;
  const availableMs = latest ? new Date(latest.available_at).getTime() : NaN;
  const ageDays = Number.isFinite(availableMs) ? Math.max(0, (cutoff.getTime() - availableMs) / 86_400_000) : null;
  const features: Record<string, number | string | null> = {
    secFundamentalsAvailable: latest ? 1 : 0,
    secRevenueGrowthYoY: validRatio(revenue !== null && priorRevenue !== null ? revenue - priorRevenue : null, priorRevenue),
    secEpsGrowthYoY: validRatio(eps !== null && priorEps !== null ? eps - priorEps : null, priorEps),
    secGrossMarginPct: latest ? Number(latest.gross_margin_pct) : null,
    secOperatingMarginPct: latest ? Number(latest.operating_margin_pct) : null,
    secFreeCashFlowMarginPct: validRatio(fcf, revenue) === null ? null : validRatio(fcf, revenue)! * 100,
    secFreeCashFlowYield: validRatio(fcf, marketCapM),
    secPriceToSales: validRatio(marketCapM, revenue),
    secPriceToEarnings: eps !== null && eps > 0 && Number.isFinite(price) && price > 0 ? price / eps : null,
    secDilutedSharesGrowthYoY: validRatio(shares !== null && priorShares !== null ? shares - priorShares : null, priorShares),
    secFundamentalAgeDays: ageDays,
    secFiscalPeriod: latest ? String(latest.fiscal_period) : null,
    secSourceVendor: latest ? String(latest.source_vendor) : null,
  };
  return {
    features,
    sourceRecordId: latest ? [String(latest.source_record_id), prior ? String(prior.source_record_id) : null].filter(Boolean).join('|').slice(0, 240) : null,
    availableAt: latest ? new Date(latest.available_at).toISOString() : null,
  };
}

/**
 * Creates labels only after a full 20-session forward window is archived.
 * Baselines are re-read from the latest adjusted vintage known by the future-bar
 * ingestion time; labels are skipped if corporate-action restatement changed the
 * saved baseline materially, avoiding mismatched adjusted-price vintages.
 */
export async function materializeDuePITModelLabels() {
  const targetVersion = 'EXCESS_RETURN_POSITIVE_20D_V1';
  const result = await pool.query(
    `WITH pending AS (
       SELECT f.id, f.permanent_id, f.ticker, f.observed_at, f.feature_payload,
              (f.feature_payload->>'referenceBarTime')::timestamptz AS base_time,
              (f.feature_payload->>'referenceClose')::double precision AS reference_close,
              (f.feature_payload->>'referenceBenchmarkClose')::double precision AS reference_benchmark_close
         FROM pit_model_feature_snapshots f
        WHERE f.feature_schema_version='live-tech-fundamental-v3'
          AND f.feature_payload ? 'referenceBarTime'
          AND NOT EXISTS (
            SELECT 1 FROM pit_model_labels l
             WHERE l.snapshot_id=f.id AND l.target_definition_version=$1
          )
        ORDER BY f.observed_at ASC
        LIMIT 5000
     ), future_security AS (
       SELECT p.*,
              sf.bar_time AS future_time, sf.close AS future_close,
              sf.ingested_at AS security_ingested_at, sf.source_vendor,
              sb.close AS base_close, sb.ingested_at AS base_ingested_at,
              fb.close AS future_benchmark_close, fb.ingested_at AS future_benchmark_ingested_at,
              bb.close AS base_benchmark_close, bb.ingested_at AS base_benchmark_ingested_at
         FROM pending p
         CROSS JOIN LATERAL (
           SELECT bar_time, close, ingested_at, source_vendor
             FROM (
               SELECT DISTINCT ON (bar_time) bar_time, close, ingested_at, source_vendor, adjustment_as_of
                 FROM research_price_bars
                WHERE permanent_id=p.permanent_id
                  AND bar_time>p.base_time
                  AND ingested_at>p.observed_at
                  AND adjustment_basis='SPLIT_AND_DISTRIBUTION_ADJUSTED'
                ORDER BY bar_time, ingested_at DESC, adjustment_as_of DESC
             ) ordered_bars
            ORDER BY bar_time
            OFFSET 19 LIMIT 1
         ) sf
         LEFT JOIN LATERAL (
           SELECT close, ingested_at FROM research_price_bars
            WHERE permanent_id=p.permanent_id AND bar_time=p.base_time
              AND source_vendor=sf.source_vendor
              AND adjustment_basis='SPLIT_AND_DISTRIBUTION_ADJUSTED'
              AND ingested_at<=sf.ingested_at
            ORDER BY ingested_at DESC, adjustment_as_of DESC LIMIT 1
         ) sb ON TRUE
         LEFT JOIN LATERAL (
           SELECT close, ingested_at FROM research_price_bars
            WHERE ticker='SPY' AND bar_time=sf.bar_time
              AND source_vendor=sf.source_vendor
              AND adjustment_basis='SPLIT_AND_DISTRIBUTION_ADJUSTED'
              AND ingested_at>p.observed_at AND ingested_at<=statement_timestamp()
            ORDER BY ingested_at DESC, adjustment_as_of DESC LIMIT 1
         ) fb ON TRUE
         LEFT JOIN LATERAL (
           SELECT close, ingested_at FROM research_price_bars
            WHERE ticker='SPY' AND bar_time=p.base_time
              AND source_vendor=sf.source_vendor
              AND adjustment_basis='SPLIT_AND_DISTRIBUTION_ADJUSTED'
              AND ingested_at<=statement_timestamp()
            ORDER BY ingested_at DESC, adjustment_as_of DESC LIMIT 1
         ) bb ON TRUE
     )
     INSERT INTO pit_model_labels
       (id,snapshot_id,target,realized_excess_return,label_available_at,target_definition_version,source_vendor,source_record_id,ingested_at)
     SELECT md5(id || ':' || $1 || ':' || future_time::text),
            id,
            CASE WHEN (future_close/base_close-1) > (future_benchmark_close/base_benchmark_close-1) THEN 1 ELSE 0 END,
            (future_close/base_close-1) - (future_benchmark_close/base_benchmark_close-1),
            GREATEST(security_ingested_at,future_benchmark_ingested_at,COALESCE(base_ingested_at,security_ingested_at),COALESCE(base_benchmark_ingested_at,security_ingested_at)),
            $1,source_vendor,
            id || ':20-session-excess:' || future_time::text,
            statement_timestamp()
       FROM future_security
      WHERE base_close IS NOT NULL AND future_benchmark_close IS NOT NULL AND base_benchmark_close IS NOT NULL
        AND reference_close>0 AND reference_benchmark_close>0
        AND abs(base_close/reference_close-1)<=0.0001
        AND abs(base_benchmark_close/reference_benchmark_close-1)<=0.0001
        AND GREATEST(security_ingested_at,future_benchmark_ingested_at,COALESCE(base_ingested_at,security_ingested_at),COALESCE(base_benchmark_ingested_at,security_ingested_at))>observed_at
        AND GREATEST(security_ingested_at,future_benchmark_ingested_at,COALESCE(base_ingested_at,security_ingested_at),COALESCE(base_benchmark_ingested_at,security_ingested_at))<=statement_timestamp()
     ON CONFLICT (snapshot_id,target_definition_version,source_vendor,source_record_id) DO NOTHING
     RETURNING id`,
    [targetVersion],
  );
  return { targetDefinitionVersion: targetVersion, labelsInserted: result.rowCount ?? 0, horizonTradingSessions: 20,
    target: 'Positive split-and-distribution-adjusted return in excess of SPY over 20 completed sessions.' };
}


export async function listModelValidationRuns(tenantId: string, limit = 20) {
  const result = await pool.query(
    'SELECT id,model_family AS "modelFamily",model_version AS "modelVersion",feature_schema_version AS "featureSchemaVersion", ' +
    'target_definition_version AS "targetDefinitionVersion",evaluation_cutoff AS "evaluationCutoff",created_at AS "createdAt" ' +
    'FROM model_validation_runs WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT $2',
    [tenantId, Math.min(50, Math.max(1, Math.floor(limit)))],
  );
  return result.rows;
}

export async function getModelValidationRun(tenantId: string, runId: string) {
  const result = await pool.query(
    'SELECT id,model_family AS "modelFamily",model_version AS "modelVersion",feature_schema_version AS "featureSchemaVersion", ' +
    'target_definition_version AS "targetDefinitionVersion",evaluation_cutoff AS "evaluationCutoff",training_fingerprint AS "trainingFingerprint", ' +
    'result_payload AS result,"created_at" AS "createdAt" FROM model_validation_runs WHERE tenant_id=$1 AND id=$2 LIMIT 1',
    [tenantId, runId],
  );
  return result.rows[0] ?? null;
}


/** Latest tenant-scoped repeated walk-forward report for an exact feature/target contract. */
export async function getLatestModelValidationRun(input: {
  tenantId: string; featureSchemaVersion: string; targetDefinitionVersion: string;
}) {
  const result = await pool.query(
    'SELECT id, evaluation_cutoff AS "evaluationCutoff", created_at AS "createdAt", ' +
    'training_fingerprint AS "trainingFingerprint", result_payload AS result ' +
    'FROM model_validation_runs WHERE tenant_id=$1 AND model_family=\'TREE_ENSEMBLE\' AND feature_schema_version=$2 AND target_definition_version=$3 ' +
    'ORDER BY created_at DESC LIMIT 1',
    [input.tenantId, input.featureSchemaVersion, input.targetDefinitionVersion],
  );
  return result.rows[0] ?? null;
}

       AND published_at <= $2::timestamptz
       AND available_at <= $2::timestamptz
     ORDER BY fiscal_period, available_at DESC, revision_number DESC`,
    [permanentId, asOf],
  );
  const rows = (result.rows ?? []).filter((row: any) => new Date(row.available_at).getTime() <= cutoff.getTime())
    .sort((a: any, b: any) => String(b.fiscal_period).localeCompare(String(a.fiscal_period)));
  const latest = rows[0];
  const year = latest ? Number(String(latest.fiscal_period).slice(2)) : NaN;
  const prior = rows.find((row: any) => row.fiscal_period === 'FY' + (year - 1));
  const revenue = latest ? Number(latest.revenue_m) : null;
  const eps = latest ? Number(latest.eps_diluted) : null;
  const fcf = latest ? Number(latest.free_cash_flow_m) : null;
  const shares = latest ? Number(latest.shares_diluted_m) : null;
  const marketCapM = Number.isFinite(price) && price > 0 && shares !== null && Number.isFinite(shares) ? price * shares : null;
  const validRatio = (a: number | null, b: number | null) =>
    a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b) && Math.abs(b) > 1e-12 ? a / b : null;
  const priorRevenue = prior ? Number(prior.revenue_m) : null;
  const priorEps = prior ? Number(prior.eps_diluted) : null;
  const priorShares = prior ? Number(prior.shares_diluted_m) : null;
  const availableMs = latest ? new Date(latest.available_at).getTime() : NaN;
  const ageDays = Number.isFinite(availableMs) ? Math.max(0, (cutoff.getTime() - availableMs) / 86_400_000) : null;
  const features: Record<string, number | string | null> = {
    secFundamentalsAvailable: latest ? 1 : 0,
    secRevenueGrowthYoY: validRatio(revenue !== null && priorRevenue !== null ? revenue - priorRevenue : null, priorRevenue),
    secEpsGrowthYoY: validRatio(eps !== null && priorEps !== null ? eps - priorEps : null, priorEps),
    secGrossMarginPct: latest ? Number(latest.gross_margin_pct) : null,
    secOperatingMarginPct: latest ? Number(latest.operating_margin_pct) : null,
    secFreeCashFlowMarginPct: validRatio(fcf, revenue) === null ? null : validRatio(fcf, revenue)! * 100,
    secFreeCashFlowYield: validRatio(fcf, marketCapM),
    secPriceToSales: validRatio(marketCapM, revenue),
    secPriceToEarnings: eps !== null && eps > 0 && Number.isFinite(price) && price > 0 ? price / eps : null,
    secDilutedSharesGrowthYoY: validRatio(shares !== null && priorShares !== null ? shares - priorShares : null, priorShares),
    secFundamentalAgeDays: ageDays,
    secFiscalPeriod: latest ? String(latest.fiscal_period) : null,
    secSourceVendor: latest ? String(latest.source_vendor) : null,
  };
  return {
    features,
    sourceRecordId: latest ? String(latest.source_record_id) : null,
    availableAt: latest ? new Date(latest.available_at).toISOString() : null,
  };
}

export async function persistLiveTechnicalFeatureSnapshots(input: {
  setups: LiveSetup[]; benchmarkClose: number; marketRegime: string; fetchedAt: string;
}) {
  const rows: PITFeatureInput[] = [];
  const technicalAvailableAt = input.fetchedAt;
  for (const setup of input.setups) {
    // Do not train on provisional ticker identities; CIK reconciliation is required.
    if (setup.dataQuality.identity !== 'SEC_CIK' || setup.dataQuality.status !== 'LIVE' || isUsRegularSessionOpen(setup.asOf)) continue;
    const identity = await resolveSecurityPermanentId(setup.symbol);
    if (identity.identity !== 'SEC_CIK') continue;
    const observedAt = new Date().toISOString();
    const fundamentals = await loadLatestSecFundamentalFeatures(identity.permanentId, setup.price, observedAt);
    const external = await loadLatestFmpPITFeatures(identity.permanentId, setup.symbol, observedAt);
    const sourceTimes = [technicalAvailableAt, fundamentals.availableAt, external.availableAt]
      .filter((value): value is string => Boolean(value));
    const featureAvailableAt = new Date(Math.max(...sourceTimes.map(value => Date.parse(value)))).toISOString();
    const provenance = [fundamentals.sourceRecordId ?? 'no-sec-filing', external.sourceRecordId ?? 'no-fmp-snapshot'].join(':');
    const sourceRecordId = setup.symbol + ':' + setup.asOf + ':live-tech-fundamental-v3:' +
      crypto.createHash('sha256').update(provenance).digest('hex');
    rows.push({
      permanentId: identity.permanentId, ticker: setup.symbol,
      observedAt,
      featureAvailableAt,
      sourceIngestedAt: featureAvailableAt,
      sourceRecordId,
      features: {
        ...buildLiveTechnicalModelFeatures(setup, input.marketRegime),
        ...fundamentals.features,
        ...external.features,
        referenceClose: setup.price,
        referenceBenchmarkClose: input.benchmarkClose,
        referenceBarTime: setup.asOf,
        referenceAdjustmentDate: input.fetchedAt.slice(0, 10),
      },
    });
  }
  if (!rows.length) return { received: 0, inserted: 0, eligiblePermanentIds: 0 };
  const result = await ingestPITFeatureSnapshots({
    featureSchemaVersion: 'live-tech-fundamental-v3',
    sourceVendor: 'Yahoo Finance Chart API + SEC CompanyFacts + FMP',
    sourceDatasetId: 'live-research-multidomain-v3',
    rows,
  });
  return { ...result, eligiblePermanentIds: rows.length };
}

/**
 * Creates labels only after a full 20-session forward window is archived.
 * Baselines are re-read from the latest adjusted vintage known by the future-bar
 * ingestion time; labels are skipped if corporate-action restatement changed the
 * saved baseline materially, avoiding mismatched adjusted-price vintages.
 */
export async function materializeDuePITModelLabels() {
  const targetVersion = 'EXCESS_RETURN_POSITIVE_20D_V1';
  const result = await pool.query(
    `WITH pending AS (
       SELECT f.id, f.permanent_id, f.ticker, f.observed_at, f.feature_payload,
              (f.feature_payload->>'referenceBarTime')::timestamptz AS base_time,
              (f.feature_payload->>'referenceClose')::double precision AS reference_close,
              (f.feature_payload->>'referenceBenchmarkClose')::double precision AS reference_benchmark_close
         FROM pit_model_feature_snapshots f
        WHERE f.feature_schema_version='live-tech-fundamental-v3'
          AND f.feature_payload ? 'referenceBarTime'
          AND NOT EXISTS (
            SELECT 1 FROM pit_model_labels l
             WHERE l.snapshot_id=f.id AND l.target_definition_version=$1
          )
        ORDER BY f.observed_at ASC
        LIMIT 5000
     ), future_security AS (
       SELECT p.*,
              sf.bar_time AS future_time, sf.close AS future_close,
              sf.ingested_at AS security_ingested_at, sf.source_vendor,
              sb.close AS base_close, sb.ingested_at AS base_ingested_at,
              fb.close AS future_benchmark_close, fb.ingested_at AS future_benchmark_ingested_at,
              bb.close AS base_benchmark_close, bb.ingested_at AS base_benchmark_ingested_at
         FROM pending p
         CROSS JOIN LATERAL (
           SELECT bar_time, close, ingested_at, source_vendor
             FROM (
               SELECT DISTINCT ON (bar_time) bar_time, close, ingested_at, source_vendor, adjustment_as_of
                 FROM research_price_bars
                WHERE permanent_id=p.permanent_id
                  AND bar_time>p.base_time
                  AND ingested_at>p.observed_at
                  AND adjustment_basis='SPLIT_AND_DISTRIBUTION_ADJUSTED'
                ORDER BY bar_time, ingested_at DESC, adjustment_as_of DESC
             ) ordered_bars
            ORDER BY bar_time
            OFFSET 19 LIMIT 1
         ) sf
         LEFT JOIN LATERAL (
           SELECT close, ingested_at FROM research_price_bars
            WHERE permanent_id=p.permanent_id AND bar_time=p.base_time
              AND source_vendor=sf.source_vendor
              AND adjustment_basis='SPLIT_AND_DISTRIBUTION_ADJUSTED'
              AND ingested_at<=sf.ingested_at
            ORDER BY ingested_at DESC, adjustment_as_of DESC LIMIT 1
         ) sb ON TRUE
         LEFT JOIN LATERAL (
           SELECT close, ingested_at FROM research_price_bars
            WHERE ticker='SPY' AND bar_time=sf.bar_time
              AND source_vendor=sf.source_vendor
              AND adjustment_basis='SPLIT_AND_DISTRIBUTION_ADJUSTED'
              AND ingested_at>p.observed_at AND ingested_at<=statement_timestamp()
            ORDER BY ingested_at DESC, adjustment_as_of DESC LIMIT 1
         ) fb ON TRUE
         LEFT JOIN LATERAL (
           SELECT close, ingested_at FROM research_price_bars
            WHERE ticker='SPY' AND bar_time=p.base_time
              AND source_vendor=sf.source_vendor
              AND adjustment_basis='SPLIT_AND_DISTRIBUTION_ADJUSTED'
              AND ingested_at<=statement_timestamp()
            ORDER BY ingested_at DESC, adjustment_as_of DESC LIMIT 1
         ) bb ON TRUE
     )
     INSERT INTO pit_model_labels
       (id,snapshot_id,target,realized_excess_return,label_available_at,target_definition_version,source_vendor,source_record_id,ingested_at)
     SELECT md5(id || ':' || $1 || ':' || future_time::text),
            id,
            CASE WHEN (future_close/base_close-1) > (future_benchmark_close/base_benchmark_close-1) THEN 1 ELSE 0 END,
            (future_close/base_close-1) - (future_benchmark_close/base_benchmark_close-1),
            GREATEST(security_ingested_at,future_benchmark_ingested_at,COALESCE(base_ingested_at,security_ingested_at),COALESCE(base_benchmark_ingested_at,security_ingested_at)),
            $1,source_vendor,
            id || ':20-session-excess:' || future_time::text,
            statement_timestamp()
       FROM future_security
      WHERE base_close IS NOT NULL AND future_benchmark_close IS NOT NULL AND base_benchmark_close IS NOT NULL
        AND reference_close>0 AND reference_benchmark_close>0
        AND abs(base_close/reference_close-1)<=0.0001
        AND abs(base_benchmark_close/reference_benchmark_close-1)<=0.0001
        AND GREATEST(security_ingested_at,future_benchmark_ingested_at,COALESCE(base_ingested_at,security_ingested_at),COALESCE(base_benchmark_ingested_at,security_ingested_at))>observed_at
        AND GREATEST(security_ingested_at,future_benchmark_ingested_at,COALESCE(base_ingested_at,security_ingested_at),COALESCE(base_benchmark_ingested_at,security_ingested_at))<=statement_timestamp()
     ON CONFLICT (snapshot_id,target_definition_version,source_vendor,source_record_id) DO NOTHING
     RETURNING id`,
    [targetVersion],
  );
  return { targetDefinitionVersion: targetVersion, labelsInserted: result.rowCount ?? 0, horizonTradingSessions: 20,
    target: 'Positive split-and-distribution-adjusted return in excess of SPY over 20 completed sessions.' };
}


export async function listModelValidationRuns(tenantId: string, limit = 20) {
  const result = await pool.query(
    'SELECT id,model_family AS "modelFamily",model_version AS "modelVersion",feature_schema_version AS "featureSchemaVersion", ' +
    'target_definition_version AS "targetDefinitionVersion",evaluation_cutoff AS "evaluationCutoff",created_at AS "createdAt" ' +
    'FROM model_validation_runs WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT $2',
    [tenantId, Math.min(50, Math.max(1, Math.floor(limit)))],
  );
  return result.rows;
}

export async function getModelValidationRun(tenantId: string, runId: string) {
  const result = await pool.query(
    'SELECT id,model_family AS "modelFamily",model_version AS "modelVersion",feature_schema_version AS "featureSchemaVersion", ' +
    'target_definition_version AS "targetDefinitionVersion",evaluation_cutoff AS "evaluationCutoff",training_fingerprint AS "trainingFingerprint", ' +
    'result_payload AS result,"created_at" AS "createdAt" FROM model_validation_runs WHERE tenant_id=$1 AND id=$2 LIMIT 1',
    [tenantId, runId],
  );
  return result.rows[0] ?? null;
}


/** Latest tenant-scoped repeated walk-forward report for an exact feature/target contract. */
export async function getLatestModelValidationRun(input: {
  tenantId: string; featureSchemaVersion: string; targetDefinitionVersion: string;
}) {
  const result = await pool.query(
    'SELECT id, evaluation_cutoff AS "evaluationCutoff", created_at AS "createdAt", ' +
    'training_fingerprint AS "trainingFingerprint", result_payload AS result ' +
    'FROM model_validation_runs WHERE tenant_id=$1 AND model_family=\'TREE_ENSEMBLE\' AND feature_schema_version=$2 AND target_definition_version=$3 ' +
    'ORDER BY created_at DESC LIMIT 1',
    [input.tenantId, input.featureSchemaVersion, input.targetDefinitionVersion],
  );
  return result.rows[0] ?? null;
}
