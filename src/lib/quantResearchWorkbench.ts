export type WorkbenchModuleId = "returns" | "robustness" | "portfolio" | "risk" | "registry" | "multiasset" | "data" | "alpha" | "frontier" | "orchestrator" | "forecast";
export type WorkbenchOperation = {
  id: string;
  label: string;
  method: "GET" | "POST";
  endpoint: string;
  description: string;
  requirements: string;
  template?: string;
};
export type WorkbenchModule = {
  id: WorkbenchModuleId;
  title: string;
  subtitle: string;
  description: string;
  operations: WorkbenchOperation[];
};

const json = (value: unknown) => JSON.stringify(value, null, 2);

const manifest = {
  modelId: "example-factor-model",
  version: "1.0.0",
  featureSchema: "features-v1",
  targetDefinition: "next-20d-excess-return",
  trainingStart: "2024-01-01T00:00:00.000Z",
  trainingEnd: "2024-09-30T00:00:00.000Z",
  createdAt: "2024-10-02T00:00:00.000Z",
  dataFingerprint: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  codeRevision: "abcdef1234567",
  metrics: { auc: 0.56, brier: 0.22, calibrationError: 0.04 },
  foldMetrics: [
    { windowStart: "2024-01-01T00:00:00.000Z", windowEnd: "2024-02-15T00:00:00.000Z", auc: 0.54, brier: 0.23, calibrationError: 0.05 },
    { windowStart: "2024-02-16T00:00:00.000Z", windowEnd: "2024-03-31T00:00:00.000Z", auc: 0.55, brier: 0.22, calibrationError: 0.045 },
    { windowStart: "2024-04-01T00:00:00.000Z", windowEnd: "2024-05-15T00:00:00.000Z", auc: 0.56, brier: 0.22, calibrationError: 0.04 },
    { windowStart: "2024-05-16T00:00:00.000Z", windowEnd: "2024-06-30T00:00:00.000Z", auc: 0.57, brier: 0.21, calibrationError: 0.038 },
    { windowStart: "2024-07-01T00:00:00.000Z", windowEnd: "2024-09-30T00:00:00.000Z", auc: 0.58, brier: 0.20, calibrationError: 0.035 },
  ],
  validationFolds: 5,
  monitoringThresholds: { maxAucDrop: 0.05, maxBrierIncrease: 0.03, maxCalibrationError: 0.08, maxFeatureDriftPsi: 0.25 },
};

export const QUANT_RESEARCH_MODULES: WorkbenchModule[] = [
  {
    id: "returns",
    title: "Independent return sources",
    subtitle: "Factor overlap, VIF and incremental OOS value",
    description: "Tests whether candidate factors add information beyond an intercept-only baseline. Correlation and VIF are redundancy diagnostics, not proof of economic independence or causality.",
    operations: [
      {
        id: "factor-structure",
        label: "Factor structure",
        method: "POST",
        endpoint: "/api/research/factor-structure",
        description: "Chronological train/test split, standardized factor design, ridge-stabilized VIF and incremental out-of-sample R².",
        requirements: "At least 80 timestamp-ordered observations; 2–12 factors; each row needs target and all factor values.",
        template: json({ factors: ["market", "quality", "momentum"], trainFraction: 0.7, ridge: 0.000001, observations: [] }),
      },
      {
        id: "factor-independence",
        label: "Correlation & overlap",
        method: "POST",
        endpoint: "/api/research/factor-independence",
        description: "Pairwise correlation matrix and overlap flags for the supplied factor series.",
        requirements: "At least 30 timestamp-ordered observations and 2–12 non-constant factors.",
        template: json({ factors: ["market", "quality"], observations: [] }),
      },
    ],
  },
  {
    id: "robustness",
    title: "Robustness testing",
    subtitle: "Moving-block bootstrap, costs and parameter sensitivity",
    description: "Tests the supplied return stream under explicit implementation costs and contiguous-block resampling. It does not regenerate strategy signals or undo prior parameter-selection bias.",
    operations: [
      {
        id: "block-bootstrap",
        label: "Block bootstrap",
        method: "POST",
        endpoint: "/api/research/robustness-block-bootstrap",
        description: "Seeded moving-block bootstrap of net log growth and its empirical interval.",
        requirements: "At least 80 chronological returns; block length no greater than half the sample; 200–10,000 replicates. Cost and slippage are one-way assumptions; the engine subtracts 2×(cost + slippage) per observation.",
        template: json({ observations: [], costBps: 3, slippageBps: 2, blockLength: 5, replicates: 2000, seed: 42, annualization: 252 }),
      },
      {
        id: "nested-portfolio-research",
        label: "Nested PIT portfolio research",
        method: "POST",
        endpoint: "/api/research/institutional/backtest/nested-portfolio",
        template: json({}),
        description: "End-to-end nested inner/outer walk-forward simulation rebuilding signals, membership, weights and execution from point-in-time OHLCV.",
        requirements: "Supply complete sessions, versioned assets/membership, benchmark, predeclared candidates, nested folds and execution assumptions. The engine validates lineage, compute budget, fold isolation and fills.",
      },
      {
        id: "robustness-grid",
        label: "Cost & window grid",
        method: "POST",
        endpoint: "/api/research/robustness-grid",
        description: "Sensitivity of supplied returns to multiple windows, round-trip costs and slippage assumptions.",
        requirements: "At least 60 chronological returns; up to 100 parameter combinations.",
        template: json({ observations: [], costBps: [2, 5, 10], slippageBps: [1, 3], windows: [60, 120] }),
      },
    ],
  },
  {
    id: "portfolio",
    title: "Portfolio optimisation",
    subtitle: "Risk parity and constrained mean–variance",
    description: "Constructs long-only allocations from aligned historical return series. Solver diagnostics, feasibility and concentration matter as much as the resulting weights.",
    operations: [
      {
        id: "risk-parity",
        label: "Equal risk contribution",
        method: "POST",
        endpoint: "/api/research/portfolio-risk-parity",
        description: "Covariance-shrunk equal-risk-contribution allocation with weight caps and convergence diagnostics.",
        requirements: "2–30 assets; at least 80 aligned observations per asset; positive variance for every asset; feasible caps. Shrinkage 0 uses a diagonal covariance target; 1 retains the full sample covariance.",
        template: json({ assets: [{ symbol: "ASSET_A", assetClass: "equity", weightCap: 0.7, returns: [] }, { symbol: "ASSET_B", assetClass: "fixed_income", weightCap: 0.7, returns: [] }], periodsPerYear: 252, maxWeight: 0.7, shrinkage: 0.15, iterations: 3000 }),
      },
      {
        id: "hierarchical-risk-parity",
        label: "Hierarchical risk parity", method: "POST", endpoint: "/api/research/institutional/portfolio/hrp",
        description: "Single-linkage correlation clustering and recursive bisection with long-only caps.",
        requirements: "2–40 assets with at least 60 aligned observations and non-zero variance.",
        template: json({ assets: [{ symbol: "ASSET_A", returns: [] }, { symbol: "ASSET_B", returns: [] }], periodsPerYear: 252, maxWeight: 0.6, shrinkage: 0.1 }),
      },
      {
        id: "black-litterman", label: "Black–Litterman posterior", method: "POST", endpoint: "/api/research/institutional/portfolio/black-litterman",
        description: "Combines market-cap equilibrium priors, covariance and explicit linear views with confidence variances.",
        requirements: "2–30 assets; market-cap weights sum to one; views have one coefficient per asset and positive confidence variance.",
        template: json({ assets: [{ symbol: "ASSET_A", marketCapWeight: 0.6, returns: [] }, { symbol: "ASSET_B", marketCapWeight: 0.4, returns: [] }], views: [{ name: "A outperforms B", weights: [1, -1], expectedReturn: 0.02, confidenceVariance: 0.01 }], tau: 0.05, riskAversion: 2.5, periodsPerYear: 252, shrinkage: 0.05 }),
      },
      {
        id: "mean-variance",
        label: "Mean–variance",
        method: "POST",
        endpoint: "/api/research/portfolio-optimization",
        description: "Long-only constrained mean–variance heuristic with per-name caps and convergence diagnostics.",
        requirements: "2–40 assets; at least 60 aligned observations; weights must be feasible under the selected caps.",
        template: json({ assets: [{ symbol: "ASSET_A", assetClass: "equity", weightCap: 0.7, returns: [] }, { symbol: "ASSET_B", assetClass: "fixed_income", weightCap: 0.7, returns: [] }], periodsPerYear: 252, maxWeight: 0.7, iterations: 2500 }),
      },
    ],
  },
  {
    id: "risk",
    title: "Advanced risk modelling",
    subtitle: "Tail risk, stress scenarios and component risk",
    description: "Separates empirical historical risk from Gaussian diagnostics and user-specified scenario shocks. A historical estimate is not a forward-looking loss bound.",
    operations: [
      {
        id: "advanced-risk",
        label: "Return-series risk",
        method: "POST",
        endpoint: "/api/research/advanced-risk",
        description: "Historical VaR/expected shortfall, drawdown, downside deviation, skew and excess kurtosis.",
        requirements: "60–10,000 chronological simple returns, each greater than −100%.",
        template: json({ returns: [], periodsPerYear: 252, confidence: 0.975 }),
      },
      {
        id: "extreme-tail-risk",
        label: "Extreme-tail EVT",
        method: "POST",
        endpoint: "/api/research/quality/extreme-tail-risk",
        description: "Peaks-over-threshold tail diagnostics with exceedance-count and fit-quality warnings.",
        requirements: "At least 250 chronological returns; confidence 95%–99.9%; at least 20 exceedances. EVT estimates are highly sample- and threshold-sensitive.",
        template: json({ returns: [], confidence: 0.99, minimumExceedances: 30 }),
      },
      {
        id: "portfolio-stress",
        label: "Portfolio stress",
        method: "POST",
        endpoint: "/api/research/portfolio-stress",
        description: "Portfolio covariance, Gaussian one-period VaR diagnostics, component variance and explicit instantaneous shocks.",
        requirements: "1–40 assets; at least 60 aligned observations; weights sum to one; shock values are decimal returns, not percentage points.",
        template: json({ assets: [{ symbol: "EQUITY", weight: 0.6, returns: [] }, { symbol: "BONDS", weight: 0.4, returns: [] }], scenarios: [{ name: "risk-off", shocks: { EQUITY: -0.2, BONDS: -0.08 } }], periodsPerYear: 252 }),
      },
    ],
  },
  {
    id: "registry",
    title: "Model registry & monitoring",
    subtitle: "Version lineage, validation evidence and drift",
    description: "Tenant-scoped model inventory, fold-evidence manifests, immutable monitoring snapshots, threshold-based drift alerts, independent challenger review and admin governance decisions. Registration is not approval, deployment or promotion.",
    operations: [
      { id: "model-calibration", label: "Prediction calibration", method: "POST", endpoint: "/api/research/institutional/model/calibration", description: "Brier score, log loss, ECE, reliability bins and tie-aware AUC from matured out-of-sample labels.", requirements: "At least 100 matured predictions with both outcome classes; 5–30 bins.", template: json({ predictions: [], bins: 10 }) },
      { id: "registry-list", label: "Inventory", method: "GET", endpoint: "/api/research/model-registry", description: "List registered model versions in the authenticated tenant.", requirements: "Requires analyst or admin role." },
      { id: "registry-validate", label: "Validate manifest", method: "POST", endpoint: "/api/research/model-registry/validate-manifest", description: "Validate model metadata and minimum out-of-sample evidence without persisting it.", requirements: "Requires analyst or admin role; use a real immutable data fingerprint and Git revision.", template: json(manifest) },
      { id: "registry-register", label: "Register version", method: "POST", endpoint: "/api/research/model-registry/register", description: "Append an eligible immutable model version for independent review.", requirements: "Requires analyst or admin role; duplicate versions are not a replacement workflow.", template: json(manifest) },
      { id: "registry-monitor", label: "Record monitoring", method: "POST", endpoint: "/api/research/model-registry/monitor", description: "Append an out-of-sample monitoring observation for an already registered version.", requirements: "Requires analyst or admin role; label definition must match the registered target and source fingerprint must identify the measured data.", template: json({ modelId: manifest.modelId, version: manifest.version, evaluationWindowStart: "2024-10-03T00:00:00.000Z", evaluationWindowEnd: "2024-11-03T00:00:00.000Z", sampleCount: 500, auc: 0.55, brier: 0.22, calibrationError: 0.04, featureDriftScore: 0.08, labelDefinition: manifest.targetDefinition, sourceFingerprint: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }) },
      { id: "registry-history", label: "Monitoring history", method: "GET", endpoint: "/api/research/model-registry/:modelId/:version/monitoring", description: "Retrieve recorded monitoring observations for a model version.", requirements: "Requires analyst or admin role; provide modelId and version in the JSON editor.", template: json({ modelId: manifest.modelId, version: manifest.version }) },
      { id: "feature-drift", label: "Feature drift", method: "POST", endpoint: "/api/research/model-registry/feature-drift", description: "Compute PSI from reference-derived quantile bins for one feature.", requirements: "Requires analyst or admin role; at least 100 reference and 50 current values.", template: json({ reference: [], current: [], bins: 10 }) },
      { id: "drift-alerts", label: "Drift alerts", method: "GET", endpoint: "/api/research/model-registry/drift-alerts", description: "List tenant-scoped drift alerts and their lifecycle status.", requirements: "Requires analyst or admin role." },
      { id: "drift-alert-acknowledge", label: "Acknowledge alert", method: "POST", endpoint: "/api/research/model-registry/drift-alerts/:id/acknowledge", description: "Acknowledge an open alert to record that an administrator has accepted ownership.", requirements: "Admin only. Supply the alert UUID; acknowledgement does not resolve the underlying breach.", template: json({ alertId: "" }) },
      { id: "drift-alert-resolve", label: "Resolve alert", method: "POST", endpoint: "/api/research/model-registry/drift-alerts/:id/resolve", description: "Resolve an active alert after the underlying issue has been reviewed.", requirements: "Admin only. Supply the alert UUID; resolution is an audit action, not proof that a model is safe.", template: json({ alertId: "" }) },
      { id: "challenger-review", label: "Challenger comparison", method: "POST", endpoint: "/api/research/model-registry/challenger-review", description: "Compare champion/challenger paired out-of-sample returns with fold-aware block bootstrap and risk/quality gates.", requirements: "At least 100 exactly aligned chronological return pairs; 3–20 non-overlapping fold windows; at least 10 observations per fold.", template: json({ championReturns: [], challengerReturns: [], periodsPerYear: 252, championMaxDrawdownPct: 12, challengerMaxDrawdownPct: 11, featureDriftPsi: 0.08, dataCompleteness: 0.995, foldWindows: [] }) },
      { id: "governance-review", label: "Independent governance review", method: "POST", endpoint: "/api/research/model-registry/governance-review", description: "Persist an independent admin review, with submitter/reviewer separation and evidence fingerprinting. Canary approval remains review-only.", requirements: "Admin only; reviewer must differ from model submitter; at least 100 paired returns and 3–20 fold windows. Default status is REJECTED until an authorized reviewer deliberately changes it.", template: json({ modelId: "example-factor-model", version: "1.0.0", status: "REJECTED", rationale: "Placeholder rationale: replace with an evidence-based independent review.", championReturns: [], challengerReturns: [], periodsPerYear: 252, championMaxDrawdownPct: 12, challengerMaxDrawdownPct: 11, featureDriftPsi: 0.08, dataCompleteness: 0.995, foldWindows: [] }) },
      { id: "review-history", label: "Governance review history", method: "GET", endpoint: "/api/research/model-registry/:modelId/:version/reviews", description: "Retrieve independent governance decisions and their persisted evidence.", requirements: "Requires analyst or admin role; provide modelId and version in the JSON editor.", template: json({ modelId: "example-factor-model", version: "1.0.0" }) },
      { id: "data-audit-history", label: "Data audit history", method: "GET", endpoint: "/api/research/quality/data-audit", description: "Retrieve persisted point-in-time data quality audit evidence.", requirements: "Requires analyst or admin role and migration 0006." },
    ],
  },
  {
    id: "multiasset",
    title: "Multi-asset infrastructure",
    subtitle: "Exact timestamp alignment and cross-asset dependence",
    description: "Compares synchronized total-return series in a common reporting currency. Missing timestamps are not forward-filled; stale and non-synchronous marks remain a material limitation.",
    operations: [
      {
        id: "multiasset-fx-normalize",
        label: "FX-normalized returns",
        method: "POST",
        endpoint: "/api/research/institutional/multiasset/fx-normalize",
        description: "Converts local-currency return series into a chosen base currency using explicit point-in-time FX fixings, then aligns all assets on the exact common timestamp intersection.",
        requirements: "2–40 assets with matured local returns; provide FX level series for every non-base currency. Quote convention is basePerLocal (base currency units per one local currency unit). Each FX series must include the prior timestamp needed for the first return. No forward-fill or implicit quote inversion.",
        template: json({ baseCurrency: "USD", evaluationAsOf: "2026-12-26T00:00:00.000Z", periodsPerYear: 252, minimumCommonObservations: 60, assets: [{ symbol: "US_ASSET", currency: "USD", observations: [] }, { symbol: "EU_ASSET", currency: "EUR", observations: [] }], fxRates: [{ currency: "EUR", observations: [] }] }),
      },
      {
        id: "multiasset-dependence",
        label: "Dependence & rolling correlation",
        method: "POST",
        endpoint: "/api/research/multi-asset-dependence",
        description: "Annualized covariance, correlation and high-correlation pair diagnostics on the exact common timestamp sample.",
        requirements: "2–40 assets; at least 30 common timestamp observations; all returns already converted into the same base currency.",
        template: json({ periodsPerYear: 252, assets: [{ symbol: "EQUITY", assetClass: "equity", baseCurrency: "USD", returns: [] }, { symbol: "BONDS", assetClass: "fixed_income", baseCurrency: "USD", returns: [] }, { symbol: "GOLD", assetClass: "commodity", baseCurrency: "USD", returns: [] }] }),
      },
      {
        id: "multiasset-summary",
        label: "Asset-class summary",
        method: "POST",
        endpoint: "/api/research/multi-asset-analysis",
        description: "Common-sample total return and annualized volatility summaries by asset and asset class.",
        requirements: "2–40 assets; at least 30 common timestamps; same base currency and return convention.",
        template: json({ periodsPerYear: 252, assets: [{ symbol: "EQUITY", assetClass: "equity", baseCurrency: "USD", returns: [] }, { symbol: "BONDS", assetClass: "fixed_income", baseCurrency: "USD", returns: [] }] }),
      },
    ],
  },
  {
    id: "data", title: "Point-in-time data integrity", subtitle: "Availability, ingestion and source provenance",
    description: "Validates whether observations were knowable at a historical decision time. It cannot authenticate vendor claims or reconstruct missing corporate-action vintages.",
    operations: [{ id: "pit-data-audit", label: "Point-in-time audit", method: "POST", endpoint: "/api/research/institutional/data-audit", description: "Checks permanent identifiers, source-record uniqueness, currency, chronology, availability and ingestion cutoffs.", requirements: "Provide decisionAsOf and timestamped observations.", template: json({ decisionAsOf: "2025-01-31T21:00:00.000Z", observations: [] }) }],
  },
  {
    id: "alpha", title: "Alpha discovery laboratory", subtitle: "Rank IC, quantile spreads and multiple testing",
    description: "Evaluates cross-sectional signal information content, top-minus-bottom spreads, HAC uncertainty and Benjamini–Hochberg false-discovery adjustment.",
    operations: [{ id: "alpha-discovery", label: "Signal discovery", method: "POST", endpoint: "/api/research/institutional/alpha-discovery", description: "Computes daily Spearman rank IC, quantile return spread, HAC t-statistics and cross-signal FDR q-values.", requirements: "1–100 signals; score available by decision time; labels mature after decision; at least 12 usable cross-sections.", template: json({ signals: { momentum: [], quality: [] }, minimumCrossSection: 10, quantileBuckets: 5, hacLag: 3, evaluationAsOf: "2026-12-26T00:00:00.000Z" }) }],
  },
  {
    id: "frontier", title: "Regime & frontier models", subtitle: "HMM regimes, GARCH volatility and EVT tails",
    description: "Deterministic multi-start Gaussian HMM, Gaussian-QMLE GARCH(1,1) and peaks-over-threshold GPD diagnostics.",
    operations: [
      { id: "frontier-suite", label: "Unified frontier suite", method: "POST", endpoint: "/api/research/institutional/regime/frontier-suite", description: "Runs regime inference, conditional volatility and tail diagnostics on one return series.", requirements: "At least 120 chronological simple returns; EVT additionally needs 30 exceedances.", template: json({ observations: [], hmmStates: 3, garchAnnualization: 252, evtConfidence: 0.99, evtThresholdQuantile: 0.9 }) },
      { id: "hmm-regime", label: "HMM regime inference", method: "POST", endpoint: "/api/research/institutional/regime/hmm", description: "Multi-start HMM with filtered and next-period state probabilities and information criteria.", requirements: "At least 120 chronological observations; 2–4 states and 2–12 initializations.", template: json({ observations: [], states: 3, starts: 5, maxIterations: 250, annualization: 252 }) },
      { id: "garch-volatility", label: "GARCH volatility", method: "POST", endpoint: "/api/research/institutional/volatility/garch", description: "Constrained Gaussian QMLE GARCH(1,1) with persistence and residual diagnostics.", requirements: "At least 120 chronological simple returns.", template: json({ observations: [], annualization: 252 }) },
      { id: "evt-tail", label: "Peaks-over-threshold EVT", method: "POST", endpoint: "/api/research/institutional/risk/evt", description: "Generalized Pareto tail extrapolation with exceedance diagnostics.", requirements: "At least 120 chronological returns and 30 exceedances.", template: json({ observations: [], confidence: 0.99, thresholdQuantile: 0.9 }) },
    ],
  },
  {
    id: "orchestrator",
    title: "Unified institutional pipeline",
    subtitle: "Point-in-time evidence, alpha, portfolio, regimes and governance",
    description: "Runs the integrated eight-workstream research pipeline over a single immutable dataset fingerprint. It is a diagnostic orchestrator, not an investment recommendation or execution system.",
    operations: [{
      id: "institutional-orchestrator",
      label: "Run institutional pipeline",
      method: "POST",
      endpoint: "/api/research/institutional/run",
      description: "Runs point-in-time data checks, chronological validation, alpha diagnostics, capped portfolio construction, regime inference, multi-asset dependence and model-governance gates.",
      requirements: "Analyst/admin only. Supply at least 100 point-in-time cross-sectional observations and 2 asset return series with 60+ observations. Use canonical dataset fingerprints and matured labels.",
      template: json({
        datasetId: "replace-with-immutable-dataset-id",
        sourceFingerprint: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        asOf: "2026-12-20T00:00:00.000Z",
        observations: [],
        assets: [
          { symbol: "ASSET_A", assetClass: "equity", currency: "USD", observations: [] },
          { symbol: "ASSET_B", assetClass: "fixed_income", currency: "USD", observations: [] }
        ],
        scoreThreshold: 70,
        trainFraction: 0.7,
        transactionCostBps: 5,
        slippageBps: 3,
        periodsPerYear: 252,
        riskFreeRateAnnual: 0.03,
        maxAssetWeight: 0.7,
        stressShocks: { ASSET_A: -0.2, ASSET_B: -0.08 }
      })
    }]
  },
  {
    id: "forecast",
    title: "Forecast intelligence",
    subtitle: "Calibration, regime transfer and sequential drift",
    description: "Evaluates probabilistic forecasts only after labels mature. Results are diagnostics, not forward-return guarantees.",
    operations: [
      { id: "forecast-calibration", label: "Forecast calibration", method: "POST", endpoint: "/api/research/quality/forecast-calibration", description: "Measures reliability, Brier score and calibration by probability bin using prediction-availability and label-availability timestamps.", requirements: "At least 100 observations with matured labels.", template: json({ evaluatedAt: "2027-01-02T00:00:00.000Z", bins: 10, observations: [] }) },
      { id: "regime-transfer", label: "Regime transfer", method: "POST", endpoint: "/api/research/quality/regime-transfer", description: "Measures whether forecast calibration and loss characteristics transfer across market regimes.", requirements: "At least 100 matured observations and 20 observations per evaluated regime.", template: json({ evaluatedAt: "2027-01-02T00:00:00.000Z", minimumRegimeObservations: 30, observations: [] }) },
      { id: "sequential-forecast-drift", label: "Sequential forecast drift", method: "POST", endpoint: "/api/research/quality/sequential-forecast-drift", description: "Applies sequential CUSUM and EWMA monitoring to matured forecast loss against a declared baseline.", requirements: "At least 100 matured observations and positive baseline loss standard deviation.", template: json({ evaluatedAt: "2027-01-02T00:00:00.000Z", baselineBrier: 0.2, baselineLossStdDev: 0.05, cusumAllowance: 0.01, cusumThreshold: 5, ewmaLambda: 0.2, ewmaThreshold: 3, observations: [] }) }
    ]
  },

]; 

export function parseWorkbenchPayload(source: string): { ok: true; value: unknown } | { ok: false; message: string } {
  if (source.length > 25 * 1024 * 1024) return { ok: false, message: "Request payload exceeds the 25 MB workbench limit." };
  try {
    return { ok: true, value: JSON.parse(source) as unknown };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid JSON.";
    return { ok: false, message: `JSON parse error: ${message}` };
  }
}
