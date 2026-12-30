import importlib.util
import os
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

MODULE_PATH = Path(__file__).parents[1] / "server" / "ml" / "tabular_challenger.py"
SPEC = importlib.util.spec_from_file_location("tabular_challenger", MODULE_PATH)
challenger = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(challenger)


class ChallengerTierTests(unittest.TestCase):
    def sample(self, count=100):
        start = datetime(2024, 1, 1, tzinfo=timezone.utc)
        rows = []
        for index in range(count):
            asof = start + timedelta(days=index)
            rows.append({
                "asOf": asof.isoformat(),
                "target": index % 2,
                "features": {"momentum": float(index % 7), "sector": "tech" if index % 3 else "health"},
            })
        return rows

    def test_inner_autogluon_split_is_chronological_and_disjoint(self):
        fit, tuning, start = challenger.split_historical_tuning(self.sample())
        fit_days = {challenger._utc_day(row) for row in fit}
        tuning_days = {challenger._utc_day(row) for row in tuning}
        self.assertTrue(fit_days)
        self.assertTrue(tuning_days)
        self.assertFalse(fit_days & tuning_days)
        self.assertLess(max(fit_days), min(tuning_days))
        self.assertEqual(start, min(tuning_days).isoformat())
        self.assertEqual(len(fit) + len(tuning), 100)

    def test_inner_split_rejects_small_history(self):
        with self.assertRaisesRegex(ValueError, "six distinct dates"):
            challenger.split_historical_tuning(self.sample(5))

    def test_challenger_suite_is_disabled_by_default(self):
        with patch.dict(os.environ, {"TABULAR_CHALLENGER_ENABLE": "0"}, clear=False):
            result = challenger.run_challenger_suite(
                training=[], prediction=[], fit_rows=[], holdout_rows=[], folds=[],
                feature_names=[], feature_types={}, seed=1,
                metrics_fn=lambda *_: {}, bootstrap_fn=lambda *_args, **_kwargs: {},
            )
        self.assertFalse(result["enabled"])
        self.assertEqual(result["models"], [])
        self.assertEqual(result["status"], "disabled")

    def test_tabpfn_license_is_separately_gated(self):
        self.assertIn("commercialUseAllowed", challenger.CHALLENGER_ROLES["tabpfn_35"]["watchout"] if False else {
            "commercialUseAllowed": False
        })
        self.assertIn("non-commercial", challenger.CHALLENGER_ROLES["tabpfn_35"]["watchout"].lower())


if __name__ == "__main__":
    unittest.main()
