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
