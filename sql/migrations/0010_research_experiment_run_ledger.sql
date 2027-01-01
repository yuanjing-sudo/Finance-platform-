-- Qlib-inspired, tenant-scoped experiment/run recorder.
-- Runs and experiment definitions are immutable evidence, not promotion decisions.
CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_id_id_uq ON users (tenant_id, id);

CREATE TABLE IF NOT EXISTS research_experiments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tags_json) = 'array'),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS research_experiments_tenant_name_uq
  ON research_experiments (tenant_id, lower(name));
CREATE INDEX IF NOT EXISTS research_experiments_tenant_created_idx
  ON research_experiments (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS research_experiment_runs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL,
  experiment_id TEXT NOT NULL,
  run_key TEXT NOT NULL CHECK (length(run_key) BETWEEN 8 AND 120),
  run_number INTEGER NOT NULL CHECK (run_number > 0),
  status TEXT NOT NULL CHECK (status IN ('COMPLETED','FAILED','CANCELLED')),
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  code_revision TEXT NOT NULL CHECK (code_revision ~ '^[0-9a-f]{7,64}$'),
  data_manifest_sha256 TEXT NOT NULL CHECK (data_manifest_sha256 ~ '^[0-9a-f]{64}$'),
  config_sha256 TEXT NOT NULL CHECK (config_sha256 ~ '^[0-9a-f]{64}    jsonb_typeof(data_fingerprints_json) = 'array'
    AND jsonb_array_length(data_fingerprints_json) BETWEEN 1 AND 100
  ),
  parameters_json JSONB NOT NULL CHECK (jsonb_typeof(parameters_json) = 'object'),
  metrics_json JSONB NOT NULL CHECK (jsonb_typeof(metrics_json) = 'object'),
  artifacts_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(artifacts_json) = 'array'),
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings_json) = 'array'),
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tags_json) = 'array'),
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 4000),
  created_by TEXT NOT NULL,
  CHECK (started_at <= finished_at),
  UNIQUE (tenant_id, experiment_id, run_key),
  UNIQUE (tenant_id, experiment_id, run_number),
  FOREIGN KEY (tenant_id, experiment_id)
    REFERENCES research_experiments (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by)
    REFERENCES users (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS research_runs_tenant_experiment_time_idx
  ON research_experiment_runs (tenant_id, experiment_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS research_runs_tenant_status_time_idx
  ON research_experiment_runs (tenant_id, status, recorded_at DESC);

DROP TRIGGER IF EXISTS research_experiments_append_only ON research_experiments;
CREATE TRIGGER research_experiments_append_only
  BEFORE UPDATE OR DELETE ON research_experiments
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();

DROP TRIGGER IF EXISTS research_experiment_runs_append_only ON research_experiment_runs;
CREATE TRIGGER research_experiment_runs_append_only
  BEFORE UPDATE OR DELETE ON research_experiment_runs
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();
),
  result_sha256 TEXT NOT NULL CHECK (result_sha256 ~ '^[0-9a-f]{64}    jsonb_typeof(data_fingerprints_json) = 'array'
    AND jsonb_array_length(data_fingerprints_json) BETWEEN 1 AND 100
  ),
  parameters_json JSONB NOT NULL CHECK (jsonb_typeof(parameters_json) = 'object'),
  metrics_json JSONB NOT NULL CHECK (jsonb_typeof(metrics_json) = 'object'),
  artifacts_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(artifacts_json) = 'array'),
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings_json) = 'array'),
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tags_json) = 'array'),
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 4000),
  created_by TEXT NOT NULL,
  CHECK (started_at <= finished_at),
  UNIQUE (tenant_id, experiment_id, run_key),
  UNIQUE (tenant_id, experiment_id, run_number),
  FOREIGN KEY (tenant_id, experiment_id)
    REFERENCES research_experiments (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by)
    REFERENCES users (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS research_runs_tenant_experiment_time_idx
  ON research_experiment_runs (tenant_id, experiment_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS research_runs_tenant_status_time_idx
  ON research_experiment_runs (tenant_id, status, recorded_at DESC);

DROP TRIGGER IF EXISTS research_experiments_append_only ON research_experiments;
CREATE TRIGGER research_experiments_append_only
  BEFORE UPDATE OR DELETE ON research_experiments
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();

DROP TRIGGER IF EXISTS research_experiment_runs_append_only ON research_experiment_runs;
CREATE TRIGGER research_experiment_runs_append_only
  BEFORE UPDATE OR DELETE ON research_experiment_runs
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();
),
  data_fingerprints_json JSONB NOT NULL CHECK (
    jsonb_typeof(data_fingerprints_json) = 'array'
    AND jsonb_array_length(data_fingerprints_json) BETWEEN 1 AND 100
  ),
  parameters_json JSONB NOT NULL CHECK (jsonb_typeof(parameters_json) = 'object'),
  metrics_json JSONB NOT NULL CHECK (jsonb_typeof(metrics_json) = 'object'),
  artifacts_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(artifacts_json) = 'array'),
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings_json) = 'array'),
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tags_json) = 'array'),
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 4000),
  created_by TEXT NOT NULL,
  CHECK (started_at <= finished_at),
  UNIQUE (tenant_id, experiment_id, run_key),
  UNIQUE (tenant_id, experiment_id, run_number),
  FOREIGN KEY (tenant_id, experiment_id)
    REFERENCES research_experiments (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by)
    REFERENCES users (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS research_runs_tenant_experiment_time_idx
  ON research_experiment_runs (tenant_id, experiment_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS research_runs_tenant_status_time_idx
  ON research_experiment_runs (tenant_id, status, recorded_at DESC);

DROP TRIGGER IF EXISTS research_experiments_append_only ON research_experiments;
CREATE TRIGGER research_experiments_append_only
  BEFORE UPDATE OR DELETE ON research_experiments
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();

DROP TRIGGER IF EXISTS research_experiment_runs_append_only ON research_experiment_runs;
CREATE TRIGGER research_experiment_runs_append_only
  BEFORE UPDATE OR DELETE ON research_experiment_runs
  FOR EACH ROW EXECUTE FUNCTION reject_quantitative_audit_mutation();
