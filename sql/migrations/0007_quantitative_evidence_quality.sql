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

-- Validate the dated fold records themselves. CHECK constraints cannot safely
-- inspect every JSONB array element, so this trigger enforces chronology,
-- non-overlap, positive sample counts and per-fold metric ranges at persistence.
CREATE OR REPLACE FUNCTION enforce_model_registry_fold_evidence()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  fold_record JSONB;
  fold_start TIMESTAMPTZ;
  fold_end TIMESTAMPTZ;
  fold_sample_count INTEGER;
  prior_fold_end TIMESTAMPTZ;
BEGIN
  IF jsonb_typeof(NEW.manifest_json->'foldMetrics') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Model manifest foldMetrics must be a JSON array.'
      USING ERRCODE = '23514';
  END IF;
  IF jsonb_array_length(NEW.manifest_json->'foldMetrics') <> NEW.validation_folds
     OR NEW.validation_folds < 3 THEN
    RAISE EXCEPTION 'Model manifest must contain 3+ fold records matching validation_folds.'
      USING ERRCODE = '23514';
  END IF;

  prior_fold_end := NEW.training_end;
  FOR fold_record IN SELECT value FROM jsonb_array_elements(NEW.manifest_json->'foldMetrics')
  LOOP
    BEGIN
      fold_start := (fold_record->>'evaluationWindowStart')::timestamptz;
      fold_end := (fold_record->>'evaluationWindowEnd')::timestamptz;
      fold_sample_count := (fold_record->>'sampleCount')::integer;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Fold evidence contains invalid timestamps or sampleCount.'
        USING ERRCODE = '23514';
    END;

    IF fold_start IS NULL OR fold_end IS NULL OR fold_sample_count IS NULL
       OR fold_sample_count < 1 OR fold_start < NEW.training_end
       OR fold_start < prior_fold_end OR fold_end <= fold_start
       OR fold_end > NEW.created_at
       OR NOT (fold_record ? 'auc' OR fold_record ? 'brier' OR fold_record ? 'calibrationError') THEN
      RAISE EXCEPTION 'Fold evidence must be dated, non-overlapping, out-of-sample and contain metrics.'
        USING ERRCODE = '23514';
    END IF;

    IF fold_record ? 'auc' THEN
      IF jsonb_typeof(fold_record->'auc') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Fold AUC must be numeric.' USING ERRCODE = '23514';
      END IF;
      IF (fold_record->>'auc')::double precision NOT BETWEEN 0 AND 1 THEN
        RAISE EXCEPTION 'Fold AUC must be within [0,1].' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF fold_record ? 'brier' THEN
      IF jsonb_typeof(fold_record->'brier') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Fold Brier score must be numeric.' USING ERRCODE = '23514';
      END IF;
      IF (fold_record->>'brier')::double precision NOT BETWEEN 0 AND 1 THEN
        RAISE EXCEPTION 'Fold Brier score must be within [0,1].' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF fold_record ? 'calibrationError' THEN
      IF jsonb_typeof(fold_record->'calibrationError') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Fold calibration error must be numeric.' USING ERRCODE = '23514';
      END IF;
      IF (fold_record->>'calibrationError')::double precision NOT BETWEEN 0 AND 1 THEN
        RAISE EXCEPTION 'Fold calibration error must be within [0,1].' USING ERRCODE = '23514';
      END IF;
    END IF;

    prior_fold_end := fold_end;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS model_registry_fold_evidence_trg ON model_registry_versions;
CREATE TRIGGER model_registry_fold_evidence_trg
BEFORE INSERT OR UPDATE OF training_end, created_at, validation_folds, manifest_json
ON model_registry_versions
FOR EACH ROW
EXECUTE FUNCTION enforce_model_registry_fold_evidence();
