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
