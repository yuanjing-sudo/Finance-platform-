import assert from "node:assert/strict";
import { assessMonitoringCoverage, evaluateMonitoringSnapshot, validateMonitoringThresholds } from "../server/quant/modelMonitoring.ts";

const baseline = { auc: 0.82, brier: 0.14 };
const thresholds = { maxAucDrop: 0.05, maxBrierIncrease: 0.03, maxCalibrationError: 0.08, maxFeatureDriftPsi: 0.25 };

assert.deepEqual(evaluateMonitoringSnapshot(baseline, {
  auc: 0.80, brier: 0.15, calibrationError: 0.04, featureDriftScore: 0.10,
}, thresholds), []);

const breaches = evaluateMonitoringSnapshot(baseline, {
  auc: 0.70, brier: 0.21, calibrationError: 0.14, featureDriftScore: 0.40,
}, thresholds);
assert.equal(breaches.length, 4);
assert.deepEqual(breaches.map((x) => x.metric), ["auc", "brier", "calibrationError", "featureDriftPsi"]);
assert.equal(breaches[0].severity, "CRITICAL");
assert.equal(breaches[1].severity, "CRITICAL");
assert.equal(breaches[2].severity, "CRITICAL");
assert.equal(breaches[3].severity, "CRITICAL");

assert.equal(validateMonitoringThresholds(thresholds), true);
assert.equal(validateMonitoringThresholds({}), false);
assert.equal(validateMonitoringThresholds({ maxAucDrop: 0 }), false);
assert.equal(validateMonitoringThresholds({ maxFeatureDriftPsi: 11 }), false);
assert.equal(validateMonitoringThresholds({ maxAucDrop: Number.NaN }), false);
assert.equal(validateMonitoringThresholds({ maxAucDrop: 0.05, maxAucDropPcnt: 0.1 }), false,
  "rejects unknown or misspelled threshold controls");
console.log("Model monitoring threshold tests passed.");


const completeCoverage = assessMonitoringCoverage(baseline, {
  auc: 0.80, brier: 0.15, calibrationError: 0.04, featureDriftScore: 0.10,
}, thresholds);
assert.equal(completeCoverage.status, "EVALUABLE");
assert.deepEqual(completeCoverage.missingMetrics, []);
const missingTelemetry = assessMonitoringCoverage(baseline, {
  auc: 0.80, brier: null, calibrationError: undefined, featureDriftScore: 0.10,
}, thresholds);
assert.equal(missingTelemetry.status, "NOT_EVALUABLE");
assert.deepEqual(missingTelemetry.missingMetrics, ["brier:observed_missing", "calibrationError:observed_missing"]);
const invalidManifest = assessMonitoringCoverage(baseline, { auc: 0.8 }, { maxAucDrop: 0.05, maxAucDrpo: 0.1 });
assert.equal(invalidManifest.status, "NOT_EVALUABLE");
assert.deepEqual(invalidManifest.missingMetrics, ["monitoringThresholds"]);
console.log("Model monitoring telemetry coverage tests passed.");


// Absolute calibration and feature-drift thresholds do not require a
// baseline metric; only the observed telemetry is required.
const absoluteOnly = assessMonitoringCoverage({}, {
  calibrationError: 0.04, featureDriftScore: 0.10,
}, { maxCalibrationError: 0.08, maxFeatureDriftPsi: 0.25 });
assert.equal(absoluteOnly.status, "EVALUABLE");
assert.deepEqual(absoluteOnly.missingMetrics, []);
