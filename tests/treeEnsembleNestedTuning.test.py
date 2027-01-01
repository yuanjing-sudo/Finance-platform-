import unittest
from datetime import datetime, timedelta, timezone

import server.ml.tree_ensemble_worker as worker


class NestedSpecialistTuningTests(unittest.TestCase):
    def test_candidate_registry_covers_exactly_sixteen_specialists(self):
        self.assertEqual(set(worker.SPECIALIST_CANDIDATES), set(worker.MODEL_ORDER))
        self.assertEqual(len(worker.SPECIALIST_CANDIDATES), 16)
        self.assertTrue(all(len(candidates) >= 2 for candidates in worker.SPECIALIST_CANDIDATES.values()))

    def test_tuning_is_inner_only_and_returns_a_choice_for_every_specialist(self):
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

        original = worker.fit_and_predict
        calls = []

        def deterministic_fit(train_rows, valid_rows, feature_names, categorical_names, seed,
                              parameter_overrides=None, selected_models=None):
            self.assertEqual(len(selected_models), 1)
            model_name = selected_models[0]
            calls.append((model_name, dict(parameter_overrides[model_name])))
            # Perfectly deterministic, deliberately synthetic predictions. This
            # validates orchestration and boundaries, not predictive performance.
            probabilities = [0.75 if row["target"] else 0.25 for row in valid_rows]
            return {model_name: probabilities}, {}

        worker.fit_and_predict = deterministic_fit
        try:
            selected, diagnostics = worker.tune_specialist_configs(
                rows, ["signal", "sector"], ["sector"], seed=123
            )
        finally:
            worker.fit_and_predict = original

        self.assertEqual(set(selected), set(worker.MODEL_ORDER))
        self.assertFalse(diagnostics["outerTestUsed"])
        self.assertEqual(diagnostics["tuningRows"], len(rows))
        self.assertGreaterEqual(diagnostics["innerFoldCount"], 3)
        self.assertEqual(len(calls), 16 * 2 * diagnostics["innerFoldCount"])
        self.assertTrue(all(item["status"] == "TUNED" for item in diagnostics["specialists"].values()))
        self.assertTrue(all(item["candidateCount"] == 2 for item in diagnostics["specialists"].values()))

    def test_every_candidate_parameter_targets_a_supported_estimator_parameter(self):
        # Guard against typo-prone parameter names before expensive model fits.
        expected_prefixes = {
            "catboost": "",
        }
        for model, candidates in worker.SPECIALIST_CANDIDATES.items():
            for candidate in candidates:
                self.assertEqual(len(candidate), 1)
                key = next(iter(candidate))
                if model == "catboost":
                    self.assertIn(key, {"depth"})
                else:
                    self.assertTrue(key.startswith("model__"), (model, key))


if __name__ == "__main__":
    unittest.main()
