"""Differential privacy configuration parser for local and confidential training.

Fails closed on malformed DP values so a trainer never silently falls back to a
weaker epsilon/delta than the signed Ricardian contract specifies.
"""

from __future__ import annotations

import os
from typing import Any, Dict, Optional, Tuple


def _env(name: str, default: str | None = None) -> str | None:
    v = os.environ.get(name)
    if v is None or v == "":
        return default
    return v


def _dp_number(
    dp: dict,
    keys: Tuple[str, ...],
    default: Optional[float],
    label: str,
) -> Optional[float]:
    """Read a positive finite float from the first present key.

    Absent uses the default; invalid raises ValueError('DP_CONFIG_INVALID: ...').
    """
    for key in keys:
        raw = dp.get(key)
        if raw is None or raw == "":
            continue
        try:
            value = float(raw)
        except (TypeError, ValueError) as exc:
            raise ValueError(
                f"DP_CONFIG_INVALID: differentialPrivacy.{key} is not a number ({raw!r})"
            ) from exc
        if not (value > 0) or value != value or value == float("inf"):
            raise ValueError(
                f"DP_CONFIG_INVALID: differentialPrivacy.{key} must be a finite number > 0 ({label})"
            )
        return value
    return default


def _resolve_dp_config(training_params: dict) -> Dict[str, Any]:
    """Read differential-privacy settings from contract trainingParams.

    Fails closed on a malformed value when DP is on. DP_BUDGET_CAP (set by the
    runner from the saved contract) fills budgetCap when params omit it.
    """
    dp = training_params.get("differentialPrivacy")
    if not isinstance(dp, dict):
        dp = {}
    enabled = bool(dp.get("enabled"))
    if not enabled:
        pt = str(training_params.get("privacyTechnique") or "").lower()
        if "differential" in pt or pt in ("dp", "differential-privacy"):
            enabled = True
    if not enabled:
        return {
            "enabled": False,
            "epsilon": 1.0,
            "delta": 1e-5,
            "max_grad_norm": 1.0,
            "mechanism": "dp-sgd",
            "target_epsilon": 1.0,
            "budget_cap": None,
        }
    epsilon = _dp_number(dp, ("epsilon",), 1.0, "epsilon")
    delta = _dp_number(dp, ("delta",), 1e-5, "delta")
    max_grad_norm = _dp_number(dp, ("maxGradNorm", "clipNorm"), 1.0, "maxGradNorm")
    cap_env = _env("DP_BUDGET_CAP")
    budget_cap = _dp_number(dp, ("budgetCap",), None, "budgetCap")
    if budget_cap is None and cap_env is not None:
        budget_cap = _dp_number({"budgetCap": cap_env}, ("budgetCap",), None, "DP_BUDGET_CAP")
    if delta >= 1.0:
        raise ValueError("DP_CONFIG_INVALID: differentialPrivacy.delta must be below 1")
    return {
        "enabled": True,
        "epsilon": epsilon,
        "delta": delta,
        "max_grad_norm": max_grad_norm,
        "mechanism": str(dp.get("mechanism") or "dp-sgd").lower(),
        "target_epsilon": epsilon,
        "budget_cap": budget_cap,
    }


resolve_dp_config = _resolve_dp_config
