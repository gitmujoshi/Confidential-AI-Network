"""Shared helpers for task resolution, staged dataset discovery, device selection,
and checkpoint persistence used by train.py."""

from __future__ import annotations

import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Optional, Tuple


def _env(name: str, default: str | None = None) -> str | None:
    v = os.environ.get(name)
    if v is None or v == "":
        return default
    return v


def _now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _save_safetensors_if_available(state_dict: Dict[str, Any], out_dir: Path) -> Optional[Path]:
    """Emit a pickle-free model.safetensors checkpoint when safetensors is installed.

    When CAN_REQUIRE_SAFETENSORS=1 is set (enterprise Linux hardened mode), fail
    closed instead of shipping only a pickle-backed torch.save checkpoint.
    """
    require_st = str(os.environ.get("CAN_REQUIRE_SAFETENSORS", "")).strip().lower() in (
        "1",
        "true",
        "yes",
    )
    try:
        from safetensors.torch import save_file  # type: ignore

        tensors = {
            k: v.detach().cpu().contiguous() for k, v in state_dict.items() if hasattr(v, "detach")
        }
        st_path = out_dir / "model.safetensors"
        save_file(tensors, str(st_path))
        return st_path
    except Exception as exc:
        if require_st:
            raise RuntimeError(
                f"SAFETENSORS_REQUIRED: failed to emit model.safetensors ({exc})"
            ) from exc
        return None


def _seed() -> int:
    """Seed for data splits and model initialization. TRAINER_SEED overrides the default."""
    raw = _env("TRAINER_SEED", "42")
    try:
        return int(str(raw))
    except ValueError as exc:
        raise ValueError("TRAINER_SEED must be an integer, got " + repr(raw)) from exc


def _first_catalog_model(contract_inputs: Optional[dict]) -> Optional[dict]:
    if not contract_inputs:
        return None
    models = contract_inputs.get("models") or []
    if not models:
        return None
    first = models[0]
    return first if isinstance(first, dict) else None


def _resolve_architecture(training_params: dict, catalog_model: Optional[dict]) -> str:
    arch = training_params.get("architecture")
    if arch:
        return str(arch)
    if catalog_model and catalog_model.get("architecture"):
        return str(catalog_model["architecture"])
    return ""


def _resolve_hf_dataset_spec(contract_inputs: Optional[dict]) -> Dict[str, Any]:
    """Resolve HF dataset from contract.json dataset rows (dev catalog reference)."""
    default = {
        "repo_id": "ag_news",
        "split_train": "train",
        "split_test": "test",
        "subset": None,
        "revision": None,
        "source": "demo_ag_news",
    }
    if not contract_inputs:
        return default

    datasets = contract_inputs.get("datasets") or []
    for row in datasets:
        if not isinstance(row, dict):
            continue
        hf = row.get("huggingface")
        if isinstance(hf, dict) and hf.get("repoId"):
            return {
                "repo_id": str(hf["repoId"]),
                "split_train": hf.get("splitTrain") or hf.get("split_train") or "train",
                "split_test": hf.get("splitTest") or hf.get("split_test") or "test",
                "subset": hf.get("subset"),
                "revision": hf.get("revision"),
                "source": "catalog_hf_reference",
            }
        meta = row.get("metadata") or {}
        if isinstance(meta, dict):
            ds_id = meta.get("hfDatasetId") or meta.get("huggingfaceDataset")
            if ds_id:
                return {
                    "repo_id": str(ds_id),
                    "split_train": meta.get("splitTrain") or "train",
                    "split_test": meta.get("splitTest") or "test",
                    "subset": meta.get("subset"),
                    "revision": meta.get("revision"),
                    "source": "catalog_metadata",
                }
    return default


def _resolve_hf_model_name(training_params: dict, catalog_model: Optional[dict]) -> str:
    arch = _resolve_architecture(training_params, catalog_model).strip()
    if "/" in arch:
        return arch
    if catalog_model:
        meta = catalog_model.get("metadata") or {}
        if isinstance(meta, dict) and meta.get("huggingfaceModel"):
            return str(meta["huggingfaceModel"])
        hf = catalog_model.get("huggingface")
        if isinstance(hf, dict) and hf.get("repoId"):
            return str(hf["repoId"])
    return "sshleifer/tiny-distilbert-base-cased"


def _is_logistic_arch(architecture: str) -> bool:
    a = (architecture or "").lower()
    return "logistic" in a or a in ("logreg", "logistic-regression")


def _resolve_torch_device(*, dp_enabled: bool = False):
    """Pick PyTorch device for host-native runs (MPS on Apple Silicon).

    TRAINER_DEVICE: auto | mps | cpu | cuda
    TRAINER_DP_ON_MPS: when true, attempt DP-SGD on MPS (experimental; Opacus is CUDA-first).
    Default auto: MPS for standard training; CPU for DP-SGD (reliable Opacus path).
    """
    import torch

    pref = (_env("TRAINER_DEVICE") or "auto").strip().lower()

    def mps_available() -> bool:
        mps = getattr(torch.backends, "mps", None)
        return bool(mps and mps.is_available() and mps.is_built())

    if pref == "cpu":
        return torch.device("cpu")
    if pref == "cuda":
        if torch.cuda.is_available():
            return torch.device("cuda")
        print("[trainer] TRAINER_DEVICE=cuda requested but CUDA unavailable; using cpu", flush=True)
        return torch.device("cpu")
    if pref == "mps":
        if mps_available():
            return torch.device("mps")
        print("[trainer] TRAINER_DEVICE=mps requested but MPS unavailable; using cpu", flush=True)
        return torch.device("cpu")

    dp_on_mps = str(_env("TRAINER_DP_ON_MPS") or "").lower() in ("1", "true", "yes")
    if dp_enabled and not dp_on_mps:
        if mps_available():
            print(
                "[trainer] DP-SGD: using cpu for Opacus (set TRAINER_DP_ON_MPS=true to try MPS)",
                flush=True,
            )
        return torch.device("cpu")
    if mps_available():
        return torch.device("mps")
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


def _load_hf_dataset(repo_id: str, subset: Optional[str], load_kwargs: Dict[str, Any]):
    """Load Hub dataset with legacy id fallback (newer huggingface_hub clients)."""
    from datasets import load_dataset

    legacy_map = {"ag_news": "SetFit/ag_news"}
    candidates = [repo_id]
    mapped = legacy_map.get(repo_id)
    if mapped and mapped not in candidates:
        candidates.append(mapped)
    last_err = None
    for name in candidates:
        try:
            if subset:
                return load_dataset(name, subset, **load_kwargs)
            return load_dataset(name, **load_kwargs)
        except Exception as exc:
            last_err = exc
    raise last_err  # type: ignore[misc]


def _infer_task(training_params: dict) -> str:
    """Decide which trainer to run (tabular | vision | text)."""
    task = training_params.get("taskType") or training_params.get("task") or None
    if isinstance(task, str) and task.strip():
        t = task.strip().lower()
        if t in ("tabular", "table", "structured"):
            return "tabular"
        if t in ("vision", "image", "images"):
            return "vision"
        if t in ("text", "nlp"):
            return "text"

    fw = str(training_params.get("framework") or "").lower()
    arch = str(training_params.get("architecture") or "").lower()
    if "bert" in arch or "gpt" in arch or "transformer" in arch or "distilbert" in arch:
        return "text"
    if "resnet" in arch or "cnn" in arch or "conv" in arch or arch in ("tinycnn", "tiny-cnn"):
        return "vision"
    if "xgboost" in fw or "lightgbm" in fw or "sklearn" in fw:
        return "tabular"

    return "tabular"


def _fast_dev(training_params: dict) -> bool:
    v = training_params.get("fastDevRun")
    if v is None:
        return True
    return bool(v)


def _image_extensions() -> set:
    return {".jpg", ".jpeg", ".png", ".bmp", ".gif", ".webp"}


def _has_imagefolder_layout(root: Path) -> bool:
    if not root.is_dir():
        return False
    exts = _image_extensions()
    for child in root.iterdir():
        if not child.is_dir():
            continue
        for f in child.iterdir():
            if f.is_file() and f.suffix.lower() in exts:
                return True
    return False


def _resolve_imagefolder_dirs(data_dir: Path) -> Tuple[Path, Optional[Path]]:
    train_dir = data_dir / "train"
    val_dir = data_dir / "val"
    if train_dir.is_dir() and _has_imagefolder_layout(train_dir):
        if val_dir.is_dir() and _has_imagefolder_layout(val_dir):
            return train_dir, val_dir
        return train_dir, None
    if _has_imagefolder_layout(data_dir):
        return data_dir, None
    raise FileNotFoundError(
        f"No ImageFolder layout under {data_dir} (expected class subdirs with images, or train/val/)"
    )


def _find_staged_dataset(contract_inputs: Optional[dict], formats: Tuple[str, ...]) -> Optional[Path]:
    if not contract_inputs:
        return None
    wanted = {f.lower() for f in formats}
    for ds in contract_inputs.get("datasets") or []:
        cpath = ds.get("containerDataPath") or ds.get("container_data_path")
        if not cpath:
            continue
        p = Path(cpath)
        if not p.is_dir():
            continue
        staged = ds.get("stagedForTraining") or ds.get("staged_for_training")
        fmt = str(ds.get("dataFormat") or ds.get("contentFormat") or "").lower()
        if staged and fmt in wanted:
            return p
        if fmt in wanted and _has_imagefolder_layout(p):
            return p
        if "csv" in wanted and list(p.glob("*.csv")):
            return p
    return None


@dataclass
class TrainResult:
    accuracy: Optional[float] = None
    loss: Optional[float] = None
    epochsCompleted: Optional[int] = None
    artifactUri: Optional[str] = None
    extra: Optional[Dict[str, Any]] = None

    def to_metrics(self) -> Dict[str, Any]:
        out: Dict[str, Any] = {}
        if self.accuracy is not None:
            out["accuracy"] = float(self.accuracy)
        if self.loss is not None:
            out["loss"] = float(self.loss)
        if self.epochsCompleted is not None:
            out["epochsCompleted"] = int(self.epochsCompleted)
        if self.artifactUri is not None:
            out["artifactUri"] = self.artifactUri
        if self.extra:
            out.update(self.extra)
        return out
