-- Immutable experiment archive for reproducible quantitative research.
-- Full input and output JSON are retained alongside fingerprints and lineage.

CREATE TABLE IF NOT EXISTS quantitative_research_experiments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  experiment_type TEXT NOT NULL CHECK (length(experiment_type) BETWEEN 1 AND 120),
  engine_version TEXT NOT NULL CHECK (length(engine_version) BETWEEN 1 AND 80),
  input_sha256 TEXT NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
  candidate_family_sha256 TEXT CHECK (candidate_family_sha256 IS NULL OR candidate_family_sha256 ~ '^[0-9a-f]{64}$'),
  source_dataset_ids JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_dataset_ids) = 'array'),
  input_json JSONB NOT NULL CHECK (jsonb_typeof(input_json) = 'object'),
  result_json JSONB NOT NULL CHECK (jsonb_typeof(result_json) = 'object'),
  compute_budget_json JSONB CHECK (compute_budget_json IS NULL OR jsonb_typeof(compute_budget_json) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS quantitative_research_experiments_tenant_time_idx
  ON quantitative_research_experiments (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS quantitative_research_experiments_fingerprint_idx
  ON quantitative_research_experiments (tenant_id, input_sha256);

DROP TRIGGER IF EXISTS quantitative_research_experiments_append_only ON quantitative_research_experiments;
CREATE TRIGGER quantitative_research_experiments_append_only
  BEFORE UPDATE OR DELETE ON quantitative_research_experiments
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();
