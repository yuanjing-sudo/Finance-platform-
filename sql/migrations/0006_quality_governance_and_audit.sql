-- Durable audit evidence and independent governance review history.
-- No row in this migration grants production promotion or order execution.

ALTER TABLE model_registry_versions ADD COLUMN IF NOT EXISTS registered_by TEXT REFERENCES users(id);

CREATE TABLE IF NOT EXISTS quantitative_data_quality_runs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  decision_as_of TIMESTAMPTZ NOT NULL,
  source_name TEXT NOT NULL,
  observation_count INTEGER NOT NULL CHECK (observation_count > 0),
  error_count INTEGER NOT NULL CHECK (error_count >= 0),
  warning_count INTEGER NOT NULL CHECK (warning_count >= 0),
  valid_observation_pct DOUBLE PRECISION NOT NULL CHECK (valid_observation_pct >= 0 AND valid_observation_pct <= 100),
  report_json JSONB NOT NULL CHECK (jsonb_typeof(report_json) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
);
CREATE INDEX IF NOT EXISTS quant_data_quality_tenant_time_idx
  ON quantitative_data_quality_runs (tenant_id, decision_as_of DESC);

-- Append-only human review record. A separate reviewer must record a decision;
-- model registration and evaluation never automatically alter the champion.
CREATE TABLE IF NOT EXISTS model_governance_reviews (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  review_status TEXT NOT NULL CHECK (review_status IN ('PENDING','APPROVED_FOR_CANARY','REJECTED')),
  created_by TEXT NOT NULL REFERENCES users(id),
  reviewed_by TEXT REFERENCES users(id),
  rationale TEXT NOT NULL CHECK (length(rationale) BETWEEN 10 AND 4000),
  evidence_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_json) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  CHECK ((review_status = 'PENDING' AND reviewed_by IS NULL AND reviewed_at IS NULL)
      OR (review_status <> 'PENDING' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
  CHECK (reviewed_by IS NULL OR reviewed_by <> created_by)
);
CREATE INDEX IF NOT EXISTS model_governance_tenant_model_time_idx
  ON model_governance_reviews (tenant_id, model_id, model_version, created_at DESC);

CREATE TABLE IF NOT EXISTS model_drift_alerts (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  metric_name TEXT NOT NULL,
  observed_value DOUBLE PRECISION NOT NULL,
  threshold_value DOUBLE PRECISION NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('INFO','WARNING','CRITICAL')),
  alert_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (alert_status IN ('OPEN','ACKNOWLEDGED','RESOLVED')),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  acknowledged_by TEXT REFERENCES users(id),
  resolved_by TEXT REFERENCES users(id),
  resolved_at TIMESTAMPTZ,
  evidence_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_json) = 'object'),
  CHECK (resolved_at IS NULL OR alert_status = 'RESOLVED')
);
CREATE INDEX IF NOT EXISTS model_drift_tenant_status_time_idx
  ON model_drift_alerts (tenant_id, alert_status, opened_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS model_drift_one_open_metric_uq
  ON model_drift_alerts (tenant_id, model_id, model_version, metric_name)
  WHERE alert_status IN ('OPEN','ACKNOWLEDGED');

-- Prevent mutation of the evidentiary audit and review records.
CREATE OR REPLACE FUNCTION reject_quantitative_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'quantitative audit records are append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS quantitative_data_quality_append_only ON quantitative_data_quality_runs;
CREATE TRIGGER quantitative_data_quality_append_only
  BEFORE UPDATE OR DELETE ON quantitative_data_quality_runs
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();
DROP TRIGGER IF EXISTS model_governance_reviews_append_only ON model_governance_reviews;
CREATE TRIGGER model_governance_reviews_append_only
  BEFORE UPDATE OR DELETE ON model_governance_reviews
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();
