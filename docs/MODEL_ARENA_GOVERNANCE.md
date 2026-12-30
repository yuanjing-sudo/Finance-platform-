# Model Arena governance and evidence-based ensemble weighting

This module is a model-agnostic governance layer. It can score 16 or more registered specialists without assuming their algorithm families. It does not claim that 16 model implementations are present or that the models are production validated.

## Forecast-contract boundary

The 16-model tree worker currently produces calibrated probabilities for its versioned binary excess-return label. It does not produce a continuous expected-return forecast. Therefore its output must not be coerced into the Arena's `expectedReturn` field, and no synthetic return forecast may be derived from the probability alone. The Arena's combined probability/return score is only valid when a separate, point-in-time regression forecast and its matured realized-return label are available for the same model, security and timestamp. Until that forecast contract is implemented and independently validated, the worker and Arena remain separate research components.

## Evidence rules
- Only matured labels are scored; labels available after the evaluation cutoff are excluded.
- Every prediction timestamp must be timezone-qualified and unique per model.
- Binary probability forecasts are scored with Brier loss against a per-model prevalence baseline.
- Expected-return forecasts are scored with absolute error against a zero-return naive forecast.
- Skill is floored at zero; a model with no positive skill cannot receive weight.
- Recent observations receive exponential decay with an explicit half-life.
- Effective sample size and a prior-strength shrinkage factor reduce unstable small-sample scores.
- Pairwise Brier-error correlation is reported and used as a redundancy penalty.
- A hard per-model cap is enforced with iterative redistribution.
- If no model clears the evidence gates, weights remain zero rather than manufacturing a fully invested ensemble.

## Important interpretation
The default composite is 65% Brier skill and 35% return-MAE skill, with a 90-day recency half-life, 30 matured observations, prior strength 30 and 20% per-model cap. These are governance defaults, not empirically proven optimal constants. They must be selected inside training/validation windows and frozen before final out-of-sample evaluation.

The error-correlation penalty is a diversification heuristic, not proof of independent alpha. Pairwise diagnostics require common timestamps and at least three paired observations. This first implementation does not yet perform block-bootstrap confidence intervals, regime-conditioned weights, multi-horizon calibration, or a live champion/challenger release. Those remain separate validation gates.

## Release boundary
A model weight is an ensemble research allocation, not a capital allocation or order instruction. The module cannot establish data-vendor truth, strategy profitability, transaction-cost realism or production safety. Real-money use requires end-to-end nested walk-forward tests, licensed point-in-time data, independent review, operational monitoring, tested rollback and explicit human approval.
