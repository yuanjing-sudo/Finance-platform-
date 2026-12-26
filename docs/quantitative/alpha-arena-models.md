# Alpha Arena — specialist model implementations

The implementation lives in `server/quant/arenaModelAdapters.ts`. Each roster ID dispatches to a different estimator or signal construction, with its own minimum sample, preferred feature set, model version, uncertainty estimate and diagnostics. The common output contract makes them comparable; it does not make their statistical assumptions interchangeable.

## The sixteen specialists

| Model | Actual implementation | Distinctive purpose |
|---|---|---|
| Random Forest | 64-tree bootstrap CART forest with randomized feature subspaces | Captures nonlinear thresholds/interactions; retains tree-dispersion as an uncertainty proxy |
| XGBoost | Stochastic residual CART boosting with row/column subsampling and shrinkage | Reduces tree correlation through randomized observations and feature subsets |
| CatBoost | Chronologically ordered category target encoding plus residual boosting | Adds leakage-aware category priors (sector/industry) before boosting |
| Ridge Factor | Standardized cross-sectional ridge regression | Controls multicollinearity and exposes factor coefficients |
| Bayesian Regression | Gaussian-prior ridge posterior with analytic design-matrix predictive leverage | Adds parameter shrinkage and input-dependent posterior predictive uncertainty |
| Elastic Net | Cyclic coordinate descent with L1/L2 penalty | Sparse factor selection while retaining grouped shrinkage |
| Cross-sectional Rank | Same-timestamp peer cohort ranks, learned signed factor weights and cross-sectional slope | Scores a security relative to its contemporaneous peer set |
| Momentum | Volatility-scaled 20/60/120-day momentum blend | Rewards persistent relative strength while controlling volatility |
| Mean Reversion | Short-horizon reversal with medium-trend gate and volatility normalization | Fades stretched moves only when medium-term trend does not strongly oppose |
| Trend Following | Multi-horizon trend agreement plus breakout/volume confirmation | Requires trend persistence and confirmation rather than a single momentum input |
| ARIMA | Regularized AR(2) return dynamics | Models serial dependence from a separate chronological target-history vector |
| Kalman State Space | Adaptive local-level/local-trend Kalman filter | Tracks latent level/slope and propagates state/observation uncertainty |
| HMM Regime | Multi-start two-state Gaussian HMM using scaled forward-backward inference and Baum–Welch | Estimates calm/stress state probabilities and regime-conditioned return/volatility |
| Quality + Momentum | Quality-gated 20/60-day momentum with leverage, profitability and low-volatility overlays | Distinguishes durable strength from fragile price momentum |
| Relative Value | Peer-residual/spread z-score convergence with beta, sector and volatility overlays | Detects peer-relative dislocations and estimates convergence |
| Neural Sequence | Small tanh MLP trained with shuffled stochastic-gradient updates | Learns nonlinear interactions across engineered lagged features |

The detailed algorithm identifier, model version, minimum sample and preferred features are exposed by `GET /api/research/model-arena/catalog` under `modelSpecs`.

## Data contract and leakage controls

Training rows provide `asOf`, `labelAvailableAt`, `instrument`, point-in-time numeric `features`, optional `category`, and benchmark-relative `targetExcessReturnPct`. Both feature time and label availability are checked: every label must have matured before the forecast timestamp. The forecast input is a separate unlabeled observation with its own timestamp and feature map. Every training timestamp must be strictly earlier than the forecast timestamp; duplicate instrument/timestamp rows are rejected.

For Cross-sectional Rank, supply a `peerFeatures` panel with an explicit `asOf` matching the exact forecast timestamp. The training data must contain at least five usable same-timestamp cohorts with five or more securities each. The forecast panel must contain at least four peers excluding the target instrument; missing peer features are rejected rather than silently imputed.

ARIMA, Kalman and HMM consume a separate chronological, timestamped `targetHistory` containing `asOf`, `labelAvailableAt` and `targetExcessReturnPct`. Every historical label must be mature before the current forecast timestamp. HMM requires at least 120 observations and uses multiple EM initializations. The adapter does not infer a missing price history from unrelated securities.

The adapter standardizes numeric features using training-row statistics and intersects training feature names with the forecast feature schema. Callers remain responsible for point-in-time feature availability, benchmark alignment, corporate actions, delisted securities, survivorship-free universes, calendar correctness, and purging/embargo of overlapping forward labels.

## Forecast API

All endpoints are authenticated and restricted to admin/analyst roles, with a dedicated rate limit.

- `POST /api/research/model-arena/forecast`: runs one specialist. Required fields: `modelId`, `trainingRows`, and separate unlabeled `input`; optional `options.seed` and timestamped `options.targetHistory` (required by ARIMA, Kalman and HMM).
- `POST /api/research/model-arena/forecast-all`: evaluates all sixteen specialists independently against the same training rows and forecast input. A model whose prerequisites are missing is returned as `SKIPPED` with its own reason; successful models are not discarded because another specialist needs a longer history or peer panel.
- Both endpoints return `publishedToArenaLedger: false`. They do not silently submit forecasts to the competition ledger.

The resulting model version, expected excess return, positive probability, predictive standard deviation, 90% interval and model-specific diagnostics can be used by a separately governed adapter publisher to populate the immutable Alpha Arena ledger. That publisher must attach target definition, benchmark, currency, source fingerprint, code revision and horizon.

## Limitations that must remain visible

These are transparent, dependency-light research implementations, not certified replicas of proprietary libraries or proof of predictive alpha.

- The XGBoost path is stochastic residual CART boosting with row/column subsampling and shrinkage; it does not claim native XGBoost histogram, sparsity-aware or distributed-training parity.
- The CatBoost path implements ordered category target encoding with a prior and residual boosting; it does not claim the full native CatBoost ordered-boosting engine.
- Bayesian Regression uses a Gaussian-prior ridge posterior mean and analytic design-matrix predictive leverage; it is not a full posterior sampler, and its uncertainty remains conditional on linear-Gaussian assumptions.
- The Neural Sequence model is a compact MLP over engineered lag features, not a transformer or raw-market sequence architecture.
- Momentum, reversal, trend, quality/momentum and relative-value paths depend on the semantic correctness and units of caller-supplied feature names.
- Cross-sectional rank depends on a genuinely synchronized, point-in-time peer panel; stale or mismatched peer data invalidates its interpretation.
- Predictive standard deviations and 90% intervals are residual/posterior proxies until independently calibrated on a purged, untouched calibration set. Kalman process and observation noise are adaptively updated from innovations; AR(2) coefficients are constrained to a stable absolute-sum bound.
- A single fit is not a validation study. Production model eligibility must still depend on matured ledger outcomes, purged nested walk-forward testing, dependence-aware uncertainty, multiple-testing controls and drift monitoring.

No model is automatically promoted or given allocation because it produced a finite forecast. Alpha Arena's separate performance engine remains the only source of adaptive ensemble weights.
