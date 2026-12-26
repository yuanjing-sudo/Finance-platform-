-- Operational audit trail for automated Alpha Arena execution and adaptive-weight snapshots.
CREATE TABLE IF NOT EXISTS model_arena_pipeline_runs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  status TEXT NOT NULL CHECK (status IN ('RUNNING','SUCCEEDED','PARTIAL','FAILED')),
  trigger TEXT NOT NULL CHECK (length(trigger) BETWEEN 1 AND 80),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  forecast_at TIMESTAMPTZ,
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  benchmark_id TEXT NOT NULL CHECK (benchmark_id ~ '^[A-Z0-9.^_:-]{1,32}$'),
  base_currency TEXT NOT NULL CHECK (base_currency ~ '^[A-Z]{3}$'),
  code_revision TEXT NOT NULL CHECK (code_revision ~* '^[0-9a-f]{7,64}$'),
  source_fingerprint TEXT CHECK (source_fingerprint IS NULL OR source_fingerprint ~* '^sha256:[0-9a-f]{64}$'),
  universe_requested INTEGER NOT NULL DEFAULT 0 CHECK (universe_requested >= 0),
  universe_loaded INTEGER NOT NULL DEFAULT 0 CHECK (universe_loaded >= 0),
  training_rows INTEGER NOT NULL DEFAULT 0 CHECK (training_rows >= 0),
  forecast_attempts INTEGER NOT NULL DEFAULT 0 CHECK (forecast_attempts >= 0),
  forecasts_inserted INTEGER NOT NULL DEFAULT 0 CHECK (forecasts_inserted >= 0),
  realized_outcomes INTEGER NOT NULL DEFAULT 0 CHECK (realized_outcomes >= 0),
  skipped_models JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(skipped_models)='object'),
  failed_symbols JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(failed_symbols)='array'),
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings)='array'),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata)='object'),
  error TEXT,
  CHECK ((status='RUNNING' AND completed_at IS NULL) OR (status<>'RUNNING' AND completed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS model_arena_pipeline_runs_started_idx ON model_arena_pipeline_runs(started_at DESC);
CREATE INDEX IF NOT EXISTS model_arena_pipeline_runs_status_idx ON model_arena_pipeline_runs(status,started_at DESC);

CREATE TABLE IF NOT EXISTS model_arena_weight_snapshots (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  target_definition TEXT NOT NULL CHECK (target_definition ~ '^[A-Z0-9._:-]{1,80}$'),
  benchmark_id TEXT NOT NULL CHECK (benchmark_id ~ '^[A-Z0-9.^_:-]{1,32}$'),
  base_currency TEXT NOT NULL CHECK (base_currency ~ '^[A-Z]{3}$'),
  as_of TIMESTAMPTZ NOT NULL,
  code_revision TEXT NOT NULL CHECK (code_revision ~* '^[0-9a-f]{7,64}$'),
  source_fingerprint TEXT NOT NULL CHECK (source_fingerprint ~* '^sha256:[0-9a-f]{64}$'),
  allocation JSONB NOT NULL CHECK (jsonb_typeof(allocation)='object'),
  total_matured_observations INTEGER NOT NULL CHECK (total_matured_observations >= 0),
  status TEXT NOT NULL CHECK (status IN ('WEIGHTED','COLD_START','NO_VALIDATED_EDGE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id,horizon_days,target_definition,benchmark_id,base_currency,as_of)
);
CREATE INDEX IF NOT EXISTS model_arena_weight_snapshots_tenant_time_idx
  ON model_arena_weight_snapshots(tenant_id,horizon_days,as_of DESC);

CREATE OR REPLACE FUNCTION reject_model_arena_weight_snapshot_mutation()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION 'Alpha Arena weight snapshots are append-only; UPDATE and DELETE are prohibited.' USING ERRCODE='23514';
END;
$fn$;
CREATE TRIGGER model_arena_weight_snapshot_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_weight_snapshots
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_weight_snapshot_mutation();
