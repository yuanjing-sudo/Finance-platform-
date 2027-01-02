-- Keep audit rows immutable during normal application operation while permitting
-- referential cleanup when a tenant/user is deleted. PostgreSQL executes FK
-- cascade row triggers at a nested trigger depth; direct DELETE remains blocked.
CREATE OR REPLACE FUNCTION reject_quantitative_audit_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'quantitative audit records are append-only outside referential cleanup';
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION reject_quantitative_audit_mutation() IS
  'Rejects direct UPDATE/DELETE of audit rows while allowing nested FK cascade deletes for privacy and tenant lifecycle cleanup.';
