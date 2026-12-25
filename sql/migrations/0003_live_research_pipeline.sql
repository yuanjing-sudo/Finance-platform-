-- Live research archive ingestion and durable, versioned signal snapshots.
-- Price rows are keyed by permanent security identity, bar timestamp, vendor and adjustment vintage.
CREATE UNIQUE INDEX IF NOT EXISTS research_price_bars_permanent_time_source_uq
  ON research_price_bars (permanent_id, bar_time, source_vendor, adjustment_as_of);

CREATE TABLE IF NOT EXISTS research_signal_snapshots (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  permanent_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  bar_time TIMESTAMPTZ NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  status TEXT NOT NULL CHECK (status IN ('HIGH_PRIORITY_RESEARCH','WATCH_FOR_CONFIRMATION','NOT_QUALIFIED')),
  state TEXT NOT NULL CHECK (state IN ('BASE_FORMATION','VOLATILITY_CONTRACTION','EARLY_ACCUMULATION','BREAKOUT_ATTEMPT','CONFIRMED_EXPANSION','EXTENDED')),
  price DOUBLE PRECISION NOT NULL CHECK (price > 0),
  trigger_price DOUBLE PRECISION NOT NULL CHECK (trigger_price > 0),
  invalidation_reference DOUBLE PRECISION NOT NULL CHECK (invalidation_reference > 0),
  target_2r DOUBLE PRECISION NOT NULL CHECK (target_2r > 0),
  target_3r DOUBLE PRECISION NOT NULL CHECK (target_3r > 0),
  payload JSONB NOT NULL,
  source_vendor TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (symbol, model_version, bar_time)
);
CREATE INDEX IF NOT EXISTS research_signal_symbol_asof_idx
  ON research_signal_snapshots (symbol, bar_time DESC);
CREATE INDEX IF NOT EXISTS research_signal_status_asof_idx
  ON research_signal_snapshots (status, bar_time DESC);
