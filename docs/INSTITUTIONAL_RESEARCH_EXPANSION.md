# Institutional research platform expansion — eight integrated upgrades

This milestone extends the Quant Research Workbench with eight coordinated capabilities. All new endpoints are mounted under `/api/research/institutional`, require Firebase authentication plus the analyst/admin role, and use a tenant-scoped fail-closed rate limiter. The browser uses the existing authenticated workbench client; no secrets or model credentials are exposed to it.

## 1. Point-in-time data integrity

`POST /data-audit` validates permanent security identifiers, source-record uniqueness, currency, finite prices/volume, session chronology, source availability and ingestion cutoffs. A row is eligible only when its session, source availability and ingestion are all known by `decisionAsOf`. Mixed currencies are reported; no implicit FX conversion or forward fill occurs.

Boundary: the validator cannot authenticate vendor timestamps, reconstruct absent historical universe membership or prove a corporate-action adjustment vintage. Those remain upstream data-governance responsibilities. The route returns an audit report and deliberately does not imply persistence.

## 2. End-to-end nested backtesting

`POST /backtest/nested-portfolio` delegates to the nested point-in-time simulator. Unlike supplied-return evaluators, the engine rebuilds trailing features, point-in-time membership, cross-sectional ranks, portfolio weights, rebalance decisions and next-session-open execution inside each inner and outer fold. It includes transaction costs, slippage, ADV participation caps, partial fills, terminal liquidation and compounded capital continuity.

The engine has explicit workload limits and perturbation tests for future-data invariance and outer-test isolation. Execution prices are synthetic adjusted-open proxies, not exchange fills. Its supported strategy family and market-impact assumptions are intentionally bounded.

## 3. Alpha discovery

`POST /alpha-discovery` computes daily cross-sectional Spearman rank IC, top-minus-bottom quantile return spreads, Newey–West/Bartlett HAC uncertainty and Benjamini–Hochberg q-values across submitted signals. Each score must be available by the decision time; labels must mature strictly after it. Duplicate symbol/decision observations and look-ahead labels are rejected.

The reported p-values use a normal asymptotic approximation to the HAC t-statistic. Multiple-testing adjustment covers only submitted signals, not omitted experiments or adaptive research selection. Overlapping labels and signal turnover require separate treatment.

## 4. Portfolio construction

`POST /portfolio/hrp` adds deterministic single-linkage correlation clustering and recursive-bisection Hierarchical Risk Parity with long-only cap redistribution. `POST /portfolio/black-litterman` adds a linear-Gaussian Black–Litterman posterior using market-cap equilibrium priors, covariance, explicit views and supplied view-confidence variances.

The Black–Litterman long-only weights are illustrative clipped-and-renormalized weights, not a constrained optimizer. Both methods remain estimation-sensitive and omit trading costs, taxes, liquidity and FX unless reflected upstream.

## 5. Regime and macro/volatility intelligence

The frontier suite adds deterministic multi-start Gaussian HMM state inference, Gaussian-QMLE GARCH(1,1) conditional-volatility diagnostics and peaks-over-threshold generalized Pareto tail estimation. Routes expose the combined suite and individual HMM, GARCH and EVT models.

HMM states are ordered by fitted volatility and EM can converge to local optima. GARCH uses constrained coordinate refinement rather than a global-optimum certificate. EVT uses a method-of-moments GPD fit and requires threshold sensitivity and tail backtesting. Macro data, rates curves and liquidity indicators still require trusted point-in-time upstream feeds; these estimators do not fabricate them.

## 6. Model diagnostics and governance

`POST /model/calibration` computes Brier score, log loss, equal-width-bin expected calibration error, reliability bins and tie-aware AUC from matured binary outcomes. Existing model registry, independent review and monitoring workflows remain the governance system of record. Calibration is an additional diagnostic, not model approval.

## 7. Multi-asset research

The existing common-timestamp, common-currency dependence infrastructure is retained and can be combined with HRP, Black–Litterman and scenario diagnostics. FX conversion, corporate-action cash ledgers, bond duration/convexity, option surfaces and non-synchronous-market corrections must be supplied by asset-class-specific data and valuation adapters; they are not inferred from generic return arrays.

## 8. Unified research interface and orchestration

The existing Quant Research Workbench now exposes point-in-time audits, nested portfolio research, alpha discovery, HRP, Black–Litterman, calibration and frontier models alongside the original six capability groups. Every operation maps to a real authenticated endpoint and displays server-returned results and caveats.

## Verification

`tests/institutionalResearch.test.ts` independently exercises point-in-time eligibility, look-ahead rejection, alpha ranking, HRP constraints, Black–Litterman output, probability calibration, HMM probability normalization, GARCH forecast positivity and EVT exceedance requirements. The test is included in the standard `npm test` script.

A green CI run establishes tested code paths, not predictive efficacy, data-vendor authenticity, production database readiness, institutional certification or deployment activation.


---

# Deepening milestone: statistical integrity and full workbench interaction

The follow-on deepening pass adds more diagnostic depth to the eight groups and closes a practical interaction gap for large research datasets.

## 1. Point-in-time data integrity — row-level eligibility

The audit now validates timezone-qualified timestamps, per-security chronological ordering, duplicate permanent-ID/session keys, duplicate provider-record identities, as-of availability and ingestion, numeric values and currency. A row contributes to eligible-observation counts only if all row-level checks pass. The response includes per-permanent-ID coverage and eligibility summaries, not just a single global pass/fail. Duplicate records cannot inflate the eligible count.

The endpoint remains an in-memory audit. It does not store raw market history, authenticate source timestamps, verify vendor entitlements, prove corporate-action vintages or reconstruct delisted-universe membership.

## 2. Nested backtesting — richer OOS performance and risk

Every outer fold and the concatenated OOS stream now report:
- Annualized Sharpe and Sortino ratios.
- Calmar and recovery factors.
- Maximum drawdown duration and ulcer index.
- Empirical 95% and 99% historical VaR and expected shortfall.
- Return skewness, excess kurtosis and tail ratio.
- Profit factor based on positive/negative raw returns, separately from Omega ratio relative to the periodic risk-free threshold.

These are descriptive sample statistics. The empirical tails are not EVT guarantees; overlapping fold gaps and execution assumptions remain visible in the original methodology warnings. The simulator still uses synthetic adjusted-open execution proxies and stylised market-impact assumptions.

## 3. Alpha discovery — explicit maturity and correct IC information ratio

Alpha discovery accepts a reproducible `evaluationAsOf`. Every score must be known by its decision timestamp, every label must mature strictly after the decision and no later than evaluation time. HAC lag configuration is validated. Rank-IC information ratio is now mean daily rank IC divided by the sample standard deviation of daily rank IC; it is no longer confused with a quantile-spread ratio. Quantile spread volatility is reported separately.

The p-value remains a normal asymptotic approximation to a HAC statistic. FDR adjustment still covers only the submitted signal family; researcher-level adaptive search, overlapping labels and omitted experiments require additional controls.

## 4. Portfolio construction — covariance sensitivity and diagnostics

HRP and Black–Litterman now support explicit diagonal covariance shrinkage. HRP reports diversification ratio, effective number of assets, portfolio variance and component-risk shares; cap redistribution is checked for convergence. Both methods reject duplicate asset identifiers and malformed return panels.

Black–Litterman reports prior-implied and posterior-implied view returns and view residuals, validates view vectors and numerical bounds, and explicitly labels confidence variances as annualized-return variance units. The clipped/renormalized long-only weights remain illustrative rather than a constrained optimizer. Shrinkage intensity is user-specified, not a fitted Ledoit–Wolf estimate.

## 5. Regime and volatility models — stability diagnostics

The HMM reports state occupancy, filtered-state entropy, state-collapse warnings and the proportion of multi-start fits that converged. If no initialization converges, the selected highest-likelihood fit is explicitly marked provisional.

GARCH now reports standardized-residual and squared-standardized-residual autocorrelation through lag 10, Ljung–Box Q(10) diagnostics and fitted-to-sample long-run variance. These statistics are diagnostics rather than a full distributional specification or a global-optimum certificate.

EVT now refits the method-of-moments tail estimate at nearby thresholds and reports exceedance counts, shape, extrapolated VaR and threshold-sensitivity spread. It still does not replace maximum-likelihood GPD fitting, parameter uncertainty, rolling tail backtests or a full conditional EVT model.

## 6. Prediction diagnostics — scalable calibration

AUC now uses a tie-aware rank statistic in (O(n\log n)) time rather than a positive-negative pairwise loop. Calibration output adds climatology Brier score, Brier skill score, maximum calibration error, Wilson intervals for observed event rates in reliability bins and a logistic calibration intercept/slope diagnostic.

Wilson intervals are per-bin intervals, not simultaneous bands. Logistic calibration may fail under separation or weak identification. Temporal and subgroup calibration remain necessary.

## 7. Multi-asset research — aligned portfolio diagnostics

The multi-asset dependence infrastructure continues to feed the portfolio methods. HRP/Black–Litterman now make covariance shrinkage sensitivity explicit, while the nested simulator still rejects mixed reporting currencies rather than silently applying FX. Dedicated currency, bond cash-flow/duration and option-surface valuation adapters remain separate engineering work.

## 8. Workbench interaction — practical data exchange

The Quant Research Workbench now supports bounded JSON dataset import (up to 24 MB), a 25 MB server JSON-body limit, request payload byte visibility and JSON export of server responses. The nested portfolio operation has a valid empty starter object so it can be populated from an imported complete dataset rather than failing before request validation. The workbench summary exposes additional portfolio, tail-risk, calibration and regime-stability metrics.

The import/export interaction does not persist results to a durable research archive, sign artifacts or provide a lineage manifest. That remains a separate data-platform milestone.

## Regression coverage

The institutional research tests now cover duplicate PIT records, eligible-row accounting, evaluation-time label maturity, HRP cap and diversification diagnostics, Black–Litterman view residuals and constraints, tie-aware AUC, calibration intervals, HMM occupancy/convergence, GARCH residual diagnostics and EVT threshold sensitivity. Nested-engine tests assert the expanded OOS risk metrics. Workbench integration tests verify large JSON import/export affordances, body-size alignment and the new diagnostics.

CI success verifies implementation and tested invariants; it does not establish empirical alpha, independent vendor data authenticity, production certification or investment suitability.


### Additional multi-asset FX integration

A new `POST /api/research/institutional/multiasset/fx-normalize` operation converts local-currency simple returns using explicit matured FX levels. The quote convention is `basePerLocal` (base-currency units per one local-currency unit), and the conversion is `(1 + local return) × (current FX / prior FX) − 1`. It requires a prior FX level for the first computable return, exact timestamp matching, matured availability/ingestion timestamps and a common timestamp intersection across all assets. No forward fill, quote inversion or implicit FX source is applied.

The response includes local, FX and interaction return decomposition, common-sample base-currency returns, annualized covariance, correlation and excluded-observation counts. This does not model FX spreads, hedging, settlement, funding or non-synchronous market closes. The output is still an in-memory research result, not a durable multi-asset data store.


The nested simulator also reports outer-fold consistency: mean and dispersion of fold Sharpe, median/mean/worst fold excess return, positive-excess fold share, median inner-selection score margin and normalized candidate-selection entropy. Each fold records its runner-up candidate and winner margin. These diagnostics help distinguish a stable selection process from a strategy whose winner changes across regimes; they are not confidence intervals and do not remove adaptive model-selection bias.


The workbench also retains the latest successful response per operation for the active browser session, lets the user reopen those results, and exports a versioned JSON run artifact containing the exact submitted request payload, endpoint, method, completion/export timestamps and server response. This is a client-side reproducibility convenience only: it is not a signed artifact, immutable audit log or server-side research archive.
