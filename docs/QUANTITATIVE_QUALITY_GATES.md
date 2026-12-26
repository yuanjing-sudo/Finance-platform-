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
- `POST /api/research/quality/nested-walk-forward` remains a legacy diagnostic over precomputed return streams.
- `POST /api/research/quality/nested-research` runs a full nested portfolio simulation from point-in-time OHLCV and versioned universe membership. Every inner validation and outer test fold independently rebuilds momentum/volatility features, cross-sectional rankings, capped inverse-volatility weights, a 20-session average-dollar-volume filter, rebalance decisions, next-session open execution proxies, ADV participation-limited partial fills, square-root impact estimates, turnover, per-side transaction costs/slippage and terminal liquidation costs. Inner validation selects a predeclared strategy configuration; only untouched outer folds contribute to final OOS metrics.
- Fold-level selection, train/test boundaries, costs, slippage and aggregate OOS metrics are reported.
- Each experiment returns a SHA-256 fingerprint over canonicalized input, an engine version and an explicit deterministic feature-window/asset/session compute-budget estimate (including the maximum candidate lookback); requests exceeding the fixed 25-million-operation worker budget fail before simulation starts.
- The existing platform retains expanding walk-forward evaluation, label-availability purging, multiple-testing corrections and block-bootstrap research.

### Acceptance gates
- At least three non-overlapping OOS folds.
- Experiment inputs must be reproducibly fingerprinted, and worst-case candidate × fold × universe work must be bounded before execution.
- All candidate series aligned to the same timestamp calendar.
- No test window used for parameter choice or candidate ranking.
- Purge length must cover the maximum overlapping label/holding horizon plus execution delay.
- Results reported net of conservative costs and slippage, with benchmark, cash and delisted assets where relevant.

### Important boundary
The new end-to-end endpoint removes the precomputed-return-stream dependency for its supported momentum/volatility long-only strategy family. It still depends on caller-supplied, point-in-time OHLCV, corporate-action-adjusted OHLC and historical membership provenance. Its opening-price execution is a synthetic adjusted-price proxy, not a raw exchange fill; partial fills are capped using trailing 20-session ADV and square-root impact is a stylised, uncalibrated estimate. It does not yet support shorting, leverage, FX, financing, order-book depth, intraday signals or arbitrary user-authored strategies. Terminal fold liquidation assumes a complete closing execution, which may understate capacity risk. Independent data-vendor provenance and production-scale validation remain external gates.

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
Scheduled evaluation of recorded monitoring snapshots and durable alert creation are now connected through a CRON_SECRET-protected job and immutable per-observation ledger. The upstream producer must still compute matured-label AUC/Brier/calibration and feature PSI from valid predictions/features; the scheduler does not invent these measurements. The challenger comparison now reports both a paired moving-block bootstrap interval and a fold-aware Newey–West HAC interval with a Bartlett kernel. HAC autocovariances are computed within each declared outer OOS fold and never bridge fold boundaries; the automatic bandwidth is capped by the shortest fold. Per-fold mean differences, positive-observation shares, compounded difference diagnostics and positive-mean-fold share expose heterogeneity that a pooled mean can hide. The HAC interval uses asymptotic normal critical values and remains unreliable with few folds, structural breaks or heavy tails; it is not a finite-sample significance certificate or a complete model-risk approval. The non-inferiority margin and drawdown/PSI gates remain governance heuristics. Reviewer UI, canary deployment and tested rollback orchestration remain operational gates.

### Forecast calibration, regime transfer and sequential deterioration diagnostics

- `POST /api/research/quality/forecast-calibration` evaluates matured binary forecasts using Brier score, log loss, tie-corrected rank AUC, equal-frequency reliability bins, ECE/MCE and a diagnostic logistic calibration intercept/slope.
- `POST /api/research/quality/regime-transfer` reports the same metrics by caller-supplied regime, compares each regime's Brier/AUC with pooled metrics and identifies the weakest regime by Brier score.
- `POST /api/research/quality/sequential-forecast-drift` runs one-sided standardized Brier-loss CUSUM, EWMA and Page-Hinkley-style monitoring against an explicit frozen baseline loss mean and standard deviation, with sparse traces and first-signal indices.
- All three endpoints require prediction availability before the forecast timestamp, strictly chronological forecast timestamps, matured labels and an explicit evaluation cutoff. They reject invalid probabilities, outcomes, timestamps and insufficient samples.
- The sequential monitors require caller-supplied baseline loss mean, baseline loss standard deviation and thresholds; the standardization scale is not estimated from the evaluation window. No universal thresholds or automatic suspension decisions are embedded.

#### Interpretation and limits

AUC measures ranking, not probability quality. Brier/log loss are proper scoring rules; reliability bins and ECE/MCE are sample- and bin-dependent. Logistic calibration is estimated on the evaluation sample for diagnosis only and is not evidence of out-of-sample recalibration. Regime labels are supplied by the caller and must be constructed from information available at the time; ex-post labels create look-ahead bias. Regime comparisons share pooled observations and are not independent hypothesis tests.

CUSUM, EWMA and Page-Hinkley-style signals are sequential screening alerts, not p-values or proof of structural change. Their false-alarm rates depend on serial dependence, seasonality, class prevalence, label overlap and the baseline population. Thresholds must be calibrated by simulation on the intended data-generating process. No model is automatically retrained, promoted, disabled or rolled back.

### Immutable experiment reproducibility archive

- Successful end-to-end nested-research runs are archived in `quantitative_research_experiments` with the full validated input, complete result, engine version, canonical input SHA-256, candidate-family SHA-256, source dataset IDs, compute-budget evidence, tenant and submitting user.
- `GET /api/research/quality/experiments` lists the authenticated tenant's recent experiment records; `GET /api/research/quality/experiments/:id` retrieves the full input/result evidence under the same tenant boundary.
- Migration 0008 creates tenant/time and fingerprint indexes and an append-only trigger using the quantitative audit mutation guard. Repeated identical experiments are retained as separate execution records rather than silently deduplicated.
- The nested-research endpoint returns success only after the experiment archive insert succeeds; a persistence failure returns an explicit 503 rather than presenting an unarchived run as a completed reproducible experiment.

The archive preserves the submitted input, not the external vendor's historical database itself. Source dataset IDs and input fingerprints provide lineage and integrity evidence but do not independently authenticate vendor data, prevent a vendor from changing a dataset behind an identifier, or guarantee future reproducibility unless the source snapshots remain accessible. Database retention, backup and access-control policies remain operational responsibilities.

## 6. Production engineering and CI

### Implemented
- CI now runs the new quality tests and static migration-order checks.
- CI provisions PostgreSQL 16, creates the minimum pre-existing application schema required by the SQL migration chain, applies migrations 0001–0007, and repeats the sequence to test idempotency.
- Type-check, backend/data-integrity tests, ML integration and production build remain required CI gates.

### Deployment requirements
1. Back up the target PostgreSQL database.
2. Apply migrations 0001–0006 in order using a migration identity. Migrations 0006–0007 are required for durable data-audit history, submitter provenance, governance reviews, drift-alert lifecycle and the monitoring evaluation ledger.
3. Verify schema and indexes, then run tenant-isolation and append-only tests.
4. Configure secrets and monitored vendor user-agent details in the deployment environment.
5. Run health, restore, load, rate-limit and security tests before production rollout.

### Still required
CI's disposable PostgreSQL fixture proves SQL syntax and migration idempotency against a minimal prerequisite schema. It does not prove compatibility with the actual production database, existing row distributions, permissions, backups, restore procedures or deployment topology. No production migration has been run by this change.

## New endpoints

All are mounted below `/api/research` and require authentication; quality and governance endpoints additionally require analyst/admin roles.

- `POST /quality/data-audit` and `GET /quality/data-audit`
- `POST /quality/nested-walk-forward` (legacy precomputed-return diagnostic)
- `POST /quality/nested-research` (full point-in-time nested portfolio simulation)
- `POST /quality/matrix-check`
- `POST /quality/extreme-tail-risk`
- `POST /model-registry/challenger-review`
- `POST /model-registry/governance-review` and `GET /model-registry/:modelId/:version/reviews`
- `POST /model-registry/drift-alerts` and `GET /model-registry/drift-alerts`
- `POST /model-registry/drift-alerts/:id/acknowledge` and `POST /model-registry/drift-alerts/:id/resolve`

## Release policy

A green CI run is necessary but not sufficient. Do not describe the platform as institutional-grade, production-approved, fully accurate or predictive until licensed point-in-time data, full end-to-end nested validation, independent numerical parity, production database integration, security review, restore testing and model governance operations have all passed documented acceptance gates.


## Automated monitoring follow-through

The separate `MODEL_MONITORING_OPERATIONS.md` runbook now documents the scheduled
model-drift evaluator. Registry submissions can declare explicit per-model AUC,
Brier, calibration-error and feature-PSI thresholds. A four-hour GitHub Actions job
evaluates the latest immutable monitoring snapshot and writes tenant-scoped,
deduplicated drift alerts with observation IDs and threshold evidence.

This closes the scheduling and alert-generation plumbing gap only. It does not
replace the upstream matured-label evaluation process, establish that submitted
metrics are correct, or automate retraining, promotion, rollback or order execution.


## Regime-conditioned tail and liquidity risk diagnostics

- `POST /api/research/advanced-risk/regime-conditional` computes empirical one-period VaR and expected shortfall separately for caller-labelled regimes. Sparse regimes are marked unavailable, and disjoint regime samples are not compounded into synthetic paths.
- `POST /api/research/advanced-risk/liquidity` estimates liquidation days, half-spread cost, square-root impact, one-way implementation cost and user-defined gap loss from explicit ADV, volatility, spread and participation inputs.
- Both engines expose assumptions and limitations. Regime labels and liquidity inputs are not independently verified; square-root impact is a stylised capacity diagnostic, not calibrated execution-cost analysis.


## End-to-end nested portfolio research engine

The new `server/quant/nestedResearchEngine.ts` and authenticated `POST /api/research/quality/nested-research` endpoint implement a chronological nested research workflow from raw OHLCV rather than accepting precomputed strategy returns:

1. Validate exchange sessions, permanent IDs, OHLC relationships, currency consistency, adjustment basis/vintage, source lineage, record uniqueness and open/close availability timestamps.
2. Reconstruct universe membership as known at each decision close; future-known membership revisions are not visible early.
3. At each decision close, calculate trailing momentum and realized volatility only from complete, available historical bars. Missing observations are never forward-filled.
4. Rank the point-in-time eligible universe, select the candidate's top-K names, and calculate capped inverse-volatility weights subject to gross and per-name caps.
5. Execute changes at the next session open proxy, charge explicit one-way turnover friction, mark holdings to close, and charge terminal liquidation costs at each validation/test boundary.
6. In each outer training window, re-simulate every candidate across multiple inner validation folds. Select using inner net Sharpe penalized by worst inner drawdown. Rebuild the winning candidate from cash in the untouched outer test fold.
7. Require at least three contiguous, non-overlapping outer test folds. Report fold rankings, selected configuration, benchmark-relative metrics, drawdown, turnover, costs, data lineage and explicit limitations.

The endpoint supports one reporting currency, up to 15 assets and 1,000 sessions per request, and a predeclared long-only momentum/volatility strategy family. Total-return-adjusted OHLC is used as a synthetic execution-price proxy; real raw-price fills, corporate-action cash ledgers, calibrated market impact, FX, shorting, leverage, funding and intraday execution are not represented. Point-in-time source metadata is validated as supplied, not independently authenticated. The engine is research tooling, not a broker or trade recommendation.

## Multiple-testing and backtest-selection diagnostics

Each outer fold now retains aligned, net-of-cost returns for every candidate across that fold's inner validation windows and computes three complementary diagnostics before candidate selection is carried into the untouched outer test:

- **Probability of Backtest Overfitting (PBO / CSCV):** eight contiguous blocks, all 70 half-sample combinations, in-sample winner selection and out-of-sample rank logit. At least 40 aligned observations are required; any unused tail is disclosed.
- **Deflated Sharpe Ratio (DSR):** finite-sample skewness and kurtosis adjustment, tested-candidate count, expected maximum Sharpe under multiple trials, and a probabilistic deflated-Sharpe statistic. It is reported as unavailable when sample/variance requirements are not met.
- **White's Reality Check:** maximum candidate excess mean return versus the benchmark, evaluated with a deterministic, jointly resampled circular moving-block bootstrap. Default 500 replications; the block length, p-value, trial count and seed-derived reproducibility are exposed.

The diagnostics operate only on synchronised inner-validation streams and are reported per outer fold. They do not replace chronological outer out-of-sample results. CSCV's exchangeability assumption, finite-sample moment estimation, bootstrap block choice, candidate-family dependence and data-vendor/cost-model dependence are explicit caveats. A low p-value or high deflated-Sharpe probability is not a guarantee and is not a standalone deployment gate.

The deterministic compute budget includes feature reconstruction and bootstrap work; the 25,000,000-operation ceiling is checked before simulations begin.

The inference audit record also includes the selected candidate identifier for the DSR calculation and the unsigned deterministic bootstrap seed derived from the canonical input fingerprint. This allows the reported trial count, candidate ordering and resampling stream to be reconstructed from the experiment record.

## Regime, parameter, walk-forward and cross-market robustness

The nested engine now emits a separate robustness report built from untouched outer-fold daily returns:

- **Regime-conditioned performance:** each outer fold is labelled using trailing 20 benchmark observations strictly before the scored session. Trend is positive/negative by trailing compounded benchmark return; volatility is high at 20% annualized. History resets at each outer-fold boundary to prevent accidental use of observations outside that fold. Bucket counts, strategy/benchmark returns, active mean, Sharpe and drawdown are reported; buckets under 20 observations are flagged.
- **Walk-forward stability:** fold-by-fold OOS excess return, Sharpe, drawdown, positive-excess fold share, Sharpe dispersion, candidate-selection frequencies and selection transitions.
- **Parameter sensitivity:** one-dimensional summaries for every candidate parameter and a momentum-lookback × volatility-lookback surface. These are explicitly inner-validation diagnostics, not independent OOS evidence; candidate correlation and sparse cells are disclosed.
- **Moving-block confidence intervals:** a deterministic circular moving-block bootstrap of the stitched outer-OOS daily active-return series (1,000 replications, block length ceil(n^(1/3))). Reports the annualized mean active return, percentile 95% interval and bootstrap probability of a positive mean. It is unavailable below 30 observations.

The engine also exposes aligned outer-OOS daily strategy/benchmark returns, observation close times, candidate-family fingerprint and source dataset IDs. These enable a separate cross-market comparison without pooling unrelated trading calendars or currencies. The exported `analyzeIndependentMarketExperiments` requires at least two independently completed market experiments, the identical candidate-family fingerprint, distinct input fingerprints, unique market IDs and non-overlapping source dataset IDs. It reports each market separately and summarizes sign consistency, median excess return and worst-market excess return. It does not claim to independently authenticate market or vendor independence.

Cross-market comparison is deliberately separate from a single-market run: the engine reports `not_evaluated` until independent panels are supplied. Percentage returns are compared in local currency; FX conversion and cross-market portfolio construction are not implied.


## Fold-aware challenger inference

The challenger review now complements its deterministic moving-block bootstrap with a Newey–West heteroskedasticity-and-autocorrelation-consistent (HAC) estimate of the paired daily return-difference mean. The Bartlett kernel uses an automatic bandwidth of floor(4 × (n / 100)^(2/9)), capped at the shortest fold's maximum feasible lag. Autocovariances are accumulated within each declared OOS fold only; the final observation of one fold is never treated as adjacent to the first observation of the next fold. A finite-sample degrees-of-freedom correction is applied to the long-run variance estimate.

The response exposes HAC standard error, z-statistic, asymptotic 95% interval, bandwidth and variance estimate, alongside fold-level mean difference, positive-observation share and compounded difference. These diagnostics are intentionally not an automatic promotion gate. HAC asymptotics can be poor with few independent folds, heavy tails, structural breaks, long memory or an unsuitable bandwidth. The existing moving-block bootstrap is also conditional on the supplied paired returns and does not remove upstream model-selection bias. Independent review and full governance gates remain mandatory.
