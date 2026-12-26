# Alpha Arena — specialist model laboratory

## Why the roster is more than labels

`server/quant/modelArenaEstimators.ts` provides a deterministic estimator implementation for each roster identifier. The common output contract exists so that the competition ledger can compare forecasts; it does not make the estimators interchangeable.

| Model | Estimation approach | Specialist purpose and diagnostics |
|---|---|---|
| Random Forest | Bootstrap aggregation of randomized regression trees | Nonlinear interactions, bagging stability and tree/member dispersion |
| XGBoost | Sequential residual gradient boosting | Shrinkage-controlled nonlinear fitting with shallow residual trees |
| CatBoost | Ordered, symmetric residual-boosting approximation | Symmetric split structure and ordered-style residual fitting; not a replacement for the official CatBoost library or native categorical target statistics |
| Ridge Factor | L2-regularized linear factor regression | Stable correlated-factor coefficients and shrinkage |
| Bayesian Regression | Gaussian-prior regularized regression approximation | Posterior-mean coefficients and residual-noise diagnostics; a full posterior sampler is not yet implemented |
| Elastic Net | Cyclic coordinate descent | Sparse selection under correlated predictors with L1/L2 mixing |
| Cross-sectional Rank | Feature rank-spread scoring | Relative ranking signal; meaningful peer ranking requires same-timestamp cross-sectional panels |
| Momentum | Linearly weighted trailing returns | Time-series persistence with lookback and volatility diagnostics |
| Mean Reversion | AR(1) deviation-reversion estimate | Reversion coefficient, half-life and standardized deviation |
| Trend Following | Multi-speed moving-average and breakout composite | Fast/slow trend alignment and rolling breakout excess |
| ARIMA | AIC-selected autoregressive AR(p) model | Lag-order selection, fitted coefficients and information criterion |
| Kalman State Space | Local-linear-trend Kalman filter | Filtered level, slope, state uncertainty and innovation dispersion |
| HMM Regime | Three-state Gaussian HMM with multi-start Baum–Welch | Regime probabilities, likelihood, BIC and convergence diagnostics |
| Quality + Momentum | Training-only feature/forward-return covariance composite | Quality proxy diagnostics; requires economically meaningful point-in-time fundamental features |
| Relative Value | Market-proxy residual regression and AR(1) spread reversion | Market loading, residual dispersion, spread z-score and residual persistence |
| Neural Sequence | Small tanh MLP trained with full-batch backpropagation | Nonlinear feature interactions, optimization trace and hidden-unit diagnostics |

## Data contract

Each training row contains:
- A strictly increasing ISO-8601 timestamp.
- An instrument identifier.
- A stable map of finite numeric feature values.
- A forward target return in percentage points.

Rows must be point-in-time safe before reaching this module. Feature availability timestamps, corporate-action handling, delisting returns, benchmark alignment, survivorship-free universe construction and label purging/embargo are upstream responsibilities. This estimator module validates chronology and schema but cannot prove upstream feature provenance.

## Evaluation protocol

Every estimator uses a strict chronological holdout:
- Default holdout: final 20% of rows.
- Configurable range: 10%–35%.
- At least 60 training and 12 holdout observations.
- Standardization parameters are fit on training rows only for holdout scoring.
- Holdout MAE, Brier score, directional accuracy and residual quantiles are returned.
- After holdout evaluation, the estimator is refit on all available rows for the latest forecast. The holdout metrics remain from the earlier unseen segment.

The HMM requires at least 120 rows. Tree counts, depth, learning rate, regularization, iteration limits and random seed are configurable within bounded implementations.

## Important implementation boundaries

These are serious research implementations, not certified replicas of proprietary packages:
- XGBoost is a dependency-light gradient-boosted tree implementation, not the native XGBoost runtime.
- CatBoost is a symmetric residual-boosting approximation. Native CatBoost ordered categorical target statistics and ordered boosting are not claimed.
- Bayesian regression currently exposes a Gaussian-prior regularized posterior-mean approximation, not a full posterior predictive sampler.
- Cross-sectional rank and relative value need a synchronized point-in-time peer panel for their strongest intended use. Their current estimator variants explicitly report this limitation.
- Momentum, trend and mean-reversion variants use the supplied chronological target series; production adapters should pass instrument-specific histories rather than a mixed panel.
- Neural Sequence consumes engineered lag/sequence features; it is not a raw-price transformer or a large deep-learning architecture.
- Holdout scores are one split. Production eligibility must continue to use the Alpha Arena matured OOS ledger, purged walk-forward evaluation, dependence-aware uncertainty and calibration monitoring.

## Integration

Use `runArenaEstimator(modelId, rows, config)` for one specialist or `runAllArenaEstimators(rows, config)` for the full roster. The returned expected return and positive probability are model forecasts only. The caller must attach the model version, source fingerprint, code revision, target definition, benchmark, currency and horizon before submitting to the immutable Alpha Arena forecast ledger.

No estimator is auto-published to the live competition ledger by this module. Adapter orchestration, instrument-universe scheduling, point-in-time feature construction, forecast publication and matured-outcome reconciliation remain separate integration work.
