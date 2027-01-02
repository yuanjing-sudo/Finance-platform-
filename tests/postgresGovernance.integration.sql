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


-- Migration 0011: immutable end-to-end research archive.
INSERT INTO quantitative_research_experiments (
  tenant_id,created_by,experiment_type,engine_version,input_sha256,candidate_family_sha256,
  source_dataset_ids,input_json,result_json,compute_budget_json
) VALUES (
  'qa-tenant-a','qa-submitter','nested_portfolio_research','integration-v1',
  repeat('a',64),repeat('b',64),'["dataset-fixture"]'::jsonb,
  '{"datasetId":"dataset-fixture"}'::jsonb,'{"status":"COMPLETED"}'::jsonb,'{"fits":3}'::jsonb
);

DO $$
DECLARE blocked BOOLEAN := FALSE;
BEGIN
  BEGIN
    UPDATE quantitative_research_experiments SET result_json='{"tampered":true}'::jsonb
     WHERE tenant_id='qa-tenant-a' AND experiment_type='nested_portfolio_research';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='quantitative audit records are append-only' THEN blocked := TRUE; ELSE RAISE; END IF;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'immutable research experiment archive mutation was not blocked'; END IF;
END $$;

DO $$
DECLARE archive_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO archive_count FROM quantitative_research_experiments
   WHERE tenant_id='qa-tenant-a' AND experiment_type='nested_portfolio_research';
  IF archive_count <> 1 THEN RAISE EXCEPTION 'immutable research experiment archive insert/isolation failed'; END IF;
END $$;
