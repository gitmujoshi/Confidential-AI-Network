"""Run provenance, evaluation statistics, and differential-privacy budget checks.

Standard library only, so the unit tests run without torch, opacus, or sklearn.

The trainer writes two files next to model.bin:

* metrics.json      what the API reads (accuracy, loss, privacyMetrics, evaluation)
* run_manifest.json what an auditor reads (environment, seeds, data identity,
                    evaluation with interval, privacy parameters, artifact hash)

metrics.json carries the manifest's SHA-256, so the API can bind a result to the
exact manifest bytes.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import platform
import sys
from importlib import metadata
from pathlib import Path
from typing import Any, Dict, Iterable, Optional, Tuple

SCHEMA_VERSION = "can.run-manifest/v1"

# Opacus get_noise_multiplier() solves to within epsilon_tolerance=0.01 of the target.
# A relative margin keeps the trainer from failing on accountant rounding while still
# refusing a run whose spent epsilon is materially above what the contract asked for.
EPSILON_RELATIVE_MARGIN = 0.05

_PACKAGES = (
    "torch",
    "torchvision",
    "transformers",
    "datasets",
    "opacus",
    "scikit-learn",
    "numpy",
    "cryptography",
    "safetensors",
)


class DpBudgetError(RuntimeError):
    """Raised when the spent privacy budget exceeds the contract target or cap."""

    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code = code


def wilson_interval(successes: int, n: int, z: float = 1.959963984540054) -> Tuple[float, float]:
    """Wilson score interval for a binomial proportion (default 95%).

    Chosen over the normal approximation because the evaluation sets here are small
    (hundreds of examples) and accuracy is often near 0 or 1.
    """
    if n <= 0:
        return (0.0, 1.0)
    if successes < 0 or successes > n:
        raise ValueError("successes must be within [0, n]")
    p = successes / n
    z2 = z * z
    denom = 1.0 + z2 / n
    centre = (p + z2 / (2.0 * n)) / denom
    half = (z / denom) * math.sqrt(p * (1.0 - p) / n + z2 / (4.0 * n * n))
    return (max(0.0, centre - half), min(1.0, centre + half))


def evaluation_summary(
    *, correct: int, n: int, split: str, split_seed: Optional[int], loss: Optional[float] = None
) -> Dict[str, Any]:
    """Accuracy with sample size and a 95% Wilson interval.

    `split` names the evaluation set honestly: this trainer has no separate validation
    set, so the reported number is on the held-out split used for the final metric and
    was not used to select hyperparameters.
    """
    lo, hi = wilson_interval(int(correct), int(n))
    out: Dict[str, Any] = {
        "metric": "accuracy",
        "value": (correct / n) if n else None,
        "correct": int(correct),
        "n": int(n),
        "ci95": {"method": "wilson", "lower": lo, "upper": hi},
        "split": split,
        "splitSeed": split_seed,
    }
    if loss is not None:
        out["loss"] = float(loss)
    return out


def sha256_file(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            block = f.read(chunk)
            if not block:
                break
            h.update(block)
    return h.hexdigest()


def sha256_tree(root: Path, max_files: int = 100_000) -> Dict[str, Any]:
    """Order-independent fingerprint of a directory.

    Hash of `relative/posix/path \\0 file-sha256 \\n` lines in sorted path order, so it
    does not depend on filesystem iteration order or on the mount point.
    """
    files = sorted(p for p in Path(root).rglob("*") if p.is_file())
    if len(files) > max_files:
        raise ValueError(f"tree has {len(files)} files, above the {max_files} fingerprint limit")
    h = hashlib.sha256()
    total = 0
    for p in files:
        rel = p.relative_to(root).as_posix()
        h.update(rel.encode("utf-8") + b"\0" + sha256_file(p).encode("ascii") + b"\n")
        total += p.stat().st_size
    return {"sha256": h.hexdigest(), "files": len(files), "bytes": total}


def environment_versions(packages: Iterable[str] = _PACKAGES) -> Dict[str, Optional[str]]:
    out: Dict[str, Optional[str]] = {}
    for name in packages:
        try:
            out[name] = metadata.version(name)
        except metadata.PackageNotFoundError:
            out[name] = None
    return out


def dp_budget_verdict(
    *, spent: float, target: float, cap: Optional[float]
) -> Dict[str, Any]:
    """Compare the accountant's spent epsilon with the contract target and cap."""
    within_target = spent <= target * (1.0 + EPSILON_RELATIVE_MARGIN)
    within_cap = True if cap is None else spent <= cap
    return {
        "epsilonSpent": float(spent),
        "epsilonTarget": float(target),
        "epsilonCap": None if cap is None else float(cap),
        "withinTarget": bool(within_target),
        "withinCap": bool(within_cap),
    }


def assert_dp_budget(*, spent: float, target: float, cap: Optional[float]) -> Dict[str, Any]:
    """Return the verdict, or raise DpBudgetError so the job fails before an artifact ships."""
    verdict = dp_budget_verdict(spent=spent, target=target, cap=cap)
    if not verdict["withinCap"]:
        raise DpBudgetError(
            "DP_SPENT_EXCEEDS_CAP",
            f"spent epsilon {spent:.4f} is above the contract budgetCap {cap}",
        )
    if not verdict["withinTarget"]:
        raise DpBudgetError(
            "DP_SPENT_EXCEEDS_TARGET",
            f"spent epsilon {spent:.4f} is above the requested epsilon {target} "
            f"(margin {EPSILON_RELATIVE_MARGIN:.0%})",
        )
    return verdict


def canonical_json(obj: Any) -> bytes:
    """Stable serialization used for the manifest hash: sorted keys, no spaces, UTF-8."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def build_run_manifest(
    *,
    job_id: str,
    contract_id: str,
    generated_at: str,
    elapsed_seconds: float,
    task: Dict[str, Any],
    seed: int,
    dp_noise_seed_policy: Optional[str],
    dataset: Dict[str, Any],
    evaluation: Optional[Dict[str, Any]],
    privacy: Optional[Dict[str, Any]],
    artifact_path: Optional[Path],
    env: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    env = os.environ if env is None else env
    artifact: Optional[Dict[str, Any]] = None
    if artifact_path is not None and Path(artifact_path).is_file():
        artifact = {
            "file": Path(artifact_path).name,
            "sha256": sha256_file(Path(artifact_path)),
            "bytes": Path(artifact_path).stat().st_size,
        }
        st_path = Path(artifact_path).parent / "model.safetensors"
        if st_path.is_file():
            artifact["safetensors"] = {
                "file": st_path.name,
                "sha256": sha256_file(st_path),
                "bytes": st_path.stat().st_size,
            }
            artifact["serializationFormat"] = "safetensors+torch"
        else:
            artifact["serializationFormat"] = "torch"
    return {
        "schema": SCHEMA_VERSION,
        "jobId": job_id,
        "contractId": contract_id,
        "generatedAt": generated_at,
        "elapsedSeconds": elapsed_seconds,
        "trainer": {
            "image": env.get("TRAINER_IMAGE") or None,
            "imageDigest": env.get("TRAINER_IMAGE_DIGEST") or None,
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "packages": environment_versions(),
        },
        "task": task,
        "reproducibility": {
            "seed": seed,
            "dpNoiseSeed": dp_noise_seed_policy,
            # Same seed and same image fix the split and the initial weights. Bitwise
            # equality of trained weights is not asserted: CPU thread scheduling,
            # floating hub revisions, and DP noise all vary between runs.
            "bitwiseReproducible": False,
        },
        "dataset": dataset,
        "evaluation": evaluation,
        "privacy": privacy,
        "artifact": artifact,
    }


def write_run_manifest(out_dir: Path, manifest: Dict[str, Any]) -> Dict[str, str]:
    """Write run_manifest.json and return {file, sha256} for metrics.json."""
    body = canonical_json(manifest)
    path = Path(out_dir) / "run_manifest.json"
    path.write_bytes(body)
    return {"file": path.name, "sha256": hashlib.sha256(body).hexdigest()}
