# PostgreSQL research registry

The branch now includes a PostgreSQL `pg` pool adapter, a serialized migration runner, transactional OHLCV/fundamental revision repositories and a reproducible research-run registry. It does **not** switch the existing portfolio/order JSON store or provider OHLCV/fundamental ingestion to PostgreSQL.

## Setup

1. Provision PostgreSQL and store `DATABASE_URL` in the server secret manager only. Never expose it through a `VITE_*` variable.
2. Install dependencies and run `bun run db:migrate` as a deployment step, not during each web-server boot.
3. Set `DATABASE_SSL=true` when the provider requires TLS. The adapter validates certificates.
4. Grant the migration role DDL permissions; use a separate least-privilege runtime role for the application.
5. Verify connection pooling, statement timeouts, backups, point-in-time recovery, restore drills and concurrent-write behavior before production traffic.

## Research registry

- `POST /api/research/runs` persists strategy/model versions, JSON configuration, dataset manifest, code commit, random seed and immutable input snapshot hashes in one transaction.
- `GET /api/research/runs/:runId` retrieves a persisted run.
- The API returns 503 when `DATABASE_URL` is absent; it does not silently fall back to in-memory storage.
- Migration `002_research_governance.sql` adds completion metadata, metrics, warnings, artifact hashes and model-validation events.

## Still not integrated

The market-bars and point-in-time-fundamentals repositories are implemented, including atomic revision replacement and point-in-time queries using both publication and ingestion cut-offs. Provider ingestion is not yet wired to call them, and the portfolio/order JSON store remains in place. User/tenant authorization, audit persistence, migration rollback/forward-repair tests and operational database health checks are still required. Do not interpret the presence of `DATABASE_URL` as proof that the database is ready.
