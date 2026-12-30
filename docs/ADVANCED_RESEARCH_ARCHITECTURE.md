# Advanced research intelligence, alpha lab and model governance

This branch adds four research domains and an optional Python model-training service. These are research controls and diagnostics, not a claim of proven alpha or production readiness.

## 1. Market intelligence graph

`POST /api/research-platform/advanced` accepts a validated `ResearchDataset`, entity metadata and sourced entity relations.

- Security, sector, industry and theme nodes are constructed from the supplied entity map.
- Supplier, customer, competitor, ownership, partnership, exposure, catalyst and macro-factor links require a source string and observation date. Entity nodes can represent companies, funds, institutions, catalysts and macro factors.
- Return-correlation edges are computed from aligned dataset returns and are explicitly labelled statistical associations.
- Weighted degree and deterministic label-propagation communities provide first-pass network diagnostics.
- The output includes an evidence contract so UI consumers can distinguish supplied facts from metadata-derived and return-derived edges.

The graph does not scrape or infer supply-chain ownership facts. A production graph should ingest licensed, versioned company disclosures, filings, supplier datasets and security-master identifiers, preserving source document IDs and effective/knowledge dates.

## 2. Alpha discovery laboratory

The alpha lab tests a declared factor family: cross-sectional momentum, short-term reversal, low volatility and volume surprise.

It reports:
- Cross-sectional rank IC and OOS-style factor return diagnostics.
- Annualized Sharpe and drawdown screening statistics.
- Benjamini-Hochberg FDR q-values across the declared factor family.
- Deflated-Sharpe probability approximation using skewness, kurtosis and a multiple-trial adjustment.
- A circular moving-block bootstrap maximum-statistic Reality Check diagnostic.
- A combinatorially symmetric cross-validation PBO proxy.

The current TS implementation is deliberately deterministic and transparent. The DSR and PBO are explicitly labelled approximations; the Reality Check is an exploratory 300-resample deterministic bootstrap. These are not interchangeable with a fully validated statistical package or a comprehensive experiment-family ledger. Every trial, including failed variants, should be persisted through `POST /api/research/experiments`. Never use the candidate gate as a production deployment signal.

## 3. Systemic risk observatory

The observatory reports aligned return correlations, equal-weight historical VaR/expected shortfall, asset-level marginal expected shortfall, crash-day loss, co-crash exposure proxies and a dependence network.

Scenario shocks are transparent assumptions rather than fitted forecasts. The output calls out missing spread, depth, borrow, market-impact, funding and FX-hedging information. Close-only data cannot support a genuine liquidity-adjusted risk model or structural contagion model.

## 4. Model governance and registry

`POST /api/research/models/governance` evaluates model lineage and evidence gates. `GET /api/research/models` returns the authenticated tenant's registry. Registry versions are immutable: register a new version when code, features, data or parameters change.

Paper eligibility requires:
- At least 100 out-of-sample observations.
- Point-in-time data validation and a separate holdout.
- Deflated-Sharpe probability of at least 95%.
- Maximum drawdown no greater than 30%.
- PSI no greater than 0.25.
- Calibration error no greater than 10%.

The workbench proposes weights only for eligible models, caps each model at 35%, and discounts highly correlated OOS residuals to reduce redundant model exposure. Missing residual-correlation pairs receive a conservative 0.5 prior rather than being treated as independent. Registry versions and experiment runs are tenant-isolated and append-oriented. Promotion from Research to Paper and Paper to Production requires explicit admin approval, evidence IDs, risk/data-lineage approvals and (for Production) paper-performance evidence, security review, a rollback plan and a second administrator distinct from the model creator. Completed and failed worker runs are written to the experiment ledger. Every transition is audited. These endpoints record governance state only; they do not deploy artifacts or route live orders.

## 5. Ensemble, stacking and interpretable ML worker

The optional Python service in `ml_worker/` trains:
- CatBoost
- LightGBM
- XGBoost
- Random Forest
- Regularized logistic/ridge linear baseline
- MLP neural baseline
- Explainable Boosting Machine (EBM/GAM-style additive model)

It compares every base learner with an equal-weight blend and a learned stacking meta-model. Stacking uses expanding-window time-series folds, a configurable purge gap and a final chronological holdout. Preprocessing is fitted inside each fold. It does not shuffle time or fit the meta learner on in-sample base predictions.

Run the worker privately with `pip install -r requirements-ml.txt` and `uvicorn ml_worker.app:app --host 127.0.0.1 --port 8090`. Configure `ML_WORKER_URL` and `ML_WORKER_API_TOKEN` in the Node API environment. The Node API validates payload dimensions, authenticates the worker call, imposes a bounded timeout and stores an experiment summary in the tenant-scoped experiment ledger.

EBM is an additive, auditable model family that exposes global shape functions. It is not a causal explanation of other models. Tree importances and coefficient magnitudes are also not causal. Review correlated features, local explanations and fold-to-fold stability; do not overstate a single global importance ranking.

## 6. Gemini research synthesis

`POST /api/research-platform/advanced/synthesize` sends the deterministic graph, alpha, systemic-risk and governance outputs to Gemini. It returns a structured synthesis with module-specific interpretations, tensions, unknowns and evidence references.

The LLM is an interpretation layer, not a market-data provider, calculation engine, model trainer, or decision-maker. The prompt prohibits invented metrics and causal claims, and returned evidence references are filtered against a fixed allowlist. The API is authenticated and rate-limited because it incurs external model cost.

## API endpoints added

| Endpoint | Purpose | Access |
|---|---|---|
| `POST /api/research-platform/advanced` | Graph + alpha + systemic-risk run | Analyst/Admin |
| `POST /api/research-platform/advanced/synthesize` | Gemini evidence-bounded synthesis | Analyst/Admin |
| `POST /api/research-platform/models/train` | Private Python ensemble training | Analyst/Admin |
| `POST /api/research/models/governance` | Evaluate and persist model versions | Analyst/Admin |
| `GET /api/research/models` | Tenant-scoped model registry | Authenticated |
| `POST /api/research/models/:id/promote` | Admin-reviewed Research → Paper transition; Production is blocked pending independent verification | Admin |
| `POST /api/research/models/:id/rollback` | Audited rollback of registry stage and proposed weight | Admin |
| `POST /api/research/experiments` | Persist experiment lineage and results | Analyst/Admin |
| `GET /api/research/experiments` | Tenant-scoped experiment ledger | Authenticated |

## Remaining production work

- Replace caller-asserted PIT and survivorship flags with independently authenticated data lineage and vendor contracts.
- Use permanent instrument identifiers, exchange calendars, delisted security history, corporate-action ledgers and point-in-time fundamentals.
- Persist immutable raw market-data snapshots and correction events.
- Add model residual covariance from a standardized common OOS window, calibration by regime, uncertainty intervals and robust model comparison.
- Add independent reference implementations for DSR, PBO and Reality Check; validate statistical properties with Monte Carlo fixtures.
- Add worker queueing, cancellation, resource quotas, model artifact storage, signed artifacts, reproducible environments and dependency/SBOM scanning.
- Add property-based, numerical-reference, API authorization, tenant-isolation, load and disaster-recovery tests.

Passing tests proves software behavior against fixtures. It does not prove data authenticity, generalization, live execution quality or investment performance.


## Promotion safety boundary

Research-to-paper transitions require a completed experiment record from the same tenant and dataset. Production promotion is deliberately disabled until independently authenticated point-in-time lineage, signed paper-performance evidence, deployment controls and rollback verification exist. Free-form evidence IDs and caller-supplied approval booleans are not sufficient production evidence. Registry stage changes never deploy artifacts or route live orders.
