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
| `POST /cross-sectional-rank` | Cross-sectional standardized ranking of supplied strategy diagnostics |\n| `POST /stock-selection/analyze` | Independent momentum/trend, mean-reversion and breakout models, 0–100 setup spotting, and a separate early-move state detector |\n| `POST /stock-selection/rank` | Independent universe rankings by setup score, early-move score and each of the three strategy methods |

## Three-method stock discovery framework\n\nThe new `server/quant/stockSelection.ts` module keeps three distinct selection methods visible rather than collapsing them into one opaque score:\n\n1. **Momentum / trend** — 20/60-session price momentum, benchmark-relative strength, SMA20/SMA50 alignment, relative volume and RSI context.\n2. **Mean reversion** — RSI and distance-to-mean dislocation, drawdown context, higher-low stabilization and explicit falling-knife penalties. Oversold conditions alone cannot create a strong reversal case.\n3. **Breakout** — distance to the prior 20-session high, volatility contraction, relative-volume expansion, trend alignment and extension penalties.\n\nThe separate **Setup Spotting Engine** scores catalyst (20), technical structure (20), fundamental improvement (20), momentum/relative strength (15), valuation (10), market/sector regime (10) and risk/reward (5), then applies explicit deductions for parabolic extension, vertical short-term moves, illiquidity, dilution, lowered guidance, broken structure and unverified data. Missing risk/reward or evidence is not silently imputed as positive.\n\nThe **Early Move Detector** separately scores volatility compression, relative volume, price/benchmark/sector strength, base structure and pivot proximity. It emits a state (base, contraction, accumulation, breakout attempt, confirmed expansion or extended), observable metrics and invalidation signals. A prior score can be supplied to calculate score change.\n\nThe universe rank endpoint returns separate ordered lists for setup score, early-move score and each method. This makes disagreements inspectable. Scores are deterministic screening heuristics, not trained probabilities, expected returns or trading instructions.\n\n## Statistical safeguards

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
