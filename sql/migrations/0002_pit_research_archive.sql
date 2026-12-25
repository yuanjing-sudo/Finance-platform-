-- Point-in-time research archive for reproducible composite-score backtests.
-- Apply after 0001_weekly_market_email.sql. Existing PIT fundamentals remain compatible.

ALTER TABLE pit_fundamentals
  ADD COLUMN IF NOT EXISTS permanent_id TEXT,
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS available_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ingested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS source_record_id TEXT;

UPDATE pit_fundamentals
SET permanent_id = COALESCE(permanent_id, 'LEGACY:' || ticker),
    published_at = COALESCE(published_at, filing_date::timestamptz),
    available_at = COALESCE(available_at, knowledge_date::timestamptz),
    ingested_at = COALESCE(ingested_at, created_at),
    source_record_id = COALESCE(source_record_id, id)
WHERE permanent_id IS NULL OR published_at IS NULL OR available_at IS NULL OR ingested_at IS NULL OR source_record_id IS NULL;

ALTER TABLE pit_fundamentals
  ALTER COLUMN permanent_id SET NOT NULL,
  ALTER COLUMN published_at SET NOT NULL,
  ALTER COLUMN available_at SET NOT NULL,
  ALTER COLUMN ingested_at SET NOT NULL,
  ALTER COLUMN source_record_id SET NOT NULL;

DROP INDEX IF EXISTS pit_fundamentals_period_rev_uq;
CREATE UNIQUE INDEX IF NOT EXISTS pit_fundamentals_period_rev_uq
  ON pit_fundamentals (permanent_id, fiscal_period, revision_number);

CREATE INDEX IF NOT EXISTS pit_fundamentals_permanent_available_idx
  ON pit_fundamentals (permanent_id, available_at DESC);

CREATE TABLE IF NOT EXISTS security_universe_membership (
  id TEXT PRIMARY KEY,
  permanent_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_to TIMESTAMPTZ NULL,
  published_at TIMESTAMPTZ NOT NULL,
  superseded_at TIMESTAMPTZ NULL,
  sector TEXT NOT NULL,
  exchange TEXT NOT NULL,
  security_type TEXT NOT NULL CHECK (security_type IN ('COMMON_STOCK','ADR','ETF')),
  delisted_at TIMESTAMPTZ NULL,
  final_settlement_price DOUBLE PRECISION NULL CHECK (final_settlement_price IS NULL OR final_settlement_price > 0),
  source_vendor TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL,
  CHECK (valid_to IS NULL OR valid_to > valid_from),
  CHECK (superseded_at IS NULL OR superseded_at > GREATEST(published_at, ingested_at)),
  CHECK (delisted_at IS NULL OR final_settlement_price IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS security_universe_asof_idx
  ON security_universe_membership (ticker, valid_from, valid_to, published_at, ingested_at, superseded_at);
CREATE INDEX IF NOT EXISTS security_universe_permanent_idx
  ON security_universe_membership (permanent_id, valid_from);

CREATE TABLE IF NOT EXISTS pit_valuation_snapshots (
  id TEXT PRIMARY KEY,
  permanent_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  available_at TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL,
  ev_to_sales DOUBLE PRECISION NULL CHECK (ev_to_sales IS NULL OR ev_to_sales >= 0),
  forward_pe DOUBLE PRECISION NULL CHECK (forward_pe IS NULL OR forward_pe >= 0),
  peg DOUBLE PRECISION NULL CHECK (peg IS NULL OR peg >= 0),
  source_vendor TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  CHECK (available_at >= published_at),
  CHECK (ingested_at >= published_at)
);
CREATE INDEX IF NOT EXISTS pit_valuation_asof_idx
  ON pit_valuation_snapshots (permanent_id, available_at DESC, ingested_at DESC);

CREATE TABLE IF NOT EXISTS pit_estimate_revisions (
  id TEXT PRIMARY KEY,
  permanent_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  available_at TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL,
  estimate_change_pct DOUBLE PRECISION NOT NULL,
  horizon TEXT NOT NULL CHECK (horizon IN ('FY1','FY2','NTM')),
  source_vendor TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  CHECK (available_at >= published_at),
  CHECK (ingested_at >= published_at)
);
CREATE INDEX IF NOT EXISTS pit_estimate_revision_asof_idx
  ON pit_estimate_revisions (permanent_id, horizon, available_at DESC);

CREATE TABLE IF NOT EXISTS pit_guidance_events (
  id TEXT PRIMARY KEY,
  permanent_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  available_at TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL,
  guidance TEXT NOT NULL CHECK (guidance IN ('RAISED','MAINTAINED','LOWERED','MIXED')),
  evidence TEXT NOT NULL,
  source_vendor TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  CHECK (available_at >= published_at),
  CHECK (ingested_at >= published_at)
);
CREATE INDEX IF NOT EXISTS pit_guidance_asof_idx
  ON pit_guidance_events (permanent_id, available_at DESC);

CREATE TABLE IF NOT EXISTS pit_catalyst_events (
  id TEXT PRIMARY KEY,
  permanent_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  available_at TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL,
  event_date TIMESTAMPTZ NOT NULL,
  importance TEXT NOT NULL CHECK (importance IN ('HIGH','MEDIUM','LOW')),
  status TEXT NOT NULL CHECK (status IN ('SCHEDULED','CONFIRMED','CANCELLED')),
  evidence TEXT NOT NULL,
  source_vendor TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  CHECK (available_at >= published_at),
  CHECK (ingested_at >= published_at)
);
CREATE INDEX IF NOT EXISTS pit_catalyst_asof_idx
  ON pit_catalyst_events (permanent_id, available_at DESC, event_date);

-- Immutable vendor bar vintages allow adjustment policy and source lineage to be audited.
CREATE TABLE IF NOT EXISTS research_price_bars (
  id TEXT PRIMARY KEY,
  permanent_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  bar_time TIMESTAMPTZ NOT NULL,
  open DOUBLE PRECISION NOT NULL CHECK (open > 0),
  high DOUBLE PRECISION NOT NULL CHECK (high > 0),
  low DOUBLE PRECISION NOT NULL CHECK (low > 0),
  close DOUBLE PRECISION NOT NULL CHECK (close > 0),
  volume DOUBLE PRECISION NOT NULL CHECK (volume >= 0),
  adjustment_basis TEXT NOT NULL CHECK (adjustment_basis IN ('SPLIT_AND_DISTRIBUTION_ADJUSTED','SPLIT_ADJUSTED','UNADJUSTED','UNKNOWN')),
  adjustment_as_of TIMESTAMPTZ NOT NULL,
  source_vendor TEXT NOT NULL,
  source_dataset_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL,
  CHECK (high >= GREATEST(open, high, low, close)),
  CHECK (low <= LEAST(open, high, low, close))
);
CREATE INDEX IF NOT EXISTS research_price_bars_asof_idx
  ON research_price_bars (permanent_id, bar_time, adjustment_as_of);
CREATE INDEX IF NOT EXISTS research_price_bars_ticker_idx
  ON research_price_bars (ticker, bar_time);
