import importlib.util
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

WORKER = Path(__file__).resolve().parents[1] / "server" / "ml" / "tree_ensemble_worker.py"
SPEC = importlib.util.spec_from_file_location("tree_ensemble_worker", WORKER)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Unable to load the tree ensemble worker for nested-tuning tests.")
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)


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
        self.assertEqual(len(calls), 16 * 4 * diagnostics["innerFoldCount"])
        self.assertTrue(all(item["status"] == "TUNED" for item in diagnostics["specialists"].values()))
        self.assertTrue(all(item["candidateCount"] == 4 for item in diagnostics["specialists"].values()))
        self.assertTrue(all(item["completedCandidateCount"] == 4 for item in diagnostics["specialists"].values()))
        self.assertTrue(all("selectedRobustScore" in item for item in diagnostics["specialists"].values()))
        self.assertEqual(diagnostics["totalCandidateFits"], 16 * 4 * diagnostics["innerFoldCount"])
        self.assertIn("std_brier", diagnostics["objective"])

    def test_oof_calibration_reselects_parameters_inside_each_fold_training_window(self):
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        rows = []
        for day in range(150):
            for security in range(2):
                stamp = base + timedelta(days=day)
                rows.append({
                    "symbol": f"SEC{security}",
                    "permanentId": f"PERM-{security}",
                    "asOf": stamp.isoformat(),
                    "labelAvailableAt": (stamp + timedelta(days=2)).isoformat(),
                    "target": (day + security) % 2,
                    "features": {"signal": float((day + security) % 2)},
                })

        original_tune = worker.tune_specialist_configs
        original_fit = worker.fit_and_predict
        tuning_calls = []
        fit_calls = []

        def deterministic_tune(training_rows, feature_names, categorical_names, seed):
            training_dates = [worker.parse_time(row["asOf"]).date() for row in training_rows]
            tuning_calls.append((set(id(row) for row in training_rows), max(training_dates), len(training_rows)))
            return ({name: {} for name in worker.MODEL_ORDER}, {
                "tuningRows": len(training_rows), "outerTestUsed": False,
            })

        def deterministic_fit(train_rows, valid_rows, feature_names, categorical_names, seed,
                              parameter_overrides=None, selected_models=None):
            fit_dates = [worker.parse_time(row["asOf"]).date() for row in train_rows]
            valid_dates = [worker.parse_time(row["asOf"]).date() for row in valid_rows]
            fit_calls.append((set(id(row) for row in train_rows), max(fit_dates), min(valid_dates)))
            predictions = {
                name: [0.75 if row["target"] else 0.25 for row in valid_rows]
                for name in worker.MODEL_ORDER
            }
            return predictions, {}

        worker.tune_specialist_configs = deterministic_tune
        worker.fit_and_predict = deterministic_fit
        try:
            predictions, labels, diagnostics, failures, folds = worker.fit_nested_oof_calibration(
                rows, ["signal"], [], 91
            )
        finally:
            worker.tune_specialist_configs = original_tune
            worker.fit_and_predict = original_fit

        self.assertEqual(len(tuning_calls), len(folds))
        self.assertEqual(len(fit_calls), len(folds))
        for tuned, fitted, fold, diagnostic in zip(tuning_calls, fit_calls, folds, diagnostics):
            self.assertEqual(tuned[0], fitted[0])
            self.assertEqual(tuned[1], fitted[1])
            self.assertLess(tuned[1], fitted[2])
            self.assertEqual(tuned[2], diagnostic["hyperparameterTuning"]["tuningRows"])
            self.assertEqual(diagnostic["hyperparameterSelectionScope"], "fold_training_only")
            validation_start = fold["validationStart"]
            self.assertTrue(all(
                worker.parse_time(row["labelAvailableAt"]) < validation_start
                for row in fold["fit"]
            ))
        self.assertEqual(len(labels), sum(len(fold["valid"]) for fold in folds))
        self.assertTrue(all(len(predictions[name]) == len(labels) for name in worker.MODEL_ORDER))
        self.assertFalse({name: errors for name, errors in failures.items() if errors})

    def test_short_history_uses_explicit_baseline_fallback_instead_of_failing(self):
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

        selected, diagnostics = worker.tune_specialist_configs(
            rows, ["signal"], [], seed=7
        )
        self.assertEqual(set(selected), set(worker.MODEL_ORDER))
        self.assertTrue(all(not parameters for parameters in selected.values()))
        self.assertEqual(diagnostics["status"], "BASELINE_FALLBACK")
        self.assertEqual(diagnostics["innerFoldCount"], 0)
        self.assertTrue(all(
            item["status"] == "BASELINE_FALLBACK"
            and "Insufficient purged temporal history" in item["reason"]
            for item in diagnostics["specialists"].values()
        ))

    def test_every_candidate_parameter_targets_a_supported_estimator_parameter(self):
        import numpy as np

        y = np.asarray([0, 1] * 20, dtype=int)
        for model in worker.MODEL_ORDER:
            built, _, _, failures = worker._make_models(
                ["signal", "sector"], ["sector"], y, 17, selected_models=[model]
            )
            self.assertIn(model, built, failures.get(model))
            supported = built[model].get_params(deep=True)
            for candidate in worker.SPECIALIST_CANDIDATES[model]:
                self.assertGreaterEqual(len(candidate), 1)
                for parameter, value in candidate.items():
                    self.assertIn(parameter, supported, (model, parameter))
                # Exercise estimator parameter validation, not a prefix heuristic.
                built[model].set_params(**candidate)



if __name__ == "__main__":
    unittest.main()
