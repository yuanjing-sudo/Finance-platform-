import importlib.util
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

WORKER = Path(__file__).parents[1] / "server" / "ml" / "tree_ensemble_worker.py"
SPEC = importlib.util.spec_from_file_location("tree_ensemble_worker", WORKER)
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)


class WorkerValidationTests(unittest.TestCase):
    def prediction(self, asof=datetime(2025, 5, 1, tzinfo=timezone.utc)):
        return [{"symbol": "NEXT", "asOf": asof.isoformat(),
                 "featureAvailableAt": (asof - timedelta(days=1)).isoformat(),
                 "features": {"momentum": 1.0, "sector": "tech"}}]

    def sample(self, count=100):
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        rows = []
        for i in range(count):
            asof = base + timedelta(days=i)
            rows.append({
                "symbol": f"S{i}", "asOf": asof.isoformat(),
                "featureAvailableAt": (asof - timedelta(hours=1)).isoformat(),
                "labelAvailableAt": (asof + timedelta(days=1)).isoformat(),
                "target": i % 2,
                "features": {"momentum": float(i % 7), "sector": "tech" if i % 3 else "health"},
            })
        return rows

    def payload(self, rows=None, prediction=None, cutoff=datetime(2025, 1, 1, tzinfo=timezone.utc)):
        return {"training": rows if rows is not None else self.sample(),
                "prediction": prediction if prediction is not None else self.prediction(),
                "trainingCutoff": cutoff.isoformat()}


    def test_default_selection_preserves_all_sixteen_core_specialists(self):
        selected = worker.resolve_model_selection(None)
        self.assertEqual(selected["baseModels"], list(worker.MODEL_ORDER))
        self.assertEqual(selected["challengerModels"], [])
        self.assertEqual(selected["selectionMode"], "backward_compatible_default")

    def test_gbdt_tier_selects_only_boosted_tree_families(self):
        selected = worker.resolve_model_selection({"tiers": ["gbdt"]})
        self.assertEqual(set(selected["baseModels"]), {
            "xgboost", "catboost", "lightgbm", "hist_gradient_boosting",
            "gradient_boosting", "adaboost",
        })
        self.assertEqual(selected["challengerModels"], [])

    def test_neural_and_foundation_tiers_select_their_challengers(self):
        neural = worker.resolve_model_selection({"tiers": ["neural"]})
        self.assertEqual(neural["baseModels"], ["mlp"])
        self.assertEqual(set(neural["challengerModels"]), {"autogluon_realmlp", "autogluon_tabm"})
        foundation = worker.resolve_model_selection({"tiers": ["foundation"]})
        self.assertEqual(foundation["baseModels"], ["logistic_ridge"])
        self.assertEqual(foundation["autoIncludedBaselines"], ["logistic_ridge"])
        self.assertEqual(set(foundation["challengerModels"]), {"autogluon_tabicl_v2", "tabpfn_35"})

    def test_ensemble_tier_includes_diverse_gbdt_and_neural_candidate_pool(self):
        selected = worker.resolve_model_selection({"tiers": ["ensemble"]})
        self.assertTrue({"xgboost", "catboost", "lightgbm"}.issubset(set(selected["baseModels"])))
        self.assertEqual(set(selected["challengerModels"]), {
            "autogluon_weighted_ensemble", "autogluon_realmlp", "autogluon_tabm", "autogluon_tabicl_v2",
        })

    def test_all_tier_includes_every_core_and_challenger(self):
        selected = worker.resolve_model_selection({"tiers": ["all"]})
        self.assertEqual(selected["baseModels"], list(worker.MODEL_ORDER))
        self.assertEqual(set(selected["challengerModels"]), set(worker.CHALLENGER_MODEL_IDS))

    def test_model_selection_rejects_unknown_tiers_and_models(self):
        with self.assertRaisesRegex(ValueError, "Unknown model tier"):
            worker.resolve_model_selection({"tiers": ["mystery"]})
        with self.assertRaisesRegex(ValueError, "unknown model ID"):
            worker.resolve_model_selection({"tiers": ["core"], "modelIds": ["not-a-model"]})

    def test_rejects_feature_lookahead(self):
        rows = self.sample()
        rows[0]["featureAvailableAt"] = (datetime.fromisoformat(rows[0]["asOf"]) + timedelta(hours=1)).isoformat()
        with self.assertRaisesRegex(ValueError, "Look-ahead"):
            worker.validate(self.payload(rows))

    def test_rejects_unavailable_labels(self):
        rows = self.sample()
        with self.assertRaisesRegex(ValueError, "not yet available"):
            worker.validate(self.payload(rows, self.prediction(datetime(2024, 2, 1, tzinfo=timezone.utc)),
                                         datetime(2024, 2, 1, tzinfo=timezone.utc)))

    def test_rejects_feature_schema_mismatch(self):
        prediction = [{"symbol": "NEXT", "asOf": datetime(2025, 1, 3, tzinfo=timezone.utc).isoformat(),
                       "featureAvailableAt": datetime(2025, 1, 2, tzinfo=timezone.utc).isoformat(),
                       "features": {"momentum": 1.0}}]
        with self.assertRaisesRegex(ValueError, "exactly match"):
            worker.validate(self.payload(prediction=prediction))

    def test_rejects_mixed_numeric_and_categorical_column(self):
        rows = self.sample()
        rows[1]["features"]["momentum"] = "fast"
        with self.assertRaisesRegex(ValueError, "mixes numeric and categorical"):
            worker.validate(self.payload(rows))

    def test_rejects_boolean_feature(self):
        rows = self.sample()
        rows[0]["features"]["momentum"] = True
        with self.assertRaisesRegex(ValueError, "Boolean"):
            worker.validate(self.payload(rows))

    def test_rejects_duplicate_instants_with_different_timezone_strings(self):
        rows = self.sample()
        duplicate = dict(rows[1])
        duplicate["asOf"] = datetime.fromisoformat(rows[1]["asOf"]).astimezone(timezone(timedelta(hours=-5))).isoformat()
        # The duplicate's timestamp is intentionally represented in another offset.
        duplicate["featureAvailableAt"] = datetime.fromisoformat(rows[1]["featureAvailableAt"]).astimezone(timezone(timedelta(hours=-5))).isoformat()
        duplicate["labelAvailableAt"] = datetime.fromisoformat(rows[1]["labelAvailableAt"]).astimezone(timezone(timedelta(hours=-5))).isoformat()
        rows.append(duplicate)
        with self.assertRaisesRegex(ValueError, "unique"):
            worker.validate(self.payload(rows))

    def test_rejects_labels_in_prediction_rows(self):
        prediction = self.prediction()
        prediction[0]["target"] = 1
        prediction[0]["labelAvailableAt"] = datetime(2025, 5, 2, tzinfo=timezone.utc).isoformat()
        with self.assertRaisesRegex(ValueError, "must not contain target labels"):
            worker.validate(self.payload(prediction=prediction))

    def test_rejects_prediction_before_training_cutoff(self):
        with self.assertRaisesRegex(ValueError, "at or after trainingCutoff"):
            worker.validate(self.payload(prediction=self.prediction(datetime(2024, 12, 31, tzinfo=timezone.utc))))

    def test_temporal_folds_are_disjoint_and_label_purged(self):
        rows = self.sample(180)
        folds = worker.build_purged_temporal_folds(rows, n_splits=3)
        self.assertEqual(len(folds), 3)
        seen_validation = set()
        for fold in folds:
            start = fold["validationStart"]
            for row in fold["fit"]:
                self.assertLess(worker.parse_time(row["asOf"]), start)
                self.assertLess(worker.parse_time(row["labelAvailableAt"]), start)
            for row in fold["valid"]:
                key = worker.row_key(row)
                self.assertNotIn(key, seen_validation)
                seen_validation.add(key)
        self.assertEqual(len(seen_validation), 108)

    def test_same_utc_session_is_never_split_across_calibration_folds(self):
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        rows = []
        for day in range(180):
            for minute, symbol in ((5, "AAA"), (35, "BBB")):
                asof = base + timedelta(days=day, minutes=minute)
                rows.append({
                    "symbol": symbol, "permanentId": symbol + "-ID", "asOf": asof.isoformat(),
                    "featureAvailableAt": (asof - timedelta(minutes=1)).isoformat(),
                    "labelAvailableAt": (asof + timedelta(days=21)).isoformat(),
                    "target": day % 2,
                    "features": {"momentum": float(day % 7), "sector": "tech"},
                })
        folds = worker.build_purged_temporal_folds(rows, n_splits=3)
        for fold in folds:
            fit_days = {worker.parse_time(row["asOf"]).date() for row in fold["fit"]}
            valid_days = {worker.parse_time(row["asOf"]).date() for row in fold["valid"]}
            self.assertFalse(fit_days & valid_days)
            for day in valid_days:
                symbols = {row["symbol"] for row in fold["valid"] if worker.parse_time(row["asOf"]).date() == day}
                self.assertEqual(symbols, {"AAA", "BBB"})

    def test_normalizes_symbol_case_and_timestamp_identity(self):
        rows = self.sample()
        rows[0]["symbol"] = "same"
        rows[1]["symbol"] = "SAME"
        # Distinct dates remain valid even when symbols normalize to the same case.
        worker.validate(self.payload(rows))


if __name__ == "__main__":
    unittest.main()
