# Quantitative research engine

This module set provides deterministic, auditable research calculations behind authenticated API routes. It is a research and validation layer, not an execution engine or a claim of institutional certification.

## API surface

Authenticated calculation endpoints in `quantResearchRouter` are mounted under `/api/research`, require a verified Firebase ID token, resolve the caller's PostgreSQL tenant, and use a PostgreSQL-backed distributed rate limiter. The live market research scanner and read-only archive route are mounted through the public live-data router and use bounded server-side refresh/cache behavior.

| Endpoint | Purpose |
|---|---|
| `POST /performance` | Periodic NAV-return analytics: geometric return, annualized risk, Sharpe, Newey–West HAC Sharpe, Sortino, drawdown, VaR/CVaR, distribution diagnostics |
| `POST /portfolio-risk` | Multi-asset covariance, diagonal-target shrinkage, EWMA portfolio volatility, historical VaR/CVaR, marginal/component risk and deterministic stress scenarios |
| `POST /factor-model` | OLS factor attribution, rolling exposures, block-aware caveats and seeded bootstrap coefficient intervals |
| `POST /walk-forward` | Chronological holdout with label-availability purging and friction-adjusted outcomes |
| `POST /rolling-walk-forward` | Expanding-window, non-overlapping out-of-sample folds with purged training labels |
| `POST /monte-carlo` | Seeded circular moving-block bootstrap preserving local serial dependence |
| `POST /validation` | Bootstrap mean interval, regime-split diagnostics, Holm family-wise and Benjamini–Hochberg FDR adjustments |
| `POST /cointegration` | Engle–Granger residual ADF test with AIC lag selection and explicitly approximate asymptotic critical references |
| `POST /kalman-beta` | Two-state random-walk Kalman filter for time-varying intercept and hedge beta |
| `POST /bayesian-regression` | Conjugate Bayesian linear regression with posterior coefficient uncertainty and explicit prior assumptions |
| `POST /pair-spread` | Log-price pair spread, rolling z-scores and AR(1) half-life diagnostics |
| `POST /strategy-diagnostics` | OHLCV-derived trend, mean-reversion, breakout, volatility and volume diagnostics |
| `POST /cross-sectional-rank` | Cross-sectional standardized ranking of supplied strategy diagnostics |
| `POST /stock-selection/analyze` | Independent momentum/trend, mean-reversion and breakout models, 0–100 setup spotting, and a separate early-move state detector |
| `POST /stock-selection/rank` | Independent universe rankings by setup score, early-move score and each of the three strategy methods |
| `POST /stock-selection/validate` | Independent expanding-window walk-forward validation for each method, with training-only parameter selection, execution costs, market-regime slices and out-of-sample hit-rate intervals |
| `POST /stock-selection/composite-backtest` | Point-in-time 100-point Setup Spotting score, as-of fundamentals/valuation/revisions/guidance/catalysts, historical universe membership and top-N portfolio simulation |
| `POST /model-feature-archive/features` and `/labels` | Append-only, versioned point-in-time model feature snapshots and separately available forward labels |
| `POST /tree-ensembles/walk-forward` | Multi-period expanding-window comparison of up to 16 registered specialist estimators with purged labels, per-fold OOF calibration, date-block bootstrap and Holm-adjusted paired comparisons |
| `POST /tree-ensembles/archive-walk-forward` | Load the durable PIT feature archive, evaluate all models across independent OOS windows and persist the report in the tenant model-run ledger |
| `GET /tree-ensembles/runs` and `/runs/:id` | List and retrieve validation reports scoped to the authenticated tenant |
| `GET /api/research/live-setups` | Live-only technical candidate ranking, fresh setup references, score changes, SEC-filed fundamental context and coverage warnings; `?refresh=1` requests a market refresh |
| `GET /api/research/archive/:ticker` | Server-side PostgreSQL query for versioned adjusted daily OHLCV bars; supports `limit` and `asOf` query parameters |

## Sixteen-model specialist suite

The tree-ensemble worker registers 16 distinct estimator families: Random Forest, Extra Trees, XGBoost, CatBoost, LightGBM, Histogram Gradient Boosting, Gradient Boosting, AdaBoost, Logistic Ridge, Logistic ElasticNet, RBF SVM, Linear SVM, KNN, MLP, Gaussian Naive Bayes and Explainable Boosting Machine (EBM). The live research path now evaluates the same registered suite; a model contributes to consensus only when its independent walk-forward evidence passes the declared gates.

Each estimator is fitted independently. A specialist that fails in any calibration fold, chronological holdout or final inference stage is excluded from the published set, with its stage, exception type and bounded diagnostic message retained. The worker never substitutes a fabricated probability for a failed estimator. Calibration remains chronological and external to the SVM margin estimator; LightGBM row bagging is explicitly enabled; MLP mini-batch shuffling is confined to the training fold; KNN uses a scaled time-index feature and stronger sector/regime categorical distance penalties; EBM receives native categorical levels; and estimators without native class-weight parameters receive balanced sample weights or training-fold-only resampling.

This remains one shared, versioned binary target and feature contract—not 16 separate finance domains or 16 independent sources of alpha. The current live feature contract is primarily technical/market-regime data. Fundamental, valuation, estimate-revision and catalyst specialists require separate point-in-time feature archives and validation before they can be represented as model inputs. Algorithm count alone is not evidence of diversification or performance.


### Continuous return forecasts and Model Arena

Migration `0008_continuous_excess_return_labels.sql` adds a continuous 20-session excess-return outcome to the immutable label record and backfills it only when the matching adjusted security/SPY price vintages can be reconstructed and the stored binary target agrees with the return sign. The training archive now excludes rows without a realized continuous outcome. Each classifier emits an expected excess-return baseline from its calibrated probability and winsorized class-conditional return means estimated only on the corresponding training partition. This is not yet an independent feature-rich return-regression model; its limitation is explicit.

The outer walk-forward output now carries matured OOS probability, expected return, realized return, permanent security ID and label-availability timestamp for each specialist. Live Research feeds those records into Model Arena. The Arena scores Brier skill and return-MAE skill against declared naive baselines, applies recency/effective-sample shrinkage and a 20% model cap, and weights the live probability and expected-return consensus. Multiple securities on the same date remain distinct observations through permanent-security/date keys. If no model has positive matured OOS skill, the ensemble is withheld rather than reverting to equal weights.

## Three-method stock discovery framework

The new `server/quant/stockSelection.ts` module keeps three distinct selection methods visible rather than collapsing them into one opaque score:

1. **Momentum / trend** — 20/60-session price momentum, benchmark-relative strength, SMA20/SMA50 alignment, relative volume and RSI context.
2. **Mean reversion** — RSI and distance-to-mean dislocation, drawdown context, higher-low stabilization and explicit falling-knife penalties. Oversold conditions alone cannot create a strong reversal case.
3. **Breakout** — distance to the prior 20-session high, volatility contraction, relative-volume expansion, trend alignment and extension penalties.

The separate **Setup Spotting Engine** scores catalyst (20), technical structure (20), fundamental improvement (20), momentum/relative strength (15), valuation (10), market/sector regime (10) and risk/reward (5), then applies explicit deductions for parabolic extension, vertical short-term moves, illiquidity, dilution, lowered guidance, broken structure and unverified data. Missing risk/reward or evidence is not silently imputed as positive.

The **Early Move Detector** separately scores volatility compression, relative volume, price/benchmark/sector strength, base structure and pivot proximity. It emits a state (base, contraction, accumulation, breakout attempt, confirmed expansion or extended), observable metrics and invalidation signals. A prior score can be supplied to calculate score change.

The universe rank endpoint returns separate ordered lists for setup score, early-move score and each method. This makes disagreements inspectable. Scores are deterministic screening heuristics, not trained probabilities, expected returns or trading instructions.

## Out-of-sample validation of the three selection methods

`server/quant/stockSelectionValidation.ts` evaluates momentum/trend, mean-reversion and breakout independently. For each expanding-window fold and each method, it selects a score threshold and holding period from a bounded grid using only the training segment. It then freezes those parameters for the next untouched test segment. Training labels are separated from the test period by a purge gap at least as long as the maximum candidate holding period plus the next-session execution delay.

Signals are calculated after a session close, entered at the next session open, and exited at the close after the selected holding horizon. Each side of a trade is charged configurable transaction-cost and slippage basis points. Positions are non-overlapping within each method and fold; trades are not carried across fold boundaries. Benchmark-only regimes are derived using trailing 50-session trend, 20-session return and a 30% annualized realized-volatility overlay.

For each method the report contains fold-level selected parameters and training diagnostics, aggregated out-of-sample trade count, net hit rate with a 95% Wilson interval, average/median net return, expectancy, profit factor, maximum drawdown, an approximate trade-level Sharpe diagnostic, circular-block bootstrap expectancy interval, and performance slices across six market regimes. Parameter stability across folds is also reported. The endpoint rejects misaligned security and benchmark timestamps.

This first validation stage deliberately tests the three technical signal families only. The 100-point setup score's fundamental and catalyst components are not backtested because the request schema does not yet include historical point-in-time fundamental snapshots, dated catalyst archives, delisted securities and publication/availability timestamps. Those inputs must be assembled before claiming a full composite-model backtest. Similarly, this module accepts one security and benchmark at a time; portfolio-level capital allocation, cross-sectional capacity and concurrent multi-security exposure are not simulated.


## Point-in-time composite model and cross-sectional portfolio backtest

The next validation stage is implemented in `server/quant/compositeSelectionBacktest.ts`. It applies the existing 100-point Setup Spotting model at each historical rebalance timestamp, rather than trying to infer past fundamentals from today's values.

### Historical as-of joins

For each security and signal timestamp, the engine independently selects the latest eligible fundamental and valuation records. A record is eligible only if **publishedAt, availableAt and ingestedAt are all no later than the signal timestamp**. Estimate revisions are restricted to the trailing 30 calendar days and the NTM horizon. The latest available guidance event is used, and only catalysts already disclosed by the signal time can contribute; future event dates are retained as catalyst timing, not as information available before disclosure. Late-arriving corrections and restatements cannot leak into earlier decisions.

Every archive observation carries a permanent security identifier plus vendor and source-record identifiers. Feature joins are keyed by permanent ID rather than ticker alone, preventing ticker reuse or a symbol change from silently attaching another issuer's fundamentals. The database migration adds:
- Permanent-ID based bitemporal historical universe membership with effective and knowledge-time intervals, source provenance, exchange, sector, delisting date and explicit final settlement value.
- Versioned valuation snapshots, estimate revisions, guidance events and dated catalyst events.
- Research price-bar vintages with adjustment basis, adjustment as-of timestamp, vendor, dataset and source-record provenance.
- Availability, ingestion and source-record metadata on the existing point-in-time fundamentals table.

The historical universe is evaluated bitemporally as of each rebalance date. Effective membership intervals may overlap across versions only when their knowledge-time intervals do not; at any given signal timestamp, a permanent ID can map to only one active ticker. Delisted names must remain in the membership archive and require an explicit final settlement price; current constituents alone are not an acceptable backtest universe. Ticker changes should be represented by the same permanent security ID and separate validity intervals. The API rejects overlapping membership intervals and price histories that are not explicitly marked split-and-distribution adjusted.

### Portfolio simulation

At each rebalance, the engine scores all active securities with eligible point-in-time fundamentals and valuation records, ranks the 100-point composite score, and selects the top N above a configurable threshold. Signals are computed after close; target-weight changes are executed at the next session open. Target allocations are equal-weighted and capped by maximum per-name and sector weights; unallocated capital remains in cash. Rebalances trade only the delta between current and target shares, rather than liquidating every holding, and report gross traded notional / NAV turnover. 20-session average dollar volume is calculated from bars available through that signal close, not from a static current-day liquidity field. The 5-point risk/reward component is populated with an explicit historical technical proxy: distance to the prior 60-session high (or 2 ATR when above it) relative to a 1.5 ATR downside distance. It is a scenario heuristic, not a calibrated target or stop. Configurable transaction cost and slippage assumptions are applied on both sells and buys.

The Sharpe diagnostic assumes a zero risk-free rate; benchmark-relative statistics use aligned close-to-close benchmark returns over the same test window. The output includes a daily marked-to-market NAV curve, daily return analytics, drawdown, volatility, Sharpe diagnostic, hit-rate Wilson interval, profit factor, return quantiles, benchmark-relative excess return, beta, correlation, tracking error and information ratio, cash / invested exposure, sector selection counts and target weights, gross turnover, score coverage by rebalance date, and the full selection audit trail with signal/execution dates and source record IDs for the selected feature inputs.

### Endpoint and important boundaries

Use `POST /api/research/stock-selection/composite-backtest`. The request contains synchronized benchmark and security histories, PIT archives, and historical membership intervals. It is authenticated and uses the existing research rate limiter.

The migration is `sql/migrations/0002_pit_research_archive.sql`; apply it after `0001_weekly_market_email.sql`. Existing fundamentals are backfilled with legacy permanent-ID placeholders (`LEGACY:<ticker>`), which must be reconciled against a vendor's true permanent identifiers before multi-ticker / ticker-change research. New PIT records must provide explicit permanent IDs and publication, availability and ingestion timestamps.

This is a deterministic research simulation, not a live trading system. The engine cannot independently certify that a vendor's history is complete, licensed, survivorship-free, or correctly adjusted; those properties require vendor contracts, reconciliation and data QA. It rejects unadjusted or split-only histories because dividend distributions are necessary for total-return studies. It does not model market impact, borrow, taxes, partial fills, intraday execution, or capacity. Delisting settlement values are used only when explicitly supplied. The request schema is bounded and the existing HTTP JSON body limit still applies, so large institutional universes should be ingested into the SQL archive and loaded server-side in a subsequent data-service integration rather than posted as a very large client payload.


## Live research discovery, ingestion and dashboard

The Live Research page is backed by `server/quant/liveSetupScanner.ts` and `server/data/liveResearchService.ts`. It is intentionally separate from the static reference-seed scoring path. Legacy Discover / Setups / Security Detail views still expose some reference seed metrics for comparison, but their data-quality status is Warning / Stale and live-price rows explicitly label their accompanying seed fundamentals as simulated. Use Live Research for the live-only candidate ranking. The current curated universe contains 119 unique US-listed securities across major sectors; it is broader than the legacy seed list but is not a full-market scan:

- It only scores symbols successfully refreshed from Yahoo Finance and requires a verified live SPY benchmark with the same latest session. If the benchmark or a security is stale/missing, that candidate is suppressed; synthetic reference bars are never substituted.
- The Yahoo chart parser requires the provider's adjusted-close series and applies its adjusted-close / raw-close factor to OHLC prices. The archive records the adjustment vintage timestamp, provider, dataset and source-record identity. It stores completed daily bars only, and writes a new vintage only when a bar is new or its adjusted OHLCV values change, avoiding repeated full-history inserts on each 15-minute scan.
- The 100-point live technical screen allocates 25 points to trend structure, 20 to benchmark-relative strength, 20 to base / breakout structure and volatility contraction, 15 to volume participation, 10 to dollar liquidity and 10 to volatility / extension context. During US regular-market hours, relative volume and average dollar volume use completed sessions rather than comparing partial intraday volume with full-day history; an intraday move above a pivot remains a breakout attempt until a completed daily close and volume confirm it. Explicit penalties apply to extended price, vertical five-session moves, thin liquidity and severe trend deterioration.
- Output includes a named setup state, conditional trigger reference, entry zone, invalidation reference, illustrative 2R / 3R scenario levels, confirmation conditions, score confidence and visible risks. These are research references, not order instructions or calibrated probabilities.
- The dashboard refreshes on page load, polls every five minutes and supports a manual refresh. The server creates an initial snapshot after boot market sync; `.github/workflows/live-research-refresh.yml` calls the CRON_SECRET-protected refresh job every 15 minutes after the workflow reaches the default branch.
- Score snapshots are versioned by model and session in `research_signal_snapshots`; the OHLCV archive is stored in `research_price_bars`. `GET /api/research/archive/:ticker` selects only price vintages available by the requested as-of time and returns the latest eligible vintage per bar.

### SEC-filed fundamental context

`server/data/secFundamentalsIngestion.ts` ingests eligible 10-K / 10-Q XBRL facts from SEC CompanyFacts into `pit_fundamentals`. It groups revenue, diluted EPS, gross profit, operating income, operating cash flow, capital expenditure and diluted-share facts by accession and matching period. Incomplete fact groups are skipped rather than filled with made-up zeroes. Filing publication date is retained; availability is conservatively set to the following UTC calendar day to avoid same-day look-ahead. Later filings that revise a period receive a higher revision number.

The server reads already-ingested SEC rows during each scan; `.github/workflows/sec-fundamentals-sync.yml` runs the CRON_SECRET-protected SEC sync daily after the workflow reaches the default branch. SEC ingestion is not repeated on every server boot. Configure a real monitored contact in `SEC_EDGAR_USER_AGENT`; SEC ingestion is deliberately disabled without it. The dashboard shows revenue / EPS growth and margins only when an eligible SEC record is available. These metrics are displayed separately and are **not yet part of the technical score** because analyst revisions, valuation, guidance and catalyst coverage are not complete. No synthetic reference fundamentals are substituted.

### Operational boundaries

Apply migrations `0001_weekly_market_email.sql`, `0002_pit_research_archive.sql` and `0003_live_research_pipeline.sql` before enabling SQL persistence. Without PostgreSQL configuration, the live technical scanner still works but durable bar / signal history and SEC fundamentals remain unavailable. The public Yahoo chart feed is a useful live research input, not a licensed institutional historical database. Adjusted-price vintages are preserved, but this does not create a survivorship-free historical universe. The composite historical backtest endpoint remains caller-supplied; the live archive query is now available, but a bulk server-side loader for a licensed, survivorship-free historical universe is still a separate integration task.

## Statistical safeguards

- Inputs are schema-validated and bounded before computation; timestamps must be valid and ordered where the estimator requires chronology.
- Periodic NAV returns are kept distinct from irregular trade-level outcomes. The walk-forward trade evaluator deliberately does not manufacture an annualized Sharpe from irregular observations.
- Walk-forward training labels must be available strictly before the test boundary; purged rows are reported.
- Bootstrap seeds are explicit/reproducible. Monte Carlo uses circular blocks rather than IID resampling to retain short-run dependence.
- Multiple-testing output reports both Holm-adjusted p-values and Benjamini–Hochberg q-values; these do not correct unsubmitted experiments or researcher degrees of freedom.
- Portfolio covariance shrinkage is a convex blend of the sample covariance and its diagonal target. It is not presented as a fitted Ledoit–Wolf estimator.
- Kalman process noise and observation variance are model assumptions; the endpoint returns the path and uncertainty rather than a buy/sell decision.
- Cointegration critical values are approximate asymptotic references; the implementation does not claim a finite-sample MacKinnon p-value.
- Bayesian regression uses a conjugate Gaussian / inverse-gamma prior; displayed 95% intervals use a normal approximation to Student-t marginals and should be checked for prior sensitivity.
- Pair-spread half-life is an AR(1) descriptive statistic, not evidence of stationarity or a profitable mean-reversion process.
- Strategy scores are deterministic heuristics rather than calibrated probabilities; cross-sectional ranks depend on the submitted universe and feature scaling.

## Data and production boundaries

The mainline already includes Firebase Authentication, server-side Firebase token verification, PostgreSQL tenant isolation/RBAC, SQL-backed portfolios/workflows, audit records, point-in-time fundamental storage, corporate-action records and a delisted-security reference universe. Quant research endpoints inherit the same Firebase/PostgreSQL authentication middleware and distributed rate limiter.

The calculations accept caller-supplied histories. They do not independently prove that supplied prices are split/dividend adjusted, synchronized, survivorship-free, licensed, or available at the stated feature timestamp. Use the PIT/corporate-action services and licensed vendor feeds for controlled studies. Reference/sample data must not be described as live licensed institutional data.

Before production research use, independently validate model implementations, run database-backed integration tests against the provisioned SQL instance, test concurrency and restore procedures, verify Firebase authorized domains and secret configuration, and establish a point-in-time vendor data lineage. CI unit tests are not a substitute for those controls.


## Multi-scope historical backtesting

The authenticated `POST /api/research/backtest/universe` endpoint and Backtest workspace support three scopes:

- **Single security:** one ticker against SPY.
- **Custom portfolio:** comma-separated constituents with optional target weights; equal weight is the default.
- **Sector basket:** all current members of the selected sector in the curated 119-security research universe, equal weighted by default.

The engine retrieves up to five years of daily adjusted OHLCV from the public Yahoo Finance Chart API, aligns every constituent and SPY on common dates, and refuses to run without sufficient common history. It models periodic target-weight rebalancing, weight drift between rebalances, turnover-based transaction-cost and slippage assumptions, and a configurable in-sample / out-of-sample split.

Reported outputs include total and annualized return, annualized volatility, Sharpe, HAC Sharpe, Sortino, max drawdown, Calmar, historical VaR/CVaR, hit rate, profit factor, expectancy, benchmark-relative excess return, estimated trading costs, turnover, equity curve, constituent contribution, sector weights and descriptive bull / bear / sideways regime results.

Important research boundaries:
- Yahoo Finance Chart API is a public research source, not a licensed institutional feed.
- Sector membership is selected from the current curated universe. Without a complete bitemporal historical membership archive, sector results remain exposed to survivorship and classification bias.
- The rebalance model uses close-to-close daily bars and turnover friction; it is not a tick-level or order-book fill simulator.
- A split/distribution-adjusted price series is requested, but vendor lineage and historical corporate-action corrections still require independent validation.
- Out-of-sample metrics are a temporal holdout, not proof of predictive skill. For strategy selection, prefer the dedicated expanding walk-forward validation and the point-in-time composite backtest where the required historical archives are available.


### Backtest integrity controls and known gates

The multi-scope historical backtest now separates prior-close-to-next-open overnight returns from next-open-to-close intraday returns. Scheduled rebalances are applied at the next session open, after the overnight return has accrued to the holdings carried from the prior close. This is still a bar-based execution approximation: it does not model intraday order-book depth, partial fills, auction mechanics, market impact, halts, borrow costs, taxes, or broker-specific fills.

Benchmark regime analytics classify each daily portfolio return using only benchmark closes available through that return date. Results are reported as contiguous regime episodes and episode-level summaries; disjoint episodes are not concatenated into a synthetic regime equity curve.

**Sector backtests fail closed at the API layer.** The currently available curated security list is a present-day coverage universe, not a survivorship-free historical constituent set. Until the platform has complete dated membership intervals, publication/ingestion timestamps, permanent-identifier continuity, delisted-security price histories and final settlement returns, the API returns HTTP 422 rather than presenting a potentially biased sector result. The lower-level research function can still be exercised with supplied static constituents for tests, but its output explicitly warns about survivorship and membership look-ahead bias; it must not be presented as an unbiased historical sector study.

The individual-security and user-specified portfolio backtests also remain conditional on the supplied asset universe and vendor history. They are not proof against selection bias when the user chooses today's surviving securities. Yahoo Finance public chart data is not a licensed point-in-time institutional dataset. Historical adjusted prices may be restated by the vendor, and vendor lineage, corrections and delisted coverage are not independently certified by this code.

The chronological in-sample/out-of-sample split is not a substitute for repeated walk-forward strategy selection. This multi-scope engine evaluates a static target-weight/rebalance policy; it does not claim to optimize a strategy using the training sample. Use the separate walk-forward validation modules for parameter selection, and keep all preprocessing, universe selection, and hyperparameter choices inside each training fold.


### Tree-ensemble model research (optional Python runtime)
- Added an authenticated `POST /api/research/tree-ensembles` endpoint backed by separately installed, pinned-major-version Python dependencies (`requirements-ml.txt`). The Node application does not silently substitute a heuristic if the Python runtime is unavailable; missing optional model libraries are isolated and reported per specialist, while the remaining specialists can still run.
- **Random Forest** is the variance-reduced bagging baseline, useful for robust nonlinear interactions and a less tuning-sensitive reference model. It uses class-balanced bootstrap trees, minimum leaf size and one-hot categorical preprocessing.
- **XGBoost** is the regularized gradient-boosting model, suited to high-signal tabular features and nonlinear feature interactions. It uses shallow trees, shrinkage, row/column subsampling, minimum child weight and L1/L2 regularization.
- **CatBoost** is the categorical-data specialist, suited to industry, sector, event-type and other string descriptors. It consumes categorical columns natively rather than forcing one-hot expansion, and uses ordered boosting / its native categorical handling.
- All 16 specialist families receive the same versioned feature schema and chronological time split; they are independent estimators, not 16 separate finance-domain feature systems. The worker reports separate outputs; live consensus is formed separately through matured Model Arena weights and never assumes a universal model winner. Evaluation includes ROC-AUC, average precision, Brier score, log loss and balanced accuracy on a chronological holdout.
- **Leakage controls:** every feature has an availability timestamp no later than its observation timestamp; every training label must be available by the training cutoff and after its feature timestamp; holdout training rows are purged unless their label was available before the holdout start; prediction rows cannot contain labels; feature columns must match exactly; duplicate symbol/date observations are rejected.
- Request data contract: training rows contain `symbol`, `asOf`, `featureAvailableAt`, `labelAvailableAt`, binary `target`, and a `features` map. Prediction rows contain the same fields except target and label availability. Define the binary label and its forward horizon consistently; `labelAvailableAt` must reflect when the complete outcome became observable.
- Install with `python3 -m pip install -r requirements-ml.txt`; optionally set `ML_PYTHON_EXECUTABLE` if the interpreter is not `python3`. The worker is isolated as a child process with bounded output, a 480-second live-inference timeout and a 600-second walk-forward timeout.
- Limitations: this is a research inference endpoint, not a continuously trained live scanner. The platform now constructs a forward-built technical PIT feature archive and matured labels, but does not yet provide a complete survivorship-free historical universe or all point-in-time fundamental/catalyst features. Holdout results are diagnostics, not calibrated probabilities of profitable trades. Repeated experimentation, overlapping labels, poor label definitions, survivorship bias and vendor revisions can still bias results; use purged/embargoed walk-forward evaluation and independent data audits before relying on any output.


### Tree-ensemble v2.0 hardening (supersedes the initial tree-model notes above)

The 16 specialist families now have differentiated estimator configurations, preprocessing and failure handling rather than a single shared generic estimator:

- **Random Forest:** 500 bootstrap trees, balanced-subsample class weights, depth and leaf-size constraints, feature subsampling and row subsampling. It is the variance-reduced nonlinear baseline.
- **XGBoost:** shallow, regularized gradient boosting with shrinkage, row/column subsampling, minimum child weight, L1/L2 penalties and class-imbalance handling.
- **CatBoost:** ordered boosting with native categorical handling, balanced class weights and regularization.

**Probability calibration and evaluation**
- The model first reserves a chronological 20% date holdout. The holdout is never used to fit the calibrator or model hyperparameters.
- Inside the earlier training segment, three expanding temporal folds produce out-of-fold predictions. Each fold's fit set is purged unless its forward label was fully available before that fold's validation start.
- A separate logistic sigmoid calibrator is fitted to each model's out-of-fold scores. Raw and calibrated predictions are both retained.
- The untouched holdout reports ROC-AUC, average precision, Brier score, log loss, balanced accuracy and 10-bin expected calibration error, for both raw and calibrated outputs.
- Calibrated holdout results include circular moving-block bootstrap confidence intervals clustered by observation date. This preserves some short-range temporal dependence; it is not a cure for repeated experimentation or selection bias.
- The final prediction models are refit on all labelled observations available at the declared cutoff. The calibrators remain fitted only on earlier out-of-fold predictions.

**Data and compute controls**
- Canonical UTC timestamps are used to detect duplicate observations even when input strings use different timezone offsets. Symbols are normalized for identity checks.
- Numeric/categorical type mixing, booleans, non-finite numbers, unavailable labels, post-cutoff training observations, future features, prediction rows before the cutoff, duplicate train/prediction observations and schema mismatches are rejected.
- The feature budget is 100 columns, 200 unique values per categorical column and 2,000 combined categorical values. Requests are capped at 10,000 training rows, 500 prediction rows and 7.5 MB serialized input.
- The authenticated endpoint has a dedicated three-request-per-ten-minute rate limit. At most two Python model workers run concurrently per Node process; the single-holdout worker has a 240-second timeout and the multi-fold walk-forward worker has a 600-second timeout; both have bounded output. BLAS/OpenMP thread counts are constrained to reduce oversubscription.
- The response carries package versions, training-row SHA-256 fingerprint, feature schema, cutoff, fold diagnostics, model roles and explicit warnings.

**Interpretation and remaining limitations**
- The calibrated probability estimates the caller-defined binary target. It is not automatically the probability of a positive return, profitable trade or outperformance.
- The caller still owns target construction, forward horizon, PIT universe membership, point-in-time features, delisted-security coverage, corporate-action handling and vendor provenance.
- A single holdout can still be overfit through repeated external experimentation. Preserve a final untouched research period and use independent repeated walk-forward evaluation before drawing conclusions.
- No universal model winner is selected. Compare each model's calibration, discrimination, uncertainty intervals, stability and performance across genuinely independent periods. The endpoint remains research-only and does not place orders or size positions.


## Tree-ensemble model intelligence and live point-in-time feature archive

All 16 registered specialist estimator families are compared across repeated, independent out-of-sample periods rather than only one chronological holdout.

### Repeated model comparison

`server/ml/tree_ensemble_worker.py` accepts a `walk_forward` mode. The outer evaluation uses expanding training windows and non-overlapping test windows grouped by UTC calendar date, so securities observed on the same date cannot be split across train/test boundaries. At each fold:

1. Training rows must have both their feature observation and label availability strictly before the test-window start. Labels that mature inside or after the test window are purged from that fold.
2. All successfully initialized specialist estimators are independently re-fitted; failed models are isolated and excluded from the eligible set. Each model's probability calibrator is fitted only on earlier purged expanding-window OOF predictions inside that fold's training sample.
3. The test window is predicted once and its labels are used only for evaluation. No test-window label enters model fitting, calibration or hyperparameter selection.
4. The process repeats across at least two non-overlapping windows; the latest configured windows are retained when the archive is longer.

The report includes the explicit target-definition version, per-fold random seeds, model hyperparameters and package versions, plus raw and calibrated ROC-AUC, average precision, Brier score, log loss, balanced accuracy and expected calibration error; date-clustered moving-block confidence intervals; per-fold means, dispersion and ranges; and paired date-block bootstrap differences in calibrated Brier score for every model pair. Holm adjustment controls family-wise error across the three pairwise comparisons. A descriptive average metric rank is included, but no model is automatically declared the universal winner.

Endpoints:
- `POST /api/research/tree-ensembles/walk-forward` accepts a labelled dataset for a one-off research run.
- `POST /api/research/tree-ensembles/archive-walk-forward` loads a named feature schema and target definition from PostgreSQL, runs the same evaluation and writes the result plus its data fingerprint to `model_validation_runs`.
- `GET /api/research/tree-ensembles/runs` and `/api/research/tree-ensembles/runs/:id` return tenant-scoped validation history and full reports.

### Live feature archive and label maturation

Migration `sql/migrations/0004_model_intelligence_feature_store.sql` creates:
- `pit_model_feature_snapshots`: immutable feature JSON, permanent security ID, ticker, source record, schema version, source vendor, source dataset, feature-availability timestamp, DB-assigned observation timestamp and ingestion timestamp.
- `pit_model_labels`: separately stored binary outcomes with a versioned target definition, source record, label-availability timestamp and ingestion timestamp.
- `model_validation_runs`: tenant-scoped, append-only model comparison reports and training fingerprints.

The live research refresh now appends a versioned `live-tech-fundamental-v3` snapshot for each eligible completed-session security with a reconciled SEC CIK. The feature contract combines the existing technical factors and sector/regime categories with point-in-time annual SEC CompanyFacts features (revenue/EPS growth, gross and operating margins, FCF margin/yield, price-to-sales, price-to-earnings, diluted-share growth and filing age). When `FMP_API_KEY` is configured and the account has the required endpoint entitlements, prospective FMP analyst-estimate and earnings-calendar snapshots add forward revenue/EPS consensus, observed 25-day estimate revisions, analyst count/dispersion, next-quarter EPS and days to the next earnings event. FMP values are timestamped when this application first observes them; they are never backdated into historical periods. Earnings-calendar dates are explicitly marked `VENDOR_CALENDAR_NOT_CONFIRMED`: the provider does not expose a confirmed-only filter or stable report time, so these are date-level catalyst features, not precise event-time claims. If FMP is not configured or access is denied, those fields remain null and the scanner reports the source limitation. SEC filing values use their original public-availability vintages. The snapshot stores bounded hashed multi-source provenance. Training loads up to 220 UTC observation dates, deduplicates to one latest snapshot per permanent security/session and caps the cross-section at 45 securities per date (at most 9,900 rows). It deliberately excludes the scanner's own score, confidence, price level and derived setup labels to avoid circular model reinforcement. Reference security / SPY prices and bar date remain label-maturation metadata, not model inputs. Provisional ticker-only identities are excluded.

A label-maturation routine creates `EXCESS_RETURN_POSITIVE_20D_V1` only after 20 subsequent completed security sessions and a matching SPY observation have been archived. The target is whether the security's split-and-distribution-adjusted return exceeded SPY over that horizon. The routine uses future-vintage adjusted baselines and suppresses labels when a material restatement changed the saved base price, rather than silently mixing incompatible adjusted-price vintages. Labels are not visible to training until their outcome and ingestion timestamps are no later than the requested evaluation cutoff.

Research ingestion endpoints are restricted to admin roles:
- `POST /api/research/model-feature-archive/features` appends source-versioned feature snapshots.
- `POST /api/research/model-feature-archive/labels` appends matured, separately versioned labels.
- The live scanner itself writes its eligible snapshots during the scheduled refresh; the public route does not accept arbitrary historical observation or ingestion timestamps.


### Live model inference and research ranking

The live scanner now calls `applyLiveModelResearch` after each completed refresh. It loads only matured `live-tech-fundamental-v3` observations with `EXCESS_RETURN_POSITIVE_20D_V1`, builds current prediction rows with the exact same feature builder, and passes permanent security identifiers through the Python worker. The live prediction feature schema must match the archived training schema exactly. Current prediction rows contain no target or label-availability field.

For resource control, live inference requires at least 500 labelled observations, 220 UTC observation dates and 40 examples of each class. Identical tenant, training, current-feature and validation-run fingerprints reuse a 24-hour in-process result cache. A changed feature set or newly matured label invalidates that cache. When at least 500 labelled observations, 200 UTC dates and 40 examples of each class exist, the authenticated live scanner automatically creates or refreshes a tenant-scoped repeated walk-forward report in the background when no report exists or the latest report is older than 14 days. It then fits the current prediction models in the background; technical research never waits for the heavy model run. The optional Python runtime or SQL archive can be unavailable without blocking technical research.

Live model probabilities are gated by the latest tenant-scoped repeated walk-forward report for the exact `live-tech-fundamental-v3` / `EXCESS_RETURN_POSITIVE_20D_V1` contract. A model passes only when all conditions hold across the combined outer OOS predictions: calibrated ROC-AUC > 0.52; the date-block 95% lower ROC-AUC bound > 0.50; calibrated Brier score and its 95% upper confidence bound both beat the OOS prevalence-only Brier baseline; 10-bin expected calibration error <= 0.15; at least four OOS folds, ROC-AUC fold standard deviation <= 0.10 and Brier fold standard deviation <= 0.05. The gates are deliberately conservative. Failure means its probability is diagnostic only and it does not influence ranking.

If at least two model families pass, the scanner uses matured Model Arena weights, requiring at least 80 distinct matured OOS dates, using 20-session circular moving-block bootstrap / 19-lag HAC uncertainty and capped at 20% per model, to compute its calibrated probability and expected excess-return consensus for the target "positive 20-session excess return versus SPY". It separately computes a research-rank score = 80% existing technical score + 20% validated model consensus. This only affects ordering within the existing technical-priority status bucket; it does not change the technical score, qualification state, entry references or any order. A single passing model is displayed as limited validation but does not change ranking. If none pass, no consensus or blended rank is published.

The `GET /api/research/live-setups` response now includes a top-level `modelResearch` summary and a per-security `modelSignal` with each model's calibrated probability, repeated-OOS metrics, confidence-bound gates, fold dispersion, validation-run ID, consensus dispersion and optional blended research rank. The endpoint uses optional Firebase authentication and restricts model inference/automatic validation to analyst and administrator roles. It applies tenant-scoped reports to a cloned technical scan; the shared cache never stores tenant-specific predictions. The Live Research view uses the authenticated fetch wrapper and displays these alongside the technical evidence. The probability is not a probability of positive absolute return or profit, and must not be interpreted as a personalized recommendation.

### Operational and statistical boundaries

- Apply migrations 0001–0010 in order before using the new durable endpoints. Migration 0008 adds continuous 20-session excess-return labels, 0009 separates source-side vintage from platform ingestion time, and 0010 adds an append-only external-provider PIT snapshot ledger. CI applies the full migration chain twice to a disposable PostgreSQL 16 database; this does not migrate a production database.
- This is a forward-built archive. It does not fabricate historical ingestion timestamps or pretend today's scanner values existed years ago. With a 20-session target, a 120-date minimum post-purge training window and four non-overlapping 20-date OOS folds, the live archive requires at least 200 matured observation dates, sufficient positive and negative examples, and up to 220 archived sessions to provide a buffer.
- The live feature schema now includes SEC annual filing features and optional prospective FMP analyst-estimate / earnings-calendar features. It is not a complete institutional data estate: FMP historical estimate revisions are captured prospectively from the time this application observes them, not reconstructed historically; numeric management guidance is not yet sourced into the live feature contract; analyst coverage and earnings-calendar access depend on FMP subscription entitlements; and valuation coverage is limited to price-derived multiples supported by archived SEC annual values. SEC historical filings can be backfilled with original public-availability timestamps, but platform ingestion timestamps are kept separate.
- Coverage is limited to the current curated live universe and CIK-reconciled names. This is not a complete historical US security master, survivorship-free universe, or licensed institutional dataset. Delisted securities, ticker changes and corporate actions still need independently reconciled coverage.
- The 20-session relative-return target is a research label, not a probability of profit, and it does not establish a trade recommendation. Model comparisons can be affected by target choice, class imbalance, correlated securities, regime drift, repeated research and limited sample size.
- Confidence intervals and Holm adjustment quantify specified sampling uncertainty; they do not cure data leakage, omitted variables, survivorship bias, model-selection bias or incomplete data lineage.
- The Python CI integration fits all 16 classifiers on deterministic synthetic observations with reduced tree counts and exercises model-specific nested temporal tuning, independent failure handling, and purged OOS return regression. Regression challengers use separate model-specific nested temporal tuning, per-family OOS metrics and date-block confidence intervals. These tests validate code paths, not predictive efficacy on historical market data. Full production configurations and real licensed data have not yet been benchmarked.
