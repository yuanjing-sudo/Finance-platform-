-- Immutable point-in-time model feature store and labelled outcomes.
-- Snapshots are created by the application at observation time; historical backfills
-- must not fabricate past ingestion timestamps. A label is usable only after it is known.

CREATE TABLE IF NOT EXISTS pit_model_feature_snapshots (
  id TEXT PRIMARY KEY,
  permanent_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  feature_available_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  feature_schema_version TEXT NOT NULL,
  feature_payload JSONB NOT NULL CHECK (jsonb_typeof(feature_payload) = 'object'),
  source_vendor TEXT NOT NULL,
  source_dataset_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  CHECK (feature_available_at <= observed_at),
  CHECK (ingested_at >= observed_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS pit_model_feature_snapshot_source_uq
  ON pit_model_feature_snapshots (permanent_id, observed_at, feature_schema_version, source_vendor, source_record_id);
CREATE INDEX IF NOT EXISTS pit_model_feature_snapshot_asof_idx
  ON pit_model_feature_snapshots (observed_at, feature_schema_version, permanent_id);
CREATE INDEX IF NOT EXISTS pit_model_feature_snapshot_ticker_idx
  ON pit_model_feature_snapshots (ticker, observed_at DESC);

CREATE TABLE IF NOT EXISTS pit_model_labels (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES pit_model_feature_snapshots(id) ON DELETE RESTRICT,
  target SMALLINT NOT NULL CHECK (target IN (0,1)),
  label_available_at TIMESTAMPTZ NOT NULL,
  target_definition_version TEXT NOT NULL,
  source_vendor TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (label_available_at > (SELECT observed_at FROM pit_model_feature_snapshots WHERE id = snapshot_id))
);
CREATE UNIQUE INDEX IF NOT EXISTS pit_model_label_version_uq
  ON pit_model_labels (snapshot_id, target_definition_version, source_vendor, source_record_id);
CREATE INDEX IF NOT EXISTS pit_model_label_availability_idx
  ON pit_model_labels (target_definition_version, label_available_at, snapshot_id);

-- Append-only model run ledger. It stores evaluation metadata, never order instructions.
CREATE TABLE IF NOT EXISTS model_validation_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  model_family TEXT NOT NULL,
  model_version TEXT NOT NULL,
  feature_schema_version TEXT NOT NULL,
  target_definition_version TEXT NOT NULL,
  evaluation_cutoff TIMESTAMPTZ NOT NULL,
  training_fingerprint TEXT NOT NULL,
  result_payload JSONB NOT NULL CHECK (jsonb_typeof(result_payload) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS model_validation_runs_tenant_created_idx
  ON model_validation_runs (tenant_id, created_at DESC);
