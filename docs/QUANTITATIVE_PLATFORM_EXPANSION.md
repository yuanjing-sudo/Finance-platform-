# Quantitative platform expansion

## New authenticated research endpoints

All endpoints are mounted below `/api/research` and inherit Firebase authentication plus the distributed rate limiter.

- `POST /robustness-grid`: supplied strategy-return stream sensitivity to lookback windows, costs and slippage. This is a sensitivity grid, not a full re-backtest of signals.
- `POST /factor-independence`: factor correlation and overlap diagnostics. Correlation is not proof of economic independence.
- `POST /portfolio-optimization`: constrained long-only mean-variance heuristic with per-name caps and common aligned returns. Expected returns are historical estimates; the result is not a forecast.
- `POST /advanced-risk`: historical VaR / expected shortfall, drawdown, downside deviation, skew and excess kurtosis.
- `POST /multi-asset-analysis`: cross-asset-class analytics using exact common timestamps and a common reporting currency.
- `POST /model-registry/validate-manifest`: analyst/admin model-manifest checks.
- `POST /model-registry/register` and `GET /model-registry`: tenant-scoped append-only registry records; analyst/admin only. Registration is not production promotion.\n- `POST /model-registry/monitor` and `GET /model-registry/:modelId/:version/monitoring`: append-only out-of-sample reliability snapshots (AUC, Brier, calibration error, feature-drift score, sample count and evaluation window).

## Advanced v2 research methods

- Factor structure: VIF diagnostics and incremental chronological holdout R-squared beyond an intercept-only baseline.
- Robustness: seeded moving-block bootstrap confidence intervals for net log growth under explicit costs and slippage.
- Portfolio construction: covariance-shrunk equal-risk-contribution allocation with individual caps, alongside the original long-only mean-variance heuristic.
- Risk: component variance contributions, Gaussian one-period VaR diagnostics and explicit named shock aggregation.
- Model monitoring: quantile-binned population stability index with small-count smoothing.
- Multi-asset: synchronized annualized covariance and correlation matrices with high-correlation pair flags.

Additional endpoints:
- `POST /factor-structure`
- `POST /robustness-block-bootstrap`
- `POST /portfolio-risk-parity`
- `POST /portfolio-stress`
- `POST /model-registry/feature-drift`
- `POST /multi-asset-dependence`

## Persistence

Apply `sql/migrations/0005_quantitative_platform_governance.sql` after migrations 0001–0004. The model registry is tenant scoped and append only. No automatic production promotion or live trading is performed.

## Research caveats and gates

- Factor correlation is only a first-pass redundancy diagnostic. Evaluate incremental out-of-sample explanatory power, stability, factor definitions, and multiple-testing risk.
- Robustness grids use caller-supplied realized returns. A full strategy robustness workflow must re-run signal generation and parameter selection independently in each training fold, then score untouched test folds.
- The optimizer is a deterministic projected-gradient heuristic, not a global optimizer. It uses historical arithmetic mean returns and sample covariance; it is estimation sensitive and currently omits turnover, taxes, market impact and liquidity constraints.
- Risk statistics are historical, not forecasts; add liquidity, funding, counterparty, options, FX and scenario risk before production use.
- Multi-asset analytics requires distributions/corporate actions and FX conversion already incorporated into input total returns. Exact timestamp intersection avoids forward filling but can reduce sample size and create non-synchronous-market bias.
- Model registry registration records provenance and validation metadata; production promotion still requires independent approval, drift monitoring, rollback policy, access review and operational SLOs.
- No licensed market-data feed, database migration, production connection, external model parity or real-world return validation is claimed by CI.


## Advanced-method limitations
VIF and pairwise correlation are diagnostics, not proof of factor independence. Incremental factor R-squared uses one chronological holdout and must be superseded by nested repeated walk-forward testing before inference. Moving-block bootstrap quantifies uncertainty in supplied returns, not strategy-selection bias. Risk parity uses an estimated covariance matrix and iterative heuristic; convergence and risk contribution dispersion must be inspected. Gaussian VaR is not a tail guarantee. Feature PSI is sensitive to binning and sample size. Cross-asset dependence can be distorted by asynchronous trading calendars and stale marks.


## Quality and governance hardening (migration 0006)

Migration `0006_quality_governance_and_audit.sql` extends the model registry with `registered_by` provenance and adds durable tenant-scoped quality audit reports, independent model review history and a deduplicated drift-alert lifecycle. Apply migrations 0001–0006 in order before using the latest registry registration, quality-audit persistence, governance-review or drift-alert routes.

The quality endpoints and limitations are documented in `docs/QUANTITATIVE_QUALITY_GATES.md`. Registration remains separate from review; approval only permits independent canary consideration and does not deploy or promote a model. Historical registry rows created before migration 0006 have no submitter provenance and cannot be independently approved until a new version is registered.
