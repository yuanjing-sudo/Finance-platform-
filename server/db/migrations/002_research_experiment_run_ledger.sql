-- Audit rows remain immutable to direct application mutations. Nested FK
-- cascades and SET NULL anonymization actions are permitted for privacy cleanup.
-- Keep audit rows immutable while permitting narrowly scoped privacy cleanup.
-- Nested FK cascade DELETE is allowed. Nested UPDATE is allowed only when the
-- sole change is clearing a nullable created_by FK via ON DELETE SET NULL.
CREATE OR REPLACE FUNCTION reject_quantitative_audit_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1 THEN
    IF (to_jsonb(NEW) - 'created_by') = (to_jsonb(OLD) - 'created_by')
       AND (to_jsonb(OLD) ? 'created_by')
       AND (to_jsonb(OLD) -> 'created_by') IS DISTINCT FROM 'null'::jsonb
       AND (to_jsonb(NEW) -> 'created_by') = 'null'::jsonb THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'quantitative audit records are append-only';
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION reject_quantitative_audit_mutation() IS
  'Rejects direct UPDATE/DELETE and all non-privacy updates; permits nested FK cascade DELETE and only a nested ON DELETE SET NULL change to created_by.';

-- Qlib-inspired, tenant-scoped experiment/run recorder.
-- Runs and experiment definitions are immutable evidence, not promotion decisions.
CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_id_id_uq ON users (tenant_id, id);

CREATE TABLE IF NOT EXISTS quant_research_experiments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tags_json) = 'array'),
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id) ON DELETE SET NULL (created_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS quant_research_experiments_tenant_name_uq
  ON quant_research_experiments (tenant_id, lower(name));
CREATE INDEX IF NOT EXISTS quant_research_experiments_tenant_created_idx
  ON quant_research_experiments (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS quant_research_experiment_runs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL,
  experiment_id TEXT NOT NULL,
  run_key TEXT NOT NULL CHECK (length(run_key) BETWEEN 8 AND 120),
  run_number INTEGER NOT NULL CHECK (run_number > 0),
  status TEXT NOT NULL CHECK (status IN ('COMPLETED','FAILED','CANCELLED')),
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  code_revision TEXT NOT NULL CHECK (code_revision ~ '^[0-9a-f]{7,64}$'),
  data_manifest_sha256 TEXT NOT NULL CHECK (data_manifest_sha256 ~ '^[0-9a-f]{64}$'),
  config_sha256 TEXT NOT NULL CHECK (config_sha256 ~ '^[0-9a-f]{64}$'),
  result_sha256 TEXT NOT NULL CHECK (result_sha256 ~ '^[0-9a-f]{64}$'),
  data_fingerprints_json JSONB NOT NULL CHECK (
    jsonb_typeof(data_fingerprints_json) = 'array'
    AND jsonb_array_length(data_fingerprints_json) BETWEEN 1 AND 100
  ),
  parameters_json JSONB NOT NULL CHECK (jsonb_typeof(parameters_json) = 'object'),
  metrics_json JSONB NOT NULL CHECK (jsonb_typeof(metrics_json) = 'object'),
  artifacts_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(artifacts_json) = 'array'),
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings_json) = 'array'),
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tags_json) = 'array'),
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 4000),
  created_by TEXT,
  CHECK (started_at <= finished_at),
  UNIQUE (tenant_id, experiment_id, run_key),
  UNIQUE (tenant_id, experiment_id, run_number),
  FOREIGN KEY (tenant_id, experiment_id)
    REFERENCES quant_research_experiments (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by)
    REFERENCES users (tenant_id, id) ON DELETE SET NULL (created_by)
);
CREATE INDEX IF NOT EXISTS quant_research_runs_tenant_experiment_time_idx
  ON quant_research_experiment_runs (tenant_id, experiment_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS quant_research_runs_tenant_status_time_idx
  ON quant_research_experiment_runs (tenant_id, status, recorded_at DESC);

-- Reassert creator-anonymization FK actions for databases where these tables
-- may already exist from an earlier version of this migration.
ALTER TABLE quant_research_experiments
  DROP CONSTRAINT IF EXISTS quant_research_experiments_tenant_id_created_by_fkey;
ALTER TABLE quant_research_experiments
  ADD CONSTRAINT quant_research_experiments_tenant_id_created_by_fkey
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
  ON DELETE SET NULL (created_by);

ALTER TABLE quant_research_experiment_runs
  DROP CONSTRAINT IF EXISTS quant_research_experiment_runs_tenant_id_created_by_fkey;
ALTER TABLE quant_research_experiment_runs
  ADD CONSTRAINT quant_research_experiment_runs_tenant_id_created_by_fkey
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
  ON DELETE SET NULL (created_by);

DROP TRIGGER IF EXISTS quant_research_experiments_append_only ON quant_research_experiments;
CREATE TRIGGER quant_research_experiments_append_only
  BEFORE UPDATE OR DELETE ON quant_research_experiments
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();

DROP TRIGGER IF EXISTS quant_research_experiment_runs_append_only ON quant_research_experiment_runs;
CREATE TRIGGER quant_research_experiment_runs_append_only
  BEFORE UPDATE OR DELETE ON quant_research_experiment_runs
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();

ALTER TABLE quant_research_experiment_runs
  ADD COLUMN IF NOT EXISTS hash_version SMALLINT NOT NULL DEFAULT 1;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'quant_research_experiment_runs_hash_version_ck'
      AND conrelid = 'quant_research_experiment_runs'::regclass
  ) THEN
    ALTER TABLE quant_research_experiment_runs
      ADD CONSTRAINT quant_research_experiment_runs_hash_version_ck
      CHECK (hash_version IN (1, 2));
  END IF;
END $$;
