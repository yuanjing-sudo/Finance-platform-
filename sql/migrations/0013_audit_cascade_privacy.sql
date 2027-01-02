-- Keep audit rows immutable while permitting narrowly scoped privacy cleanup.
-- Nested FK cascade DELETE is allowed. Nested UPDATE is allowed only when the
-- sole change is clearing a nullable created_by FK via ON DELETE SET NULL.
-- Keep audit rows immutable while permitting narrowly scoped privacy cleanup.
-- Nested FK cascade DELETE is allowed. Nested UPDATE is allowed only when the
-- sole change is clearing a nullable created_by FK via ON DELETE SET NULL.
CREATE OR REPLACE FUNCTION reject_quantitative_audit_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1 THEN
    IF (to_jsonb(NEW) - 'created_by') = (to_jsonb(OLD) - 'created_by')
       AND (to_jsonb(OLD) ? 'created_by')
       AND (to_jsonb(OLD) -> 'created_by') IS DISTINCT FROM 'null'::jsonb
       AND (to_jsonb(NEW) -> 'created_by') = 'null'::jsonb THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'quantitative audit records are append-only';
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION reject_quantitative_audit_mutation() IS
  'Rejects direct UPDATE/DELETE and all non-privacy updates; permits nested FK cascade DELETE and only a nested ON DELETE SET NULL change to created_by.';

-- The memory row's tenant and user references must describe the same tenant.
-- A simple pair of independent FKs would allow a valid user from tenant B to be
-- attached to a research record owned by tenant A.
CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_id_id_uq ON users (tenant_id, id);

ALTER TABLE agent_research_runs
  DROP CONSTRAINT IF EXISTS agent_research_runs_user_id_fkey;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM agent_research_runs r
    LEFT JOIN users u ON u.id = r.user_id AND u.tenant_id = r.tenant_id
    WHERE u.id IS NULL
  ) THEN
    RAISE EXCEPTION 'agent_research_runs contains a user/tenant ownership mismatch';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agent_research_runs_tenant_user_fk'
      AND conrelid = 'agent_research_runs'::regclass
  ) THEN
    ALTER TABLE agent_research_runs
      ADD CONSTRAINT agent_research_runs_tenant_user_fk
      FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS agent_research_runs_tenant_user_idx
  ON agent_research_runs (tenant_id, user_id, created_at DESC);


ALTER TABLE agent_research_runs
  ADD COLUMN IF NOT EXISTS content_hash_version SMALLINT NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agent_research_runs_content_hash_version_ck'
      AND conrelid = 'agent_research_runs'::regclass
  ) THEN
    ALTER TABLE agent_research_runs
      ADD CONSTRAINT agent_research_runs_content_hash_version_ck
      CHECK (content_hash_version IN (1, 2));
  END IF;
END $$;
