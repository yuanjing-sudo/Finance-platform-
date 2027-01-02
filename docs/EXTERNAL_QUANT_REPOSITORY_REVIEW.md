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

## Next integration opportunities

1. Qlib-style experiment/run recorder: immutable run metadata, parameter and metric snapshots, dataset fingerprints, code revision, artifact manifests and comparison across runs.
2. LEAN-style explicit market/session and fill-model interfaces shared by all backtests, so costs, partial fills, corporate actions and market calendars are not independently reimplemented by each engine.
3. skfolio-style portfolio construction interface with benchmark portfolios, risk budgets, group/turnover constraints and transaction-cost-aware evaluation. Optimizers must be compared with simple baselines and tested out-of-sample; a mathematically optimal in-sample solution is not evidence of future performance.

These are research-system design references, not evidence that this platform is production-ready or that any model has predictive skill.

## Immutable experiment and run recorder

The Qlib-inspired recorder stores tenant-scoped experiment definitions and terminal run records. It assigns run numbers under an experiment row lock, uses idempotency keys, and rejects a key reused for a different immutable payload. Canonical JSON serialization and SHA-256 fingerprints cover the data manifest, configuration, and result metadata; the recorder verifies stored hashes on replay and read.

The API stores source-vintage fingerprints, code revision, parameters, finite metrics, artifact metadata, warnings, tags and summary. Artifact bytes are not accepted or executed. Runs are terminal records (COMPLETED, FAILED or CANCELLED), not mutable RUNNING rows. Database triggers reject direct mutation, while narrowly scoped foreign-key anonymization remains possible for privacy cleanup.

The recorder is a provenance mechanism, not proof that caller-supplied source hashes are truthful or that a model is predictive. Deployment must apply the explicit market-data and experiment-ledger migrations before using these endpoints. The endpoints are tenant-scoped and require analyst/admin authorization.
