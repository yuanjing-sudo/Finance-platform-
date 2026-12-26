# Alpha Arena — adaptive 16-model research ensemble

Alpha Arena is a separate workbench and a tenant-scoped, append-only forecast competition. Its job is to learn which model forecasts have demonstrated better out-of-sample performance for a particular forecast horizon, then combine only eligible forecasts with capped weights.

It now includes a scheduled execution service that constructs a point-in-time technical panel, fits the available specialist adapters on each refresh, publishes only outputs actually emitted by those adapters, reconciles matured outcomes and records adaptive-weight snapshots. It does not persist fitted model artifacts. Missing prerequisites are reported as skips rather than replaced with synthetic forecasts. The fixed roster remains a competition contract: the automated price-only path currently skips Quality + Momentum until point-in-time accounting fundamentals are connected.

## Sixteen model roster

| ID | Model | Family / role |
|---|---|---|
| random_forest | Random Forest | Bagged nonlinear tabular baseline |
| xgboost | XGBoost | Regularized gradient boosting |
| catboost | CatBoost | Categorical and mixed-data boosting |
| ridge_factor | Ridge Factor | Regularized factor model |
| bayesian_regression | Bayesian Regression | Posterior predictive regression |
| elastic_net | Elastic Net | Sparse correlated-factor regression |
| cross_sectional_rank | Cross-sectional Rank | Relative security ranking |
| momentum | Momentum | Time-series and relative momentum |
| mean_reversion | Mean Reversion | Reversal hypothesis |
| trend_following | Trend Following | Trend persistence and breakout continuation |
| arima | ARIMA | Autoregressive time-series model |
| kalman_state_space | Kalman State Space | Time-varying latent state |
| hmm_regime | HMM Regime | Regime-conditioned expected return |
| quality_momentum | Quality + Momentum | Fundamental and price-strength composite |
| relative_value | Relative Value | Spread and residual-based relative value |
| neural_sequence | Neural Sequence | Sequence-based temporal representation |

The roster is a competition schema, not a claim that all sixteen independent training adapters are already deployed. Current integrations and future model services must submit forecasts through the same contract. Unsubmitted, unvalidated or underperforming models have zero ensemble weight.

## Forecast contract

A forecast is immutable and contains:

- `modelId`: one of the sixteen fixed IDs.
- `instrument`: normalized ticker or permanent security identifier.
- `horizonDays`: integer from 1 to 365.
- `forecastAt`: timezone-aware point-in-time timestamp.
- `expectedExcessReturnPct`: expected return in percentage points relative to the chosen benchmark.
- `probabilityPositive`: probability that the same horizon's excess return is positive.

All models in a given instrument/horizon ensemble must share the exact same forecast timestamp. The benchmark, currency, target construction, return convention, corporate-action policy and label horizon must be standardized by the upstream adapter. The current schema expects percentage-point returns and a probability in [0,1].

## Persistent APIs

All endpoints are authenticated and tenant-isolated.

### Model catalog

`GET /api/research/model-arena/catalog`

Returns the fixed 16-model roster.

### Submit forecasts

`POST /api/research/model-arena/forecasts`

```json
{
  "forecasts": [
    {
      "modelId": "xgboost",
      "modelVersion": "1.0.0",
      "targetDefinition": "EXCESS_RETURN_V1",
      "benchmarkId": "SPY",
      "baseCurrency": "USD",
      "sourceFingerprint": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "codeRevision": "abcdef1234567",
      "instrument": "AAPL",
      "horizonDays": 20,
      "forecastAt": "2026-12-26T00:00:00.000Z",
      "expectedExcessReturnPct": 2.4,
      "probabilityPositive": 0.64
    }
  ]
}
```

Each forecast includes model version, target definition, benchmark, currency, SHA-256 source fingerprint and Git code revision. Model weights are isolated by model version; a new model version must earn its own OOS record. Benchmark, target and currency must match across an ensemble. Identical retries are idempotent. A conflicting forecast with the same model/version/instrument/horizon/timestamp identity is rejected. Forecasts are never overwritten. The database stamps the actual insertion time and rejects a forecast submitted after its target horizon has already matured, preventing retrospective backfill from masquerading as live OOS evidence.

### Record realized outcomes

`POST /api/research/model-arena/realizations`

```json
{
  "realizations": [
    {
      "forecastId": "id-returned-by-forecast-ingest",
      "actualExcessReturnPct": 1.8,
      "realizedAt": "2027-01-25T00:00:00.000Z"
    }
  ]
}
```

The database verifies tenant ownership, uniqueness and the full stated calendar-day horizon. Realizations are append-only and cannot be updated or deleted. The outcome must be the same benchmark-relative target that the forecast predicted. Do not score forecasts with a proxy or a different benchmark.

### Dashboard and adaptive ensemble

- `GET /api/research/model-arena/pending-forecasts?horizonDays=20&targetDefinition=EXCESS_RETURN_V1&benchmarkId=SPY&baseCurrency=USD&limit=100` (pending IDs for outcome reconciliation).\n- `GET /api/research/model-arena/dashboard?horizonDays=20`
- `POST /api/research/model-arena/ensemble`

The ensemble endpoint accepts current forecasts and a horizon, loads the tenant's matured historical outcomes for that horizon, derives weights and returns weighted instrument-level expected excess return, probability and forecast dispersion.


## Automated execution and outcome operations

The automated runner is implemented in `server/quant/modelArenaPipeline.ts`, with deterministic point-in-time panel construction in `server/quant/modelArenaPipelineMath.ts`.

- `POST /api/jobs/alpha-arena-refresh` is a server-side scheduled-job endpoint protected by a constant-time `X-Cron-Secret` comparison. It also requires `X-Code-Revision` to be a real Git commit SHA.
- `.github/workflows/alpha-arena-refresh.yml` runs on weekdays after the US cash-session close and supports manual dispatch. Configure repository secrets `APP_URL` and `CRON_SECRET`. Scheduled GitHub workflows run only after this workflow reaches the repository's default branch; deploy the matching application revision and apply SQL migration `0009_model_arena_automation.sql`.
- A PostgreSQL advisory lock prevents overlapping refreshes. Every run records its status, source fingerprint, code revision, universe coverage, training sample, published forecasts, realized outcomes, skipped models and warnings in `model_arena_pipeline_runs`.
- The runner fetches two years of daily Yahoo Finance bars, ranks the available research universe by trailing dollar volume, and forecasts the top 20 eligible securities. It creates a 20-calendar-day benchmark-relative target against SPY, builds up to 24 synchronized historical cross-sectional cohorts separated by at least the full label horizon, and runs each specialist independently.
- Forecasts are published to every existing tenant's immutable forecast ledger. Retries with identical outputs are idempotent; a same-identity forecast with changed source/output is reported as an immutable conflict and is never overwritten.
- Due forecasts are reconciled only when both security and SPY prices exist at the forecast date and at/after the full calendar-day horizon. The outcome is the security's simple return minus SPY's simple return. Outcomes are appended once, and the adaptive weighting engine is recalculated per tenant.
- Each run appends a tenant-specific allocation snapshot to `model_arena_weight_snapshots`. Snapshots are immutable and preserve the exact allocation, sample count, source fingerprint and code revision used at that time.
- Each automated forecast also stores an immutable specialist diagnostic record: predictive standard deviation, 90% interval, algorithm/version, training-row count, feature count, selected features, regularization settings and warnings. The pending-forecast API and workbench expose these fields for inspection.
- `GET /api/research/model-arena/operations` exposes recent execution health and the latest tenant allocation snapshot to admin/analyst users.

### Explicit data and model boundaries

The automated market-data pipeline currently has a price-only feature contract. It calculates returns, volatility, momentum, RSI, price/volume z-scores, breakouts, beta and peer/sector-relative technical features from daily bars. It does **not** manufacture profitability, leverage, valuation or other accounting fields. Quality + Momentum is therefore explicitly skipped until point-in-time fundamental snapshots are connected.

The 20-security cohort is selected from the current live research universe using current trailing dollar volume. Historical rows therefore retain survivorship and universe-selection bias. Yahoo Finance is a convenient public research feed, not a licensed institutional point-in-time vendor; corporate-action revisions, historical constituent membership, delistings, calendar alignment and source outages require further controls. The pipeline's forecast ledger is genuinely forward-scored only after the forecast horizon matures, but that alone does not make the historical training cohort survivorship-free or establish profitable predictive skill.

The current automation uses a 20-calendar-day horizon. It does not place trades, generate orders or provide investment recommendations. A cold-start tenant remains unweighted until enough live matured observations pass the existing skill and uncertainty gates.

## Weighting methodology

For every model, only matured historical OOS forecasts are scored.

1. Probability score: Brier loss, `(p - y)^2`.
2. Return score: absolute error between expected and realized excess return.
3. Baselines: within-model historical prevalence for Brier loss and a zero-return forecast for return MAE.
4. Skill: `Brier skill = 1 - model Brier / baseline Brier`; `return MAE skill = 1 - model MAE / zero-forecast MAE`.
5. Composite: default 65% Brier skill and 35% return-MAE skill.
6. Cohort construction: forecasts on the same UTC date form one cross-sectional cohort. Cohorts are sorted chronologically, and only dates separated by at least the full forecast horizon are retained for scoring. This prevents daily overlapping 20-day labels from being counted as independent observations.
7. Recency: exponentially decayed cohort observations. The default half-life is horizon-aware: `max(90 days, 30 × horizonDays)`; the 20-calendar-day automated pipeline therefore uses 600 days.
8. Reliability: shrinkage factor `effectiveCohortN / (effectiveCohortN + priorStrength)`, with prior strength 60 by default.
9. Evidence gate: at least 30 non-overlapping forecast-date cohorts, cohort effective sample size at least 65% of the minimum, positive composite skill and a one-sided 90% lower bound above zero.
10. Allocation: softmax of reliability-adjusted cohort skill, with a hard 20% maximum per model. Models below the evidence/skill gate receive zero weight.

Brier and return-error metrics are computed on the retained non-overlapping cohorts. Cross-sectional security forecasts are first averaged within each date cohort, so a date with more symbols does not automatically dominate the time-series evidence. The lower bound is based on weighted dispersion across retained cohort scores, rather than treating each security forecast as independent. This is materially safer for overlapping horizons, but it is still an approximate cohort-level interval: adjacent non-overlapping blocks can retain residual dependence, and market-wide common shocks or universe selection can still bias results. A date-block bootstrap/HAC extension and survivorship-free point-in-time universe are still required before treating the weights as validated predictive skill.

If no model passes, the status is `COLD_START` or `NO_VALIDATED_EDGE`; the platform refuses to force a winner. Unallocated weight remains a neutral prior (zero expected excess return and 50% probability), rather than being redistributed to weak models. This prevents one surviving model from silently receiving 100% of the ensemble.

## Database and governance

Migrations `0008_model_arena_ledger.sql`, `0009_model_arena_automation.sql` and `0010_model_arena_diagnostics.sql` create the tenant-isolated forecast/outcome ledger, immutable weight snapshots, operational run history and per-forecast specialist diagnostics. Forecast ingestion is transactionally idempotent; realization batches are all-or-nothing.

The ledger is a performance record, not a guarantee of unbiased evaluation. Upstream services remain responsible for point-in-time feature lineage, survivorship-bias-free security identity, benchmark consistency, data-vendor corrections, target overlap, and recording every experiment rather than only successful runs.

## Operating sequence

1. Connect a model adapter to one roster ID and publish forecasts before outcomes are known.
2. Wait for the stated horizon and submit the corresponding benchmark-relative realized excess return.
3. Refresh the dashboard for the same horizon.
4. Inspect each model's sample count, effective sample size, Brier skill, return-MAE skill, composite skill and lower-bound gate.
5. Run the ensemble only after model weights are supported by sufficient OOS evidence.
6. Monitor weight concentration and model degradation; do not automatically convert the ensemble into orders.

This is a research allocation mechanism. It is not a validated production alpha model, a recommendation, or a promise that the highest-weight model will continue to outperform.
