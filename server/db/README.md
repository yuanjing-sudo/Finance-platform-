# Market-data persistence

This integration adds normalized OHLCV and point-in-time fundamental persistence on the platform's existing PostgreSQL pool (`src/db/index.ts`). It does not create a second runtime pool.

## Apply migrations

Run `bun run db:migrate:server` as a deployment step, not during web-server startup (`db:migrate:market-data` remains a compatibility alias). The runner uses the same connection configuration as the application, supports either `DATABASE_URL` or the `SQL_HOST/SQL_PORT/SQL_USER/SQL_PASSWORD/SQL_DB_NAME` settings, serializes migration runners with a PostgreSQL advisory lock, and records applied files in `schema_migrations`.

The runtime role needs DML permissions on `market_bars` and `fundamental_observations`; use a separate migration role for DDL where possible. Back up and verify restore before applying to an existing database.

## Data contract

- OHLCV rows are validated for positive prices, OHLC consistency, explicit timezone timestamps, observation/ingestion ordering and bounded batch size.
- Duplicate bars are reconciled deterministically. A later ingestion revision supersedes the prior current revision atomically; prior revisions remain available.
- Point-in-time fundamental selection applies both publication-time and ingestion-time cutoffs, so late-arriving records and restatements cannot leak into earlier decisions.
- Wall-clock gap detection is not an exchange calendar. It must not be interpreted as proof of missing trading sessions.
- Yahoo daily bars are normalized as USD only for the current US-equity/index universe. Do not reuse this adapter for non-USD instruments without provider currency metadata.

Provider ingestion persists accepted Yahoo bars when database configuration exists. If storage is unconfigured, the in-memory UI path remains available and persistence is explicitly skipped. If configured storage fails, the failure is surfaced in provider status rather than being represented as durable success.

## Immutable experiment ledger

Migration `002_research_experiment_run_ledger.sql` creates tenant-scoped experiment definitions and immutable terminal run records. The authenticated recorder API stores canonical data/config/result fingerprints, code revision, metrics and artifact metadata. Direct UPDATE/DELETE is rejected by database triggers, except the narrowly scoped creator-anonymization action required for privacy cleanup. Apply migrations before using the recorder endpoints.
