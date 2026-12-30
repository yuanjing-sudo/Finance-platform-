# Model Arena governance and evidence-based ensemble weighting

This module is a model-agnostic governance layer. The current tree worker registers 16 estimator families, and the Arena can score them without assuming their algorithm families. Their registration and successful software tests do not establish production validation or predictive skill.

## Forecast contract and live integration

The worker now archives a continuous 20-session excess-return outcome beside the binary sign label. The continuous outcome is materialized from the same point-in-time split-and-distribution-adjusted security and SPY price vintages; the migration backfills existing labels only when those source vintages can be reconstructed and the return sign agrees with the stored binary target.

Each specialist emits an expected excess-return baseline using its calibrated probability and winsorized class-conditional realized-return means estimated strictly from that fit's training partition. It is a valid training-only conditional-expectation forecast, not a separate feature-rich regression model; return magnitude is not yet modeled independently. The outer walk-forward output records probability, expected return, realized return, security identity and label-availability time. Live Research passes only these matured OOS records into Model Arena and uses its evidence-based weights for probability and expected-return consensus.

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

Model scores are first aggregated cross-sectionally by UTC date. Multiple securities on one date improve that date's estimate but count as one date for minimum-sample and effective-sample gates. Pairwise redundancy is measured from matched daily cross-sectional Brier-error residuals. This removes the most direct cross-sectional pseudo-replication. The 20-session forward labels still overlap across adjacent dates, so Arena weight uncertainty is not yet fully block-bootstrap/HAC adjusted; the separate walk-forward engine's date-block bootstrap does not automatically make the Arena's weight estimates independent.

## Live application and persistence

The live scanner applies the Arena weights only to specialists that also pass the separate repeated walk-forward validation gates. It does not renormalize the surviving weights after this filter: unused weight remains on the OOS prevalence baseline for probability and the zero-excess-return baseline for expected return. This preserves the 20% per-model concentration cap even when validation excludes otherwise Arena-eligible models. The resulting Arena scores, configuration and weights are stored in the append-only tenant-scoped model validation report alongside its exact training archive fingerprint and evaluation cutoff.

## Important interpretation
The default composite is 65% Brier skill and 35% return-MAE skill, with a 90-day recency half-life, 30 matured observations, prior strength 30 and 20% per-model cap. These are governance defaults, not empirically proven optimal constants. They must be selected inside training/validation windows and frozen before final out-of-sample evaluation.

The error-correlation penalty is a diversification heuristic, not proof of independent alpha. Pairwise diagnostics require common timestamps and at least three paired observations. This first implementation does not yet perform block-bootstrap confidence intervals, regime-conditioned weights, multi-horizon calibration, or a live champion/challenger release. Those remain separate validation gates.

## Release boundary
A model weight is an ensemble research allocation, not a capital allocation or order instruction. The module cannot establish data-vendor truth, strategy profitability, transaction-cost realism or production safety. Real-money use requires end-to-end nested walk-forward tests, licensed point-in-time data, independent review, operational monitoring, tested rollback and explicit human approval.
