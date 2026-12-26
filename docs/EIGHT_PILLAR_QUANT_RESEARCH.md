# Eight-Pillar Quantitative Research Platform

## Scope
Connects data integrity, research validation, alpha discovery, portfolio/risk, regime diagnostics, model diagnostics, multi-asset dependence, and orchestration.

## API
POST /api/research-platform/orchestrate accepts a JSON ResearchDataset:
- datasetId, source, ISO asOf, ISO universeAsOf, includeDelisted
- 2–250 assets with symbol, assetClass, three-letter currency, corporateActionAdjusted=true, and at least 40 chronological observations
- each observation has ISO date, positive close, optional non-negative volume, optional availableAt not later than the observation date
- optional benchmark symbol; request capped at 1 MB

## Methods
- Point-in-time date/availability checks, unique symbols, positive prices, currency metadata, adjustment assertions and survivorship disclosure.
- Momentum, short-term reversal and low-volatility cross-sectional rank factors; factor correlation warnings.
- Multi-horizon Spearman rank IC with explicit multiple-testing caveat.
- Expanding-window walk-forward folds, embargo and non-overlapping test periods; training-only top-quartile baseline selection.
- Historical daily VaR/expected shortfall, annualized volatility, drawdown and covariance.
- Inverse-volatility initialization plus damped equal-risk-contribution portfolio weights. No expected returns are invented.
- Observable rolling-volatility state classifier; deliberately not mislabeled as a fitted HMM.
- Brier score, calibration bins, expected calibration error and PSI for supplied features.
- Common-date multi-asset dependence with undefined correlations preserved as null.

## Known limitations
Producer-supplied provenance is not independently authenticated. includeDelisted and corporate-action adjustment are assertions, not vendor-verified facts. Currency normalization, total-return reconstruction, survivorship-free universe reconstruction, realistic transaction costs/market impact, borrow costs, options greeks, fixed-income duration/convexity, fitted HMM, Black–Litterman views, nested hyperparameter tuning, bootstrap confidence intervals, AUC, and persistent experiment/model registry are not implemented by this milestone. No outputs are investment instructions.

## Production gates
1. Connect a licensed point-in-time provider and validate raw source snapshots.
2. Persist immutable dataset manifests and experiment records in PostgreSQL.
3. Add external reference parity and property-based numerical tests.
4. Add nested walk-forward tuning and multiple-testing controls.
5. Add instrument-specific risk engines and currency conversion.
6. Deploy with monitoring, access controls and retention policy.
