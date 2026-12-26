# Frontier quantitative model suite

The Frontier Models workbench adds three complementary statistical estimators behind authenticated research APIs.

## Models

### 1. Gaussian hidden Markov model (HMM)

- Deterministic multi-start Baum–Welch estimation with scaled forward/backward recursions; five seeded initializations are compared and the highest-likelihood candidate is selected.
- Two to four latent states, state-specific means and variances, and a row-stochastic transition matrix.
- Filtered state probabilities at the final observation and one-period-ahead state probabilities.
- Volatility-ordered state labels, expected state duration, log likelihood, AIC and BIC.

The model is a univariate Gaussian-emission HMM. State labels are statistical descriptions, not known economic regimes. Multi-start fitting reduces but does not eliminate local-optimum risk. Compare state counts, rolling out-of-sample log scores, posterior calibration and transition stability before promotion.

### 2. GARCH(1,1) Gaussian QMLE

The conditional variance recursion is:

`h_t = omega + alpha * epsilon_(t-1)^2 + beta * h_(t-1)`

The estimator enforces positive variance parameters and covariance stationarity (`alpha + beta < 0.999`). It initializes from a constrained coarse grid, then directly refines omega, alpha and beta by coordinate search (omega is not fixed by a sample-variance identity), then reports one-step conditional volatility, persistence, half-life, AIC/BIC, standardized-residual moments and lag-one squared-residual correlation.

This is Gaussian quasi-maximum likelihood, not a Student-t likelihood or global-optimum certificate. Heavy tails, leverage effects, structural breaks and residual ARCH can invalidate simplistic Gaussian tail interpretation. Evaluate alternative distributions, GJR/EGARCH specifications, residual tests and rolling forecasts.

### 3. Peaks-over-threshold extreme value theory (EVT)

- Fits a generalized Pareto tail to losses beyond a configurable empirical threshold.
- Requires at least 30 exceedances.
- Reports fitted shape and scale, extrapolated VaR, expected shortfall where mathematically defined, and empirical VaR for comparison.
- Constrains the method-of-moments shape estimate to a finite-variance interval and exposes whether clipping occurred.

The current estimator is method-of-moments, not maximum likelihood. Tail estimates are highly threshold-sensitive; the reported confidence level is not a guarantee. Require threshold stability plots, profile-likelihood or bootstrap intervals, exception backtests and a much larger independent tail sample before any production risk limit relies on it.

## API

### Deterministic model suite

`POST /api/research/frontier-models`

Request:

```json
{
  "observations": [
    { "time": "2025-01-02T00:00:00.000Z", "return": 0.004 },
    { "time": "2025-01-03T00:00:00.000Z", "return": -0.012 }
  ],
  "hmmStates": 3,
  "garchAnnualization": 252,
  "evtConfidence": 0.99,
  "evtThresholdQuantile": 0.90
}
```

The example is illustrative only; at least 120 chronological observations are required and EVT needs at least 30 exceedances. Returns are decimal simple returns, not percentage points. Use total-return data with consistent frequency, adjusted corporate actions, a known timezone convention and no forward-filled missing prices.

### Optional Gemini review

`POST /api/research/frontier-models/llm-review`

Request body contains the deterministic response under `modelResults`. The route uses the existing server-side `GEMINI_API_KEY` secret and the repository's existing Gemini interaction client. No API key is sent to the browser. The LLM is an optional qualitative reviewer: it may explain reported diagnostics and disagreements but cannot recompute, modify or promote model estimates. Its evidence paths are allowlisted and checked against the supplied JSON. The route is not called automatically when deterministic models run.

If Gemini is not configured or its service is unavailable, deterministic model output remains available.

## Governance and promotion gates

The suite returns `RESEARCH_ONLY_NOT_VALIDATED_FOR_PRODUCTION`. A fit is not evidence of predictive value. Before production use:

1. Establish point-in-time, survivorship-controlled data lineage and immutable dataset fingerprints.
2. Use rolling or nested walk-forward evaluation with purge/embargo appropriate to the label horizon.
3. Compare against simple baselines and alternative model families.
4. Evaluate log score, calibration, forecast errors, tail exception rates and stability across market regimes.
5. Use multiple HMM initializations and compare state-count sensitivity.
6. Test GARCH residual autocorrelation, remaining ARCH, leverage effects and distributional misspecification.
7. Test EVT threshold sensitivity, parameter uncertainty, tail coverage and expected-shortfall backtests.
8. Record all trials, including failed specifications, to control research-selection bias.
9. Require independent review, operational monitoring, human approval and explicit rollback criteria.

These outputs are statistical research diagnostics, not forecasts, investment recommendations or evidence of a profitable strategy.
