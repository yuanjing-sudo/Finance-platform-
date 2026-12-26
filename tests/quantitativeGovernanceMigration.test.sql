\set ON_ERROR_STOP on

-- The SQL migration runner has already applied 0001–0010 transactionally.
DO $$ BEGIN
  IF (SELECT COUNT(*) FROM app_sql_migrations) <> 10 THEN
    RAISE EXCEPTION 'Expected all ten numbered SQL migrations to be recorded.';
  END IF;
END $$;

INSERT INTO tenants(id,slug,name) VALUES ('quant-governance-test','quant-governance-test','Quant Governance Test');

-- A valid model manifest and monitoring snapshot must persist.
INSERT INTO model_registry_versions (
 tenant_id,model_id,model_version,feature_schema,target_definition,
 training_start,training_end,created_at,data_fingerprint,code_revision,
 metrics,validation_folds,manifest_json
) VALUES (
 'quant-governance-test','alpha','1.0.0','features-v1','forward-20d-return',
 '2024-01-01T00:00:00Z','2024-06-30T00:00:00Z','2024-10-01T00:00:00Z',
 'sha256:'||repeat('a',64),'abcdef1234567',
 '{"auc":0.61,"brier":0.19}'::jsonb,3,
 '{"foldMetrics":[{"evaluationWindowStart":"2024-07-01T00:00:00Z","evaluationWindowEnd":"2024-07-31T00:00:00Z","sampleCount":100,"auc":0.58,"brier":0.20},{"evaluationWindowStart":"2024-08-01T00:00:00Z","evaluationWindowEnd":"2024-08-31T00:00:00Z","sampleCount":100,"auc":0.61,"brier":0.19},{"evaluationWindowStart":"2024-09-01T00:00:00Z","evaluationWindowEnd":"2024-09-30T00:00:00Z","sampleCount":100,"auc":0.64,"brier":0.18}]}'::jsonb
);

INSERT INTO model_monitoring_observations (
 tenant_id,model_id,model_version,evaluation_window_start,evaluation_window_end,
 sample_count,auc,label_definition,source_fingerprint
) VALUES (
 'quant-governance-test','alpha','1.0.0','2024-10-02T00:00:00Z','2024-11-01T00:00:00Z',
 250,0.59,'forward-20d-return','sha256:'||repeat('b',64)
);

DO $$
BEGIN
  -- Fewer than three validation folds must fail.
  BEGIN
    INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json)
    VALUES ('quant-governance-test','bad-folds','1','v1','t1','2024-01-01','2024-06-30','2024-10-01','sha256:'||repeat('c',64),'abcdef1','{"auc":0.6}',2,'{"foldMetrics":[{"auc":0.6},{"auc":0.6}]}');
    RAISE EXCEPTION 'Expected min-three-fold constraint to reject model registration.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- Fingerprints and Git revisions must be verifiable formats.
  BEGIN
    INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json)
    VALUES ('quant-governance-test','bad-hash','1','v1','t1','2024-01-01','2024-06-30','2024-10-01','not-a-sha256','abcdef1','{"auc":0.6}',3,'{"foldMetrics":[{"evaluationWindowStart":"2024-07-01T00:00:00Z","evaluationWindowEnd":"2024-07-31T00:00:00Z","sampleCount":100,"auc":0.58,"brier":0.20},{"evaluationWindowStart":"2024-08-01T00:00:00Z","evaluationWindowEnd":"2024-08-31T00:00:00Z","sampleCount":100,"auc":0.61,"brier":0.19},{"evaluationWindowStart":"2024-09-01T00:00:00Z","evaluationWindowEnd":"2024-09-30T00:00:00Z","sampleCount":100,"auc":0.64,"brier":0.18}]}');
    RAISE EXCEPTION 'Expected SHA-256 constraint to reject model registration.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json)
    VALUES ('quant-governance-test','bad-revision','1','v1','t1','2024-01-01','2024-06-30','2024-10-01','sha256:'||repeat('d',64),'not-a-commit','{"auc":0.6}',3,'{"foldMetrics":[{"evaluationWindowStart":"2024-07-01T00:00:00Z","evaluationWindowEnd":"2024-07-31T00:00:00Z","sampleCount":100,"auc":0.58,"brier":0.20},{"evaluationWindowStart":"2024-08-01T00:00:00Z","evaluationWindowEnd":"2024-08-31T00:00:00Z","sampleCount":100,"auc":0.61,"brier":0.19},{"evaluationWindowStart":"2024-09-01T00:00:00Z","evaluationWindowEnd":"2024-09-30T00:00:00Z","sampleCount":100,"auc":0.64,"brier":0.18}]}');
    RAISE EXCEPTION 'Expected Git revision constraint to reject model registration.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json)
    VALUES ('quant-governance-test','future-created','1','v1','t1','2024-01-01','2024-06-30','2099-10-01','sha256:'||repeat('9',64),'abcdef1','{"auc":0.6}',3,'{"foldMetrics":[{"evaluationWindowStart":"2024-07-01T00:00:00Z","evaluationWindowEnd":"2024-07-31T00:00:00Z","sampleCount":100,"auc":0.58,"brier":0.20},{"evaluationWindowStart":"2024-08-01T00:00:00Z","evaluationWindowEnd":"2024-08-31T00:00:00Z","sampleCount":100,"auc":0.61,"brier":0.19},{"evaluationWindowStart":"2024-09-01T00:00:00Z","evaluationWindowEnd":"2024-09-30T00:00:00Z","sampleCount":100,"auc":0.64,"brier":0.18}]}');
    RAISE EXCEPTION 'Expected non-future creation constraint to reject model registration.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- Aggregate metric and persisted fold evidence are both mandatory.
  BEGIN
    INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json)
    VALUES ('quant-governance-test','bad-metrics','1','v1','t1','2024-01-01','2024-06-30','2024-10-01','sha256:'||repeat('e',64),'abcdef1','{}',3,'{"foldMetrics":[{"evaluationWindowStart":"2024-07-01T00:00:00Z","evaluationWindowEnd":"2024-07-31T00:00:00Z","sampleCount":100,"auc":0.58,"brier":0.20},{"evaluationWindowStart":"2024-08-01T00:00:00Z","evaluationWindowEnd":"2024-08-31T00:00:00Z","sampleCount":100,"auc":0.61,"brier":0.19},{"evaluationWindowStart":"2024-09-01T00:00:00Z","evaluationWindowEnd":"2024-09-30T00:00:00Z","sampleCount":100,"auc":0.64,"brier":0.18}]}');
    RAISE EXCEPTION 'Expected metric-presence constraint to reject model registration.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json)
    VALUES ('quant-governance-test','bad-fold-json','1','v1','t1','2024-01-01','2024-06-30','2024-10-01','sha256:'||repeat('f',64),'abcdef1','{"auc":0.6}',3,'{"foldMetrics":[{"auc":0.6}]}');
    RAISE EXCEPTION 'Expected fold-evidence constraint to reject mismatched fold data.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json)
    VALUES ('quant-governance-test','bad-overlap','1','v1','t1','2024-01-01','2024-06-30','2024-10-01','sha256:'||repeat('7',64),'abcdef1','{"auc":0.6}',3,
    '{"foldMetrics":[{"evaluationWindowStart":"2024-07-01T00:00:00Z","evaluationWindowEnd":"2024-07-31T00:00:00Z","sampleCount":100,"auc":0.6},{"evaluationWindowStart":"2024-07-15T00:00:00Z","evaluationWindowEnd":"2024-08-31T00:00:00Z","sampleCount":100,"auc":0.6},{"evaluationWindowStart":"2024-09-01T00:00:00Z","evaluationWindowEnd":"2024-09-30T00:00:00Z","sampleCount":100,"auc":0.6}]}');
    RAISE EXCEPTION 'Expected overlapping validation windows to be rejected.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json)
    VALUES ('quant-governance-test','bad-fold-sample','1','v1','t1','2024-01-01','2024-06-30','2024-10-01','sha256:'||repeat('8',64),'abcdef1','{"auc":0.6}',3,
    '{"foldMetrics":[{"evaluationWindowStart":"2024-07-01T00:00:00Z","evaluationWindowEnd":"2024-07-31T00:00:00Z","sampleCount":0,"auc":0.6},{"evaluationWindowStart":"2024-08-01T00:00:00Z","evaluationWindowEnd":"2024-08-31T00:00:00Z","sampleCount":100,"auc":0.6},{"evaluationWindowStart":"2024-09-01T00:00:00Z","evaluationWindowEnd":"2024-09-30T00:00:00Z","sampleCount":100,"auc":0.6}]}');
    RAISE EXCEPTION 'Expected non-positive fold sample counts to be rejected.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json)
    VALUES ('quant-governance-test','bad-fold-metric-type','1','v1','t1','2024-01-01','2024-06-30','2024-10-01','sha256:'||repeat('6',64),'abcdef1','{"auc":0.6}',3,
    '{"foldMetrics":[{"evaluationWindowStart":"2024-07-01T00:00:00Z","evaluationWindowEnd":"2024-07-31T00:00:00Z","sampleCount":100,"auc":"0.6"},{"evaluationWindowStart":"2024-08-01T00:00:00Z","evaluationWindowEnd":"2024-08-31T00:00:00Z","sampleCount":100,"auc":0.6},{"evaluationWindowStart":"2024-09-01T00:00:00Z","evaluationWindowEnd":"2024-09-30T00:00:00Z","sampleCount":100,"auc":0.6}]}');
    RAISE EXCEPTION 'Expected string-valued fold metrics to be rejected.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- Monitoring source fingerprints, metric presence, registered-version FK,
  -- future windows and duplicate source/window records must all fail closed.
  BEGIN
    INSERT INTO model_monitoring_observations (tenant_id,model_id,model_version,evaluation_window_start,evaluation_window_end,sample_count,auc,label_definition,source_fingerprint)
    VALUES ('quant-governance-test','alpha','1.0.0','2024-11-02','2024-12-01',100,0.6,'forward-20d-return','not-a-sha256');
    RAISE EXCEPTION 'Expected source-fingerprint constraint to reject monitoring snapshot.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_monitoring_observations (tenant_id,model_id,model_version,evaluation_window_start,evaluation_window_end,sample_count,label_definition,source_fingerprint)
    VALUES ('quant-governance-test','alpha','1.0.0','2024-08-02','2024-09-01',100,'forward-20d-return','sha256:'||repeat('1',64));
    RAISE EXCEPTION 'Expected metric-presence constraint to reject monitoring snapshot.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_monitoring_observations (tenant_id,model_id,model_version,evaluation_window_start,evaluation_window_end,sample_count,auc,label_definition,source_fingerprint)
    VALUES ('quant-governance-test','missing','9','2024-08-02','2024-09-01',100,0.6,'forward-20d-return','sha256:'||repeat('2',64));
    RAISE EXCEPTION 'Expected registered-version FK to reject monitoring snapshot.';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_monitoring_observations (tenant_id,model_id,model_version,evaluation_window_start,evaluation_window_end,sample_count,auc,label_definition,source_fingerprint)
    VALUES ('quant-governance-test','alpha','1.0.0','2024-08-02','2099-09-01',100,0.6,'forward-20d-return','sha256:'||repeat('3',64));
    RAISE EXCEPTION 'Expected future-window constraint to reject monitoring snapshot.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO model_monitoring_observations (tenant_id,model_id,model_version,evaluation_window_start,evaluation_window_end,sample_count,auc,label_definition,source_fingerprint)
    VALUES ('quant-governance-test','alpha','1.0.0','2024-10-02','2024-11-01',250,0.59,'forward-20d-return','sha256:'||repeat('b',64));
    RAISE EXCEPTION 'Expected duplicate monitoring source/window to be rejected.';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;


-- Alpha Arena ledger: tenant-scoped forecast identity, append-only outcomes and horizon gates.
INSERT INTO model_arena_forecasts
 (tenant_id,model_id,model_version,target_definition,benchmark_id,base_currency,source_fingerprint,code_revision,instrument,horizon_days,forecast_at,expected_excess_return_pct,probability_positive)
VALUES ('quant-governance-test','xgboost','1.0.0','EXCESS_RETURN_V1','SPY','USD','sha256:'||repeat('a',64),'abcdef1234567','AAA',1,NOW()-INTERVAL '1 day',1.5,0.72);
INSERT INTO model_arena_realizations (tenant_id,forecast_id,actual_excess_return_pct,realized_at)
SELECT 'quant-governance-test',id,1.2,NOW() FROM model_arena_forecasts
WHERE tenant_id='quant-governance-test' AND model_id='xgboost' AND instrument='AAA';

DO $$
DECLARE forecast_key TEXT;
BEGIN
 SELECT id INTO forecast_key FROM model_arena_forecasts WHERE tenant_id='quant-governance-test' AND model_id='xgboost' AND instrument='AAA';
 BEGIN
  INSERT INTO model_arena_forecasts (tenant_id,model_id,model_version,target_definition,benchmark_id,base_currency,source_fingerprint,code_revision,instrument,horizon_days,forecast_at,expected_excess_return_pct,probability_positive)
  VALUES ('quant-governance-test','not-a-model','1.0.0','EXCESS_RETURN_V1','SPY','USD','sha256:'||repeat('a',64),'abcdef1234567','AAA',1,NOW()-INTERVAL '3 days',1.5,0.72);
  RAISE EXCEPTION 'Expected unknown model id to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE model_arena_forecasts SET expected_excess_return_pct=9 WHERE id=forecast_key;
  RAISE EXCEPTION 'Expected immutable arena forecast update to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE model_arena_realizations SET actual_excess_return_pct=9 WHERE tenant_id='quant-governance-test' AND forecast_id=forecast_key;
  RAISE EXCEPTION 'Expected immutable arena realization update to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM model_arena_realizations WHERE tenant_id='quant-governance-test' AND forecast_id=forecast_key;
  RAISE EXCEPTION 'Expected immutable arena realization deletion to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO model_arena_forecasts (tenant_id,model_id,model_version,target_definition,benchmark_id,base_currency,source_fingerprint,code_revision,instrument,horizon_days,forecast_at,expected_excess_return_pct,probability_positive)
  VALUES ('quant-governance-test','xgboost','1.0.0','EXCESS_RETURN_V1','SPY','USD','sha256:'||repeat('a',64),'abcdef1234567','FUTURE',1,NOW()+INTERVAL '1 day',1.5,0.72);
  RAISE EXCEPTION 'Expected future forecast timestamp to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO model_arena_forecasts (tenant_id,model_id,model_version,target_definition,benchmark_id,base_currency,source_fingerprint,code_revision,instrument,horizon_days,forecast_at,expected_excess_return_pct,probability_positive)
  VALUES ('quant-governance-test','xgboost','1.0.0','EXCESS_RETURN_V1','SPY','USD','sha256:'||repeat('a',64),'abcdef1234567','LATE',1,NOW()-INTERVAL '2 days',1.5,0.72);
  RAISE EXCEPTION 'Expected retrospective forecast submission to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;

 BEGIN
  INSERT INTO model_arena_realizations (tenant_id,forecast_id,actual_excess_return_pct,realized_at)
  VALUES ('quant-governance-test',forecast_key,1.2,NOW()-INTERVAL '3 days');
  RAISE EXCEPTION 'Expected premature realization to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;


INSERT INTO model_arena_forecast_diagnostics
 (tenant_id,forecast_id,model_id,model_version,algorithm,predictive_std_pct,interval_lower_pct,interval_upper_pct,training_rows,feature_count,selected_features,regularization,warnings)
SELECT tenant_id,id,'xgboost','1.0.0','Governance test model',1.25,-2.0,2.0,120,2,'["momentum_20d","volatility_20d"]'::jsonb,'{"l2":1.0}'::jsonb,'[]'::jsonb
FROM model_arena_forecasts WHERE tenant_id='quant-governance-test' AND instrument='AAA';

DO $fn$
DECLARE diagnostic_forecast_key TEXT;
BEGIN
 SELECT forecast_id INTO diagnostic_forecast_key FROM model_arena_forecast_diagnostics WHERE tenant_id='quant-governance-test';
 BEGIN
  UPDATE model_arena_forecast_diagnostics SET predictive_std_pct=2 WHERE tenant_id='quant-governance-test' AND forecast_id=diagnostic_forecast_key;
  RAISE EXCEPTION 'Expected immutable model diagnostic update to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM model_arena_forecast_diagnostics WHERE tenant_id='quant-governance-test' AND forecast_id=diagnostic_forecast_key;
  RAISE EXCEPTION 'Expected immutable model diagnostic deletion to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $fn$;

-- Automation runs are mutable operational state; weight snapshots are immutable evidence.
INSERT INTO model_arena_pipeline_runs
 (status,trigger,completed_at,horizon_days,benchmark_id,base_currency,code_revision,universe_requested,universe_loaded,training_rows,forecast_attempts,forecasts_inserted)
VALUES ('SUCCEEDED','migration-test',NOW(),20,'SPY','USD','abcdef1234567',20,18,500,250,250);

INSERT INTO model_arena_weight_snapshots
 (tenant_id,horizon_days,target_definition,benchmark_id,base_currency,as_of,code_revision,source_fingerprint,allocation,total_matured_observations,status)
VALUES ('quant-governance-test',20,'EXCESS_RETURN_20_CALENDAR_DAY_V1','SPY','USD',NOW()-INTERVAL '1 minute','abcdef1234567','sha256:'||repeat('c',64),'{"status":"COLD_START","weights":[]}'::jsonb,0,'COLD_START');

DO $fn$
DECLARE snapshot_key TEXT;
BEGIN
 SELECT id INTO snapshot_key FROM model_arena_weight_snapshots WHERE tenant_id='quant-governance-test';
 BEGIN
  UPDATE model_arena_weight_snapshots SET total_matured_observations=1 WHERE id=snapshot_key;
  RAISE EXCEPTION 'Expected immutable weight snapshot update to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM model_arena_weight_snapshots WHERE id=snapshot_key;
  RAISE EXCEPTION 'Expected immutable weight snapshot deletion to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $fn$;

SELECT '✓ Governance and Alpha Arena migrations/database constraints passed.' AS result;