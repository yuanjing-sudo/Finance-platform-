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
  "0012_agent_research_memory.sql",
  "0013_audit_cascade_privacy.sql"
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
console.log("✓ Ordered migration and governance integrity checks passed.");

const m7 = readFileSync("sql/migrations/0007_model_monitoring_evaluations.sql", "utf8");
assert.match(m7, /model_monitoring_evaluations/);
assert.match(m7, /UNIQUE \(tenant_id, model_id, model_version, observation_id\)/);
assert.match(m7, /model_monitoring_evaluations_append_only/);
assert.match(m7, /FOREIGN KEY \(tenant_id, model_id, model_version\)/);
assert.match(m7, /FOREIGN KEY \(tenant_id, observation_id\)/);


const m12 = readFileSync("sql/migrations/0012_agent_research_memory.sql", "utf8");
assert.match(m12, /agent_research_runs/);
assert.match(m12, /tenant_id TEXT NOT NULL REFERENCES tenants\(id\) ON DELETE CASCADE/);
assert.match(m12, /user_id TEXT NOT NULL REFERENCES users\(id\) ON DELETE CASCADE/);
assert.match(m12, /agent_research_runs_append_only/);
const m13 = readFileSync("sql/migrations/0013_audit_cascade_privacy.sql", "utf8");
assert.match(m13, /CREATE OR REPLACE FUNCTION reject_quantitative_audit_mutation/);
assert.match(m13, /pg_trigger_depth\(\) > 1/);
assert.match(m13, /TG_OP = 'DELETE' AND pg_trigger_depth\(\) > 1/);
assert.match(m13, /to_jsonb\(NEW\) - 'created_by'/);
assert.match(m13, /to_jsonb\(OLD\) - 'created_by'/);
assert.match(m13, /to_jsonb\(NEW\) -> 'created_by'/);
assert.match(m13, /IS DISTINCT FROM 'null'::jsonb/);
assert.doesNotMatch(m13, /IF TG_OP = 'UPDATE' THEN RETURN NEW/);
assert.match(m13, /quantitative audit records are append-only/);
assert.match(m13, /RETURN OLD/);
assert.match(m13, /RAISE EXCEPTION/);
console.log("✓ Research memory privacy-cascade migration checks passed.");

assert.match(m13, /users_tenant_id_id_uq/);
assert.match(m13, /agent_research_runs_tenant_user_fk/);
assert.match(m13, /FOREIGN KEY \(tenant_id, user_id\) REFERENCES users \(tenant_id, id\) ON DELETE CASCADE/);
assert.match(m13, /user\/tenant ownership mismatch/);

assert.match(m13, /content_hash_version SMALLINT NOT NULL DEFAULT 1/);
assert.match(m13, /content_hash_version IN \(1, 2\)/);
