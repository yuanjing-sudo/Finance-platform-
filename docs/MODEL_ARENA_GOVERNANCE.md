# Model Arena governance and evidence-based ensemble weighting

This module is a model-agnostic governance layer. The current tree worker registers 16 estimator families, and the Arena can score them without assuming their algorithm families. Their registration and successful software tests do not establish production validation or predictive skill.

## Forecast contract and live integration

The worker now archives a continuous 20-session excess-return outcome beside the binary sign label. The continuous outcome is materialized from the same point-in-time split-and-distribution-adjusted security and SPY price vintages; the migration backfills existing labels only when those source vintages can be reconstructed and the return sign agrees with the stored binary target.

Each classifier emits a conditional expected-excess-return baseline using its calibrated probability and winsorized class-conditional realized-return means estimated strictly from that fit's training partition. Separately, an independent return-regression challenger suite (Elastic Net, Random Forest, Extra Trees, Hist/Gradient Boosting and optional XGBoost/LightGBM/CatBoost) is tuned inside purged temporal folds and evaluated on untouched outer OOS observations. Per-family MAE/RMSE/directional accuracy and 20-session date-block confidence intervals are reported. The independent regression forecast is displayed separately in Live Research; it is not silently substituted into classifier expected-return or Arena consensus. Arena's existing return-skill input remains the classifier's training-only class-mean baseline until an independently governed regression-to-Arena mapping is validated.

Arena observations are uniquely keyed by model, permanent security identity and timestamp. This matters because many securities share the same daily timestamp; timestamp-only keys silently discarded cross-sectional observations.

## Evidence rules
- Only matured labels are scored; labels available after the evaluation cutoff are excluded.
- Every prediction timestamp must be timezone-qualified and unique per model/security pair.
- Binary probability forecasts are scored with Brier loss against a per-model prevalence baseline.
- Expected-return forecasts are scored with absolute error against a zero-return naive forecast.
- Skill is floored at zero; a model with no positive skill cannot receive weight.
- Recent observations receive exponential decay with an explicit half-life.
- Effective sample size and a prior-strength shrinkage factor reduce unstable small-sample scores.
- Pairwise Brier-error correlation is reported across matched security/timestamp observations and used as a redundancy penalty.
- A hard per-model cap is enforced with iterative redistribution.
- If no model clears the evidence gates, weights remain zero rather than manufacturing a fully invested ensemble.

The worker supplies the binary-prevalence baseline computed from each outer fold's training partition with every OOS observation. Arena Brier skill never estimates its baseline from the realized outcomes on the same OOS date; doing so would leak test-period prevalence into the benchmark.

## Dependence controls

Model scores are first aggregated cross-sectionally by UTC date. Multiple securities on one date improve that date's estimate but count as one date for minimum-sample and effective-sample gates. Pairwise redundancy is measured from matched daily cross-sectional Brier-error residuals. Arena uncertainty now uses a circular moving-block bootstrap with blocks of at least 20 sessions and a Bartlett-kernel HAC standard error with at least 19 lags, matching the overlapping 20-session label horizon more closely. Live weight allocation requires at least 80 distinct matured OOS dates. These methods mitigate serial dependence; they do not eliminate it, establish independence under regime shifts, or create large effective sample sizes from a short history.

## Live application and persistence

The live scanner applies the Arena weights only to specialists that also pass the separate repeated walk-forward validation gates. It does not renormalize the surviving weights after this filter: unused weight remains on the OOS prevalence baseline for probability and the zero-excess-return baseline for expected return. This preserves the 20% per-model concentration cap even when validation excludes otherwise Arena-eligible models. The resulting Arena scores, configuration and weights are stored in the append-only tenant-scoped model validation report alongside its exact training archive fingerprint and evaluation cutoff.

## Important interpretation
The default composite is 65% Brier skill and 35% return-MAE skill, with a 90-day recency half-life, at least 80 distinct matured OOS dates in live research, prior strength 30 and 20% per-model cap. These are governance defaults, not empirically proven optimal constants. They must be selected inside training/validation windows and frozen before final out-of-sample evaluation.

The error-correlation penalty is a diversification heuristic, not proof of independent alpha. Pairwise diagnostics require common timestamps and at least three paired observations. The bootstrap/HAC confidence bounds are finite-sample diagnostics; the effective number of independent blocks remains small when only 80 OOS dates are available. Regime-conditioned weights, multi-horizon calibration, and a live champion/challenger release remain separate validation gates.

## Release boundary
A model weight is an ensemble research allocation, not a capital allocation or order instruction. The module cannot establish data-vendor truth, strategy profitability, transaction-cost realism or production safety. Real-money use requires end-to-end nested walk-forward tests, licensed point-in-time data, independent review, operational monitoring, tested rollback and explicit human approval.
