-- PostgreSQL baseline schema. Apply through a migration runner in deployment;
-- this file intentionally does not connect to or provision a database.
BEGIN;

CREATE TABLE IF NOT EXISTS market_bars (
  id BIGSERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  symbol VARCHAR(15) NOT NULL,
  interval VARCHAR(4) NOT NULL CHECK (interval IN ('1m','5m','15m','1h','1d','1w')),
  bar_time TIMESTAMPTZ NOT NULL,
  currency VARCHAR(8) NOT NULL,
  open NUMERIC(24,10) NOT NULL CHECK (open > 0),
  high NUMERIC(24,10) NOT NULL CHECK (high > 0),
  low NUMERIC(24,10) NOT NULL CHECK (low > 0),
  close NUMERIC(24,10) NOT NULL CHECK (close > 0),
  volume NUMERIC(30,6) NOT NULL CHECK (volume >= 0),
  observed_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source_record_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  payload_hash CHAR(64) NOT NULL,
  UNIQUE (provider, symbol, interval, bar_time, currency, revision),
  CHECK (high >= GREATEST(open, close, low)),
  CHECK (low <= LEAST(open, close, high))
);
CREATE UNIQUE INDEX IF NOT EXISTS market_bars_current_revision_uq
  ON market_bars(provider, symbol, interval, bar_time, currency)
  WHERE is_current;
CREATE INDEX IF NOT EXISTS market_bars_symbol_time_idx
  ON market_bars(symbol, interval, bar_time DESC);
CREATE INDEX IF NOT EXISTS market_bars_ingested_idx
  ON market_bars(ingested_at DESC);

CREATE TABLE IF NOT EXISTS fundamental_observations (
  id BIGSERIAL PRIMARY KEY,
  ticker VARCHAR(15) NOT NULL,
  metric VARCHAR(80) NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source TEXT NOT NULL,
  accession_number VARCHAR(40),
  value NUMERIC(30,10) NOT NULL,
  unit VARCHAR(24) NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  payload_hash CHAR(64) NOT NULL,
  UNIQUE (ticker, metric, period_end, source, unit, revision)
);
CREATE INDEX IF NOT EXISTS fundamentals_point_in_time_idx
  ON fundamental_observations(ticker, metric, published_at, ingested_at);
CREATE INDEX IF NOT EXISTS fundamentals_period_idx
  ON fundamental_observations(ticker, period_end DESC);

COMMIT;
