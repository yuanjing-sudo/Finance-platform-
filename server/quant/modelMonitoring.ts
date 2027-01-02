export interface ModelMonitoringMetrics {
  auc?: number | null;
  brier?: number | null;
  calibrationError?: number | null;
  featureDriftScore?: number | null;
}

export interface ModelMonitoringThresholds {
  maxAucDrop?: number;
  maxBrierIncrease?: number;
  maxCalibrationError?: number;
  maxFeatureDriftPsi?: number;
}

export interface MonitoringBreach {
  metric: "auc" | "brier" | "calibrationError" | "featureDriftPsi";
  observed: number;
  threshold: number;
  severity: "WARNING" | "CRITICAL";
  direction: "below" | "above";
}

/**
 * Compares one immutable monitoring snapshot with its registered validation
 * baseline. Thresholds must be explicitly supplied in the model manifest:
 * there are deliberately no platform-wide defaults.
 */
export function evaluateMonitoringSnapshot(
  baseline: ModelMonitoringMetrics,
  observed: ModelMonitoringMetrics,
  thresholds: ModelMonitoringThresholds,
): MonitoringBreach[] {
  const breaches: MonitoringBreach[] = [];
  const add = (
    metric: MonitoringBreach["metric"],
    value: number | null | undefined,
    threshold: number | undefined,
    direction: "below" | "above",
    severity: "WARNING" | "CRITICAL" = "WARNING",
  ) => {
    if (value === null || value === undefined || threshold === undefined) return;
    if (!Number.isFinite(value) || !Number.isFinite(threshold)) return;
    const breached = direction === "below" ? value < threshold : value > threshold;
    if (breached) breaches.push({ metric, observed: value, threshold, severity, direction });
  };

  if (baseline.auc !== null && baseline.auc !== undefined && thresholds.maxAucDrop !== undefined) {
    add("auc", observed.auc, baseline.auc - thresholds.maxAucDrop, "below",
      (observed.auc ?? 1) < baseline.auc - thresholds.maxAucDrop * 2 ? "CRITICAL" : "WARNING");
  }
  if (baseline.brier !== null && baseline.brier !== undefined && thresholds.maxBrierIncrease !== undefined) {
    add("brier", observed.brier, baseline.brier + thresholds.maxBrierIncrease, "above",
      (observed.brier ?? 0) > baseline.brier + thresholds.maxBrierIncrease * 2 ? "CRITICAL" : "WARNING");
  }
  add("calibrationError", observed.calibrationError, thresholds.maxCalibrationError, "above",
    (observed.calibrationError ?? 0) > (thresholds.maxCalibrationError ?? Infinity) * 1.5 ? "CRITICAL" : "WARNING");
  add("featureDriftPsi", observed.featureDriftScore, thresholds.maxFeatureDriftPsi, "above",
    (observed.featureDriftScore ?? 0) > (thresholds.maxFeatureDriftPsi ?? Infinity) * 1.5 ? "CRITICAL" : "WARNING");

  return breaches;
}

export function validateMonitoringThresholds(value: unknown): value is ModelMonitoringThresholds {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const keys: Array<keyof ModelMonitoringThresholds> = [
    "maxAucDrop", "maxBrierIncrease", "maxCalibrationError", "maxFeatureDriftPsi",
  ];
  // Reject misspelled/unsupported controls instead of silently ignoring them.
  if (Object.keys(v).some((key) => !keys.includes(key as keyof ModelMonitoringThresholds))) return false;
  const present = keys.filter((key) => v[key] !== undefined);
  if (present.length === 0) return false;
  return present.every((key) => {
    const x = v[key];
    if (typeof x !== "number" || !Number.isFinite(x) || x <= 0) return false;
    if (key === "maxAucDrop" || key === "maxBrierIncrease" || key === "maxCalibrationError") return x <= 1;
    return x <= 10;
  });
}


export interface MonitoringCoverage {
  status: "EVALUABLE" | "NOT_EVALUABLE";
  configuredMetrics: string[];
  missingMetrics: string[];
}

/** Missing telemetry is a coverage failure, never an implicit healthy snapshot. */
export function assessMonitoringCoverage(
  baseline: ModelMonitoringMetrics,
  observed: ModelMonitoringMetrics,
  thresholds: unknown,
): MonitoringCoverage {
  if (!validateMonitoringThresholds(thresholds)) {
    return { status: "NOT_EVALUABLE", configuredMetrics: [], missingMetrics: ["monitoringThresholds"] };
  }
  const configuredMetrics = Object.keys(thresholds);
  const missingMetrics: string[] = [];
  const requireFinite = (
    name: string, baselineValue: number | null | undefined,
    observedValue: number | null | undefined, baselineRequired = true,
  ) => {
    if (baselineRequired) {
      if (baselineValue !== undefined && baselineValue !== null && !Number.isFinite(baselineValue)) missingMetrics.push(name + ":baseline_invalid");
      else if (baselineValue === undefined || baselineValue === null) missingMetrics.push(name + ":baseline_missing");
    }
    if (observedValue === undefined || observedValue === null) missingMetrics.push(name + ":observed_missing");
    else if (!Number.isFinite(observedValue)) missingMetrics.push(name + ":observed_invalid");
  };
  if ("maxAucDrop" in thresholds) requireFinite("auc", baseline.auc, observed.auc);
  if ("maxBrierIncrease" in thresholds) requireFinite("brier", baseline.brier, observed.brier);
  if ("maxCalibrationError" in thresholds) requireFinite("calibrationError", undefined, observed.calibrationError, false);
  if ("maxFeatureDriftPsi" in thresholds) requireFinite("featureDriftPsi", undefined, observed.featureDriftScore, false);
  return { status: missingMetrics.length ? "NOT_EVALUABLE" : "EVALUABLE", configuredMetrics, missingMetrics };
}
