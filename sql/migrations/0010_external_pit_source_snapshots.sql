-- Append-only point-in-time snapshots from licensed external estimate/calendar providers.
-- available_at is the first time this application observed the payload; historical
-- provider values are never backdated into periods before our observation.
CREATE TABLE IF NOT EXISTS pit_external_source_snapshots (
  id TEXT PRIMARY KEY,
  permanent_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  vendor TEXT NOT NULL,
  dataset_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  available_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  payload JSONB NOT NULL,
  CONSTRAINT pit_external_source_snapshot_unique
    UNIQUE (vendor, dataset_id, permanent_id, source_record_id),
  CONSTRAINT pit_external_source_snapshot_time_order
    CHECK (available_at <= observed_at AND observed_at <= ingested_at)
);

CREATE INDEX IF NOT EXISTS pit_external_source_lookup_idx
  ON pit_external_source_snapshots (permanent_id, vendor, dataset_id, observed_at DESC);

CREATE INDEX IF NOT EXISTS pit_external_source_ticker_idx
  ON pit_external_source_snapshots (ticker, vendor, dataset_id, observed_at DESC);
