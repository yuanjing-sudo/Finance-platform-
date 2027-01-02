# Independent parity across the six quantitative capabilities

## What is independently checked

The test suite `tests/quantitativeCapabilityParity.test.ts` independently reconstructs selected formulas from small deterministic fixtures. It is separate from the implementation under test and is run by the standard `npm test` script.

| Capability | Independent checks |
|---|---|
| Independent return sources | Two-factor OLS holdout predictions, intercept-only baseline MSE, incremental OOS R², sample correlation and two-factor VIF |
| Robustness | Seeded moving-block resampling, net log growth, bootstrap median and interval quantiles, positive-path frequency |
| Portfolio optimisation | Shrunk covariance, portfolio variance, Euler component-risk contributions, weight feasibility and convergence contract |
| Advanced risk modelling | Interpolated historical VaR and fractionally weighted empirical expected shortfall; stress-shock arithmetic and component risk |
| Model registry and monitoring | Manifest chronology, metric bounds, chance-level AUC and minimum fold-count gates |
| Multi-asset infrastructure | UTC-normalized exact timestamp intersection, annualized covariance, correlation, rolling windows and undefined zero-variance correlations |
| Cross-cutting model diagnostics | Independent PSI reconstruction from fixed reference-bin shares |

## Corrections made while integrating

- Empirical expected shortfall now uses fractional boundary-observation weighting. For example, a 5% tail of 101 observations has mass 5.05; it is not rounded to six complete observations.
- Cross-asset correlation entries are `null` when either series has zero variance. A zero placeholder would incorrectly imply measured zero correlation.
- Cross-asset dependence now includes 60- and 126-observation rolling pairwise correlations when sufficient common observations exist.
- Portfolio stress results now distinguish portfolio assets that were not assigned a shock from unknown shock keys that do not map to any portfolio asset.

- Model registry eligibility now validates 3–20 persisted per-fold metric records against the declared fold count, validates aggregate/fold metric bounds, rejects chance-level aggregate or median-fold AUC, and requires SHA-256 data/source fingerprints plus a hexadecimal Git revision.
- Monitoring writes are checked against the registered target definition, training end, model creation time, evaluation window, sample count and source fingerprint before a row is persisted.

## Model registry and monitoring gates

- Manifest registration requires a SHA-256 training-data fingerprint and a hexadecimal Git commit revision.
- Three to twenty fold records must be supplied, with each fold carrying at least one measured metric and a timestamp window.
- Fold windows must be valid, chronological, non-overlapping and contained within the declared training/evaluation history.
- Aggregate metrics and fold metrics are bounded; any supplied AUC must exceed chance both in aggregate and at the median fold.
- Monitoring observations must match the registered target definition, start after training and model creation, end no later than the current time, include a positive sample count and identify their source with a SHA-256 fingerprint.

## Scope boundary

These are deterministic formula-parity fixtures for the current implementations, not proof of statistical validity or external-library equivalence for every input. The factor structure engine still uses a single chronological holdout; robust bootstrap still resamples supplied returns rather than regenerating strategy signals; risk parity is a covariance-based heuristic; model registration is not deployment approval; and multi-asset analysis still depends on correct total-return and FX-adjusted source data.

No licensed point-in-time dataset, production deployment, predictive efficacy or institutional certification is implied.
