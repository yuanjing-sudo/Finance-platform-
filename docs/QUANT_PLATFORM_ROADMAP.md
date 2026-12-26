# Quantitative Platform Engineering Roadmap

A serious quantitative research platform is measured by research validity, data lineage,
reproducibility, operational reliability, and risk controls—not by source-line count.
The milestones below prioritise correctness and evidence over adding code volume.

## P0 — Data correctness and reproducibility

- Licensed, point-in-time daily and intraday market data with exchange calendars,
  timezone/session handling, split/dividend adjustment policies, delisting returns,
  symbol history and permanent security identifiers.
- Immutable raw-data landing zone, normalized canonical bars, correction/revision
  history, source timestamps, ingestion timestamps, and deterministic data hashes.
- Explicit missing-session, stale-quote, duplicate, bad-tick, halted-security and
  corporate-action quality flags. Do not silently forward-fill prices.
- Point-in-time fundamentals, estimates, analyst revisions, filings and corporate
  events; distinguish announcement time from fiscal period end and ingestion time.
- Independent indicator formula parity fixtures against pinned reference-library
  versions, with documented differences in initialization and lookback conventions.

## P1 — Research validity

- Event-study engine with event definitions, control groups, benchmark adjustment,
  overlapping-event handling, confidence intervals and multiple-testing correction.
- Factor library with point-in-time construction, winsorisation, sector/industry
  neutralisation, lag rules, missing-data policies and factor attribution.
- Backtest protocol that prevents look-ahead, survivorship, selection, leakage and
  rebalancing errors; include delisted securities and point-in-time universes.
- Purged and embargoed walk-forward evaluation, nested model selection, untouched
  final holdout, realistic transaction costs, slippage, borrow fees and capacity.
- Robustness matrix across time periods, sectors, market regimes, liquidity buckets,
  parameter perturbations and alternative data vintages.
- Research registry for hypotheses, code/data hashes, configs, random seeds,
  metrics, reviewer decisions and reproducible experiment reruns.

## P2 — Portfolio construction and risk

- Portfolio optimisers with explicit constraints, turnover penalties, liquidity
  limits, sector/factor exposure limits and concentration controls.
- Risk models for covariance, factor exposures, stress scenarios, drawdowns,
  tail risk, liquidity shocks, gap risk and correlated positions.
- Pre-trade and post-trade controls, exposure checks, price collars, order-state
  reconciliation, kill switches and immutable audit logs (paper trading first).
- Benchmark-relative attribution, transaction-cost analysis and capacity analysis.

## P3 — Production research operations

- Data/model observability: freshness, coverage, drift, calibration, prediction
  stability, failures, latency, cost and alerting.
- Versioned feature definitions and point-in-time feature store shared by training
  and inference; explicit training-serving parity tests.
- Model registry, champion/challenger evaluation, rollback and approval gates.
- Service-level objectives, retries, idempotency, rate limits, tenant isolation,
  secrets management, disaster recovery and restore drills.
- Independent security review, access control, audit retention and documented
  research governance.

## P4 — Broader asset coverage

- Multi-asset pricing and calendars for equities, ETFs, FX, rates, futures, options
  and digital assets, each with instrument-specific conventions and risk models.
- Options surface construction, volatility term/skew analytics, Greeks, exercise
  and assignment modelling, and volatility backtesting.
- Fixed-income curve construction, duration/convexity, spread analytics and
  scenario repricing.
- Portfolio-level cross-asset stress testing and currency exposure attribution.

## Definition of done

A feature is complete only when it has:
1. A written specification and explicit assumptions.
2. Deterministic unit tests and independent reference checks where applicable.
3. Data-quality and failure-mode handling.
4. Reproducible integration tests and CI coverage.
5. Monitoring, provenance and user-facing limitations.
6. Evidence that it works on representative historical and current datasets.

The platform should grow by completing these controls and research capabilities.
A 500,000-line target is not an engineering acceptance criterion and would create
pressure to add duplicated, unreviewable code without improving research quality.
