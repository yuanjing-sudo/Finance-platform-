-- Tenant-scoped append-only model registry. Registration is not promotion.
CREATE TABLE IF NOT EXISTS model_registry_versions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  feature_schema TEXT NOT NULL,
  target_definition TEXT NOT NULL,
  training_start TIMESTAMPTZ NOT NULL,
  training_end TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  data_fingerprint TEXT NOT NULL,
  code_revision TEXT NOT NULL,
  metrics JSONB NOT NULL CHECK (jsonb_typeof(metrics) = 'object'),
  validation_folds INTEGER NOT NULL CHECK (validation_folds >= 2),
  manifest_json JSONB NOT NULL CHECK (jsonb_typeof(manifest_json) = 'object'),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (training_start < training_end),
  CHECK (created_at >= training_end)
);
CREATE UNIQUE INDEX IF NOT EXISTS model_registry_tenant_version_uq
  ON model_registry_versions (tenant_id, model_id, model_version);
CREATE INDEX IF NOT EXISTS model_registry_tenant_created_idx
  ON model_registry_versions (tenant_id, registered_at DESC);

-- Append-only out-of-sample monitoring snapshots, isolated by tenant.
CREATE TABLE IF NOT EXISTS model_monitoring_observations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  evaluation_window_start TIMESTAMPTZ NOT NULL,
  evaluation_window_end TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sample_count INTEGER NOT NULL CHECK (sample_count >= 1),
  auc DOUBLE PRECISION CHECK (auc IS NULL OR (auc >= 0 AND auc <= 1)),
  brier DOUBLE PRECISION CHECK (brier IS NULL OR (brier >= 0 AND brier <= 1)),
  calibration_error DOUBLE PRECISION CHECK (calibration_error IS NULL OR (calibration_error >= 0 AND calibration_error <= 1)),
  feature_drift_score DOUBLE PRECISION CHECK (feature_drift_score IS NULL OR feature_drift_score >= 0),
  label_definition TEXT NOT NULL,
  source_fingerprint TEXT NOT NULL,
  CHECK (evaluation_window_start < evaluation_window_end)
);
CREATE INDEX IF NOT EXISTS model_monitor_tenant_model_time_idx
 ON model_monitoring_observations (tenant_id, model_id, model_version, evaluation_window_end DESC);
