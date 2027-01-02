import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const migrations = [
  "0001_weekly_market_email.sql",
  "0002_pit_research_archive.sql",
  "0003_live_research_pipeline.sql",
  "0004_model_intelligence_feature_store.sql",
  "0005_quantitative_platform_governance.sql",
  "0006_quality_governance_and_audit.sql",
  "0007_model_monitoring_evaluations.sql",
  "0008_continuous_excess_return_labels.sql",
  "0009_pit_source_ingestion_vintage.sql",
  "0011_research_experiment_run_ledger.sql"
];
for (const file of migrations) {
  const path = `sql/migrations/${file}`;
  assert.ok(existsSync(path), `Missing ordered migration: ${path}`);
  const sql = readFileSync(path, "utf8");
  assert.ok(sql.length > 100, `Migration unexpectedly empty: ${file}`);
  assert.ok(!/DROP TABLE\s+(?!IF EXISTS)/i.test(sql), `Destructive unguarded DROP TABLE in ${file}`);
}
const m2 = readFileSync("sql/migrations/0002_pit_research_archive.sql", "utf8");
assert.match(m2, /permanent_id/);
assert.match(m2, /available_at/);
assert.match(m2, /research_price_bars/);
const m4 = readFileSync("sql/migrations/0004_model_intelligence_feature_store.sql", "utf8");
assert.match(m4, /feature_available_at/);
assert.match(m4, /label_available_at/);
const m5 = readFileSync("sql/migrations/0005_quantitative_platform_governance.sql", "utf8");
assert.match(m5, /tenant_id/);
assert.match(m5, /model_monitoring_observations/);
const m6 = readFileSync("sql/migrations/0006_quality_governance_and_audit.sql", "utf8");
assert.match(m6, /reject_quantitative_audit_mutation/);
assert.match(m6, /model_governance_reviews/);
assert.match(m6, /model_drift_alerts/);
assert.match(m6, /registered_by/);
assert.match(m6, /resolved_by/);
assert.match(m6, /model_drift_one_open_metric_uq/);
const m8 = readFileSync("sql/migrations/0008_continuous_excess_return_labels.sql", "utf8");
assert.match(m8, /ADD COLUMN IF NOT EXISTS realized_excess_return/);
assert.match(m8, /UPDATE pit_model_labels/);
assert.match(m8, /SPLIT_AND_DISTRIBUTION_ADJUSTED/);
assert.match(m8, /label_available_at/);

console.log("✓ Ordered migration and governance integrity checks passed.");

const m7 = readFileSync("sql/migrations/0007_model_monitoring_evaluations.sql", "utf8");
assert.match(m7, /model_monitoring_evaluations/);
assert.match(m7, /UNIQUE \(tenant_id, model_id, model_version, observation_id\)/);
assert.match(m7, /model_monitoring_evaluations_append_only/);
assert.match(m7, /FOREIGN KEY \(tenant_id, model_id, model_version\)/);
assert.match(m7, /FOREIGN KEY \(tenant_id, observation_id\)/);

const m9 = readFileSync("sql/migrations/0009_pit_source_ingestion_vintage.sql", "utf8");
assert.match(m9, /source_ingested_at/);
assert.match(m9, /SET source_ingested_at = ingested_at/);

const m11 = readFileSync("sql/migrations/0011_research_experiment_run_ledger.sql", "utf8");
assert.match(m11, /research_experiments/);
assert.match(m11, /research_experiment_runs/);
assert.match(m11, /UNIQUE \(tenant_id, experiment_id, run_key\)/);
assert.match(m11, /data_manifest_sha256/);
assert.match(m11, /config_sha256/);
assert.match(m11, /result_sha256/);
assert.match(m11, /research_experiments_append_only/);
assert.match(m11, /research_experiment_runs_append_only/);
assert.match(m11, /FOREIGN KEY \(tenant_id, experiment_id\)/);
assert.match(m11, /ON DELETE SET NULL \(created_by\)/);
assert.match(m11, /CREATE OR REPLACE FUNCTION reject_quantitative_audit_mutation/);
assert.match(m11, /pg_trigger_depth\(\) > 1/);

assert.match(m11, /hash_version SMALLINT NOT NULL DEFAULT 1/);
assert.match(m11, /hash_version IN \(1, 2\)/);

assert.match(m11, /to_jsonb\(NEW\) - 'created_by'/);
assert.match(m11, /to_jsonb\(OLD\) - 'created_by'/);
assert.match(m11, /to_jsonb\(NEW\) -> 'created_by'/);

assert.match(m11, /ALTER TABLE research_experiments[\s\S]*DROP CONSTRAINT IF EXISTS research_experiments_tenant_id_created_by_fkey/);
assert.match(m11, /ALTER TABLE research_experiment_runs[\s\S]*DROP CONSTRAINT IF EXISTS research_experiment_runs_tenant_id_created_by_fkey/);
