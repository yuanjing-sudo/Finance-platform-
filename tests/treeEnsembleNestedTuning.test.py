import unittest
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server.ml.tree_ensemble_worker as worker


class NestedSpecialistTuningTests(unittest.TestCase):
    def test_four_registered_candidates_apply_to_all_sixteen_estimators(self):
        self.assertEqual(set(worker.MODEL_ORDER), set(worker.MODEL_ROLES))
        self.assertEqual(len(worker.MODEL_ORDER), 16)
        y = np.asarray([0, 1] * 40, dtype=int)
        for name in worker.MODEL_ORDER:
            with self.subTest(model=name):
                candidates = worker._nested_tuning_candidates(name, True)
                self.assertEqual(len(candidates), 4)
                built, _, _, failures = worker._make_models(
                    ["signal", "sector"], ["sector"], y, 23
                )
                self.assertIn(name, built, failures.get(name))
                supported = built[name].get_params(deep=True)
                for candidate in candidates:
                    self.assertTrue(candidate)
                    for parameter in candidate:
                        self.assertIn(parameter, supported, (name, parameter))
                    built[name].set_params(**candidate)

    def test_robust_candidate_selection_uses_three_purged_folds(self):
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        rows = []
        for day in range(150):
            for security in range(2):
                stamp = base + timedelta(days=day)
                target = (day + security) % 2
                rows.append({
                    "symbol": f"SEC{security}",
                    "permanentId": f"PERM-{security}",
                    "asOf": stamp.isoformat(),
                    "labelAvailableAt": (stamp + timedelta(days=2)).isoformat(),
                    "target": target,
                    "features": {"signal": float(target), "sector": "A" if security == 0 else "B"},
                })

        def deterministic_fit(name, model, train_rows, valid_rows, feature_names, categorical, seed):
            self.assertTrue(all(
                worker.parse_time(row["labelAvailableAt"])
                < min(worker.parse_time(item["asOf"]) for item in valid_rows)
                for row in train_rows
            ))
            return [0.75 if row["target"] else 0.25 for row in valid_rows]

        with patch.object(worker, "_fit_one_specialist", side_effect=deterministic_fit):
            selected, report = worker._nested_tune_models(rows, ["signal", "sector"], ["sector"], 41)

        self.assertEqual(report["innerFoldCount"], 3)
        self.assertEqual(set(selected), set(worker.MODEL_ORDER))
        self.assertEqual(report["status"], "COMPLETED")
        for name, result in report["models"].items():
            with self.subTest(model=name):
                self.assertEqual(result["status"], "TUNED")
                self.assertEqual(len(result["candidates"]), 4)
                self.assertTrue(all(candidate["successfulFolds"] == 3 for candidate in result["candidates"]))
                self.assertIsNotNone(result["selectedRobustScore"])
                self.assertIsNotNone(result["innerBrierStd"])
                self.assertIsNotNone(result["innerMeanLogLoss"])

    def test_insufficient_history_retains_regularized_defaults_explicitly(self):
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        rows = []
        for day in range(10):
            for security in range(2):
                stamp = base + timedelta(days=day)
                rows.append({
                    "symbol": f"SEC{security}",
                    "permanentId": f"PERM-{security}",
                    "asOf": stamp.isoformat(),
                    "labelAvailableAt": (stamp + timedelta(days=1)).isoformat(),
                    "target": (day + security) % 2,
                    "features": {"signal": float(day)},
                })
        selected, report = worker._nested_tune_models(rows, ["signal"], [], 7)
        self.assertEqual(selected, {})
        self.assertEqual(report["status"], "INSUFFICIENT_INNER_HISTORY")
        self.assertIn("regularized defaults", report["reason"])


if __name__ == "__main__":
    unittest.main()
