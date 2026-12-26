# Integrated Eight-Pillar Quantitative Research Platform

## What is now integrated

The new research platform is a shared deterministic engine, authenticated API router and first-class section inside the existing Quantitative Research Workbench. It is additive to the six existing workbench capability groups; it does not replace their existing routes.

| Pillar | Engine | API |
|---|---|---|
| 1. Point-in-time data integrity | Availability-time validation, duplicate-key checks, missingness, source/currency/adjustment metadata | `POST /api/research-platform/data/audit` |
| 2. Research validation | Expanding chronological train/validation/test folds with explicit purge and embargo gaps | `POST /api/research-platform/validation/walk-forward` |
| 3. Alpha discovery diagnostics | Cross-sectional Pearson IC, rank IC, hit rate, dispersion and descriptive IC t-statistic | `POST /api/research-platform/alpha/evaluate` |
| 4. Portfolio risk | Covariance, marginal variance, component variance contribution and annualized volatility | `POST /api/research-platform/portfolio/decompose` |
| 5. Regime intelligence | Transparent trailing realized-volatility and compounded-trend classifications and transition counts | `POST /api/research-platform/regimes/diagnose` |
| 6. Model intelligence | AUC, Brier, log loss, calibration bins, ECE and threshold precision/recall | `POST /api/research-platform/models/diagnostics` |
| 7. Multi-asset infrastructure | Exact timestamp intersection, coverage and dependence matrix; no silent forward-fill | `POST /api/research-platform/multi-asset/analyze` |
| 8. Unified orchestration | PIT gate followed by the research components and a versioned evidence-shaped response | `POST /api/research-platform/orchestrate` |

The workbench exposes these operations under **Integrated Research Platform**. The API is mounted at `/api/research-platform`, requires authentication plus analyst/admin role, and uses a dedicated distributed rate limiter. The capability inventory is available at `GET /api/research-platform/capabilities`.

## Engine contracts and safeguards

### Point-in-time data
Every observation carries both `observationTime` and `availableAt`. The audit rejects observations unavailable at the requested decision timestamp, rejects duplicate symbol/field/observation-time keys, and records source count, missingness, currencies and adjustment bases. Observation time is not treated as proof of availability. Corporate-action correctness and source truth still depend on upstream providers and ingestion controls.

### Walk-forward
The splitter requires strictly increasing timestamps and explicit train, validation, test, purge and embargo sizes. It returns positional fold boundaries rather than silently training a model. Strategy-specific runners must fit, select parameters and regenerate signals independently inside each fold. Variable-horizon event labels need an event-aware purge implementation.

### Alpha diagnostics
Cross-sectional IC and rank IC are computed per timestamp; the output includes average IC, positive-date share, hit-rate diagnostics and a descriptive t-statistic. The t-statistic is not HAC-adjusted. Researchers must account for overlapping labels, serial dependence, multiple testing, universe membership, delistings, turnover, borrow and execution costs before claiming predictive or tradable alpha.

### Portfolio risk
Component variance contributions reconcile to sample portfolio variance. Hedging positions may have negative risk contributions. Each asset supplies an explicit timestamp vector; the engine rejects positional-only or mismatched time alignment. Weights must sum to one. This generic linear-return decomposition does not model nonlinear options, liquidity, FX, funding or market impact.

### Regimes
The initial regime engine is deliberately interpretable: rolling realized volatility and compounded trend. It is not represented as a hidden Markov model, a macroeconomic causal model or a forecast. Thresholds are diagnostic conventions and should be calibrated by market and asset class.

### Model diagnostics
AUC, Brier, log loss and calibration are derived from supplied probability/label pairs. Labels must be matured, point-in-time aligned and held out from training/model selection. Calibration bins may be sparse; confidence intervals and class-imbalance diagnostics should be added before production model comparisons.

### Multi-asset
Only exact common timestamps are used. The engine refuses to forward-fill missing markets or silently substitute stale marks. Different market holidays, trading hours, currencies and total-return conventions can still create sample-selection and comparability problems.

### Orchestration
The orchestrator blocks on failed PIT gates, then runs the deterministic diagnostics and returns a single structured report with quality-gate flags, warnings and limitations. It does not fetch licensed data, train a model inside each fold, produce a causal macro model, or issue investment recommendations.

## Validation

- `tests/researchPlatform.test.ts` covers all eight engines, PIT failure cases, purge/embargo boundaries, rank-IC behavior, risk contribution reconciliation, regime output, calibration, exact multi-asset alignment and orchestrator gating.
- `tests/quantitativeWorkbenchIntegration.test.ts` checks workbench operation-to-route exposure, auth/router integration and JSON templates.
- Both suites are included in `npm test`.

## Production gaps that remain explicit

1. Connect a trusted licensed point-in-time market/fundamental/event data producer with corporate-action, delisting and revision history.
2. Add event-horizon-aware purging and run actual model fitting/feature selection inside each nested fold.
3. Add HAC/Newey–West and block-bootstrap inference, multiple-testing corrections and turnover/capacity/cost-aware alpha portfolios.
4. Add model-specific execution simulators, nonlinear derivatives and options-surface risk, fixed-income curve risk and event-study engines.
5. Replace the baseline regime heuristic with separately validated HMM/state-space and macro factor models where data supports them.
6. Add uncertainty intervals, calibration confidence bands, drift metrics from raw matured predictions/features, and model-specific acceptance policies.
7. Add asynchronous experiment persistence, dataset/model artifact storage, immutable run manifests, lineage and report comparison.
8. Run production-like PostgreSQL, load, tenant-isolation and security testing; configure deployment secrets and observability.

A passing unit/CI suite establishes tested software behavior only. It does not establish data-vendor accuracy, live-market coverage, model efficacy, production readiness or institutional certification.
