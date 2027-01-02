# External Quant Research Architecture Review

This document records design patterns examined while extending the research backend. The platform does not copy or vendor third-party implementation code in this change. The additions are independently implemented and should be reviewed against their own tests and data contracts.

## Repositories examined

| Repository | License observed | Useful design ideas | Application to this platform |
|---|---|---|---|
| [Microsoft Qlib](https://github.com/microsoft/qlib) | MIT | Loosely coupled data, model, workflow, backtest and analysis layers; experiment/recorder separation; point-in-time data; reproducible experiment artifacts | Strengthen experiment lineage, data-vintage references, model/run metadata and separation between research orchestration and evaluation |
| [skfolio](https://github.com/skfolio/skfolio) | BSD 3-Clause | Broad coherent risk-measure library; estimator-style APIs; walk-forward and combinatorial purged validation; online learning; transaction-cost and constraint-aware portfolio construction | Add a richer risk-measure layer and continue extending validation/portfolio constraints without hiding assumptions |
| [QuantConnect LEAN](https://github.com/QuantConnect/Lean) | Apache 2.0 | Modular engine components; explicit data normalization and market-hours concepts; separation of algorithm logic, brokerage, transaction, fill and result handling | Keep research simulation, market-data assumptions, fill/cost models and any future execution adapters separate |

## Implemented in this change

### skfolio-inspired path and tail risk diagnostics

Added `server/quant/portfolioRiskDiagnostics.ts` and the authenticated research endpoint:

`POST /api/quant-research/portfolio-risk-diagnostics`

The endpoint accepts an already constructed chronological portfolio return path and optional index-aligned benchmark path. It returns:

- Arithmetic and geometric annualized return, annualized volatility and downside deviation.
- Sharpe, Sortino and Calmar ratios with explicit denominator conventions.
- Historical VaR and expected shortfall.
- Maximum, average and conditional drawdown at risk (CDaR), drawdown-at-risk, Ulcer Index and underwater duration.
- Skewness, excess kurtosis, Omega ratio, gain/loss ratio and hit rates.
- Benchmark-relative active return, tracking error, information ratio, beta, alpha and upside/downside capture.
- Newey-West HAC uncertainty for annualized excess return.
- Deterministic circular moving-block bootstrap intervals that preserve local serial dependence better than IID resampling.

The output includes assumptions and warnings. The function does not fetch data, infer a benchmark, repair missing observations, choose a portfolio, or forecast future risk. The caller must supply point-in-time, aligned return series. The bootstrap interval is conditional on that path and does not cure data snooping or strategy-selection bias.

## Licensing and implementation boundary

- Qlib's MIT license, skfolio's BSD 3-Clause license and LEAN's Apache 2.0 license were checked in the public repositories.
- This change implements the documented risk-measure concepts independently in TypeScript; it does not copy source files or vendor dependencies from those projects.
- If future work copies or adapts any third-party source, preserve its required notices and license terms in the relevant source files and distribution materials. Do not assume every repository under an organization's account uses the same license; inspect the exact repository and file before reuse.

## Implemented after the initial review

### Qlib-inspired experiment/run recorder

Added migration `0011_research_experiment_run_ledger.sql` and tenant-scoped endpoints:

- `POST /api/quant-research/experiments`
- `GET /api/quant-research/experiments`
- `POST /api/quant-research/experiments/:id/runs`
- `GET /api/quant-research/experiments/:id/runs`

The recorder stores immutable experiment definitions and terminal run records with:
- tenant and user ownership;
- monotonically assigned run numbers, serialized per experiment with a row lock;
- idempotency keys, rejecting reuse with a different payload;
- code revision, canonical SHA-256 fingerprints for the data manifest, configuration and result;
- source dataset IDs, provider/source names, source hashes, as-of timestamps and optional row counts;
- parameters, numeric metrics, artifact metadata (never executable artifact bytes), warnings, tags and summaries;
- append-only database triggers and composite tenant foreign keys.

A run is recorded as `COMPLETED`, `FAILED` or `CANCELLED`; it is not mutated through a RUNNING lifecycle. This avoids treating an editable status row as immutable evidence. The caller is responsible for hashing the actual source data and recording trustworthy data-vintage metadata; a hash does not independently prove data correctness.

The end-to-end nested walk-forward endpoint can optionally record its completed output by receiving a `recording` object containing an experiment ID and run key. Automatic recording requires the server deployment to expose its immutable Git commit through `GIT_COMMIT_SHA` (or the supported deployment commit variables); the API does not trust a client-supplied code revision.

The nested engine records a hash of the supplied session/asset/benchmark panel separately from the candidate/configuration parameters, and stores finite out-of-sample metrics, warnings and fold count.

### LEAN-inspired execution-model separation

Added `server/quant/executionCostModel.ts` with separate, composable estimators:

- `estimateOrderCapacity`: one-day fill capacity, unfilled notional, fill ratio and estimated liquidation days from ADV and a participation cap.
- `estimateSquareRootImpactBps`: volatility- and participation-dependent market-impact estimate.
- `estimateExecutionCost`: one-way half-spread, commission, fixed slippage and market-impact decomposition.
- `estimateFixedFrictionBps`: shared fixed-friction convention for engines that do not have order-level liquidity inputs.

Integrated the shared primitives into:
- `advancedRisk.ts` for capacity and liquidity-cost diagnostics;
- `nestedResearchEngine.ts` for participation-limited fills and square-root impact;
- `universeBacktest.ts`, `compositeSelectionBacktest.ts` and `walkForwardEvaluation.ts` for a consistent fixed-friction convention.

The separation is intentionally limited to research simulation. It does not create a brokerage interface, order router, real-time fill service or execution permission. The fixed-friction engines still do not simulate order-book depth or partial fills; their limitations remain explicit. The square-root impact estimate is stylised and must be calibrated to independent execution data before any operational interpretation.

## Next integration opportunities

1. skfolio-style portfolio construction interface with benchmark portfolios, risk budgets, group/turnover constraints and transaction-cost-aware evaluation. Optimizers must be compared with simple baselines and tested out-of-sample; a mathematically optimal in-sample solution is not evidence of future performance.
2. Exchange-calendar-aware session engine and point-in-time corporate-action normalization shared by every backtest, rather than relying on caller-provided daily bars with asserted adjustment metadata.

These are research-system design references, not evidence that this platform is production-ready or that any model has predictive skill.
