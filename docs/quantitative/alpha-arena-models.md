# Alpha Arena — model-by-model research specifications

The roster is now backed by sixteen distinct model procedures in `server/quant/arenaModelAdapters.ts`. They are not aliases to one common prediction function. Every adapter emits an expected benchmark-relative return, a calibrated-form probability transform, a predictive dispersion estimate, a 90% normal-approximation interval, selected-feature diagnostics, and explicit algorithm/version metadata.

## Model specifications

| Model | Actual procedure | What makes it distinct |
|---|---|---|
| Random Forest | 64 bootstrap CART trees, randomized feature subspaces, shallow recursive splits | Captures nonlinear thresholds/interactions; tree dispersion is retained as epistemic uncertainty. |
| XGBoost | 100 rounds of residual CART boosting with shrinkage | Sequential residual fitting, shallow trees and a conservative learning rate. |
| CatBoost | Chronologically ordered category target encoding with prior smoothing, then residual boosting | Category statistics use only earlier rows in the training order, reducing target-encoding leakage. |
| Ridge Factor | Standardized multivariate ridge regression | L2 regularization stabilizes correlated factor exposures; coefficient-based attribution is exposed. |
| Bayesian Regression | Gaussian-prior ridge posterior approximation | Posterior shrinkage and residual-based predictive uncertainty are returned rather than only a point estimate. |
| Elastic Net | Cyclic coordinate descent with soft thresholding | L1 sparsity plus L2 grouping for correlated predictors. |
| Cross-sectional Rank | Within-cohort percentile transformation and shrunken rank/return slope | Learns relative ordering, not a raw factor-score-to-return mapping. |
| Momentum | Volatility-scaled 20/60/120-period momentum blend | Distinguishes medium/long persistence and scales by realized volatility. |
| Mean Reversion | Short-horizon reversal with a medium-trend gate | Fades extreme moves only when the larger trend is not too strong. |
| Trend Following | Multi-window trend agreement with breakout and volume confirmation | Requires directional consensus and adjusts conviction for breakout/volume confirmation. |
| ARIMA | Regularized AR(2) fit on supplied chronological target history | Uses lagged return dynamics and clips explosive point forecasts. |
| Kalman State Space | Adaptive local-level/local-slope Kalman filter | Updates latent level, slope and state uncertainty through observation innovations. |
| HMM Regime | Two-state Gaussian hidden Markov approximation with iterative emission updates | Conditions the next-period mean and variance on filtered calm/stress state probabilities. |
| Quality + Momentum | Quality-gated multi-horizon momentum with leverage and low-volatility overlays | Requires price strength to be supported by fundamental-quality inputs. |
| Relative Value | Peer-residual/spread z-score convergence with beta and sector overlays | Models relative dislocation, not outright market direction. |
| Neural Sequence | Small tanh sequence MLP trained by bounded SGD | Learns nonlinear interactions across explicitly lagged sequence features. |

## Feature contract and data requirements

All models consume numeric features that were observable at the forecast timestamp. Training rows must be strictly earlier than the forecast timestamp, have finite targets/features, and contain unique instrument/timestamp keys. Feature columns are standardized using training-only means and standard deviations. Missing numeric values are represented as zero after standardization; production feature pipelines should additionally publish missingness flags and reject stale/unavailable source data.

Specialized models need semantically named features. The preferred feature list in `ARENA_MODEL_SPECS` is documentation and adapter guidance, not a claim that every preferred field is mandatory. Time-series estimators require explicit chronological `targetHistory`; HMM may default to the chronologically supplied training target sequence. The caller must guarantee that history is point-in-time, same instrument, same target definition and same benchmark.

## Output and safeguards

Each adapter returns model-specific version metadata, point estimate, probability-positive transform, predictive standard deviation, a 90% normal-approximation interval, selected-feature diagnostics, training sample count, regularization settings and warnings. These intervals are diagnostics, not calibrated confidence guarantees. The probability transform is not yet empirically calibrated; route it through a held-out calibration set before interpreting it as a real-world probability.

The implementations are research-grade starting estimators, not a claim of institutional validation or proven alpha. In particular, the current HMM is a compact two-state approximation, the Bayesian posterior uses a ridge/Gaussian approximation, the neural model is a small MLP rather than a transformer, and the tree learners are intentionally shallow. Each requires purged walk-forward evaluation, feature ablation, hyperparameter selection inside training folds, calibration, dependence-aware uncertainty and benchmark-relative net-of-cost scoring before any production weighting.

The adapters do not automatically submit to the forecast ledger. Integration must be performed by a point-in-time orchestrator that constructs a common feature snapshot, enforces identical forecast timestamps/horizons/targets/benchmark/currency, invokes each adapter, fingerprints its source data and code revision, then submits only successful forecasts. Failed models must remain absent—not silently replaced with synthetic values.
