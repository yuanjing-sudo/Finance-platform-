import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server.ml.tree_ensemble_worker as worker


class DriftAndTemporalDiagnosticsTests(unittest.TestCase):
    def test_numeric_drift_uses_reference_only_quantile_bins(self):
        reference = [{"features": {"signal": float(i)}} for i in range(100)]
        comparison = [{"features": {"signal": float(i + 1000)}} for i in range(100)]
        result = worker.feature_distribution_drift(reference, comparison, ["signal"], [])
        feature = result["features"]["signal"]
        self.assertEqual(feature["status"], "MATERIAL_SHIFT")
        self.assertGreater(feature["populationStabilityIndex"], 0.25)
        self.assertEqual(result["referenceRows"], 100)
        self.assertEqual(result["comparisonRows"], 100)

    def test_categorical_unseen_values_and_missingness_are_visible(self):
        reference = [{"features": {"sector": "technology"}} for _ in range(50)]
        comparison = [{"features": {"sector": "new-sector"}} for _ in range(40)]
        comparison.extend({"features": {"sector": None}} for _ in range(10))
        result = worker.feature_distribution_drift(reference, comparison, ["sector"], ["sector"])
        feature = result["features"]["sector"]
        self.assertEqual(feature["status"], "MATERIAL_SHIFT")
        self.assertAlmostEqual(feature["comparisonMissingRate"], 0.1)
        self.assertAlmostEqual(feature["missingRateDelta"], 0.1)

    def test_numeric_missingness_is_included_in_psi(self):
        reference = [{"features": {"signal": float(i)}} for i in range(100)]
        comparison = [{"features": {"signal": float(i)}} for i in range(50)]
        comparison.extend({"features": {"signal": None}} for _ in range(50))
        result = worker.feature_distribution_drift(reference, comparison, ["signal"], [])
        feature = result["features"]["signal"]
        self.assertEqual(feature["status"], "MATERIAL_SHIFT")
        self.assertAlmostEqual(feature["comparisonMissingRate"], 0.5)
        self.assertGreater(feature["populationStabilityIndex"], 0.25)

    def test_single_class_holdout_marks_balanced_accuracy_unavailable(self):
        result = worker.metrics([0, 0, 0], [0.1, 0.2, 0.3])
        self.assertIsNone(result["rocAuc"])
        self.assertIsNone(result["averagePrecision"])
        self.assertIsNone(result["balancedAccuracyAt50Pct"])

    def test_temporal_stability_uses_contiguous_date_slices(self):
        dates = [f"2026-01-{day:02d}" for day in range(1, 31)]
        labels = [day % 2 for day in range(30)]
        probabilities = [0.8 if label else 0.2 for label in labels]
        result = worker.temporal_slice_metrics(labels, probabilities, dates, slices=3, minimum_observations=8)
        self.assertEqual(result["status"], "EVALUATED")
        self.assertEqual(result["evaluatedSliceCount"], 3)
        slices = result["slices"]
        self.assertEqual([item["slice"] for item in slices], [1, 2, 3])
        self.assertLess(slices[0]["endDate"], slices[1]["startDate"])
        self.assertLess(slices[1]["endDate"], slices[2]["startDate"])
        self.assertTrue(all(item["metrics"]["brierScore"] < 0.1 for item in slices))

    def test_temporal_stability_rejects_misaligned_vectors(self):
        with self.assertRaisesRegex(ValueError, "identical lengths"):
            worker.temporal_slice_metrics([0, 1], [0.2], ["2026-01-01", "2026-01-02"])


if __name__ == "__main__":
    unittest.main()
