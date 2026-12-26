-- Append-only, tenant-isolated Alpha Arena forecast and realization ledger.
CREATE TABLE IF NOT EXISTS model_arena_forecasts (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL CHECK (model_id IN (
    'random_forest','xgboost','catboost','ridge_factor','bayesian_regression','elastic_net',
    'cross_sectional_rank','momentum','mean_reversion','trend_following','arima',
    'kalman_state_space','hmm_regime','quality_momentum','relative_value','neural_sequence'
  )),
  model_version TEXT NOT NULL CHECK (model_version ~ '^[A-Za-z0-9._+-]{1,64}
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  forecast_at TIMESTAMPTZ NOT NULL,
  expected_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (expected_excess_return_pct BETWEEN -100 AND 500),
  probability_positive DOUBLE PRECISION NOT NULL CHECK (probability_positive BETWEEN 0 AND 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, model_id, model_version, instrument, horizon_days, forecast_at)
);
CREATE OR REPLACE FUNCTION reject_model_arena_forecast_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena forecasts are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_immutable_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_forecast_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_forecast_time()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.forecast_at > NOW() THEN
    RAISE EXCEPTION 'Forecast timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_time_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_time_trg
  BEFORE INSERT ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_forecast_time();

CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_horizon_time_idx
  ON model_arena_forecasts (tenant_id, horizon_days, forecast_at DESC);
CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_model_idx
  ON model_arena_forecasts (tenant_id, model_id, forecast_at DESC);

CREATE TABLE IF NOT EXISTS model_arena_realizations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL REFERENCES model_arena_forecasts(id) ON DELETE CASCADE,
  actual_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (actual_excess_return_pct BETWEEN -100 AND 1000),
  realized_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, forecast_id)
);
CREATE INDEX IF NOT EXISTS model_arena_realizations_tenant_realized_idx
  ON model_arena_realizations (tenant_id, realized_at DESC);

-- Realizations are immutable; a corrected vendor observation must be handled as a
-- separately versioned data correction, not an in-place rewrite of scored history.
CREATE OR REPLACE FUNCTION reject_model_arena_realization_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena realizations are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_immutable_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_realization_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_realization_timing()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE forecast_record model_arena_forecasts%ROWTYPE;
BEGIN
  SELECT * INTO forecast_record FROM model_arena_forecasts
    WHERE id=NEW.forecast_id AND tenant_id=NEW.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forecast does not exist in this tenant.'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.realized_at > NOW() THEN
    RAISE EXCEPTION 'Realization timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  IF NEW.realized_at <= forecast_record.forecast_at
     OR NEW.realized_at < forecast_record.forecast_at + (forecast_record.horizon_days * INTERVAL '1 day') THEN
    RAISE EXCEPTION 'Realization timestamp is too early for the forecast horizon.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_timing_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_timing_trg
  BEFORE INSERT ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_realization_timing();
),
  target_definition TEXT NOT NULL CHECK (target_definition ~ '^[A-Z0-9._:-]{1,80}
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  forecast_at TIMESTAMPTZ NOT NULL,
  expected_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (expected_excess_return_pct BETWEEN -100 AND 500),
  probability_positive DOUBLE PRECISION NOT NULL CHECK (probability_positive BETWEEN 0 AND 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, model_id, instrument, horizon_days, forecast_at)
);
CREATE OR REPLACE FUNCTION reject_model_arena_forecast_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena forecasts are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_immutable_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_forecast_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_forecast_time()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.forecast_at > NOW() THEN
    RAISE EXCEPTION 'Forecast timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_time_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_time_trg
  BEFORE INSERT ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_forecast_time();

CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_horizon_time_idx
  ON model_arena_forecasts (tenant_id, horizon_days, forecast_at DESC);
CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_model_idx
  ON model_arena_forecasts (tenant_id, model_id, forecast_at DESC);

CREATE TABLE IF NOT EXISTS model_arena_realizations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL REFERENCES model_arena_forecasts(id) ON DELETE CASCADE,
  actual_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (actual_excess_return_pct BETWEEN -100 AND 1000),
  realized_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, forecast_id)
);
CREATE INDEX IF NOT EXISTS model_arena_realizations_tenant_realized_idx
  ON model_arena_realizations (tenant_id, realized_at DESC);

-- Realizations are immutable; a corrected vendor observation must be handled as a
-- separately versioned data correction, not an in-place rewrite of scored history.
CREATE OR REPLACE FUNCTION reject_model_arena_realization_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena realizations are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_immutable_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_realization_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_realization_timing()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE forecast_record model_arena_forecasts%ROWTYPE;
BEGIN
  SELECT * INTO forecast_record FROM model_arena_forecasts
    WHERE id=NEW.forecast_id AND tenant_id=NEW.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forecast does not exist in this tenant.'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.realized_at > NOW() THEN
    RAISE EXCEPTION 'Realization timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  IF NEW.realized_at <= forecast_record.forecast_at
     OR NEW.realized_at < forecast_record.forecast_at + (forecast_record.horizon_days * INTERVAL '1 day') THEN
    RAISE EXCEPTION 'Realization timestamp is too early for the forecast horizon.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_timing_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_timing_trg
  BEFORE INSERT ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_realization_timing();
),
  benchmark_id TEXT NOT NULL CHECK (benchmark_id ~ '^[A-Z0-9.^_:-]{1,32}
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  forecast_at TIMESTAMPTZ NOT NULL,
  expected_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (expected_excess_return_pct BETWEEN -100 AND 500),
  probability_positive DOUBLE PRECISION NOT NULL CHECK (probability_positive BETWEEN 0 AND 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, model_id, instrument, horizon_days, forecast_at)
);
CREATE OR REPLACE FUNCTION reject_model_arena_forecast_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena forecasts are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_immutable_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_forecast_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_forecast_time()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.forecast_at > NOW() THEN
    RAISE EXCEPTION 'Forecast timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_time_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_time_trg
  BEFORE INSERT ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_forecast_time();

CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_horizon_time_idx
  ON model_arena_forecasts (tenant_id, horizon_days, forecast_at DESC);
CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_model_idx
  ON model_arena_forecasts (tenant_id, model_id, forecast_at DESC);

CREATE TABLE IF NOT EXISTS model_arena_realizations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL REFERENCES model_arena_forecasts(id) ON DELETE CASCADE,
  actual_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (actual_excess_return_pct BETWEEN -100 AND 1000),
  realized_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, forecast_id)
);
CREATE INDEX IF NOT EXISTS model_arena_realizations_tenant_realized_idx
  ON model_arena_realizations (tenant_id, realized_at DESC);

-- Realizations are immutable; a corrected vendor observation must be handled as a
-- separately versioned data correction, not an in-place rewrite of scored history.
CREATE OR REPLACE FUNCTION reject_model_arena_realization_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena realizations are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_immutable_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_realization_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_realization_timing()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE forecast_record model_arena_forecasts%ROWTYPE;
BEGIN
  SELECT * INTO forecast_record FROM model_arena_forecasts
    WHERE id=NEW.forecast_id AND tenant_id=NEW.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forecast does not exist in this tenant.'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.realized_at > NOW() THEN
    RAISE EXCEPTION 'Realization timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  IF NEW.realized_at <= forecast_record.forecast_at
     OR NEW.realized_at < forecast_record.forecast_at + (forecast_record.horizon_days * INTERVAL '1 day') THEN
    RAISE EXCEPTION 'Realization timestamp is too early for the forecast horizon.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_timing_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_timing_trg
  BEFORE INSERT ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_realization_timing();
),
  base_currency TEXT NOT NULL CHECK (base_currency ~ '^[A-Z]{3}
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  forecast_at TIMESTAMPTZ NOT NULL,
  expected_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (expected_excess_return_pct BETWEEN -100 AND 500),
  probability_positive DOUBLE PRECISION NOT NULL CHECK (probability_positive BETWEEN 0 AND 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, model_id, instrument, horizon_days, forecast_at)
);
CREATE OR REPLACE FUNCTION reject_model_arena_forecast_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena forecasts are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_immutable_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_forecast_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_forecast_time()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.forecast_at > NOW() THEN
    RAISE EXCEPTION 'Forecast timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_time_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_time_trg
  BEFORE INSERT ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_forecast_time();

CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_horizon_time_idx
  ON model_arena_forecasts (tenant_id, horizon_days, forecast_at DESC);
CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_model_idx
  ON model_arena_forecasts (tenant_id, model_id, forecast_at DESC);

CREATE TABLE IF NOT EXISTS model_arena_realizations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL REFERENCES model_arena_forecasts(id) ON DELETE CASCADE,
  actual_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (actual_excess_return_pct BETWEEN -100 AND 1000),
  realized_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, forecast_id)
);
CREATE INDEX IF NOT EXISTS model_arena_realizations_tenant_realized_idx
  ON model_arena_realizations (tenant_id, realized_at DESC);

-- Realizations are immutable; a corrected vendor observation must be handled as a
-- separately versioned data correction, not an in-place rewrite of scored history.
CREATE OR REPLACE FUNCTION reject_model_arena_realization_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena realizations are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_immutable_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_realization_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_realization_timing()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE forecast_record model_arena_forecasts%ROWTYPE;
BEGIN
  SELECT * INTO forecast_record FROM model_arena_forecasts
    WHERE id=NEW.forecast_id AND tenant_id=NEW.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forecast does not exist in this tenant.'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.realized_at > NOW() THEN
    RAISE EXCEPTION 'Realization timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  IF NEW.realized_at <= forecast_record.forecast_at
     OR NEW.realized_at < forecast_record.forecast_at + (forecast_record.horizon_days * INTERVAL '1 day') THEN
    RAISE EXCEPTION 'Realization timestamp is too early for the forecast horizon.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_timing_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_timing_trg
  BEFORE INSERT ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_realization_timing();
),
  source_fingerprint TEXT NOT NULL CHECK (source_fingerprint ~* '^sha256:[0-9a-f]{64}
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  forecast_at TIMESTAMPTZ NOT NULL,
  expected_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (expected_excess_return_pct BETWEEN -100 AND 500),
  probability_positive DOUBLE PRECISION NOT NULL CHECK (probability_positive BETWEEN 0 AND 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, model_id, instrument, horizon_days, forecast_at)
);
CREATE OR REPLACE FUNCTION reject_model_arena_forecast_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena forecasts are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_immutable_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_forecast_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_forecast_time()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.forecast_at > NOW() THEN
    RAISE EXCEPTION 'Forecast timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_time_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_time_trg
  BEFORE INSERT ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_forecast_time();

CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_horizon_time_idx
  ON model_arena_forecasts (tenant_id, horizon_days, forecast_at DESC);
CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_model_idx
  ON model_arena_forecasts (tenant_id, model_id, forecast_at DESC);

CREATE TABLE IF NOT EXISTS model_arena_realizations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL REFERENCES model_arena_forecasts(id) ON DELETE CASCADE,
  actual_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (actual_excess_return_pct BETWEEN -100 AND 1000),
  realized_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, forecast_id)
);
CREATE INDEX IF NOT EXISTS model_arena_realizations_tenant_realized_idx
  ON model_arena_realizations (tenant_id, realized_at DESC);

-- Realizations are immutable; a corrected vendor observation must be handled as a
-- separately versioned data correction, not an in-place rewrite of scored history.
CREATE OR REPLACE FUNCTION reject_model_arena_realization_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena realizations are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_immutable_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_realization_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_realization_timing()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE forecast_record model_arena_forecasts%ROWTYPE;
BEGIN
  SELECT * INTO forecast_record FROM model_arena_forecasts
    WHERE id=NEW.forecast_id AND tenant_id=NEW.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forecast does not exist in this tenant.'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.realized_at > NOW() THEN
    RAISE EXCEPTION 'Realization timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  IF NEW.realized_at <= forecast_record.forecast_at
     OR NEW.realized_at < forecast_record.forecast_at + (forecast_record.horizon_days * INTERVAL '1 day') THEN
    RAISE EXCEPTION 'Realization timestamp is too early for the forecast horizon.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_timing_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_timing_trg
  BEFORE INSERT ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_realization_timing();
),
  code_revision TEXT NOT NULL CHECK (code_revision ~* '^[0-9a-f]{7,64}
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  forecast_at TIMESTAMPTZ NOT NULL,
  expected_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (expected_excess_return_pct BETWEEN -100 AND 500),
  probability_positive DOUBLE PRECISION NOT NULL CHECK (probability_positive BETWEEN 0 AND 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, model_id, instrument, horizon_days, forecast_at)
);
CREATE OR REPLACE FUNCTION reject_model_arena_forecast_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena forecasts are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_immutable_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_forecast_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_forecast_time()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.forecast_at > NOW() THEN
    RAISE EXCEPTION 'Forecast timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_time_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_time_trg
  BEFORE INSERT ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_forecast_time();

CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_horizon_time_idx
  ON model_arena_forecasts (tenant_id, horizon_days, forecast_at DESC);
CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_model_idx
  ON model_arena_forecasts (tenant_id, model_id, forecast_at DESC);

CREATE TABLE IF NOT EXISTS model_arena_realizations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL REFERENCES model_arena_forecasts(id) ON DELETE CASCADE,
  actual_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (actual_excess_return_pct BETWEEN -100 AND 1000),
  realized_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, forecast_id)
);
CREATE INDEX IF NOT EXISTS model_arena_realizations_tenant_realized_idx
  ON model_arena_realizations (tenant_id, realized_at DESC);

-- Realizations are immutable; a corrected vendor observation must be handled as a
-- separately versioned data correction, not an in-place rewrite of scored history.
CREATE OR REPLACE FUNCTION reject_model_arena_realization_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena realizations are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_immutable_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_realization_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_realization_timing()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE forecast_record model_arena_forecasts%ROWTYPE;
BEGIN
  SELECT * INTO forecast_record FROM model_arena_forecasts
    WHERE id=NEW.forecast_id AND tenant_id=NEW.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forecast does not exist in this tenant.'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.realized_at > NOW() THEN
    RAISE EXCEPTION 'Realization timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  IF NEW.realized_at <= forecast_record.forecast_at
     OR NEW.realized_at < forecast_record.forecast_at + (forecast_record.horizon_days * INTERVAL '1 day') THEN
    RAISE EXCEPTION 'Realization timestamp is too early for the forecast horizon.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_timing_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_timing_trg
  BEFORE INSERT ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_realization_timing();
),
  instrument TEXT NOT NULL CHECK (instrument ~ '^[A-Z0-9.^_:-]{1,32}
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  forecast_at TIMESTAMPTZ NOT NULL,
  expected_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (expected_excess_return_pct BETWEEN -100 AND 500),
  probability_positive DOUBLE PRECISION NOT NULL CHECK (probability_positive BETWEEN 0 AND 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, model_id, instrument, horizon_days, forecast_at)
);
CREATE OR REPLACE FUNCTION reject_model_arena_forecast_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena forecasts are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_immutable_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_forecast_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_forecast_time()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.forecast_at > NOW() THEN
    RAISE EXCEPTION 'Forecast timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_time_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_time_trg
  BEFORE INSERT ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_forecast_time();

CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_horizon_time_idx
  ON model_arena_forecasts (tenant_id, horizon_days, forecast_at DESC);
CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_model_idx
  ON model_arena_forecasts (tenant_id, model_id, forecast_at DESC);

CREATE TABLE IF NOT EXISTS model_arena_realizations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL REFERENCES model_arena_forecasts(id) ON DELETE CASCADE,
  actual_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (actual_excess_return_pct BETWEEN -100 AND 1000),
  realized_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, forecast_id)
);
CREATE INDEX IF NOT EXISTS model_arena_realizations_tenant_realized_idx
  ON model_arena_realizations (tenant_id, realized_at DESC);

-- Realizations are immutable; a corrected vendor observation must be handled as a
-- separately versioned data correction, not an in-place rewrite of scored history.
CREATE OR REPLACE FUNCTION reject_model_arena_realization_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena realizations are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_immutable_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_realization_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_realization_timing()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE forecast_record model_arena_forecasts%ROWTYPE;
BEGIN
  SELECT * INTO forecast_record FROM model_arena_forecasts
    WHERE id=NEW.forecast_id AND tenant_id=NEW.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forecast does not exist in this tenant.'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.realized_at > NOW() THEN
    RAISE EXCEPTION 'Realization timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  IF NEW.realized_at <= forecast_record.forecast_at
     OR NEW.realized_at < forecast_record.forecast_at + (forecast_record.horizon_days * INTERVAL '1 day') THEN
    RAISE EXCEPTION 'Realization timestamp is too early for the forecast horizon.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_timing_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_timing_trg
  BEFORE INSERT ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_realization_timing();
),
  horizon_days INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  forecast_at TIMESTAMPTZ NOT NULL,
  expected_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (expected_excess_return_pct BETWEEN -100 AND 500),
  probability_positive DOUBLE PRECISION NOT NULL CHECK (probability_positive BETWEEN 0 AND 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, model_id, instrument, horizon_days, forecast_at)
);
CREATE OR REPLACE FUNCTION reject_model_arena_forecast_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena forecasts are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_immutable_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_forecast_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_forecast_time()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.forecast_at > NOW() THEN
    RAISE EXCEPTION 'Forecast timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_forecast_time_trg ON model_arena_forecasts;
CREATE TRIGGER model_arena_forecast_time_trg
  BEFORE INSERT ON model_arena_forecasts
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_forecast_time();

CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_horizon_time_idx
  ON model_arena_forecasts (tenant_id, horizon_days, forecast_at DESC);
CREATE INDEX IF NOT EXISTS model_arena_forecasts_tenant_model_idx
  ON model_arena_forecasts (tenant_id, model_id, forecast_at DESC);

CREATE TABLE IF NOT EXISTS model_arena_realizations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL REFERENCES model_arena_forecasts(id) ON DELETE CASCADE,
  actual_excess_return_pct DOUBLE PRECISION NOT NULL CHECK (actual_excess_return_pct BETWEEN -100 AND 1000),
  realized_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, forecast_id)
);
CREATE INDEX IF NOT EXISTS model_arena_realizations_tenant_realized_idx
  ON model_arena_realizations (tenant_id, realized_at DESC);

-- Realizations are immutable; a corrected vendor observation must be handled as a
-- separately versioned data correction, not an in-place rewrite of scored history.
CREATE OR REPLACE FUNCTION reject_model_arena_realization_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Model Arena realizations are append-only; UPDATE and DELETE are prohibited.'
    USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_immutable_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_realization_mutation();

CREATE OR REPLACE FUNCTION enforce_model_arena_realization_timing()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE forecast_record model_arena_forecasts%ROWTYPE;
BEGIN
  SELECT * INTO forecast_record FROM model_arena_forecasts
    WHERE id=NEW.forecast_id AND tenant_id=NEW.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forecast does not exist in this tenant.'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.realized_at > NOW() THEN
    RAISE EXCEPTION 'Realization timestamp cannot be in the future.' USING ERRCODE = '23514';
  END IF;
  IF NEW.realized_at <= forecast_record.forecast_at
     OR NEW.realized_at < forecast_record.forecast_at + (forecast_record.horizon_days * INTERVAL '1 day') THEN
    RAISE EXCEPTION 'Realization timestamp is too early for the forecast horizon.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS model_arena_realization_timing_trg ON model_arena_realizations;
CREATE TRIGGER model_arena_realization_timing_trg
  BEFORE INSERT ON model_arena_realizations
  FOR EACH ROW EXECUTE FUNCTION enforce_model_arena_realization_timing();
