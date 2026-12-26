import importlib.util
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

WORKER = Path(__file__).parents[1] / "server" / "ml" / "tree_ensemble_worker.py"
SPEC = importlib.util.spec_from_file_location("tree_ensemble_worker", WORKER)
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)


class WorkerValidationTests(unittest.TestCase):
    def prediction(self, asof=datetime(2024, 5, 1, tzinfo=timezone.utc)):
        return [{"symbol": "NEXT", "asOf": asof.isoformat(),
                 "featureAvailableAt": (asof - timedelta(days=1)).isoformat(),
                 "features": {"momentum": 1.0, "sector": "tech"}}]

    def sample(self):
        base = datetime(2024, 1, 1, tzinfo=timezone.utc)
        rows = []
        for i in range(100):
            asof = base + timedelta(days=i)
            rows.append({
                "symbol": f"S{i}", "asOf": asof.isoformat(),
                "featureAvailableAt": (asof - timedelta(hours=1)).isoformat(),
                "labelAvailableAt": (asof + timedelta(days=1)).isoformat(),
                "target": i % 2,
                "features": {"momentum": float(i % 7), "sector": "tech" if i % 3 else "health"},
            })
        return rows

    def test_rejects_feature_lookahead(self):
        rows = self.sample()
        rows[0]["featureAvailableAt"] = (datetime.fromisoformat(rows[0]["asOf"]) + timedelta(hours=1)).isoformat()
        payload = {"training": rows, "prediction": self.prediction(), "trainingCutoff": (datetime(2025, 1, 1, tzinfo=timezone.utc)).isoformat()}
        with self.assertRaisesRegex(ValueError, "Look-ahead"):
            worker.validate(payload)

    def test_rejects_unavailable_labels(self):
        rows = self.sample()
        payload = {"training": rows, "prediction": self.prediction(datetime(2024, 1, 31, tzinfo=timezone.utc)), "trainingCutoff": datetime(2024, 2, 1, tzinfo=timezone.utc).isoformat()}
        with self.assertRaisesRegex(ValueError, "not yet available"):
            worker.validate(payload)

    def test_rejects_feature_schema_mismatch(self):
        rows = self.sample()
        prediction = [{"symbol": "NEXT", "asOf": datetime(2025, 1, 1, tzinfo=timezone.utc).isoformat(),
                       "featureAvailableAt": datetime(2024, 12, 31, tzinfo=timezone.utc).isoformat(),
                       "features": {"momentum": 1.0}}]
        payload = {"training": rows, "prediction": prediction,
                   "trainingCutoff": datetime(2025, 1, 2, tzinfo=timezone.utc).isoformat()}
        with self.assertRaisesRegex(ValueError, "exactly match"):
            worker.validate(payload)


if __name__ == "__main__":
    unittest.main()
