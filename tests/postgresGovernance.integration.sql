-- PostgreSQL integration checks for migration 0006 governance invariants.
INSERT INTO tenants (id,slug,name) VALUES ('qa-tenant-a','qa-tenant-a','QA tenant A'),('qa-tenant-b','qa-tenant-b','QA tenant B') ON CONFLICT DO NOTHING;
INSERT INTO users (id,tenant_id,email,display_name) VALUES
  ('qa-submitter','qa-tenant-a','qa-submitter@example.invalid','QA Submitter'),('qa-reviewer','qa-tenant-a','qa-reviewer@example.invalid','QA Reviewer'),('qa-other-tenant','qa-tenant-b','qa-other@example.invalid','Other Tenant')
ON CONFLICT DO NOTHING;

INSERT INTO model_registry_versions (
  tenant_id,registered_by,model_id,model_version,feature_schema,target_definition,
  training_start,training_end,created_at,data_fingerprint,code_revision,metrics,
  validation_folds,manifest_json
) VALUES (
  'qa-tenant-a','qa-submitter','qa-model','1.0','features-v1','target-v1',
  NOW()-INTERVAL '3 days',NOW()-INTERVAL '2 days',NOW()-INTERVAL '1 day',
  '0123456789abcdef0123456789abcdef','abcdef1234567','{"auc":0.61}',3,'{"fixture":true}'
) ON CONFLICT (tenant_id,model_id,model_version) DO NOTHING;

INSERT INTO quantitative_data_quality_runs (
  tenant_id,decision_as_of,source_name,observation_count,error_count,warning_count,
  valid_observation_pct,report_json
) VALUES ('qa-tenant-a',NOW(),'integration-fixture',1,2,0,0,'{"passed":false}');

INSERT INTO model_governance_reviews (
  tenant_id,model_id,model_version,review_status,created_by,reviewed_by,
  rationale,evidence_json,reviewed_at
) VALUES (
  'qa-tenant-a','qa-model','1.0','APPROVED_FOR_CANARY','qa-submitter','qa-reviewer',
  'Independent fixture review for schema integration testing.',
  '{"test":true}',NOW()
);

INSERT INTO model_drift_alerts (
  tenant_id,model_id,model_version,metric_name,observed_value,threshold_value,severity,evidence_json
) VALUES ('qa-tenant-a','qa-model','1.0','feature_psi',0.31,0.25,'CRITICAL','{"test":true}')
ON CONFLICT (tenant_id,model_id,model_version,metric_name)
WHERE alert_status IN ('OPEN','ACKNOWLEDGED') DO NOTHING;
INSERT INTO model_drift_alerts (
  tenant_id,model_id,model_version,metric_name,observed_value,threshold_value,severity,evidence_json
) VALUES ('qa-tenant-a','qa-model','1.0','feature_psi',0.42,0.25,'CRITICAL','{"duplicate":true}')
ON CONFLICT (tenant_id,model_id,model_version,metric_name)
WHERE alert_status IN ('OPEN','ACKNOWLEDGED') DO NOTHING;

DO $$
DECLARE blocked BOOLEAN := FALSE;
BEGIN
  BEGIN
    UPDATE quantitative_data_quality_runs SET warning_count=1 WHERE source_name='integration-fixture';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='quantitative audit records are append-only' THEN blocked := TRUE; ELSE RAISE; END IF;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'data quality audit mutation was not blocked'; END IF;
END $$;

DO $$
DECLARE blocked BOOLEAN := FALSE;
BEGIN
  BEGIN
    UPDATE model_governance_reviews SET rationale='mutated' WHERE model_id='qa-model';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='quantitative audit records are append-only' THEN blocked := TRUE; ELSE RAISE; END IF;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'governance review mutation was not blocked'; END IF;
END $$;

DO $$
DECLARE active_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO active_count FROM model_drift_alerts
   WHERE tenant_id='qa-tenant-a' AND model_id='qa-model' AND metric_name='feature_psi'
     AND alert_status IN ('OPEN','ACKNOWLEDGED');
  IF active_count <> 1 THEN RAISE EXCEPTION 'active drift alert deduplication failed'; END IF;
END $$;

UPDATE model_drift_alerts SET alert_status='ACKNOWLEDGED',acknowledged_by='qa-reviewer'
 WHERE tenant_id='qa-tenant-a' AND model_id='qa-model' AND metric_name='feature_psi' AND alert_status='OPEN';
UPDATE model_drift_alerts SET alert_status='RESOLVED',resolved_by='qa-reviewer',resolved_at=NOW()
 WHERE tenant_id='qa-tenant-a' AND model_id='qa-model' AND metric_name='feature_psi' AND alert_status='ACKNOWLEDGED';

DO $$
DECLARE resolved_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO resolved_count FROM model_drift_alerts
   WHERE tenant_id='qa-tenant-a' AND model_id='qa-model' AND metric_name='feature_psi'
     AND alert_status='RESOLVED' AND resolved_at IS NOT NULL AND resolved_by='qa-reviewer';
  IF resolved_count <> 1 THEN RAISE EXCEPTION 'drift alert lifecycle failed'; END IF;
END $$;

SELECT 'PostgreSQL governance integration checks passed.' AS result;

-- Migration 0007: each source observation has one immutable evaluation ledger row.
INSERT INTO model_monitoring_observations (
  tenant_id,model_id,model_version,evaluation_window_start,evaluation_window_end,
  sample_count,auc,brier,calibration_error,feature_drift_score,label_definition,source_fingerprint
) VALUES (
  'qa-tenant-a','qa-model','1.0',NOW()-INTERVAL '2 days',NOW()-INTERVAL '1 day',
  120,0.61,0.19,0.12,0.31,'target-v1','abcdef0123456789abcdef0123456789'
) ON CONFLICT DO NOTHING;
INSERT INTO model_monitoring_evaluations (
  tenant_id,model_id,model_version,observation_id,alerts_created,evidence_json
)
SELECT 'qa-tenant-a','qa-model','1.0',id,2,'{"breachCount":2}'
FROM model_monitoring_observations WHERE tenant_id='qa-tenant-a' AND model_id='qa-model' AND model_version='1.0'
ON CONFLICT (tenant_id,model_id,model_version,observation_id) DO NOTHING;

DO $$
DECLARE blocked BOOLEAN := FALSE;
BEGIN
  BEGIN
    UPDATE model_monitoring_evaluations SET alerts_created=9 WHERE model_id='qa-model';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='quantitative audit records are append-only' THEN blocked := TRUE; ELSE RAISE; END IF;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'monitoring evaluation ledger mutation was not blocked'; END IF;
END $$;


-- Migration 0011: experiment definitions and completed run evidence are immutable and tenant-scoped.
DO $$
DECLARE
  experiment_id_value TEXT;
  run_count INTEGER;
  blocked BOOLEAN := FALSE;
BEGIN
  INSERT INTO research_experiments (tenant_id,name,description,tags_json,created_by)
  VALUES ('qa-tenant-a','Qlib recorder integration fixture','Append-only recorder test.','["integration","research"]','qa-submitter')
  RETURNING id INTO experiment_id_value;

  INSERT INTO research_experiment_runs (
    tenant_id,experiment_id,run_key,run_number,status,started_at,finished_at,
    code_revision,data_manifest_sha256,config_sha256,result_sha256,
    data_fingerprints_json,parameters_json,metrics_json,artifacts_json,
    warnings_json,tags_json,summary,created_by
  ) VALUES (
    'qa-tenant-a',experiment_id_value,'integration-run-0001',1,'COMPLETED',
    NOW()-INTERVAL '2 hours',NOW()-INTERVAL '1 hour',
    'abcdef1',repeat('a',64),repeat('b',64),repeat('c',64),
    jsonb_build_array(jsonb_build_object('datasetId','bars-v1','source','licensed-fixture','sha256',repeat('d',64),'asOf','2026-06-30T00:00:00Z','recordCount',120)),
    '{"lookback":60,"topK":10}'::jsonb,'{"sharpe":0.8,"maxDrawdownPct":12.5}'::jsonb,
    jsonb_build_array(jsonb_build_object('name','metrics.json','mediaType','application/json','bytes',120,'sha256',repeat('e',64))),
    '[]'::jsonb,'["integration"]'::jsonb,'Immutable recorder integration fixture.','qa-submitter'
  );

  INSERT INTO research_experiment_runs (
    tenant_id,experiment_id,run_key,run_number,status,started_at,finished_at,
    code_revision,data_manifest_sha256,config_sha256,result_sha256,
    data_fingerprints_json,parameters_json,metrics_json,created_by
  ) VALUES (
    'qa-tenant-a',experiment_id_value,'integration-run-0001',2,'COMPLETED',
    NOW()-INTERVAL '2 hours',NOW()-INTERVAL '1 hour',
    'abcdef1',repeat('a',64),repeat('b',64),repeat('c',64),
    jsonb_build_array(jsonb_build_object('datasetId','bars-v1','source','licensed-fixture','sha256',repeat('d',64),'asOf','2026-06-30T00:00:00Z')),
    '{"lookback":60,"topK":10}'::jsonb,'{"sharpe":0.8}'::jsonb,'qa-submitter'
  ) ON CONFLICT (tenant_id,experiment_id,run_key) DO NOTHING;

  SELECT COUNT(*) INTO run_count FROM research_experiment_runs
   WHERE tenant_id='qa-tenant-a' AND experiment_id=experiment_id_value
     AND run_key='integration-run-0001';
  IF run_count <> 1 THEN RAISE EXCEPTION 'experiment run idempotency constraint failed'; END IF;

  BEGIN
    UPDATE research_experiments SET description='mutated' WHERE id=experiment_id_value;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='quantitative audit records are append-only' THEN blocked := TRUE; ELSE RAISE; END IF;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'research experiment mutation was not blocked'; END IF;

  blocked := FALSE;
  BEGIN
    UPDATE research_experiment_runs SET summary='mutated' WHERE experiment_id=experiment_id_value;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='quantitative audit records are append-only' THEN blocked := TRUE; ELSE RAISE; END IF;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'research run mutation was not blocked'; END IF;

  blocked := FALSE;
  BEGIN
    INSERT INTO research_experiment_runs (
      tenant_id,experiment_id,run_key,run_number,status,started_at,finished_at,
      code_revision,data_manifest_sha256,config_sha256,result_sha256,
      data_fingerprints_json,parameters_json,metrics_json,created_by
    ) VALUES (
      'qa-tenant-b',experiment_id_value,'cross-tenant-run-0001',1,'COMPLETED',
      NOW()-INTERVAL '2 hours',NOW()-INTERVAL '1 hour',
      'abcdef1',repeat('a',64),repeat('b',64),repeat('c',64),
      jsonb_build_array(jsonb_build_object('datasetId','bars-v1','source','licensed-fixture','sha256',repeat('d',64),'asOf','2026-06-30T00:00:00Z')),
      '{}'::jsonb,'{}'::jsonb,'qa-other-tenant'
    );
  EXCEPTION WHEN foreign_key_violation THEN
    blocked := TRUE;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'cross-tenant experiment run reference was not blocked'; END IF;
END $$;

SELECT 'PostgreSQL experiment recorder integration checks passed.' AS result;


-- Migration 0011: experiment definitions/runs are append-only, but creator
-- deletion anonymizes the creator rather than blocking account privacy cleanup.
INSERT INTO users (id,tenant_id,email,display_name)
VALUES ('qa-experiment-user','qa-tenant-a','qa-experiment@example.invalid','QA Experiment User')
ON CONFLICT DO NOTHING;
INSERT INTO research_experiments (id,tenant_id,name,created_by)
VALUES ('qa-experiment','qa-tenant-a','QA Experiment','qa-experiment-user')
ON CONFLICT DO NOTHING;
INSERT INTO research_experiment_runs (
  id,tenant_id,experiment_id,run_key,run_number,status,started_at,finished_at,
  code_revision,data_manifest_sha256,config_sha256,result_sha256,
  data_fingerprints_json,parameters_json,metrics_json,created_by
) VALUES (
  'qa-experiment-run','qa-tenant-a','qa-experiment','qa-run-0001',1,'COMPLETED',
  NOW()-INTERVAL '2 minutes',NOW()-INTERVAL '1 minute','abcdef1234567',
  repeat('a',64),repeat('b',64),repeat('c',64),'[{"dataset":"fixture"}]'::jsonb,
  '{"seed":7}'::jsonb,'{"sharpe":0.4}'::jsonb,'qa-experiment-user'
) ON CONFLICT DO NOTHING;

DO $$
DECLARE blocked BOOLEAN := FALSE;
BEGIN
  BEGIN
    UPDATE research_experiments SET description='tampered' WHERE id='qa-experiment';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='quantitative audit records are append-only' THEN blocked := TRUE; ELSE RAISE; END IF;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'research experiment direct update was not blocked'; END IF;
END $$;

DO $$
DECLARE blocked BOOLEAN := FALSE;
BEGIN
  BEGIN
    DELETE FROM research_experiment_runs WHERE id='qa-experiment-run';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='quantitative audit records are append-only' THEN blocked := TRUE; ELSE RAISE; END IF;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'research experiment run direct delete was not blocked'; END IF;
END $$;

DELETE FROM users WHERE id='qa-experiment-user';
DO $$
DECLARE experiment_creator TEXT; run_creator TEXT; run_count INTEGER;
BEGIN
  SELECT created_by INTO experiment_creator FROM research_experiments WHERE id='qa-experiment';
  SELECT created_by INTO run_creator FROM research_experiment_runs WHERE id='qa-experiment-run';
  SELECT COUNT(*) INTO run_count FROM research_experiment_runs WHERE id='qa-experiment-run';
  IF experiment_creator IS NOT NULL OR run_creator IS NOT NULL OR run_count <> 1 THEN
    RAISE EXCEPTION 'creator anonymization or experiment-run retention failed';
  END IF;
END $$;
