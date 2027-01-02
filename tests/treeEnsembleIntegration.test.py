import math
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server.ml.tree_ensemble_worker as worker


class TreeEnsembleIntegrationTests(unittest.TestCase):
    def test_knn_temporal_coordinate_uses_training_reference_for_future_rows(self):
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        train = [{
            "asOf": (base + timedelta(days=offset)).isoformat(),
            "features": {"momentum": float(offset)},
        } for offset in (0, 10, 20)]
        future = [{
            "asOf": (base + timedelta(days=30)).isoformat(),
            "features": {"momentum": 30.0},
        }]
        origin = worker.parse_time(train[0]["asOf"]).timestamp() / 86400.0
        scale = (
            worker.parse_time(train[-1]["asOf"]).timestamp() / 86400.0
            - origin
        )
        x_train = worker.prepare_frame(train, ["momentum"], [], origin, scale)
        x_future = worker.prepare_frame(future, ["momentum"], [], origin, scale)

        self.assertIn("__time_index", x_train.columns)
        self.assertEqual(x_train["__time_index"].tolist(), [0.0, 0.5, 1.0])
        self.assertEqual(x_future["__time_index"].tolist(), [1.5])
        # Future observations use the unchanged fit-window scale; they do not
        # get independently normalized back to zero.
        self.assertGreater(x_future["__time_index"].iloc[0], x_train["__time_index"].max())

    def test_specialist_fit_failures_are_isolated(self):
        import numpy as np
        from unittest.mock import patch

        class GoodEstimator:
            def fit(self, x, y, **kwargs):
                self.fit_kwargs = kwargs
                return self

            def predict_proba(self, x):
                return np.tile(np.array([[0.4, 0.6]]), (len(x), 1))

        class BrokenEstimator:
            def fit(self, x, y, **kwargs):
                raise RuntimeError("synthetic specialist failure")

        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        train = [{
            "symbol": f"S{i}", "asOf": (base + timedelta(days=i)).isoformat(),
            "featureAvailableAt": (base + timedelta(days=i) - timedelta(hours=1)).isoformat(),
            "labelAvailableAt": (base + timedelta(days=i) + timedelta(days=1)).isoformat(),
            "target": i % 2, "features": {"momentum": float(i)},
        } for i in range(12)]
        test_time = base + timedelta(days=20)
        test = [{
            "symbol": "NEXT", "asOf": test_time.isoformat(),
            "featureAvailableAt": (test_time - timedelta(hours=1)).isoformat(),
            "features": {"momentum": 0.5},
        }]
        good = GoodEstimator()
        models = {"random_forest": good, "extra_trees": BrokenEstimator()}
        with patch.object(worker, "_make_models", return_value=(models, ["momentum"], [])):
            predictions, failures = worker.fit_and_predict(train, test, ["momentum"], [], 7)
        self.assertEqual(list(predictions), ["random_forest"])
        self.assertEqual(failures["extra_trees"]["status"], "FIT_FAILED")
        self.assertIn("synthetic specialist failure", failures["extra_trees"]["message"])
        self.assertEqual(len(predictions["random_forest"]), 1)

    def test_knn_uses_time_and_context_weighted_distance(self):
        import numpy as np

        models, _, _, _ = worker._make_models(
            ["momentum", "sector", "marketRegime"],
            ["sector", "marketRegime"], np.asarray([0, 1] * 20), 23,
        )
        preprocessor = models["knn"].named_steps["preprocess"]
        numeric_columns = preprocessor.transformers[0][2]
        self.assertIn("__time_index", numeric_columns)
        self.assertEqual(preprocessor.transformer_weights["categorical"], 2.0)

    def test_optional_dependency_failure_does_not_abort_other_specialists(self):
        import builtins
        import numpy as np
        from unittest.mock import patch

        original_import = builtins.__import__

        def selective_import(name, *args, **kwargs):
            if name == "catboost":
                raise ImportError("synthetic missing CatBoost runtime")
            return original_import(name, *args, **kwargs)

        with patch("builtins.__import__", side_effect=selective_import):
            models, _, _, failures = worker._make_models(
                ["momentum"], [], np.asarray([0, 1] * 20), 19,
            )
        self.assertIn("random_forest", models)
        self.assertNotIn("catboost", models)
        self.assertEqual(failures["catboost"]["status"], "INITIALIZATION_FAILED")
        self.assertIn("synthetic missing CatBoost runtime", failures["catboost"]["message"])

    def test_balanced_sample_weights_reach_pipeline_estimators(self):
        import numpy as np
        from sklearn.pipeline import Pipeline
        from sklearn.base import BaseEstimator, ClassifierMixin
        from unittest.mock import patch

        class WeightedEstimator(ClassifierMixin, BaseEstimator):
            def fit(self, x, y, sample_weight=None):
                self.received_weights_ = sample_weight
                return self

            def predict_proba(self, x):
                return np.tile(np.array([[0.5, 0.5]]), (len(x), 1))

        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        train = [{
            "symbol": f"S{i}", "asOf": (base + timedelta(days=i)).isoformat(),
            "featureAvailableAt": (base + timedelta(days=i) - timedelta(hours=1)).isoformat(),
            "labelAvailableAt": (base + timedelta(days=i) + timedelta(days=1)).isoformat(),
            "target": 1 if i < 3 else 0, "features": {"momentum": float(i)},
        } for i in range(12)]
        test_time = base + timedelta(days=20)
        test = [{
            "symbol": "NEXT", "asOf": test_time.isoformat(),
            "featureAvailableAt": (test_time - timedelta(hours=1)).isoformat(),
            "features": {"momentum": 0.5},
        }]
        estimators = {name: WeightedEstimator() for name in ("hist_gradient_boosting", "gradient_boosting", "adaboost", "gaussian_nb", "ebm")}
        models = {name: Pipeline([("preprocess", "passthrough"), ("model", estimator)])
                  for name, estimator in estimators.items()}
        with patch.object(worker, "_make_models", return_value=(models, ["momentum"], [])):
            predictions, failures = worker.fit_and_predict(train, test, ["momentum"], [], 11)
        self.assertEqual(set(predictions), set(estimators))
        self.assertEqual(failures, {})
        for estimator in estimators.values():
            self.assertIsNotNone(estimator.received_weights_)
            self.assertEqual(len(estimator.received_weights_), len(train))
            self.assertAlmostEqual(float(np.mean(estimator.received_weights_)), 1.0, places=6)

    def test_independent_return_regression_is_separate_and_finite(self):
        import importlib.util
        import numpy as np
        module_path = Path(__file__).parents[1] / "server" / "ml" / "return_regression.py"
        spec = importlib.util.spec_from_file_location("return_regression", module_path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        training = []
        for i in range(140):
            asof = base + timedelta(days=i)
            momentum = math.sin(i * 0.11)
            training.append({
                "asOf": asof.isoformat(),
                "realizedExcessReturn": 0.025 * momentum + 0.004 * math.cos(i * 0.07),
                "features": {"momentum": momentum, "volatility": abs(math.cos(i * 0.09)),
                             "sector": ("technology", "healthcare")[i % 2]},
            })
        prediction = [{
            "asOf": (base + timedelta(days=160 + i)).isoformat(),
            "features": {"momentum": math.sin((160 + i) * 0.11),
                         "volatility": abs(math.cos((160 + i) * 0.09)),
                         "sector": ("technology", "healthcare")[i % 2]},
        } for i in range(8)]
        result = module.fit_return_regressors(
            training, prediction, ["momentum", "volatility", "sector"], ["sector"], 31, True,
        )
        self.assertTrue(result["available"], result.get("failures"))
        self.assertGreaterEqual(len(result["models"]), 4)
        self.assertEqual(len(result["predictions"]), len(prediction))
        self.assertTrue(np.isfinite(np.asarray(result["predictions"])).all())

    def test_all_sixteen_specialists_fit_calibrate_evaluate_and_predict(self):
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        training = []
        for i in range(240):
            asof = base + timedelta(days=i)
            momentum = math.sin(i * 0.13) + 0.15 * math.cos(i * 0.37)
            target = 1 if momentum > 0 else 0
            training.append({
                "symbol": f"SYM{i % 12}",
                "asOf": asof.isoformat(),
                "featureAvailableAt": (asof - timedelta(hours=6)).isoformat(),
                "labelAvailableAt": (asof + timedelta(days=2)).isoformat(),
                "target": target,
                "realizedExcessReturn": (0.035 + 0.006 * math.sin(i * 0.19)) if target == 1 else (-0.028 + 0.004 * math.cos(i * 0.17)),
                "features": {
                    "momentum": momentum,
                    "volatility": abs(math.cos(i * 0.07)),
                    "sector": ("technology", "healthcare", "industrials")[i % 3],
                },
            })
        cutoff = datetime(2025, 1, 1, tzinfo=timezone.utc)
        prediction = []
        for symbol, momentum, volatility, sector in (
            ("NEXT1", 0.8, 0.2, "technology"),
            ("NEXT2", -0.7, 0.6, "healthcare"),
        ):
            asof = datetime(2025, 1, 2, tzinfo=timezone.utc)
            prediction.append({
                "symbol": symbol,
                "asOf": asof.isoformat(),
                "featureAvailableAt": (asof - timedelta(days=1)).isoformat(),
                "features": {"momentum": momentum, "volatility": volatility, "sector": sector},
            })
        result = worker.run({
            "training": training,
            "prediction": prediction,
            "trainingCutoff": cutoff.isoformat(),
            "seed": 17,
        })
        self.assertEqual(len(result["models"]), 16, result["modelConfiguration"].get("specialistFailures"))
        self.assertEqual(len(worker.MODEL_ORDER), 16)
        self.assertEqual(len(set(worker.MODEL_ORDER)), 16)
        self.assertEqual(len(set(result["models"])), 16)
        self.assertIn("ebm", result["models"])
        self.assertIn("lightgbm", result["models"])
        self.assertTrue(result["modelConfiguration"]["testFastMode"])
        self.assertIn("bestFor", result["modelRoles"]["random_forest"])
        self.assertIn("native categorical", result["modelRoles"]["catboost"]["advantage"].lower())
        self.assertEqual(set(result["modelRoles"]), set(result["models"]))
        self.assertEqual(len(result["predictions"]), 2)
        self.assertGreaterEqual(result["evaluation"]["calibrationObservations"], 30)
        drift = result["evaluation"]["featureDistributionDrift"]
        self.assertEqual(drift["referenceRows"], result["evaluation"]["trainingObservations"])
        self.assertEqual(drift["comparisonRows"], result["evaluation"]["holdoutObservations"])
        self.assertIn("momentum", drift["features"])
        for model in result["models"]:
            self.assertIn("temporalStability", result["evaluation"]["metrics"][model])
            self.assertEqual(result["evaluation"]["metrics"][model]["temporalStability"]["sliceCount"], 3)
        for model in result["models"]:
            self.assertIn("raw", result["evaluation"]["metrics"][model])
            self.assertIn("calibrated", result["evaluation"]["metrics"][model])
            self.assertIn("calibratedConfidenceIntervals", result["evaluation"]["metrics"][model])
            self.assertIn("expectedCalibrationError10Bins", result["evaluation"]["metrics"][model]["calibrated"])
            self.assertIn("returnForecast", result["evaluation"]["metrics"][model])
            self.assertGreater(result["evaluation"]["metrics"][model]["returnForecast"]["mae"], 0)
            for row in result["predictions"]:
                self.assertIn("rawProbability", row["models"][model])
                calibrated = row["models"][model]["calibratedProbability"]
                self.assertGreaterEqual(calibrated, 0.0)
                self.assertLessEqual(calibrated, 1.0)
                expected_return = row["models"][model]["expectedReturn"]
                self.assertIsInstance(expected_return, float)
                self.assertTrue(math.isfinite(expected_return))
                self.assertEqual(row["models"][model]["expectedReturnUnit"], "decimal_20_session_excess_return")
        self.assertEqual(result["dataLineage"]["trainingRows"], 240)
        self.assertIn("xgboost", result["runtimeVersions"])
        self.assertIn("catboost", result["runtimeVersions"])
        self.assertIn("lightgbm", result["runtimeVersions"])
        self.assertIn("interpret", result["runtimeVersions"])


if __name__ == "__main__":
    unittest.main()


    def test_knn_temporal_feature_survives_class_balanced_resampling(self):
        import numpy as np
        from sklearn.compose import ColumnTransformer
        from sklearn.impute import SimpleImputer
        from sklearn.neighbors import KNeighborsClassifier
        from sklearn.pipeline import Pipeline
        from sklearn.preprocessing import StandardScaler
        from unittest.mock import patch

        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        train = [{
            "symbol": f"S{i}", "asOf": (base + timedelta(days=i)).isoformat(),
            "featureAvailableAt": (base + timedelta(days=i) - timedelta(hours=1)).isoformat(),
            "labelAvailableAt": (base + timedelta(days=i) + timedelta(days=1)).isoformat(),
            "target": 1 if i < 3 else 0, "features": {"momentum": float(i)},
        } for i in range(12)]
        test_time = base + timedelta(days=20)
        test = [{
            "symbol": "NEXT", "asOf": test_time.isoformat(),
            "featureAvailableAt": (test_time - timedelta(hours=1)).isoformat(),
            "features": {"momentum": 6.5},
        }]
        preprocessor = ColumnTransformer([
            ("numeric", Pipeline([
                ("imputer", SimpleImputer(strategy="median")),
                ("scale", StandardScaler()),
            ]), ["momentum", "__time_index"]),
        ])
        knn = Pipeline([
            ("preprocess", preprocessor),
            ("model", KNeighborsClassifier(n_neighbors=1)),
        ])
        with patch.object(worker, "_make_models", return_value=({"knn": knn}, ["momentum"], [])):
            predictions, failures = worker.fit_and_predict(train, test, ["momentum"], [], 29)

        self.assertEqual(set(predictions), {"knn"})
        self.assertEqual(failures, {})
        self.assertEqual(len(predictions["knn"]), 1)
        self.assertTrue(np.isfinite(predictions["knn"][0]))
        self.assertGreaterEqual(predictions["knn"][0], 0.0)
        self.assertLessEqual(predictions["knn"][0], 1.0)
