# PostgreSQL research data plane

This directory contains database migration artifacts. The application does **not** connect to PostgreSQL yet.

## Provisioning checklist

1. Provision a managed PostgreSQL instance in the target environment.
2. Store the connection URL in the deployment secret manager; never expose it to Vite/client environment variables.
3. Select and add a PostgreSQL driver and connection-pool library after validating runtime compatibility.
4. Add a migration runner and apply SQL migrations as a deployment step, not on every web-server boot.
5. Implement repository interfaces for OHLCV and fundamentals. Use transactions for revision replacement and preserve prior rows.
6. Configure TLS, least-privilege database roles, statement timeouts, pool limits, backups and point-in-time recovery.
7. Run migration, rollback/forward-repair, concurrency and restore tests before routing production traffic.

## Revision semantics

- `market_bars` uses a natural provider/symbol/interval/time key and an `is_current` marker. An ingestion transaction should mark the prior current row false and insert the new revision true atomically.
- `fundamental_observations` preserves provider/source revisions. Point-in-time queries must filter on both `published_at` and `ingested_at`, not merely `period_end`.
- `research_runs` stores the strategy/model versions, config, dataset manifest, code commit and random seed. The manifest should identify immutable input snapshots by content hash.

Do not enable TimescaleDB or another extension without confirming it is available on the selected managed service. Plain PostgreSQL indexes are the baseline.
