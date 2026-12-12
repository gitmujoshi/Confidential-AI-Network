"""Bridge to prefer the minimal-TCB zeroizing Rust `can-guest-agent` binary
when available in confidential Linux guests, with automatic fallback to Python `guest_key.py`."""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Optional


def find_rust_guest_agent() -> Optional[str]:
    """Locate the compiled Rust `can-guest-agent` binary if present."""
    override = os.environ.get("CAN_GUEST_AGENT_BIN", "").strip()
    if override and os.path.isfile(override) and os.access(override, os.X_OK):
        return override

    on_path = shutil.which("can-guest-agent")
    if on_path:
        return on_path

    repo_root = Path(__file__).resolve().parents[2]
    for candidate in (
        repo_root / "rust" / "can-guest-agent" / "target" / "release" / "can-guest-agent",
        repo_root / "rust" / "can-guest-agent" / "target" / "debug" / "can-guest-agent",
        Path("/usr/local/bin/can-guest-agent"),
    ):
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


def _b64url_decode(text: str) -> bytes:
    pad = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode(text + pad)


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def rust_keygen(profile: str = "level3", binary: Optional[str] = None) -> dict:
    bin_path = binary or find_rust_guest_agent()
    if not bin_path:
        raise FileNotFoundError("can-guest-agent binary not found")
    subcmd = "keygen-hybrid2" if profile in ("level5", "cnsa2", "cnsa-2.0", "cat5") else "keygen-hybrid"
    out = subprocess.check_output([bin_path, subcmd], text=True)
    parsed = json.loads(out)
    return {
        "hybridPublicKey": parsed["hybridPublicKey"],
        "hpkePublicKey": parsed["hpkePublicKey"],
        "x25519Private": bytearray(_b64url_decode(parsed["privateKey"])),
        "mlkemSecret": bytearray(_b64url_decode(parsed["mlkemSecretKey"])),
        "profile": parsed["profile"],
        "backend": parsed["backend"],
    }


def rust_open_wrapped(
    wrapped: str,
    x25519_private: bytes,
    mlkem_secret: bytes,
    binary: Optional[str] = None,
) -> bytearray:
    bin_path = binary or find_rust_guest_agent()
    if not bin_path:
        raise FileNotFoundError("can-guest-agent binary not found")
    payload = json.dumps(
        {
            "privateKey": _b64url_encode(bytes(x25519_private)),
            "mlkemSecretKey": _b64url_encode(bytes(mlkem_secret)),
            "wrappedKey": wrapped,
        }
    )
    out = subprocess.check_output([bin_path, "open-stdin"], input=payload, text=True).strip()
    return bytearray(_b64url_decode(out))
