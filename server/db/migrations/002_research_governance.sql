-- Reproducibility, data lineage and model governance additions.
BEGIN;
ALTER TABLE research_runs ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE research_runs ADD COLUMN IF NOT EXISTS metrics JSONB;
ALTER TABLE research_runs ADD COLUMN IF NOT EXISTS warnings JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS research_runs_strategy_created_idx ON research_runs(strategy_version, created_at DESC);
CREATE INDEX IF NOT EXISTS research_runs_status_created_idx ON research_runs(status, created_at DESC);
CREATE TABLE IF NOT EXISTS research_artifact_hashes (
  run_id UUID NOT NULL REFERENCES research_runs(run_id) ON DELETE CASCADE,
  artifact_type TEXT NOT NULL,
  artifact_key TEXT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(run_id, artifact_type, artifact_key)
);
CREATE TABLE IF NOT EXISTS model_validation_events (
  validation_id UUID PRIMARY KEY,
  model_name TEXT NOT NULL,
  model_version TEXT NOT NULL,
  dataset_manifest JSONB NOT NULL,
  validation_method TEXT NOT NULL,
  metrics JSONB NOT NULL,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMIT;
