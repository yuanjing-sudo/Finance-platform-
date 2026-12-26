-- Tighten persisted evidence quality without making historical migrations
-- destructive: NOT VALID checks protect all new writes immediately while allowing
-- an operator to inspect/remediate any pre-existing legacy rows before VALIDATE.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='model_registry_min_three_folds_ck' AND conrelid='model_registry_versions'::regclass) THEN
    ALTER TABLE model_registry_versions
      ADD CONSTRAINT model_registry_min_three_folds_ck
      CHECK (validation_folds >= 3) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='model_registry_sha256_fingerprint_ck' AND conrelid='model_registry_versions'::regclass) THEN
    ALTER TABLE model_registry_versions
      ADD CONSTRAINT model_registry_sha256_fingerprint_ck
      CHECK (data_fingerprint ~* '^sha256:[0-9a-f]{64}$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='model_registry_git_revision_ck' AND conrelid='model_registry_versions'::regclass) THEN
    ALTER TABLE model_registry_versions
      ADD CONSTRAINT model_registry_git_revision_ck
      CHECK (code_revision ~* '^[0-9a-f]{7,64}$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='model_registry_fold_evidence_ck' AND conrelid='model_registry_versions'::regclass) THEN
    ALTER TABLE model_registry_versions
      ADD CONSTRAINT model_registry_fold_evidence_ck
      CHECK (
        CASE WHEN jsonb_typeof(manifest_json->'foldMetrics') = 'array'
          THEN jsonb_array_length(manifest_json->'foldMetrics') = validation_folds
            AND jsonb_array_length(manifest_json->'foldMetrics') >= 3
          ELSE FALSE
        END
      ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='model_registry_created_not_future_ck' AND conrelid='model_registry_versions'::regclass) THEN
    ALTER TABLE model_registry_versions
      ADD CONSTRAINT model_registry_created_not_future_ck
      CHECK (created_at <= registered_at) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='model_registry_has_metric_ck' AND conrelid='model_registry_versions'::regclass) THEN
    ALTER TABLE model_registry_versions
      ADD CONSTRAINT model_registry_has_metric_ck
      CHECK (metrics ? 'auc' OR metrics ? 'brier' OR metrics ? 'calibrationError') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='model_monitoring_sha256_source_ck' AND conrelid='model_monitoring_observations'::regclass) THEN
    ALTER TABLE model_monitoring_observations
      ADD CONSTRAINT model_monitoring_sha256_source_ck
      CHECK (source_fingerprint ~* '^sha256:[0-9a-f]{64}$') NOT VALID;
  END IF;
END $$;

-- Existing rows are deliberately not auto-rewritten. After reviewing any legacy
-- violations, operators can validate these constraints in a controlled migration.
