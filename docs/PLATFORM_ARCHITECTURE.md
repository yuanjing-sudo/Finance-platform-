# Meridian Terminal — Platform Architecture

## Product objective
Build one coherent institutional-grade research and trading intelligence platform. Research, market data, quantitative models, portfolio risk and paper execution must share validated, timestamped data contracts.

## Non-negotiable engineering principles
1. **Truthful data labels:** every market datum carries provider, instrument, currency, observation time, ingestion time and simulation/live status.
2. **Fail closed:** stale, missing, simulated or unverified data cannot silently become a live trading signal.
3. **Point-in-time correctness:** historical research and backtests must use information available at the simulated decision time; no survivorship or look-ahead leakage.
4. **Explainability:** scores expose components, inputs, timestamps, assumptions and reasons for penalties.
5. **Reproducibility:** persist model version, configuration, dataset version and run identifier for every backtest or generated research report.
6. **Separation of concerns:** provider adapters, normalized domain models, quantitative services, AI orchestration, API routes and UI remain independently testable.
7. **Risk before execution:** paper orders require explicit sizing, buying-power checks, idempotency, order-state tracking and an auditable event history.
8. **Security by default:** secrets remain server-side; validate inputs, rate-limit expensive operations, redact logs and never expose provider credentials to the browser.

## Target architecture
- **Web application:** React/TypeScript terminal; server state fetched through typed API contracts.
- **API layer:** versioned Express routes, request validation, authentication boundary, rate limiting and structured errors.
- **Market data:** provider adapters -> normalization -> validation -> durable time-series storage -> cache/pub-sub.
- **Fundamentals and events:** SEC/company filings, earnings, corporate actions and catalyst sources with source-level provenance.
- **Quant services:** factor research, technical features, setup ranking, event studies, portfolio analytics and walk-forward backtests.
- **AI research:** retrieval-grounded agents that cite source records; AI may summarize evidence but must not fabricate missing values.
- **Portfolio/execution:** portfolio ledger, paper broker adapter, order state machine, risk checks and immutable audit events.
- **Operations:** health/readiness endpoints, metrics, tracing, data-quality alerts, migrations and CI.

## Delivery sequence
### Phase 1 — Integrity and foundations
- Surface feed health and simulated/live status through the API.
- Define normalized market-data contracts and provider interfaces.
- Add automated tests for freshness, provenance and fail-closed behavior.
- Establish environment validation and CI gates.

### Phase 2 — Reliable data plane
- Add a real market-data provider behind an adapter (credentials configured by the repository owner).
- Persist OHLCV and corporate actions; handle retries, rate limits, gaps and duplicate events.
- Add historical point-in-time fundamentals and source provenance.

### Phase 3 — Quant research
- Audit every feature for look-ahead leakage and survivorship bias.
- Add walk-forward and out-of-sample evaluation, realistic costs, delisted securities and benchmark comparisons.
- Calibrate ranking scores and report uncertainty rather than presenting scores as probabilities.

### Phase 4 — Research intelligence
- Ground AI reports in retrieved filings, transcripts and timestamped market records.
- Store citations, source snapshots, model versions and prompt versions.
- Separate extracted facts, model interpretations and unresolved questions.

### Phase 5 — Portfolio and paper execution
- Move JSON state to a transactional database with migrations.
- Implement ledger-based positions/cash, idempotent order submission and broker reconciliation.
- Add exposure limits, kill switches, audit logs and deterministic paper-trading tests.

### Phase 6 — Production readiness
- Authentication/authorization, secrets management, backups, observability and incident playbooks.
- Load/security testing, deployment automation and rollback procedures.

## Current known limitation
The existing server/data/marketData.ts labels its dataset as a simulated reference snapshot and generates deterministic OHLCV bars. Until a verified provider is integrated and the feed-health endpoint reports LIVE, all market outputs must be treated as research/demo data, not actionable live quotes or signals.
