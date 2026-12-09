"""Unit tests for run provenance, evaluation intervals, and the DP budget gate.

Run: python3 -m pytest backend/local-training/tests -q
No torch, opacus, or sklearn needed.
"""

import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import ml_metadata as mm  # noqa: E402


class WilsonIntervalTest(unittest.TestCase):
    def test_known_value(self):
        # 80/100 at 95%: Wilson interval is approximately [0.7112, 0.8666].
        lo, hi = mm.wilson_interval(80, 100)
        self.assertAlmostEqual(lo, 0.7112, places=3)
        self.assertAlmostEqual(hi, 0.8666, places=3)

    def test_bounds_stay_in_unit_interval_at_extremes(self):
        lo, hi = mm.wilson_interval(0, 25)
        self.assertAlmostEqual(lo, 0.0, places=12)
        self.assertGreater(hi, 0.0)
        lo, hi = mm.wilson_interval(25, 25)
        self.assertLess(lo, 1.0)
        self.assertAlmostEqual(hi, 1.0, places=12)

    def test_width_shrinks_with_more_samples(self):
        small = mm.wilson_interval(8, 10)
        large = mm.wilson_interval(800, 1000)
        self.assertGreater(small[1] - small[0], large[1] - large[0])

    def test_empty_and_invalid(self):
        self.assertEqual(mm.wilson_interval(0, 0), (0.0, 1.0))
        with self.assertRaises(ValueError):
            mm.wilson_interval(11, 10)

    def test_evaluation_summary_shape(self):
        ev = mm.evaluation_summary(correct=45, n=50, split="held-out", split_seed=42, loss=0.3)
        self.assertEqual(ev["n"], 50)
        self.assertAlmostEqual(ev["value"], 0.9)
        self.assertEqual(ev["ci95"]["method"], "wilson")
        self.assertLessEqual(ev["ci95"]["lower"], ev["value"])
        self.assertGreaterEqual(ev["ci95"]["upper"], ev["value"])
        self.assertEqual(ev["loss"], 0.3)


class FingerprintTest(unittest.TestCase):
    def test_tree_hash_ignores_creation_order_and_location(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            for root, order in ((Path(a), ("x.csv", "sub/y.csv")), (Path(b), ("sub/y.csv", "x.csv"))):
                for name in order:
                    p = root / name
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_text(f"data-{Path(name).name}")
            self.assertEqual(mm.sha256_tree(Path(a))["sha256"], mm.sha256_tree(Path(b))["sha256"])

    def test_tree_hash_changes_with_content_and_with_name(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "a.csv").write_text("1,2,3")
            before = mm.sha256_tree(root)["sha256"]
            (root / "a.csv").write_text("1,2,4")
            changed_content = mm.sha256_tree(root)["sha256"]
            (root / "a.csv").rename(root / "b.csv")
            changed_name = mm.sha256_tree(root)["sha256"]
            self.assertEqual(len({before, changed_content, changed_name}), 3)

    def test_tree_limit(self):
        with tempfile.TemporaryDirectory() as d:
            for i in range(3):
                (Path(d) / f"f{i}").write_text("x")
            with self.assertRaises(ValueError):
                mm.sha256_tree(Path(d), max_files=2)


class DpBudgetTest(unittest.TestCase):
    def test_within_target_and_cap(self):
        v = mm.assert_dp_budget(spent=0.49, target=0.5, cap=1.0)
        self.assertTrue(v["withinTarget"] and v["withinCap"])

    def test_accountant_rounding_inside_margin_is_accepted(self):
        v = mm.assert_dp_budget(spent=0.51, target=0.5, cap=None)
        self.assertTrue(v["withinTarget"])
        self.assertIsNone(v["epsilonCap"])

    def test_over_cap_fails_with_code(self):
        with self.assertRaises(mm.DpBudgetError) as ctx:
            mm.assert_dp_budget(spent=1.2, target=1.0, cap=1.1)
        self.assertEqual(ctx.exception.code, "DP_SPENT_EXCEEDS_CAP")

    def test_over_target_without_cap_fails_with_code(self):
        with self.assertRaises(mm.DpBudgetError) as ctx:
            mm.assert_dp_budget(spent=0.9, target=0.5, cap=None)
        self.assertEqual(ctx.exception.code, "DP_SPENT_EXCEEDS_TARGET")


class ManifestTest(unittest.TestCase):
    def _manifest(self, out_dir: Path, **overrides):
        args = dict(
            job_id="job-1",
            contract_id="CONTRACT-1",
            generated_at="2026-12-08T00:00:00Z",
            elapsed_seconds=1.5,
            task={"type": "tabular"},
            seed=42,
            dp_noise_seed_policy=None,
            dataset={"label": "iris", "content": None},
            evaluation=None,
            privacy=None,
            artifact_path=out_dir / "model.bin",
            env={"TRAINER_IMAGE_DIGEST": "sha256:abc"},
        )
        args.update(overrides)
        return mm.build_run_manifest(**args)

    def test_manifest_binds_artifact_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            (out / "model.bin").write_bytes(b"weights")
            m = self._manifest(out)
            self.assertEqual(m["schema"], mm.SCHEMA_VERSION)
            self.assertEqual(m["artifact"]["sha256"], hashlib.sha256(b"weights").hexdigest())
            self.assertEqual(m["artifact"]["bytes"], 7)
            self.assertEqual(m["trainer"]["imageDigest"], "sha256:abc")
            self.assertIsNone(m["trainer"]["image"])
            self.assertFalse(m["reproducibility"]["bitwiseReproducible"])

    def test_manifest_without_artifact(self):
        with tempfile.TemporaryDirectory() as d:
            m = self._manifest(Path(d))
            self.assertIsNone(m["artifact"])

    def test_written_hash_matches_file_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            (out / "model.bin").write_bytes(b"w")
            ref = mm.write_run_manifest(out, self._manifest(out))
            body = (out / ref["file"]).read_bytes()
            self.assertEqual(ref["sha256"], hashlib.sha256(body).hexdigest())
            self.assertEqual(json.loads(body)["jobId"], "job-1")

    def test_canonical_json_is_key_order_independent(self):
        self.assertEqual(mm.canonical_json({"b": 1, "a": 2}), mm.canonical_json({"a": 2, "b": 1}))

    def test_environment_versions_reports_missing_as_none(self):
        v = mm.environment_versions(("definitely-not-installed-pkg-xyz",))
        self.assertEqual(v, {"definitely-not-installed-pkg-xyz": None})


if __name__ == "__main__":
    unittest.main()
