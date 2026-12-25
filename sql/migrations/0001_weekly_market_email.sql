-- Weekly market-update email preferences and idempotent delivery ledger.
-- Apply once using the SQL migration identity before enabling the scheduler.

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS email_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  weekly_market_updates BOOLEAN NOT NULL DEFAULT FALSE,
  consented_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS email_preferences_tenant_idx
  ON email_preferences (tenant_id);
CREATE INDEX IF NOT EXISTS email_preferences_opted_in_idx
  ON email_preferences (weekly_market_updates, updated_at);

CREATE TABLE IF NOT EXISTS email_delivery_logs (
  idempotency_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  report_week TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PROCESSING'
    CHECK (status IN ('PROCESSING', 'SENT', 'FAILED')),
  attempt_count INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count BETWEEN 1 AND 3),
  provider_message_id TEXT NULL,
  last_error TEXT NULL,
  last_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT email_delivery_user_week_uq UNIQUE (user_id, report_week)
);

CREATE INDEX IF NOT EXISTS email_delivery_status_idx
  ON email_delivery_logs (status, last_attempt_at);
CREATE INDEX IF NOT EXISTS email_delivery_tenant_idx
  ON email_delivery_logs (tenant_id, created_at);
