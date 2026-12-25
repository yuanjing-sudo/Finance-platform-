# Quantitative research engine

This module set provides deterministic, auditable research calculations behind authenticated API routes. It is a research and validation layer, not an execution engine or a claim of institutional certification.

## API surface

All endpoints are mounted under `/api/research`, require a verified Firebase ID token, resolve the caller's PostgreSQL tenant, and use a PostgreSQL-backed distributed rate limiter.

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
