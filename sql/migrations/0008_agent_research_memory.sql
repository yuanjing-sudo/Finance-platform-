-- Tenant-scoped, append-only research memory. Stored reports are historical model outputs,
-- not verified facts; consumers must preserve their timestamp and provenance caveats.
CREATE TABLE IF NOT EXISTS agent_research_runs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ticker TEXT NOT NULL CHECK (ticker ~ '^[A-Z0-9.\\-]{1,12}$'),
  question TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND 500),
  generated_at TIMESTAMPTZ NOT NULL,
  content_sha256 CHAR(64) NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  report_json JSONB NOT NULL CHECK (jsonb_typeof(report_json) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agent_research_runs_tenant_ticker_time_idx
  ON agent_research_runs (tenant_id, ticker, generated_at DESC);
CREATE INDEX IF NOT EXISTS agent_research_runs_tenant_time_idx
  ON agent_research_runs (tenant_id, created_at DESC);

DROP TRIGGER IF EXISTS agent_research_runs_append_only ON agent_research_runs;
CREATE TRIGGER agent_research_runs_append_only
  BEFORE UPDATE OR DELETE ON agent_research_runs
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();
