# Quantitative quality and accuracy programme

This programme adds explicit, testable controls across six areas. It is a research-engineering hardening milestone, not an institutional certification or a guarantee of investment performance.

## 1. Data integrity and point-in-time lineage

### Implemented
- `POST /api/research/quality/data-audit` checks permanent security IDs, unique timezone-normalized security/session keys, strict per-security chronology, timezone-qualified timestamps, vendor, dataset, source-record and ISO currency metadata, OHLC relationships, positive adjusted close, non-negative volume, split-and-distribution adjustment basis/vintage, and bar/availability/ingestion cutoffs against a decision timestamp. Optional exchange-calendar expectations expose missing sessions.
- The audit reports point-in-time violations, malformed bars, duplicate bars, warnings and coverage.
- Existing point-in-time feature, label and membership archives remain the foundation for historical research.
- Audit evidence can be persisted to `quantitative_data_quality_runs` after migration 0006 is applied.

### Acceptance gates
- Zero duplicate permanent-ID/session keys.
- Zero feature or label records available after the simulated decision timestamp.
- Zero unexplained missing or stale observations in the evaluated sample; supply expected sessions by permanent ID to measure calendar completeness.
- Every price series must state currency, vendor, dataset ID, source-record ID, adjustment basis and adjustment vintage; the audit requires split-and-distribution-adjusted prices for total-return analysis.
- No current-constituent universe may be described as survivorship-free.

### Still external
The code cannot manufacture missing historical data, exchange calendars, permanent-ID reconciliation, distributions, delisted-security coverage or licensed vendor provenance. If expected sessions are not supplied, calendar gap completeness is explicitly marked unassessed. The current Yahoo public chart integration is not a licensed institutional history. The audit checks submitted metadata; it cannot independently prove a vendor's claims.

## 2. Statistical validation and selection bias

### Implemented
- `POST /api/research/quality/nested-walk-forward` remains a legacy diagnostic over precomputed candidate return streams.
- `POST /api/research/quality/nested-research` performs full nested portfolio simulation from point-in-time OHLCV and versioned universe membership. Every inner validation and outer test fold independently rebuilds momentum/volatility features, cross-sectional rankings, capped inverse-volatility weights, ADV filters, rebalance decisions, next-session open execution proxies, participation-limited partial fills, square-root impact estimates, transaction costs, slippage and terminal liquidation costs. Inner validation selects a predeclared strategy configuration; only untouched outer folds contribute to final OOS metrics.
- Fold-level selection, train/test boundaries, costs, slippage and aggregate OOS metrics are reported.
- The existing platform retains expanding walk-forward evaluation, label-availability purging, multiple-testing corrections and block-bootstrap research.

### Acceptance gates
- At least three non-overlapping OOS folds.
- All candidate series aligned to the same timestamp calendar.
- No test window used for parameter choice or candidate ranking.
- Purge length must cover the maximum overlapping label/holding horizon plus execution delay.
- Results reported net of conservative costs and slippage, with benchmark, cash and delisted assets where relevant.

### Important boundary
The end-to-end endpoint removes the precomputed-return-stream dependency for its supported long-only momentum/volatility strategy family. It still depends on caller-supplied point-in-time OHLCV, corporate-action-adjusted OHLC and historical membership provenance. Its opening-price execution is a synthetic adjusted-price proxy, not a raw exchange fill; partial fills use trailing 20-session ADV and square-root impact is stylised, not calibrated. It does not yet support shorting, leverage, FX, financing, order-book depth, intraday signals or arbitrary user-authored strategies. Terminal fold liquidation assumes complete closing execution and may understate capacity risk.

## 3. Mathematical and numerical verification

### Implemented
- `POST /api/research/quality/matrix-check` uses a Jacobi eigenvalue routine to report symmetry, eigenvalues, positive-semidefinite status and conditioning for matrices up to 50×50.
- The intercept-only factor baseline no longer attempts to build a zero-column covariance matrix.
- Covariance construction rejects non-finite, unaligned and undersized inputs.
- Deterministic tests cover positive-semidefinite and invalid matrices, chronology, edge cases and numerical invariants.

### Acceptance gates
- Compare core outputs against an independent trusted implementation over deterministic fixtures.
- Add property-based tests for scale invariance, translation invariance where appropriate, symmetry, weight sums, non-negative variance and return compounding.
- Fail closed on singular/ill-conditioned inputs rather than silently returning unstable weights.
- Record tolerances and solver convergence status in optimizer outputs.

### Still required
The Jacobi check is a diagnostic, not a full numerical library. Mean-variance and risk-parity optimizers now report covariance PSD/conditioning and weight-change or risk-contribution convergence diagnostics. Objective traces, turnover-aware constraints and independent solver parity tests remain outstanding.

## 4. Risk modelling

### Implemented
- `POST /api/research/quality/extreme-tail-risk` adds empirical VaR/expected-shortfall plus a Hill/peaks-over-threshold tail diagnostic when there are enough exceedances.
- Existing risk engines include historical tail metrics, covariance risk decomposition, Gaussian VaR diagnostics and explicit scenario shocks.

### Acceptance gates
- Report empirical and model-based tail estimates separately.
- Withhold EVT outputs when exceedance samples are too small.
- Test across crisis and calm regimes and across multiple thresholds.
- Add liquidity, gap, concentration, FX, funding, counterparty and market-impact scenarios before any operational risk use.

### Important boundary
The current EVT implementation is a screening estimate, not filtered EVT, a stable calibrated tail forecast, or a guarantee. Volatility clustering, threshold sensitivity and regime shifts can materially invalidate it.

## 5. Model governance and monitoring

### Implemented
- `POST /api/research/model-registry/challenger-review` checks timestamp-aligned paired OOS returns, non-overlapping fold windows that cover every paired observation, drawdown tolerance, PSI drift and data completeness.
- `POST /api/research/model-registry/governance-review` recomputes challenger gates server-side, requires explicit chronological non-overlapping OOS fold windows and a reviewer different from the registry submitter, and records an immutable canary-review or rejection decision.
- Drift alerts can be created, deduplicated, listed, acknowledged and resolved through tenant-scoped endpoints.
- Migration 0006 adds append-only data-quality evidence and model review history, registry submitter provenance, plus a durable drift-alert table.
- Tenant isolation is applied to persisted governance records by schema and every repository query.

### Acceptance gates
- Independent reviewer distinct from the model submitter.
- Champion/challenger evidence with immutable model/data/code fingerprints.
- Drift thresholds calibrated per feature and model; no universal PSI threshold is assumed sufficient.
- Canary deployment, monitoring SLOs, rollback artifact and documented kill switch before promotion.

### Still required
Scheduled feature/label evaluation and alert creation must be connected to the live model pipeline. The current challenger comparison uses a paired-return mean diagnostic and simple drawdown/PSI gates; it is not HAC-adjusted hypothesis testing or a complete model-risk approval. Reviewer UI, canary deployment and tested rollback orchestration remain operational gates.

## 6. Production engineering and CI

### Implemented
- CI now runs the new quality tests and static migration-order checks.
- CI provisions PostgreSQL 16, creates the minimum pre-existing application schema required by the SQL migration chain, applies migrations 0001–0006, and repeats the sequence to test idempotency.
- Type-check, backend/data-integrity tests, ML integration and production build remain required CI gates.

### Deployment requirements
1. Back up the target PostgreSQL database.
2. Apply migrations 0001–0006 in order using a migration identity. Migration 0006 is now required for durable data-audit history, submitter provenance, governance reviews and drift-alert lifecycle.
3. Verify schema and indexes, then run tenant-isolation and append-only tests.
4. Configure secrets and monitored vendor user-agent details in the deployment environment.
5. Run health, restore, load, rate-limit and security tests before production rollout.

### Still required
CI's disposable PostgreSQL fixture proves SQL syntax and migration idempotency against a minimal prerequisite schema. It does not prove compatibility with the actual production database, existing row distributions, permissions, backups, restore procedures or deployment topology. No production migration has been run by this change.

## New endpoints

All are mounted below `/api/research` and require authentication; quality and governance endpoints additionally require analyst/admin roles.

- `POST /quality/data-audit` and `GET /quality/data-audit`
- `POST /quality/nested-walk-forward` (legacy precomputed-return diagnostic)
- `POST /quality/nested-research` (end-to-end point-in-time nested portfolio simulation)
- `POST /quality/matrix-check`
- `POST /quality/extreme-tail-risk`
- `POST /model-registry/challenger-review`
- `POST /model-registry/governance-review` and `GET /model-registry/:modelId/:version/reviews`
- `POST /model-registry/drift-alerts` and `GET /model-registry/drift-alerts`
- `POST /model-registry/drift-alerts/:id/acknowledge` and `POST /model-registry/drift-alerts/:id/resolve`

## Release policy

A green CI run is necessary but not sufficient. Do not describe the platform as institutional-grade, production-approved, fully accurate or predictive until licensed point-in-time data, full end-to-end nested validation, independent numerical parity, production database integration, security review, restore testing and model governance operations have all passed documented acceptance gates.


## Independent challenger and governance workflow

The platform exposes paired champion/challenger review using exactly timestamp-aligned out-of-sample returns, 3–20 chronological non-overlapping fold windows, block-bootstrap evidence and drawdown/data-quality gates. Governance review persists an independent admin decision and rejects self-review by the original model submitter. Approval is explicitly canary-review-only; there is no automatic deployment or promotion.

Extreme-tail EVT is exposed as a diagnostic requiring at least 250 observations and a minimum exceedance count. It remains sensitive to threshold choice and tail sample size and must not be interpreted as a guaranteed loss bound.


## End-to-end nested portfolio research engine

The new `server/quant/nestedResearchEngine.ts` and authenticated `POST /api/research/quality/nested-research` endpoint implement chronological nested validation directly from OHLCV rather than accepting precomputed strategy returns:

1. Validate exchange sessions, permanent IDs, OHLC relationships, currency consistency, total-return adjustment basis/vintage, source lineage, source-record uniqueness and separate open/close availability and ingestion timestamps, and raw close × raw share-volume inputs for ADV calculations.
2. Reconstruct universe membership using only membership records known by each decision close; future-known membership revisions are not visible early.
3. Calculate trailing momentum, realized volatility and 20-session average dollar volume from complete point-in-time bars. Missing sessions are never forward-filled.
4. Rank the eligible cross-section, apply a minimum ADV filter, and calculate capped inverse-volatility weights under per-name and gross exposure caps.
5. Execute target changes at the next session open proxy. Sells are processed before buys; orders are capped by a configurable percentage of trailing ADV, with partial-fill and rejected-order accounting. Costs include per-side commissions/slippage assumptions plus a stylised square-root impact estimate.
6. Charge terminal liquidation costs at every validation/test boundary. Inner validation re-simulates every candidate; selection uses mean inner net Sharpe penalized by worst inner drawdown. The selected configuration is then rebuilt from cash and evaluated only on the untouched outer test window.
7. Require at least three contiguous, non-overlapping outer OOS folds and report fold rankings, benchmark-relative metrics, drawdown, turnover, fill ratios, estimated costs, lineage and explicit limitations.

The API accepts up to 15 assets and 1,000 sessions per request, uses a fail-closed, tenant-first distributed rate limit (user identity fallback) of two submissions per ten minutes, and enforces a 100-million estimated feature-work budget. The pure engine supports larger input batches only when they remain within the same deterministic compute budget. It currently supports one reporting currency and a predeclared long-only momentum/volatility strategy family. Total-return-adjusted OHLC opens are synthetic execution proxies; real raw-price fills, corporate-action cash ledgers, order-book depth, calibrated market impact, FX, shorting, leverage, financing and intraday execution are not represented. Point-in-time vendor metadata and universe history are validated as supplied, not independently authenticated. The output is research evidence, not an investment recommendation or guarantee.
