-- Preserve provider-side historical ingest time separately from our archive ingest time.
-- This allows licensed point-in-time backfills without pretending our platform
-- received historical data at the original observation date.
ALTER TABLE pit_model_feature_snapshots
  ADD COLUMN IF NOT EXISTS source_ingested_at TIMESTAMPTZ;

UPDATE pit_model_feature_snapshots
   SET source_ingested_at = ingested_at
 WHERE source_ingested_at IS NULL;

ALTER TABLE pit_model_feature_snapshots
  ALTER COLUMN source_ingested_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS pit_feature_source_ingest_idx
  ON pit_model_feature_snapshots (source_ingested_at, observed_at);
