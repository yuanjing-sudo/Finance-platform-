export type WorkbenchModuleId = "returns" | "robustness" | "portfolio" | "risk" | "registry" | "multiasset" | "platform";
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
    id: "platform",
    title: "Integrated Research Platform",
    subtitle: "Eight connected quantitative research pillars",
    description: "A unified, authenticated research API for point-in-time data controls, purged walk-forward design, alpha diagnostics, portfolio decomposition, market regimes, model calibration, synchronous multi-asset analysis and reproducible orchestration.",
    operations: [
      { id: "platform-capabilities", label: "Platform capabilities", method: "GET", endpoint: "/api/research-platform/capabilities", description: "Inspect the eight integrated research pillars and their API contracts.", requirements: "Authenticated analyst or admin role." },
      { id: "platform-data-audit", label: "Point-in-time data audit", method: "POST", endpoint: "/api/research-platform/data/audit", description: "Validate availability-time semantics, duplicate keys, missingness, source provenance, currencies and adjustment basis.", requirements: "Supply asOf plus rows with observationTime, availableAt, source, currency and adjustment metadata.", template: json({ asOf: "2025-12-31T00:00:00.000Z", rows: [{ symbol: "AAA", field: "close", observationTime: "2025-12-30T00:00:00.000Z", availableAt: "2025-12-30T22:00:00.000Z", value: 100, source: "vendor-a", currency: "USD", adjustmentBasis: "split-adjusted" }, { symbol: "BBB", field: "close", observationTime: "2025-12-30T00:00:00.000Z", availableAt: "2025-12-30T22:00:00.000Z", value: 50, source: "vendor-b", currency: "USD", adjustmentBasis: "split-adjusted" }] }) },
      { id: "platform-walk-forward", label: "Purged walk-forward", method: "POST", endpoint: "/api/research-platform/validation/walk-forward", description: "Build expanding chronological train/validation/test folds with explicit purge and embargo gaps.", requirements: "At least 60 strictly increasing timestamps; train >=30, validation/test >=5.", template: json({ timestamps: [], trainSize: 100, validationSize: 30, testSize: 30, stepSize: 20, purgeBars: 2, embargoBars: 2, maxFolds: 20 }) },
      { id: "platform-alpha", label: "Alpha diagnostics", method: "POST", endpoint: "/api/research-platform/alpha/evaluate", description: "Cross-sectional Pearson/rank IC, hit rate, signal dispersion and descriptive IC t-statistic.", requirements: "At least 60 timestamped signal/forward-return rows; 5+ names per valid cross-section.", template: json({ observations: [] }) },
      { id: "platform-portfolio", label: "Portfolio risk decomposition", method: "POST", endpoint: "/api/research-platform/portfolio/decompose", description: "Sample covariance, annualized volatility, marginal variance and component risk contributions.", requirements: "2–50 assets; aligned returns >=30 observations; weights sum to one.", template: json({ periodsPerYear: 252, assets: [{ symbol: "AAA", weight: 0.6, timestamps: [], returns: [] }, { symbol: "BBB", weight: 0.4, timestamps: [], returns: [] }] }) },
      { id: "platform-regimes", label: "Regime diagnostics", method: "POST", endpoint: "/api/research-platform/regimes/diagnose", description: "Transparent trailing realized-volatility and compounded-trend regime labels plus transition counts.", requirements: "At least three rolling windows of chronological returns.", template: json({ window: 20, observations: [] }) },
      { id: "platform-models", label: "Model calibration diagnostics", method: "POST", endpoint: "/api/research-platform/models/diagnostics", description: "AUC, Brier, log loss, equal-width calibration bins, expected calibration error and threshold precision/recall.", requirements: "At least 30 matured point-in-time probability/label pairs.", template: json({ bins: 10, observations: [] }) },
      { id: "platform-multiasset", label: "Multi-asset dependence", method: "POST", endpoint: "/api/research-platform/multi-asset/analyze", description: "Exact timestamp intersection and pairwise dependence without silently forward-filling stale observations.", requirements: "2–50 assets with at least 30 common timestamps and a common currency/total-return convention.", template: json({ minimumOverlap: 30, assets: [{ symbol: "AAA", assetClass: "equity", observations: [] }, { symbol: "BBB", assetClass: "fixed_income", observations: [] }] }) },
      { id: "platform-orchestrate", label: "Run integrated diagnostics", method: "POST", endpoint: "/api/research-platform/orchestrate", description: "Run all research components behind a point-in-time data gate and produce one versioned evidence report.", requirements: "Provide complete valid inputs for all component engines. This composes diagnostics; it does not fit a model inside each fold.", template: json({ asOf: "2025-12-31T00:00:00.000Z", pointInTimeRows: [], timestamps: [], alphaObservations: [], portfolioAssets: [], periodsPerYear: 252, regimeReturns: [], modelPredictions: [], multiAssetSeries: [] }) },
    ],
  },
];

export function parseWorkbenchPayload(source: string): { ok: true; value: unknown } | { ok: false; message: string } {
  if (source.length > 1_000_000) return { ok: false, message: "Request payload exceeds the 1 MB editor limit." };
  try {
    return { ok: true, value: JSON.parse(source) as unknown };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid JSON.";
    return { ok: false, message: `JSON parse error: ${message}` };
  }
}
