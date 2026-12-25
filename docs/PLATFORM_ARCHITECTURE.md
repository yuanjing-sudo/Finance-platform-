# Meridian Terminal — Platform Architecture

## Product objective
Build one coherent institutional-style research terminal. Research, market data, quantitative models and portfolio analytics must share validated, timestamped data contracts. The current implementation is a research/demo environment; it is not a production broker or an investment recommendation service.

## Non-negotiable engineering principles
1. **Truthful data labels:** every market datum carries provider, instrument, currency, observation time, ingestion time and live/simulated status where available.
2. **Fail closed:** stale, missing, simulated, unverified or malformed data cannot silently become a live research signal.
3. **Point-in-time correctness:** historical research and backtests must use information available at the simulated decision time; no survivorship or look-ahead leakage.
4. **Explainability:** scores expose components, inputs, timestamps, assumptions and reasons for penalties.
5. **Reproducibility:** persist model version, configuration, dataset version and run identifier for every backtest or generated research report.
6. **Separation of concerns:** provider adapters, normalized domain models, quantitative services, AI orchestration, API routes and UI remain independently testable.
7. **Research before execution:** any future paper workflow must have explicit sizing, buying-power checks, idempotency, order-state tracking and auditable events.
8. **Security by default:** secrets remain server-side; validate inputs, rate-limit expensive operations, redact logs and never expose provider credentials to the browser.

## Current architecture
- **Web application:** React/TypeScript terminal; server state fetched through typed API contracts.
- **API layer:** Express routes, request validation and structured errors.
- **Market data:** Yahoo Finance, CoinGecko, Coinbase, Binance and optional licensed/keyed providers; normalization and provider-health checks.
- **Quant services:** factor research, technical features, setup ranking, event studies and portfolio analytics.
- **AI research:** Gemini-backed research workflows; source-grounding and citation quality require further hardening.
- **Persistence:** current JSON state store is a prototype and is not a transactional production database.

## Data integrity contract
- Provider configuration is not evidence of a successful feed.
- A provider is LIVE only when it reports a successful sync, has accepted records and the sync is within the freshness threshold.
- A future-dated, invalid, empty or stale timestamp fails closed.
- Quote prices must be finite and positive; symbols are normalized; crossed bid/ask books are rejected.
- Cross-venue dispersion is descriptive only and must not be represented as an executable arbitrage opportunity.
- The static reference snapshot remains SIMULATED even when independent live providers are available.

## Delivery sequence
### Phase 1 — Integrity and foundations
- Surface feed health and simulated/live status through the API.
- Define normalized market-data contracts and provider interfaces.
- Add automated tests for freshness, provenance and fail-closed behavior.

### Phase 2 — Reliable data plane
- Add durable time-series storage for accepted quotes and OHLCV.
- Handle retries, rate limits, gaps, duplicate events and provider-specific clocks.
- Add historical point-in-time fundamentals and source provenance.

### Phase 3 — Quant research
- Audit every feature for look-ahead leakage and survivorship bias.
- Add walk-forward and out-of-sample evaluation, realistic costs, delisted securities and benchmark comparisons.
- Calibrate ranking scores and report uncertainty rather than presenting scores as probabilities.

### Phase 4 — Research intelligence
- Ground AI reports in retrieved filings, transcripts and timestamped market records.
- Store citations, source snapshots, model versions and prompt versions.
- Separate extracted facts, model interpretations and unresolved questions.

### Phase 5 — Portfolio and paper workflows
- Move JSON state to a transactional database with migrations.
- Implement a ledger, idempotent paper-order submission and reconciliation.
- Add exposure limits, kill switches, audit logs and deterministic tests.

### Phase 6 — Production readiness
- Authentication/authorization, secrets management, backups, observability and incident playbooks.
- Load/security testing, deployment automation and rollback procedures.

## Known limitations
The static market snapshot and generated historical bars are simulated reference data. Live public-provider endpoints are opportunistic integrations, not institutional-grade consolidated feeds. The current server has in-memory caches and JSON persistence; it does not yet provide durable market-data history, guaranteed uptime, exchange-grade sequencing or production execution controls.

## Provider runtime resilience
The provider runtime uses bounded request timeouts, a small retry budget for transient HTTP/network failures, capped Retry-After handling and per-provider circuit breakers. Repeated upstream failures open a circuit; after cooldown, one half-open probe is admitted. HTTP 4xx responses other than retryable rate-limit/timeout classes do not trip the breaker. Provider health and resilience are separate dimensions: a reachable provider can still have stale or zero accepted data.


## Research data plane — implementation status

The research-data-plane branch adds independently testable foundations:
- `server/data/normalizedOhlcv.ts` validates normalized OHLCV bars, canonicalizes symbols/currencies, rejects invalid OHLC relationships, deduplicates provider/symbol/interval/time keys, prefers the latest-ingested revision and reports time-series gaps.
- `server/data/pointInTimeFundamentals.ts` filters observations by both public publication time and system ingestion time, then resolves restatements without leaking later revisions into earlier historical decisions.
- `server/quant/walkForwardEvaluation.ts` provides a chronological holdout with a purged training boundary, transaction-cost/slippage deductions and descriptive train/test metrics.
- `server/db/migrations/001_research_data_plane.sql` defines PostgreSQL tables and indexes for bar history, fundamental observations, reproducible research runs and run-input manifests.

### Persistence rollout boundary

The branch now includes the PostgreSQL `pg` driver, a serialized one-shot migration runner (`bun run db:migrate`), transactional market-bar and point-in-time-fundamental repositories with immutable revision rows, and a transactional research-run registry. `POST /api/research/runs` stores model/strategy versions, config, dataset manifest, code commit, random seed and immutable input hashes; `GET /api/research/runs/:runId` retrieves it. The API fails closed with 503 when DATABASE_URL is absent. The repositories are implemented but provider ingestion has not yet been switched over to call them. This does not yet replace the JSON portfolio/order store. Provision a managed database, run migrations explicitly, configure least-privilege roles, backups and restore drills before production use.

### Backtest interpretation

The new walk-forward evaluator is a leakage-aware evaluation primitive, not a complete portfolio simulator. It requires upstream scores to be point-in-time feature-safe and does not model overlapping positions, capital allocation, borrow, corporate actions, delistings or intraday execution. It intentionally does not calculate Sharpe from irregular trade-level returns; use the periodic portfolio-return analytics endpoint for risk-adjusted ratios.


## Quantitative research and API hardening — current branch

The research API now exposes two separate statistical contracts:
- `POST /api/research/performance` accepts a dated periodic portfolio return series and calculates geometric total/annualized return, annualized volatility, sample-gated Sharpe, Newey–West autocorrelation-adjusted Sharpe and Sortino, drawdown, Calmar, historical VaR/CVaR, distribution shape and explicit sample warnings.
- `POST /api/research/walk-forward` runs expanding-window, non-overlapping test folds and purges training labels not available before each test window. It deliberately does not report Sharpe from irregular trade-level observations.

The event-driven backtest now marks open holdings to market daily, tracks a cash ledger, accounts for entry and exit friction on both sides, and liquidates training positions at the in-sample/out-of-sample boundary. Daily NAV returns therefore include unrealized P&L rather than only realized exits.

### Operational controls

The Express API adds request IDs, structured latency/status logs without request-body logging, baseline security headers, bounded in-process rate limits, centralized sanitized error handling, liveness and readiness endpoints. The readiness endpoint remains degraded until durable persistence is actually integrated; setting a database environment variable alone is not considered proof of readiness.

### Important production gaps

The rate limiter is process-local and must be replaced by a shared gateway/Redis control for multi-instance deployments. Authentication, tenant authorization, durable transactional storage, database connection verification, secrets rotation, external observability, audit-event persistence, corporate-action adjusted/delisted universes, licensed point-in-time datasets, and independent model validation remain prerequisites for institutional production use. The supplied demo snapshot remains simulated.


## Quantitative attribution, validation and reproducibility — current branch

- `POST /api/research/factor-model` performs multivariate OLS attribution, reports factor betas, bootstrap percentile intervals, R-squared, annualized residual volatility, tracking error, information ratio and rolling factor exposures. It validates sample size and singular designs. IID bootstrap intervals are explicitly caveated; block bootstrap is needed where serial dependence matters.
- `POST /api/research/validation` reports bootstrap confidence intervals for mean returns, regime-sliced performance stability, Holm family-wise error adjustments and Benjamini–Hochberg q-values for the submitted test family.
- `POST /api/research/monte-carlo` runs a deterministic circular moving-block bootstrap over portfolio returns, preserving short-run serial dependence and reporting terminal-value quantiles and drawdown probabilities. It is an alternative to the simplified GBM scenario in the legacy stress panel, not a calibrated multi-asset model.
- `server/db/migrations/002_research_governance.sql` adds model-validation events and artifact-hash records. The research-run API writes its run and input lineage atomically.
- Monte Carlo stress testing remains a separate existing module. It uses a simplified seeded GBM reference model, not calibrated multivariate fat-tail dynamics; its results must not be presented as forecasts.

### Remaining institutional controls

The PostgreSQL adapters now persist market-data revisions and research-run manifests, but provider ingestion is not yet wired into those repositories and the portfolio/order store remains JSON-backed. Append-only audit trails, authentication and tenant isolation, a shared distributed rate limiter, database readiness probes, block-bootstrap factor-coefficient intervals (the current coefficient intervals use IID resampling), robust/HAC factor standard errors, a multivariate correlated-asset Monte Carlo engine, explicit model-comparison registries and independent validation are still outstanding. No real market-data license or point-in-time delisted-security universe is bundled. CI must pass before treating this branch as merge-ready.


## Portfolio risk research engine

The `POST /api/research/portfolio-risk` endpoint accepts aligned per-asset periodic simple-return histories and portfolio weights. It computes a configurable diagonal-target covariance shrinkage estimate, annualized covariance/correlation matrices, portfolio volatility, EWMA portfolio volatility, historical VaR/CVaR, diversification ratio, marginal and component volatility contributions, and deterministic user-supplied stress scenarios. Input bounds limit assets, observations, gross exposure and scenario counts. The estimator explicitly labels its limitations: the shrinkage intensity is user-configured (not estimated Ledoit-Wolf), EWMA is a portfolio-level recursion rather than a full multivariate EWMA covariance model, and historical tail estimates are sample-dependent. It is a research calculation endpoint, not an execution or allocation recommendation.
