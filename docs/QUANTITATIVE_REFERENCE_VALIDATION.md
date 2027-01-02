# Independent Quantitative Reference Validation

## Purpose

This suite adds independently written, deterministic reference calculations for selected
high-impact quantitative outputs. The reference routines live in the test file and do
not call production helper functions. Fixtures are intentionally small enough to inspect
and reproduce.

## Coverage added

- **ATR / Keltner:** True range starts with the first bar's high-low range. Wilder ATR
  is seeded from the first complete 14- or 20-observation true-range window and then
  recursively smoothed. DMI directional movement still correctly begins on the second
  bar because it requires a prior high/low.
- **RSI:** Independent gain/loss construction and Wilder seed/recursion.
- **SMA position:** Independent simple-average reference.
- **Periodic performance:** Compounded total return, sample volatility, annualized
  Sharpe, zero-lag Newey-West Sharpe, drawdown, interpolated historical VaR and
  empirical tail-average CVaR.
- **Portfolio risk:** Independent sample covariance matrix and quadratic-form
  portfolio variance; EWMA recursion, historical VaR/CVaR, correlations, stress
  arithmetic and component risk contributions are checked independently. The parity
  fixture exposed and fixed a floating-point tail-count over-rounding case at 95% CVaR.
- **Factor econometrics:** Independent two-parameter OLS solution, residual variance,
  R-squared, classical standard error and Bartlett-kernel Newey-West HAC sandwich
  standard error with finite-sample scaling.
- **Bayesian regression:** Closed-form conjugate posterior mean, posterior residual
  variance and coefficient standard error for a one-feature Normal / inverse-Gamma
  model.
- **Monte Carlo:** Independently reproduced seeded circular moving-block resampling,
  terminal-value quantiles, maximum-drawdown quantiles and event probabilities.
- **Strategy research:** Independent checks of the module's simple-average RSI and ATR
  conventions, momentum, realized volatility, Bollinger z-score, relative volume,
  breakout score and cross-sectional z-score ranking. This explicitly keeps its
  simple-average conventions distinct from Wilder-smoothed technical-page indicators.
- **Degenerate risk input:** Constant-return assets have zero variance, so their
  pairwise correlation is mathematically undefined. The engine now returns a finite
  zero placeholder off-diagonal and emits an explicit warning rather than returning
  NaN/Infinity in the API payload.

## Execution

The suite is included in the normal `npm test` script and therefore runs in the
backend-integrity CI workflow.

## Interpretation and limitations

Passing these fixtures establishes agreement with the explicitly documented formulas
for the tested cases. It does not prove correctness for every edge case, data vendor,
exchange calendar, corporate-action policy, instrument type or market regime.

The suite is not a substitute for:
- pinned TA-Lib / pandas-ta / other independent vendor-library parity fixtures across
  multiple versions and initialization conventions;
- validation on licensed, corporate-action-adjusted, point-in-time market data;
- independent review of every factor, econometric, options, fixed-income, crypto and
  event-study model;
- end-to-end tests against the production database, market-data providers and deployed
  runtime.

Any indicator or model not listed in the coverage section remains outside this
milestone's independent parity claim. No predictive efficacy or investment performance
claim is implied.
