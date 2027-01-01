import importlib.util
import math
import os
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

WORKER = Path(__file__).parents[1] / "server" / "ml" / "tree_ensemble_worker.py"
SPEC = importlib.util.spec_from_file_location("tree_ensemble_worker", WORKER)
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)


class TreeEnsembleWalkForwardTests(unittest.TestCase):
    def setUp(self):
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        self.rows = []
        for day in range(180):
            for symbol_index in range(2):
                asof = base + timedelta(days=day)
                momentum = math.sin(day * 0.19 + symbol_index * 0.11)
                target = 1 if momentum > 0 else 0
                self.rows.append({
                    "permanentId": f"PERM-{symbol_index}",
                    "symbol": f"SYM{symbol_index}",
                    "asOf": asof.isoformat(),
                    "featureAvailableAt": (asof - timedelta(hours=2)).isoformat(),
                    "labelAvailableAt": (asof + timedelta(days=3)).isoformat(),
                    "target": target,
                    "realizedExcessReturn": (0.025 + 0.004 * math.sin(day * 0.13)) if target == 1 else (-0.018 + 0.003 * math.cos(day * 0.11)),
                    "features": {
                        "momentum": momentum,
                        "volatility": abs(math.cos(day * 0.09)),
                        "sector": ("technology", "healthcare")[symbol_index],
                    },
                })
        self.payload = {
            "mode": "walk_forward",
            "observations": self.rows,
            "evaluationCutoff": datetime(2025, 1, 1, tzinfo=timezone.utc).isoformat(),
            "targetDefinitionVersion": "SYNTHETIC_MOMENTUM_SIGN_V1",
            "minimumTrainingDates": 80,
            "testWindowDates": 15,
            "stepDates": 15,
            "maximumFolds": 3,
            "seed": 41,
        }

    def test_models_are_compared_across_independent_purged_oos_windows(self):
        result = worker.run_walk_forward(self.payload)
        self.assertEqual(result["evaluation"]["foldCount"], 3)
        self.assertGreaterEqual(result["evaluation"]["outOfSampleDates"], 40)
        self.assertEqual(len(result["comparison"]), 16)
        self.assertEqual(len(result["pairwiseTests"]), 136)
        self.assertEqual(result["evaluation"]["pairwiseHypothesisCount"], 136)
        self.assertEqual(result["baselineBenchmark"]["name"], "historical_prevalence_baseline")
        self.assertGreater(result["baselineBenchmark"]["overallCalibratedMetrics"]["observations"], 0)
        self.assertEqual(len(result["baselineBenchmark"]["confidenceIntervals"]["intervals"]), 3)
        self.assertEqual(len(result["baselineBenchmark"]["foldPositiveRates"]), 3)
        for fold in result["foldDiagnostics"]:
            fold_start = worker.parse_time(fold["testStart"])
            purged_train = [
                row for row in self.rows
                if worker.parse_time(row["asOf"]).date() < fold_start.date()
                and worker.parse_time(row["labelAvailableAt"]) < fold_start
            ]
            expected_prior = sum(row["target"] for row in purged_train) / len(purged_train)
            self.assertAlmostEqual(fold["baselinePositiveRate"], expected_prior, places=7)
            self.assertEqual(fold["baselineEstimationScope"], "purged_training_partition_only")
            self.assertTrue(fold["featureDistributionDrift"]["features"])
            self.assertEqual(len(fold["temporalStabilityByModel"]), 16)
        self.assertTrue(all(
            "brierSkillVsHistoricalPrevalence" in model
            for model in result["comparison"]
        ))
        self.assertTrue(all(fold["labelAvailabilityPurging"] for fold in result["foldDiagnostics"]))
        self.assertTrue(all(fold["calibratorFitOnlyOnEarlierOOF"] for fold in result["foldDiagnostics"]))
        self.assertTrue(all(len(fold["successfulSpecialists"]) == 16 for fold in result["foldDiagnostics"]))
        self.assertTrue(all(not fold["failedSpecialists"] for fold in result["foldDiagnostics"]))
        for model in result["comparison"]:
            self.assertGreater(model["overallCalibratedMetrics"]["observations"], 0)
            self.assertIn("foldStability", model)
            self.assertIn("calibratedMetricConfidenceIntervals", model)
            self.assertIn("brierSkillVsHistoricalPrevalence", model)
        for comparison in result["pairwiseTests"]:
            self.assertIn("holmAdjustedPValue", comparison)
            self.assertEqual(len(comparison["bootstrapCI95"]), 2)
        self.assertTrue(result["returnRegression"]["available"])
        self.assertGreater(result["returnRegression"]["ensemble"]["observations"], 0)
        self.assertGreaterEqual(result["returnRegression"]["ensemble"]["distinctDates"], 20)
        self.assertIn("trainingMeanBaselineMae", result["returnRegression"]["ensemble"])
        self.assertIn("maeSkillVsTrainingMean", result["returnRegression"]["ensemble"])
        self.assertEqual(result["returnRegression"]["ensemble"]["bootstrap"]["blockLengthSessions"], 20)
        self.assertIn("maeSkillVsTrainingMean95", result["returnRegression"]["ensemble"]["bootstrap"])
        self.assertEqual(len(result["returnRegression"]["nestedTuningByOuterFold"]), 3)
        for model in result["models"]:
            observations = result["predictions"][model]
            self.assertGreater(len(observations), 0)
            self.assertTrue(all(math.isfinite(row["expectedReturn"]) for row in observations))
            self.assertTrue(all(math.isfinite(row["realizedReturn"]) for row in observations))
            self.assertTrue(all(math.isfinite(row["independentReturnBaselineForecast"]) for row in observations))
            self.assertTrue(all("labelAvailableAt" in row for row in observations))

    def test_future_label_availability_is_rejected(self):
        payload = dict(self.payload)
        payload["observations"] = [dict(row) for row in self.rows]
        payload["observations"][0]["labelAvailableAt"] = "2025-02-01T00:00:00+00:00"
        with self.assertRaisesRegex(ValueError, "by evaluationCutoff"):
            worker.run_walk_forward(payload)

    def test_future_evaluation_cutoff_is_rejected(self):
        payload = dict(self.payload)
        payload["evaluationCutoff"] = "2035-01-01T00:00:00+00:00"
        with self.assertRaisesRegex(ValueError, "cannot be in the future"):
            worker.run_walk_forward(payload)

    def test_overlapping_test_windows_are_rejected(self):
        payload = dict(self.payload)
        payload["stepDates"] = 10
        with self.assertRaisesRegex(ValueError, "non-overlapping"):
            worker.run_walk_forward(payload)

    def test_feature_schema_drift_is_rejected(self):
        payload = dict(self.payload)
        payload["observations"] = [dict(row) for row in self.rows]
        payload["observations"][-1]["features"] = {"momentum": 1.0, "volatility": 0.2}
        with self.assertRaisesRegex(ValueError, "mixed schemas"):
            worker.run_walk_forward(payload)

    def test_non_integer_configuration_is_rejected_without_coercion(self):
        for field, value in (
            ("minimumTrainingDates", True),
            ("testWindowDates", 15.5),
            ("stepDates", "15"),
            ("maximumFolds", False),
            ("seed", 41.0),
        ):
            with self.subTest(field=field):
                payload = dict(self.payload)
                payload[field] = value
                with self.assertRaisesRegex(ValueError, "must be an integer"):
                    worker.run_walk_forward(payload)

    def test_permanent_security_identity_normalizes_whitespace_and_timezone(self):
        original = {
            "symbol": "sym", "permanentId": " PERM-1 ",
            "asOf": "2024-01-01T00:00:00+00:00",
        }
        equivalent = {
            "symbol": "SYM", "permanentId": "PERM-1",
            "asOf": "2023-12-31T19:00:00-05:00",
        }
        self.assertEqual(worker.row_key(original), worker.row_key(equivalent))


if __name__ == "__main__":
    unittest.main()
