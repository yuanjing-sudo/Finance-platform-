import unittest
from datetime import datetime, timedelta, timezone

import numpy as np
from sklearn.linear_model import LogisticRegression

from server.ml.nested_temporal_tuning import build_purged_inner_folds, select_hyperparameters


class NestedTemporalTuningTests(unittest.TestCase):
    def setUp(self):
        base = datetime(2022, 1, 1, tzinfo=timezone.utc)
        self.as_of = []
        self.available = []
        self.X = []
        self.y = []
        for day in range(180):
            stamp = base + timedelta(days=day)
            for security in range(3):
                self.as_of.append(stamp.isoformat())
                self.available.append((stamp + timedelta(days=2)).isoformat())
                signal = np.sin(day * 0.17 + security * 0.2)
                self.X.append([signal, float(security)])
                self.y.append(int(signal > 0))

        self.X = np.asarray(self.X)
        self.y = np.asarray(self.y)

    def test_inner_folds_are_chronological_date_grouped_and_label_purged(self):
        folds = build_purged_inner_folds(
            self.as_of, self.available, n_splits=3,
            minimum_train_dates=30, minimum_validation_dates=10,
        )
        for fold in folds:
            start = datetime.fromisoformat(fold["validationStart"])
            train_dates = {datetime.fromisoformat(self.as_of[i]).date() for i in fold["trainIndices"]}
            valid_dates = {datetime.fromisoformat(self.as_of[i]).date() for i in fold["validationIndices"]}
            self.assertFalse(train_dates & valid_dates)
            for i in fold["trainIndices"]:
                self.assertLess(datetime.fromisoformat(self.available[i]), start)
            for day in valid_dates:
                rows = [i for i, stamp in enumerate(self.as_of) if datetime.fromisoformat(stamp).date() == day]
                self.assertEqual(set(rows) & set(fold["validationIndices"]), set(rows))

    def test_selects_from_inner_training_data_and_reports_no_outer_test_use(self):
        result = select_hyperparameters(
            self.X, self.y, self.as_of, self.available,
            candidates=[{"C": 0.01}, {"C": 1.0}, {"C": 100.0}],
            estimator_factory=lambda params, seed: LogisticRegression(C=params["C"], random_state=seed),
            seed=17, n_splits=3, minimum_train_dates=30, minimum_validation_dates=10,
        )
        self.assertIn(result["selectedParameters"]["C"], (0.01, 1.0, 100.0))
        self.assertEqual(result["candidateCount"], 3)
        self.assertEqual(result["selectionMetric"], "mean_inner_fold_brier")
        self.assertFalse(result["outerTestUsed"])
        self.assertTrue(all(item["foldCount"] == 3 for item in result["candidateResults"]))

    def test_rejects_naive_timestamps(self):
        with self.assertRaisesRegex(ValueError, "timezone offset"):
            build_purged_inner_folds(
                ["2024-01-01T00:00:00"], ["2024-01-03T00:00:00"],
                n_splits=2, minimum_train_dates=5, minimum_validation_dates=2,
            )

    def test_rejects_insufficient_history(self):
        with self.assertRaisesRegex(ValueError, "Insufficient distinct dates"):
            build_purged_inner_folds(
                self.as_of[:30], self.available[:30], n_splits=3,
                minimum_train_dates=20, minimum_validation_dates=5,
            )


if __name__ == "__main__":
    unittest.main()
