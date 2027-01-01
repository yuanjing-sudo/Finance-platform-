# Nested Temporal Hyperparameter Selection and OOF Calibration

## Why the nesting matters

Selecting hyperparameters on a training window and then reusing those selected parameters to generate out-of-fold (OOF) predictions on the same window is not a fully independent calibration procedure. A validation fold's labels can influence parameter selection, even if the final estimator for that fold is fitted without those labels. The resulting OOF scores are selection-conditioned and can make the probability calibrator appear more reliable than it is.

## Implemented evaluation boundary

The specialist worker now uses a separate inner temporal search for every OOF calibration fold:

1. The chronological outer fit partition is divided into date-grouped, expanding, label-purged calibration folds.
2. For each calibration fold, candidate hyperparameters are selected using only that fold's purged training rows.
3. The specialist is fitted on that same purged training partition using its fold-local selected parameters.
4. Predictions are generated only for the untouched calibration validation dates.
5. The calibrator is fitted on the assembled OOF predictions after all folds complete.
6. A separate hyperparameter search uses the full purged outer fit partition for the chronological holdout. The holdout labels are never passed into this search.
7. After the holdout evaluation is complete, a fresh search is run on all labels matured by the final training cutoff. Those parameters are used only for final inference; they do not affect the already-computed holdout metrics.

This creates a genuine nested selection boundary for the OOF calibration data and a separate untouched chronological holdout.

## Short-history behaviour

If a fold's training history cannot support the registered purged inner-fold procedure, tuning returns an explicit `BASELINE_FALLBACK` status and retains estimator defaults. It does not silently claim that parameters were tuned. Candidate-level failures are retained in diagnostics, including error type and a bounded message.

## Diagnostics

The model configuration reports:
- the tuning scope for each OOF calibration fold;
- rows and inner folds used by each search;
- selected parameters and inner-fold Brier scores;
- rejected candidate details;
- whether the search fell back to registered estimator defaults;
- separate fit-only tuning diagnostics for holdout evaluation and full-history tuning diagnostics for final inference.

The model version is advanced to `tree-ensembles-3.5.0`.

## Out-of-sample benchmark and multiple testing

The walk-forward comparison now includes a fold-specific historical-prevalence benchmark. In each outer fold, its positive-class probability is estimated from that fold's purged training partition only. The benchmark is evaluated on the same untouched OOS observations as every specialist, with Brier score, date-block bootstrap uncertainty, and a per-specialist Brier skill score.

The paired date-block bootstrap now covers both specialist-versus-specialist comparisons and specialist-versus-prevalence-baseline comparisons. Holm-Bonferroni adjustment is applied once across the complete family of hypotheses, rather than separately to convenient subsets. Bootstrap p-values use a finite-sample correction and cannot report an artificial exact zero.

A positive Brier skill score means the specialist's calibrated Brier score is lower than the historical-prevalence baseline. It is not proof of economic value, and the benchmark is deliberately simple: additional benchmarks such as constant-zero/constant-positive classifiers, sector or market-conditioned priors, and executable portfolio baselines remain separate research questions.

## Interpretation and remaining limitations

Nested temporal selection reduces one important source of selection leakage; it does not establish predictive skill or remove all research-selection bias. The finite candidate registry is intentionally small and predeclared. Repeated researcher iteration over feature definitions, universes, target definitions, or candidate registries can still overfit the research process. Production use requires licensed point-in-time data, exchange-calendar-aware session handling, survivorship/corporate-action controls, independent validation and operational monitoring.

This worker is for research evaluation and inference only. It does not place orders, size positions, or provide personalized investment recommendations.
