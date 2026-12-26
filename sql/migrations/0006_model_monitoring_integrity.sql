-- Enforce the model lineage that the API validates. A monitoring observation
-- cannot exist for a model version that is not registered in the same tenant.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'model_monitoring_registered_version_fk'
      AND conrelid = 'model_monitoring_observations'::regclass
  ) THEN
    ALTER TABLE model_monitoring_observations
      ADD CONSTRAINT model_monitoring_registered_version_fk
      FOREIGN KEY (tenant_id, model_id, model_version)
      REFERENCES model_registry_versions (tenant_id, model_id, model_version)
      ON DELETE CASCADE;
  END IF;
END $$;

-- A recorded monitoring window must have ended by the time it was recorded.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'model_monitoring_window_not_future_ck'
      AND conrelid = 'model_monitoring_observations'::regclass
  ) THEN
    ALTER TABLE model_monitoring_observations
      ADD CONSTRAINT model_monitoring_window_not_future_ck
      CHECK (evaluation_window_end <= recorded_at);
  END IF;
END $$;

-- A snapshot with no measured performance or drift metric is not useful
-- monitoring evidence. Sample count and metadata alone do not satisfy this.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'model_monitoring_has_metric_ck'
      AND conrelid = 'model_monitoring_observations'::regclass
  ) THEN
    ALTER TABLE model_monitoring_observations
      ADD CONSTRAINT model_monitoring_has_metric_ck
      CHECK (
        auc IS NOT NULL OR brier IS NOT NULL OR
        calibration_error IS NOT NULL OR feature_drift_score IS NOT NULL
      );
  END IF;
END $$;

-- Protect against accidentally recording the same source/window twice.
CREATE UNIQUE INDEX IF NOT EXISTS model_monitoring_source_window_uq
  ON model_monitoring_observations
    (tenant_id, model_id, model_version, evaluation_window_start,
     evaluation_window_end, source_fingerprint);
