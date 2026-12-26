-- Durable idempotency ledger for every scheduled model-monitoring observation.
CREATE TABLE IF NOT EXISTS model_monitoring_evaluations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  observation_id TEXT NOT NULL REFERENCES model_monitoring_observations(id) ON DELETE RESTRICT,
  alerts_created INTEGER NOT NULL CHECK (alerts_created >= 0),
  evidence_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_json) = 'object'),
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, model_id, model_version, observation_id)
);
CREATE INDEX IF NOT EXISTS model_monitoring_evaluations_tenant_time_idx
  ON model_monitoring_evaluations (tenant_id, evaluated_at DESC);

DROP TRIGGER IF EXISTS model_monitoring_evaluations_append_only ON model_monitoring_evaluations;
CREATE TRIGGER model_monitoring_evaluations_append_only
  BEFORE UPDATE OR DELETE ON model_monitoring_evaluations
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();
