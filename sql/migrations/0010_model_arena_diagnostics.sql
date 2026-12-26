-- Immutable specialist-level prediction diagnostics, linked to each tenant forecast.
CREATE TABLE IF NOT EXISTS model_arena_forecast_diagnostics (
  tenant_id TEXT NOT NULL,
  forecast_id TEXT NOT NULL,
  model_id TEXT NOT NULL CHECK (model_id IN (
    'random_forest','xgboost','catboost','ridge_factor','bayesian_regression','elastic_net',
    'cross_sectional_rank','momentum','mean_reversion','trend_following','arima',
    'kalman_state_space','hmm_regime','quality_momentum','relative_value','neural_sequence'
  )),
  model_version TEXT NOT NULL CHECK (model_version ~ '^[A-Za-z0-9._+-]{1,64}$'),
  algorithm TEXT NOT NULL CHECK (length(algorithm) BETWEEN 1 AND 240),
  predictive_std_pct DOUBLE PRECISION NOT NULL CHECK (predictive_std_pct BETWEEN 0 AND 100),
  interval_lower_pct DOUBLE PRECISION NOT NULL,
  interval_upper_pct DOUBLE PRECISION NOT NULL,
  training_rows INTEGER NOT NULL CHECK (training_rows >= 0),
  feature_count INTEGER NOT NULL CHECK (feature_count >= 0),
  selected_features JSONB NOT NULL CHECK (jsonb_typeof(selected_features)='array'),
  regularization JSONB NOT NULL CHECK (jsonb_typeof(regularization)='object'),
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings)='array'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id,forecast_id),
  FOREIGN KEY (tenant_id,forecast_id) REFERENCES model_arena_forecasts(tenant_id,id) ON DELETE CASCADE,
  CHECK (interval_lower_pct < interval_upper_pct)
);
CREATE INDEX IF NOT EXISTS model_arena_forecast_diagnostics_model_idx
  ON model_arena_forecast_diagnostics(model_id,model_version,created_at DESC);

CREATE OR REPLACE FUNCTION reject_model_arena_diagnostic_mutation()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION 'Alpha Arena forecast diagnostics are append-only; UPDATE and DELETE are prohibited.' USING ERRCODE='23514';
END;
$fn$;
CREATE TRIGGER model_arena_forecast_diagnostics_immutable_trg
  BEFORE UPDATE OR DELETE ON model_arena_forecast_diagnostics
  FOR EACH ROW EXECUTE FUNCTION reject_model_arena_diagnostic_mutation();
