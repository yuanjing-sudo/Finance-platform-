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

## 4A. Specialist model research controls

### Implemented
- The 16 registered estimator families are included in the live research validation path and displayed individually in Live Research when their runtime dependencies initialize and their fits succeed.
- LightGBM row subsampling is enabled explicitly; Extra Trees has a differentiated configuration; SVM margins use the worker's chronological purged OOF calibration rather than estimator-internal probability CV.
- Class imbalance is addressed with estimator-native class weights, pipeline-routed balanced sample weights (including histogram boosting), or deterministic training-fold-only resampling for KNN and MLP. Empty numeric columns are retained consistently across fold-local imputers.
- Specialist construction, optional dependency imports, fitting and inference are isolated. A failed estimator is removed from the eligible set and its stage/type/message is retained; no replacement probability is synthesized.
- Calibration requires at least three usable, chronological, label-purged folds; live outer walk-forward research requires four non-overlapping OOS folds. Live research requires at least 220 matured UTC sessions and archives up to 220 UTC sessions, deduplicates to one latest snapshot per permanent security/session, and caps each session at 45 securities so at least 200 dates can fit within the worker's 10,000-row limit.
- A persisted validation report is reused only when its training archive SHA-256 exactly matches the current inference archive; otherwise the walk-forward experiment is rerun. Consensus is withheld if the fingerprints still differ.
- The live validation acceptance rule requires four non-overlapping outer OOS folds to contribute ROC-AUC and Brier stability statistics; fewer folds are rejected for live consensus.

### Implemented in this branch
- All 16 classifiers now have three pre-registered, model-specific hyperparameter candidates. Selection runs inside two expanding, date-grouped inner folds with label-availability purging; each calibration fold, chronological holdout and final inference window selects parameters only from its own training partition. The outer OOS test fold is never used for selection. If a training window lacks at least 24 dates and 100 observations, defaults are retained and the report explicitly records insufficient inner history.
- The independent return-regression challenger suite has its own three-candidate grids and two purged expanding temporal folds for up to eight model families. It uses separate fold-local preprocessing, training-only target winsorization, a zero-return naive baseline, per-family holdout/OOS MAE, RMSE, R² and directional accuracy, and date-clustered circular moving-block confidence intervals with 20-session blocks.
- Live feature schema `live-tech-fundamental-v3` combines technical data with annual SEC CompanyFacts fundamentals and derived valuation factors. Optional FMP analyst-estimate and earnings-calendar snapshots are stored prospectively in an append-only source-vintage ledger; first-observed timestamps are never backdated. Model inputs are built with the same SEC/FMP feature loaders used by archive ingestion.
- Model Arena now uses at least 80 distinct matured OOS dates, circular moving-block bootstrap blocks of at least 20 sessions and HAC standard errors with at least 19 lags before allocating weights.
- The worker still emits the classifier's training-only probability-conditioned class-mean expected-return baseline. The separate regression forecast is evaluated and displayed independently; it is not silently blended into Arena weights.

### Still required / external gates
- Three-candidate grids are bounded research searches, not exhaustive optimization or proof of globally optimal hyperparameters. Larger Bayesian/Hyperband searches, nested regime-conditioned selection and stability analysis across more market eras remain future improvements.
- FMP analyst estimates and earnings-calendar endpoints require `FMP_API_KEY` and appropriate plan entitlements. The adapter captures prospective snapshots only; historical analyst revision data is not backfilled. If FMP is unavailable, those features remain null.
- Numeric management guidance is not yet populated in the live model schema. The generic PIT feature builder accepts guidance vintages, but a verified source adapter and historical source-vintage archive are still needed. Do not treat null guidance as zero.
- SEC annual filing features do not replace full quarterly, balance-sheet, valuation, transcript, estimate-revision and corporate-action histories. Coverage remains limited to the curated CIK-reconciled universe.
- The 16 algorithms share one target and overlapping feature families; they are estimator families, not 16 independent sources of alpha.
- Predictive usefulness, net portfolio economics, regime robustness and vendor-data integrity require independent empirical evidence. Software tests do not establish alpha, institutional certification or production readiness.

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
Scheduled evaluation of recorded monitoring snapshots and durable alert creation are now connected through a CRON_SECRET-protected job and immutable per-observation ledger. The upstream producer must still compute matured-label AUC/Brier/calibration and feature PSI from valid predictions/features; the scheduler does not invent these measurements. The current challenger comparison uses a paired-return mean diagnostic and simple drawdown/PSI gates; it is not HAC-adjusted hypothesis testing or a complete model-risk approval. Reviewer UI, canary deployment and tested rollback orchestration remain operational gates.

## 6. Production engineering and CI

### Implemented
- CI now runs the new quality tests and static migration-order checks.
- CI provisions PostgreSQL 16, creates the minimum pre-existing application schema required by the SQL migration chain, applies migrations 0001–0010, and repeats the sequence to test idempotency.
- Type-check, backend/data-integrity tests, ML integration and production build remain required CI gates.

### Deployment requirements
1. Back up the target PostgreSQL database.
2. Apply migrations 0001–0010 in order using a migration identity. Migrations 0008–0010 add continuous return labels, source-ingestion vintage and the append-only external PIT snapshot ledger.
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


## Forecast and regime-aware validation

Forecast outputs are evaluated only after labels are available. The forecast-intelligence endpoints report reliability/calibration, regime-transfer stability and sequential drift alarms; they do not treat predicted probabilities as realised outcomes. Every evaluation must carry prediction availability, label availability and evaluation timestamps, and observations are ordered chronologically before scoring.

## Immutable nested-research archive

End-to-end nested portfolio research is archived with a canonical input fingerprint, candidate-family fingerprint, source dataset identifiers, engine version, complete input/result payloads and compute-budget diagnostics. The archive is tenant-scoped and append-only. The ordered database migration is `0011_quantitative_research_experiments.sql`; archival failure is returned explicitly rather than silently reporting a durable record.
