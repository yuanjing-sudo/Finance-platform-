# Institutional Quantitative Research Expansion

This milestone composes the platform's eight workstreams behind one authenticated research contract. It does not manufacture point-in-time correctness: upstream data providers remain responsible for provenance, canonical serialization, total-return adjustments and survivorship-free history.

## API
`POST /api/institutional-research/run` — authenticated analyst/admin; distributed rate limited.

Inputs include immutable dataset ID and SHA-256 fingerprint, explicit as-of cutoff, feature and label availability timestamps, cross-sectional scores and factor values, at least two asset return series with explicit asset class/currency, temporal split, transaction costs, slippage and annualization.

## Eight workstreams
1. **Data infrastructure:** strict schemas, unique observation IDs, source fingerprint, point-in-time timestamps, future-label checks, staleness, missing factor counts and cross-sectional coverage. Permanent security IDs, vendor lineage, exchange calendars, action-adjusted prices and delisted histories remain upstream responsibilities.
2. **Backtesting and validation:** chronological holdout, training-label purge at the test boundary, label-maturity filter, temporal slices, round-trip cost/slippage and explicit limitations. This is not nested model retraining or a full trade-level portfolio simulator.
3. **Alpha discovery:** per-date Spearman rank IC, positive-period frequency, score quintile spread, coverage, breadth and Jaccard turnover. These are diagnostics, not proof of persistent alpha.
4. **Portfolio/risk:** synchronized timestamp intersection, sample covariance, capped inverse-volatility allocation, annualized volatility, Sharpe, drawdown, correlation, component variance contribution and explicit shock contributions. This is not HRP, Black–Litterman or a global optimizer.
5. **Regime intelligence:** deterministic two-state Gaussian HMM estimated by Baum–Welch. State probabilities are in-sample diagnostics, not causal macro states or forecasts.
6. **Model intelligence:** explicit governance gaps and no automatic promotion. Existing registry/monitoring workflows remain authoritative.
7. **Multi-asset:** common timestamp dependence across asset-class labels. Options surfaces, bond curves, FX carry, commodity rolls and digital-asset funding/basis need dedicated inputs and pricing engines.
8. **Unified interface:** the new orchestration operation is exposed inside the existing Quant Research Workbench.

## Known limitations and acceptance gates
- Dataset hashes are meaningful only if upstream canonical serialization is deterministic and immutable.
- Return series must already be converted to a common base currency using point-in-time FX rates and adjusted for corporate actions.
- Cross-sectional labels can overlap; compounded label return is not realized portfolio P&L.
- The temporal holdout does not retrain a model inside each fold.
- Market impact is not applied because order notional and point-in-time ADV are not in the request contract.
- The HMM is estimated on the first asset's return series and uses in-sample smoothed probabilities.
- Asset-class-specific valuation is not inferred from generic return series.
- Production rollout requires trusted vendor adapters, canonical snapshots, nested purged walk-forward retraining, full event-level execution simulation, external parity tests, PostgreSQL integration and security/restore reviews.
