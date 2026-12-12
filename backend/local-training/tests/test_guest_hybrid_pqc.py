import hashlib
import os
import sys
from pathlib import Path

import pytest

LOCAL_TRAINING = Path(__file__).resolve().parents[1]
REPO_ROOT = LOCAL_TRAINING.parent.parent
if str(LOCAL_TRAINING) not in sys.path:
    sys.path.insert(0, str(LOCAL_TRAINING))
if str(REPO_ROOT / "training") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "training"))

import guest_key  # noqa: E402
import ml_metadata  # noqa: E402
import mlkem768_pure  # noqa: E402
import azure_guest_quote  # noqa: E402


def test_mlkem768_roundtrip_and_implicit_rejection():
    ek, dk = mlkem768_pure.keygen()
    assert len(ek) == 1184
    assert len(dk) == 2400

    ct, ss_enc = mlkem768_pure.encaps(ek)
    assert len(ct) == 1088
    assert len(ss_enc) == 32

    ss_dec = mlkem768_pure.decaps(dk, ct)
    assert ss_dec == ss_enc

    # Tampering a single bit in ciphertext triggers implicit rejection (different shared secret)
    tampered = bytearray(ct)
    tampered[0] ^= 0x01
    ss_bad = mlkem768_pure.decaps(dk, bytes(tampered))
    assert ss_bad != ss_enc


def test_guest_hybrid_seal_open_and_zeroization():
    kp = guest_key.generate_hybrid_keypair()
    assert kp["hybridPublicKey"].startswith("hybrid1.pk.")
    assert kp["hpkePublicKey"].startswith("hpke1.")

    dek = os.urandom(32)
    wrapped = guest_key.hybrid_seal(kp["hybridPublicKey"], dek)
    assert wrapped.startswith("hybrid1.")

    opened = guest_key.open_any_wrapped(wrapped, kp["x25519Private"], kp["mlkemSecret"])
    assert bytes(opened) == dek

    # Wrong ML-KEM key fails AES-256-GCM authentication
    from cryptography.exceptions import InvalidTag

    other = guest_key.generate_hybrid_keypair()
    with pytest.raises((InvalidTag, ValueError)):
        guest_key.hybrid_open(kp["x25519Private"], other["mlkemSecret"], wrapped)

    guest_key._zero(kp["x25519Private"])
    guest_key._zero(kp["mlkemSecret"])
    assert all(b == 0 for b in kp["x25519Private"])
    assert all(b == 0 for b in kp["mlkemSecret"])


def test_mlkem1024_roundtrip_and_implicit_rejection():
    ek, dk = mlkem768_pure.keygen_1024()
    assert len(ek) == mlkem768_pure.EK1024_LEN == 1568
    assert len(dk) == mlkem768_pure.DK1024_LEN == 3168

    ct, ss_enc = mlkem768_pure.encaps_1024(ek)
    assert len(ct) == mlkem768_pure.CT1024_LEN == 1568
    assert len(ss_enc) == 32

    ss_dec = mlkem768_pure.decaps_1024(dk, ct)
    assert ss_dec == ss_enc

    tampered = bytearray(ct)
    tampered[0] ^= 0x01
    ss_bad = mlkem768_pure.decaps_1024(dk, bytes(tampered))
    assert ss_bad != ss_enc


def test_guest_hybrid2_seal_open_and_dispatch():
    kp = guest_key.generate_hybrid2_keypair()
    assert kp["hybridPublicKey"].startswith("hybrid2.pk.")
    assert kp["profile"] == "level5"

    dek = os.urandom(32)
    wrapped = guest_key.hybrid2_seal(kp["hybridPublicKey"], dek)
    assert wrapped.startswith("hybrid2.")

    opened = guest_key.open_any_wrapped(wrapped, kp["x25519Private"], kp["mlkemSecret"])
    assert bytes(opened) == dek

    with pytest.raises(ValueError):
        guest_key.open_any_wrapped(wrapped, kp["x25519Private"], None)


def test_report_data_binding_is_order_independent():
    pk = "hybrid1.pk.test-public-key"
    d1 = azure_guest_quote.compute_report_data_binding({"b": "n2", "a": "n1"}, pk)
    d2 = azure_guest_quote.compute_report_data_binding({"a": "n1", "b": "n2"}, pk)
    assert len(d1) == 64
    assert d1 == d2
    expected = hashlib.sha512(b'{"a":"n1","b":"n2"}|hybrid1.pk.test-public-key').digest()
    assert d1 == expected


def test_run_manifest_records_safetensors_when_present(tmp_path: Path):
    model_bin = tmp_path / "model.bin"
    model_bin.write_bytes(b"torch-bytes")
    model_st = tmp_path / "model.safetensors"
    model_st.write_bytes(b"safetensors-bytes")

    manifest = ml_metadata.build_run_manifest(
        job_id="job-st-1",
        contract_id="c-st-1",
        generated_at="2026-12-10T00:00:00Z",
        elapsed_seconds=1.2,
        task={"type": "text"},
        seed=42,
        dp_noise_seed_policy=None,
        dataset={"source": "test"},
        evaluation=None,
        privacy=None,
        artifact_path=model_bin,
    )
    assert manifest["artifact"]["serializationFormat"] == "safetensors+torch"
    assert manifest["artifact"]["safetensors"]["file"] == "model.safetensors"
    assert manifest["artifact"]["safetensors"]["bytes"] == len(b"safetensors-bytes")


def test_rust_guest_agent_bridge_when_compiled():
    import rust_guest_agent

    rust_bin = rust_guest_agent.find_rust_guest_agent()
    if not rust_bin:
        pytest.skip("can-guest-agent binary not built in this environment")

    dek = os.urandom(32)
    kp = rust_guest_agent.rust_keygen(profile="level5", binary=rust_bin)
    assert kp["hybridPublicKey"].startswith("hybrid2.pk.")
    assert kp["backend"] == "rust-mlkem1024-zeroize"

    wrapped = guest_key.hybrid2_seal(kp["hybridPublicKey"], dek)
    opened = rust_guest_agent.rust_open_wrapped(
        wrapped, kp["x25519Private"], kp["mlkemSecret"], binary=rust_bin
    )
    assert bytes(opened) == dek

