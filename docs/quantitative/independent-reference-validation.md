# Independent quantitative reference validation

## Scope and status

This milestone establishes deterministic, independently implemented formula checks for the six quantitative research capabilities exposed by the Quant Research Workbench. The production engines remain in `server/quant/quantitativeExpansion.ts`; API validation and tenant-scoped persistence live in `server/routes/quantResearchRoutes.ts` and the SQL migrations.

The independent suite is `tests/quantitativeIndependentValidation.test.ts`. It deliberately re-implements reference calculations in test code rather than calling production helpers to compute expected values. It is a regression and implementation-parity control, not a proof that the economic assumptions, source data or model selection process are correct.

## 1. Independent sources of return

The factor-structure engine:
- requires chronological target/factor observations with explicit feature-availability and label-availability timestamps;
- rejects labels not yet realized and purges training rows until their labels were available strictly before each out-of-sample fold begins;
- calculates correlation and VIF diagnostics on the first purged training sample, not on held-out test observations;
- reports pairwise correlation and VIF as redundancy diagnostics;
- standardizes features using training-fold statistics only;
- applies ridge regularization to the standardized design;
- evaluates an expanding-window sequence of chronological test folds;
- compares the full factor model against an intercept-only baseline;
- reports aggregate out-of-sample incremental R-squared and conditional leave-one-factor-out contributions.

The independent reference suite separately computes label-purged training indices, training-fold means and standard deviations, solves the regularized normal equations with a test-only Gauss-Jordan implementation, and reconstructs fold MSE and incremental OOS R-squared. Full-sample VIF is explicitly descriptive and must not be interpreted as causal or out-of-sample evidence.

## 2. Robustness and path uncertainty

The block-bootstrap engine resamples contiguous historical blocks, preserving short-range ordering better than an IID draw. It reports net compounded return, percentile intervals, bootstrap Sharpe distribution and maximum-drawdown distribution.

Implementation costs are applied per period:
- with turnover: one-way turnover multiple × (commission bps + slippage bps);
- without turnover: a conservative two-sided round-trip cost assumption.

Sharpe uses the configured annual risk-free rate converted to a per-observation arithmetic hurdle. The independent reference test reproduces the seeded PRNG, block-selection process, net returns, log compounding, Sharpe and drawdown calculations.

Bootstrap outcomes describe resampled historical paths. They are not calibrated probabilities of future profit or loss, and they do not remove selection bias from an upstream strategy search.

## 3. Portfolio optimisation

The mean-variance engine uses a capped-simplex projection, training-sample expected-return shrinkage, diagonal-target covariance shrinkage and a monotone backtracking projected-gradient solver. It reports numerical convergence rather than silently treating the final iterate as an optimum.

Risk parity uses sample covariance with conventional diagonal-target shrinkage:

`Sigma_shrunk = (1 - lambda) Sigma_sample + lambda diag(Sigma_sample)`

Thus `shrinkage=0` retains the sample covariance and `shrinkage=1` uses the diagonal target. The solver enforces long-only fully-invested weights and asset caps, then reports equal-risk-contribution convergence, maximum risk-share error, component contributions and concentration.

The independent reference suite checks both portfolio construction methods:
- the mean-variance objective against an independently reconstructed expected-return vector and covariance matrix;
- capped-simplex feasibility and component-risk totals;
- the diagonal-target risk-parity solution against inverse-volatility weights;
- raw-covariance component risk using a separately computed covariance matrix;
- weight sum and convergence reporting;
- rejection of zero-variance assets.

Cap-constrained portfolios may not admit equal risk contributions. In those cases the engine must report non-convergence rather than imply that the constrained solution is exact ERC.

## 4. Advanced risk and stress

Historical VaR uses an interpolated empirical quantile. Expected shortfall uses a fractional empirical tail mean so the tail mass is exactly the requested probability even when it represents a non-integer number of observations. Downside deviation uses the full sample denominator and a zero minimum-acceptable-return threshold.

The engine also reports geometric annualized growth, annualized volatility, maximum drawdown, underwater duration, Ulcer Index, skewness, excess kurtosis and Sortino under the stated zero hurdle.

Portfolio stress inputs are aligned by exact common timestamps in the API before the portfolio engine is called. Mixed base currencies, duplicate or non-chronological timestamps, and insufficient common observations are rejected. Scenario shocks are simple returns; missing and unknown shock symbols are surfaced in the response.

Independent tests reconstruct VaR, fractional ES, downside deviation, compounded wealth, drawdown, scenario P&L and component variance contributions.

## 5. Model registry and monitoring governance

Model registration requires:
- an immutable model ID/version and feature/target definitions;
- a SHA-256 training-data fingerprint;
- a hexadecimal Git revision;
- at least three persisted, dated, non-overlapping out-of-sample fold records with positive sample counts and per-fold metrics;
- aggregate metrics consistent with the reported metric set;
- a model creation timestamp no earlier than training completion and not in the future.

Aggregate AUC at or below chance and median fold AUC at or below chance fail the eligibility gate. Brier and calibration metrics are range-checked; they should be compared with an appropriate base-rate or benchmark model before approval because no universal threshold is valid for every target.

Monitoring snapshots require a registered model version, exact target-definition match, a window after training and model creation, a non-future evaluation end, a positive sample count, at least one measured metric and a content-addressed SHA-256 source fingerprint. Tenant-scoped foreign keys and uniqueness constraints protect persisted lineage and duplicate snapshots.

Registration is not promotion. Production promotion still requires independent review, a reproducible research package, alert thresholds, rollback, access review and explicit approval.

## 6. Multi-asset infrastructure

The multi-asset engine:
- validates each return series as chronological and unique;
- reports exact common-sample coverage and timestamp-gap diagnostics;
- represents correlation as undefined for zero-variance series rather than fabricating a zero correlation;
- normalizes timestamps to UTC;
- uses exact common timestamps only, with no forward-fill;
- rejects mixed base currencies;
- computes covariance, correlation, annualized volatility and rolling 60/126-observation pairwise correlation.

The independent reference test uses asynchronous series with missing dates and equivalent UTC timestamp representations, then independently reconstructs the common sample, covariance, correlation and trailing-window statistic.

Annualization still assumes the caller's `periodsPerYear` matches the effective observation frequency. Different market calendars, stale marks, missing periods and FX-return construction must be reviewed before comparing asset classes.

## Validation commands and operational gates

Run the repository test suite:

```bash
npm test
npm run lint
npm run build
```

The raw SQL migration runner is available as `npm run db:migrate` (or `npm run db:migrate:sql`). It assumes the base Drizzle-owned tables already exist, applies numbered SQL files in order, wraps each file in its own transaction, serializes concurrent runners with a PostgreSQL advisory lock, records a SHA-256 checksum in `app_sql_migrations`, skips unchanged applied files and refuses edited migration history. If the repository later has generated Drizzle migrations, run `npm run db:migrate:drizzle` first, or use `npm run db:migrate:all`. CI runs all seven raw migrations twice against ephemeral PostgreSQL and exercises the model-governance constraints.

Before production use:
1. Provision or migrate the Drizzle-owned base schema, then run `npm run db:migrate` against staging and verify all seven SQL migrations, constraints and indexes.
2. Run the API tests against a real PostgreSQL test database, including tenant-isolation and duplicate-write cases.
3. Validate all six engines against a second implementation or trusted numerical library on generated and real-world edge cases.
4. Add property-based tests for singular covariance, near-collinearity, missing timestamps, zero volatility, extreme returns, constrained infeasibility and bootstrap seed boundaries.
5. Validate point-in-time data availability, delisted securities, corporate actions, survivorship bias, FX conversion, stale prices and source lineage.
6. Preserve every research trial and selection decision to quantify data-snooping and multiple-testing risk.
7. Do not promote any model or portfolio output automatically based on these diagnostics.

Passing formula-parity tests establishes agreement on selected deterministic fixtures. It does not establish predictive skill, economic independence, model profitability or institutional production readiness.
