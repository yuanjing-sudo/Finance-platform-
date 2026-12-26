\set ON_ERROR_STOP on
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Minimal representation of the pre-existing Drizzle-owned base tables.
-- The raw SQL migration runner is responsible for evolving these tables and
-- creating the PIT archive, model store and registry extensions.
CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL
);

CREATE TABLE pit_fundamentals (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL,
  fiscal_period TEXT NOT NULL,
  filing_date TEXT NOT NULL,
  knowledge_date TEXT NOT NULL,
  revision_number INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
