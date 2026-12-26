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
