# Production hardening and research roadmap

This document records the reliability boundary between the current research prototype and a production-grade quantitative platform.

## Changes in this hardening branch

- Bootstrap administrator identities are configured with `BOOTSTRAP_ADMIN_EMAILS`; privileged email addresses are no longer embedded in source code.
- The PostgreSQL pool supports either `DATABASE_URL` or the existing discrete `SQL_*` settings.
- PostgreSQL TLS can be enabled explicitly with `SQL_SSL=true`. Keep certificate verification enabled unless the database provider documents a reason not to.
- Drizzle Kit now has a checked-in configuration and explicit generate, migrate, check, and push scripts.
- CI provisions an isolated PostgreSQL 16 service, applies the current schema to that disposable database, and runs the database integration suite.
- The generated `server.js` bundle is treated as build output, not source. `bun run build` creates it before `bun run start`.

## Important database migration boundary

The repository did not contain a versioned Drizzle migration history when this hardening work began. A migration configuration is not a substitute for a reviewed baseline migration.

For a new database:

1. Set `DATABASE_URL` or the `SQL_*` variables.
2. Run `bun run db:generate` and review the generated SQL under `drizzle/`.
3. Apply it with `bun run db:migrate`.
4. Commit the generated SQL and Drizzle metadata with the schema change.

For an existing database:

1. Take and verify a restorable backup.
2. Compare the live schema against `src/db/schema.ts` and reconcile drift.
3. Establish a baseline migration only after confirming that the existing tables and constraints match the baseline.
4. Do not run the first generated create-table migration against an already populated database without a deliberate baseline procedure.

`bun run db:push` is intended for disposable development/CI databases only. Do not use it as the production migration process.

## Data trust contract

The application contains deterministic reference/simulated market histories and fundamentals alongside live quote/provider integrations. These are different data classes and must never be silently blended.

Every research result intended for investment decisions should carry:

- Provider and dataset identifier.
- Retrieval time and market observation time.
- Exchange timezone and session convention.
- Currency and unit.
- Raw versus adjusted price basis and adjustment vintage.
- Availability/knowledge timestamp for point-in-time features.
- Coverage, missingness, stale-data status and validation results.
- Whether values are live, delayed, cached, reference, simulated or user supplied.

A live quote does not certify the historical price series, fundamentals, breadth, catalysts or universe membership used by a model. The deterministic reference datasets are useful for UI development, deterministic tests and demonstrations, but are not evidence of live investable opportunities or valid historical alpha.

Backtests must fail closed when required point-in-time data, corporate actions, universe membership or executable prices are unavailable. Do not replace missing observations with stale forward-filled prices.

## Recommended next research capabilities

### 1. Data observability and reconciliation
Add provider-level freshness SLOs, cross-vendor price/volume reconciliation, outlier quarantine, immutable raw snapshots, correction history and dataset quality scorecards.

### 2. Security master and corporate-action ledger
Use permanent instrument identifiers, ticker-history mapping, delisting and merger events, split/dividend cash ledgers, exchange calendars and point-in-time sector/industry classifications.

### 3. Model registry and controlled promotion
Persist model code hash, feature schema, training window, data snapshot IDs, parameters, random seeds, evaluation metrics, approval status and deployment history. Separate research, paper and production model stages.

### 4. Experiment tracking and multiple-testing controls
Record every experiment, including unsuccessful runs. Add Deflated Sharpe Ratio, Probability of Backtest Overfitting, Reality Check/SPA-style comparisons, false-discovery controls and experiment-family tracking.

### 5. Portfolio and execution realism
Add borrow/locate constraints where relevant, spread/market-impact models, auction and session rules, partial fills, capacity limits, turnover budgets, cash/FX funding, tax-lot support and stress scenarios. Keep simulated execution clearly separate from broker execution.

### 6. Risk and resilience
Add factor and sector stress tests, liquidity-at-risk, expected shortfall, gap risk, concentration limits, scenario libraries, circuit breakers, provider outage drills, backup restore tests and disaster-recovery objectives.

### 7. Operational governance
Add structured logs, distributed traces, metrics, alert routing, secrets rotation, least-privilege database roles, dependency/security scanning, SBOM generation and reproducible release artifacts.

## Release gates before calling this institutional production

- A reviewed, versioned migration history and tested rollback/forward recovery.
- CI that runs unit, property, numerical-reference, API and PostgreSQL integration tests.
- Independently verified market-data lineage and licensed historical coverage.
- Out-of-sample and paper-trading evidence with costs, capacity and uncertainty.
- Reproducible research runs from immutable data and code versions.
- Operational monitoring, restore drills and documented incident procedures.

Passing software tests demonstrates implementation consistency; it does not establish investment performance. Production promotion requires independent evidence.

## Additional research schema changes in the advanced research branch

The advanced research branch adds tenant-scoped `research_models` and `research_experiments` tables. The latter records completed, failed and aborted research runs; model versions are registered immutably and stage changes are audited. These schema additions are covered by ephemeral PostgreSQL CI tests, including tenant-isolation checks.

They are not yet a reviewed production migration. Before deploying this branch to an existing database, generate and review a Drizzle migration, compare it with the live schema, back up and verify restore, then apply through the production migration process. Do not use `db:push` against production.


## Advanced research promotion boundary

Research-to-paper transitions require a completed experiment record from the same tenant and dataset. Production promotion is deliberately blocked: caller-supplied booleans and free-form evidence IDs are not sufficient proof of independent data lineage, paper performance, security review or deployment readiness. Enable production promotion only after those attestations are backed by independently verifiable evidence and deployment controls. Registry stage changes never deploy artifacts or route live orders.
