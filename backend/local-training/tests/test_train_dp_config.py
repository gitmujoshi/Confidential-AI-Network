"""DP configuration must fail closed. Imports train.py without torch (all heavy imports are lazy)."""

import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import train  # noqa: E402


class ResolveDpConfigTest(unittest.TestCase):
    def setUp(self):
        self._saved = {k: os.environ.pop(k, None) for k in ("DP_BUDGET_CAP", "TRAINER_SEED")}

    def tearDown(self):
        for k, v in self._saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def test_disabled_ignores_junk(self):
        cfg = train._resolve_dp_config({"differentialPrivacy": {"enabled": False, "epsilon": "abc"}})
        self.assertFalse(cfg["enabled"])

    def test_defaults_when_enabled_and_absent(self):
        cfg = train._resolve_dp_config({"differentialPrivacy": {"enabled": True}})
        self.assertEqual((cfg["epsilon"], cfg["delta"], cfg["max_grad_norm"]), (1.0, 1e-5, 1.0))
        self.assertIsNone(cfg["budget_cap"])

    def test_values_are_read(self):
        cfg = train._resolve_dp_config(
            {"differentialPrivacy": {"enabled": True, "epsilon": 0.5, "delta": 1e-6, "clipNorm": 2, "budgetCap": 1}}
        )
        self.assertEqual((cfg["epsilon"], cfg["delta"], cfg["max_grad_norm"], cfg["budget_cap"]), (0.5, 1e-6, 2.0, 1.0))

    def test_malformed_epsilon_raises_instead_of_defaulting(self):
        with self.assertRaisesRegex(ValueError, "DP_CONFIG_INVALID"):
            train._resolve_dp_config({"differentialPrivacy": {"enabled": True, "epsilon": "abc"}})

    def test_non_positive_values_raise(self):
        for key in ("epsilon", "delta", "maxGradNorm"):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "DP_CONFIG_INVALID"):
                train._resolve_dp_config({"differentialPrivacy": {"enabled": True, key: 0}})

    def test_delta_must_be_below_one(self):
        with self.assertRaisesRegex(ValueError, "delta"):
            train._resolve_dp_config({"differentialPrivacy": {"enabled": True, "delta": 1.5}})

    def test_privacy_technique_string_turns_dp_on(self):
        cfg = train._resolve_dp_config({"privacyTechnique": "differential-privacy"})
        self.assertTrue(cfg["enabled"])

    def test_budget_cap_falls_back_to_runner_env(self):
        os.environ["DP_BUDGET_CAP"] = "0.8"
        cfg = train._resolve_dp_config({"differentialPrivacy": {"enabled": True, "epsilon": 0.5}})
        self.assertEqual(cfg["budget_cap"], 0.8)

    def test_params_budget_cap_wins_over_env(self):
        os.environ["DP_BUDGET_CAP"] = "9"
        cfg = train._resolve_dp_config({"differentialPrivacy": {"enabled": True, "budgetCap": 2}})
        self.assertEqual(cfg["budget_cap"], 2.0)


class SeedTest(unittest.TestCase):
    def tearDown(self):
        os.environ.pop("TRAINER_SEED", None)

    def test_default_and_override(self):
        os.environ.pop("TRAINER_SEED", None)
        self.assertEqual(train._seed(), 42)
        os.environ["TRAINER_SEED"] = "7"
        self.assertEqual(train._seed(), 7)

    def test_invalid_seed_raises(self):
        os.environ["TRAINER_SEED"] = "abc"
        with self.assertRaises(ValueError):
            train._seed()


if __name__ == "__main__":
    unittest.main()
