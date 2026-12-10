"""Clean-room guest crypto.

The guest holds sk_ccr (X25519 + ML-KEM-768 for level3, or X25519 + ML-KEM-1024
for level5 / CNSA 2.0 parameter profile). It opens hybrid2., hybrid1., and hpke1.
seals from owner brokers and decrypts CANSEAL1 dataset and model envelopes inside
guest memory before immediately zeroing private key buffers.
"""

import base64
import hashlib
import hmac
import json
import os
import sys

from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives import serialization

KEM_ID = 0x0020
KDF_ID = 0x0001
AEAD_ID = 0x0001
NSECRET = 32
NK = 16
NN = 12

HYBRID_INFO = b"CAN-HYBRID-MLKEM768-X25519-v1"
HYBRID2_INFO = b"CAN-HYBRID-MLKEM1024-X25519-v2"
X_LEN = 32
KEM_PUB_LEN = 1184
KEM_CT_LEN = 1088
KEM1024_PUB_LEN = 1568
KEM1024_CT_LEN = 1568
HYBRID_IV_LEN = 12
HYBRID_TAG_LEN = 16


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64url_decode(text: str) -> bytes:
    pad = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode(text + pad)


def _i2osp(value: int, length: int) -> bytes:
    return value.to_bytes(length, "big")


def _extract(salt: bytes, ikm: bytes, digestmod=hashlib.sha256) -> bytes:
    used = salt if salt else bytes(digestmod().digest_size)
    return hmac.new(used, ikm, digestmod).digest()


def _expand(prk: bytes, info: bytes, length: int, digestmod=hashlib.sha256) -> bytes:
    hash_len = digestmod().digest_size
    previous = b""
    chunks = []
    rounds = (length + hash_len - 1) // hash_len
    for i in range(1, rounds + 1):
        previous = hmac.new(prk, previous + info + bytes([i]), digestmod).digest()
        chunks.append(previous)
    return b"".join(chunks)[:length]


def _hkdf(ikm: bytes, salt: bytes, info: bytes, length: int, digestmod=hashlib.sha256) -> bytes:
    prk = _extract(salt, ikm, digestmod)
    return _expand(prk, info, length, digestmod)


def _labeled_extract(suite_id: bytes, salt: bytes, label: bytes, ikm: bytes) -> bytes:
    return _extract(salt, b"HPKE-v1" + suite_id + label + ikm)


def _labeled_expand(suite_id: bytes, prk: bytes, label: bytes, info: bytes, length: int) -> bytes:
    return _expand(prk, _i2osp(length, 2) + b"HPKE-v1" + suite_id + label + info, length)


KEM_SUITE = b"KEM" + _i2osp(KEM_ID, 2)
HPKE_SUITE = b"HPKE" + _i2osp(KEM_ID, 2) + _i2osp(KDF_ID, 2) + _i2osp(AEAD_ID, 2)


def _zero(buf) -> None:
    if isinstance(buf, bytearray):
        for i in range(len(buf)):
            buf[i] = 0


def _load_mlkem_backend(alg: str = "ML-KEM-768"):
    """Prefer native C liboqs-python (oqs) on enterprise Linux; fall back to pure-Python FIPS 203."""
    try:
        import oqs  # type: ignore

        def _oqs_keygen():
            with oqs.KeyEncapsulation(alg) as kem:
                ek = kem.generate_keypair()
                dk = kem.export_secret_key()
                return bytes(ek), bytearray(dk)

        def _oqs_encaps(ek: bytes):
            with oqs.KeyEncapsulation(alg) as kem:
                ct, ss = kem.encap_secret(bytes(ek))
                return bytes(ct), bytes(ss)

        def _oqs_decaps(dk: bytes, ct: bytes):
            with oqs.KeyEncapsulation(alg, secret_key=bytes(dk)) as kem:
                return bytes(kem.decap_secret(bytes(ct)))

        return "liboqs", _oqs_keygen, _oqs_encaps, _oqs_decaps
    except Exception:
        import mlkem768_pure

        if alg == "ML-KEM-1024":
            def _py1024_keygen():
                ek, dk = mlkem768_pure.keygen_1024()
                return ek, bytearray(dk)

            return "mlkem1024-pure", _py1024_keygen, mlkem768_pure.encaps_1024, mlkem768_pure.decaps_1024

        def _py768_keygen():
            ek, dk = mlkem768_pure.keygen()
            return ek, bytearray(dk)

        return "mlkem768-pure", _py768_keygen, mlkem768_pure.encaps, mlkem768_pure.decaps


def mlkem_backend_name(alg: str = "ML-KEM-768") -> str:
    return _load_mlkem_backend(alg)[0]


def generate_keypair():
    private = X25519PrivateKey.generate()
    raw_private = private.private_bytes(
        serialization.Encoding.Raw,
        serialization.PrivateFormat.Raw,
        serialization.NoEncryption(),
    )
    raw_public = private.public_key().public_bytes(
        serialization.Encoding.Raw,
        serialization.PublicFormat.Raw,
    )
    return bytearray(raw_private), "hpke1." + _b64url(raw_public)


def generate_hybrid_keypair():
    """Generate in-guest ephemeral X25519 + ML-KEM-768 keypairs (hybrid1.pk., Level 3)."""
    sk_x, hpke_pub = generate_keypair()
    raw_x_pub = _b64url_decode(hpke_pub[len("hpke1."):])
    backend, kem_keygen, _, _ = _load_mlkem_backend("ML-KEM-768")
    ek_kem, dk_kem = kem_keygen()
    if len(ek_kem) != KEM_PUB_LEN:
        raise ValueError(f"ML-KEM-768 public key must be {KEM_PUB_LEN} bytes")
    hybrid_pub = "hybrid1.pk." + _b64url(raw_x_pub + ek_kem)
    return {
        "x25519Private": sk_x,
        "mlkemSecret": dk_kem,
        "hpkePublicKey": hpke_pub,
        "hybridPublicKey": hybrid_pub,
        "profile": "level3",
        "backend": backend,
    }


def generate_hybrid2_keypair():
    """Generate in-guest ephemeral X25519 + ML-KEM-1024 keypairs (hybrid2.pk., Level 5)."""
    sk_x, hpke_pub = generate_keypair()
    raw_x_pub = _b64url_decode(hpke_pub[len("hpke1."):])
    backend, kem_keygen, _, _ = _load_mlkem_backend("ML-KEM-1024")
    ek_kem, dk_kem = kem_keygen()
    if len(ek_kem) != KEM1024_PUB_LEN:
        raise ValueError(f"ML-KEM-1024 public key must be {KEM1024_PUB_LEN} bytes")
    hybrid_pub = "hybrid2.pk." + _b64url(raw_x_pub + ek_kem)
    return {
        "x25519Private": sk_x,
        "mlkemSecret": dk_kem,
        "hpkePublicKey": hpke_pub,
        "hybridPublicKey": hybrid_pub,
        "profile": "level5",
        "backend": backend,
    }


def _exchange(raw_private: bytes, raw_public: bytes) -> bytes:
    private = X25519PrivateKey.from_private_bytes(bytes(raw_private))
    public = X25519PublicKey.from_public_bytes(bytes(raw_public))
    return private.exchange(public)


def _public_from_private(raw_private: bytes) -> bytes:
    private = X25519PrivateKey.from_private_bytes(bytes(raw_private))
    return private.public_key().public_bytes(
        serialization.Encoding.Raw,
        serialization.PublicFormat.Raw,
    )


def _key_schedule(shared_secret: bytes, info: bytes):
    psk_id_hash = _labeled_extract(HPKE_SUITE, b"", b"psk_id_hash", b"")
    info_hash = _labeled_extract(HPKE_SUITE, b"", b"info_hash", info or b"")
    context = bytes([0]) + psk_id_hash + info_hash
    secret = _labeled_extract(HPKE_SUITE, shared_secret, b"secret", b"")
    return {
        "key": _labeled_expand(HPKE_SUITE, secret, b"key", context, NK),
        "base_nonce": _labeled_expand(HPKE_SUITE, secret, b"base_nonce", context, NN),
    }


def open_wrapped(raw_private: bytes, wrapped: str, info: bytes = b"", aad: bytes = b"") -> bytearray:
    if not str(wrapped).startswith("hpke1."):
        raise ValueError("Wrapped key is not HPKE.")
    packed = _b64url_decode(str(wrapped)[len("hpke1."):])
    enc = packed[:32]
    ciphertext = packed[32:]
    recipient_public = _public_from_private(raw_private)
    shared_dh = _exchange(raw_private, enc)
    eae = _labeled_extract(KEM_SUITE, b"", b"eae_prk", shared_dh)
    shared_secret = _labeled_expand(KEM_SUITE, eae, b"shared_secret", enc + recipient_public, NSECRET)
    schedule = _key_schedule(shared_secret, info)
    body = ciphertext[:-16]
    tag = ciphertext[-16:]
    aes = AESGCM(schedule["key"])
    plaintext = bytearray(aes.decrypt(schedule["base_nonce"], body + tag, aad or None))
    return plaintext


def _hybrid_seal_version(hybrid_public_key: str, plaintext: bytes, version: int) -> str:
    pk_prefix = "hybrid2.pk." if version == 2 else "hybrid1.pk."
    ct_prefix = "hybrid2." if version == 2 else "hybrid1."
    kem_pub_len = KEM1024_PUB_LEN if version == 2 else KEM_PUB_LEN
    alg = "ML-KEM-1024" if version == 2 else "ML-KEM-768"
    info = HYBRID2_INFO if version == 2 else HYBRID_INFO
    digestmod = hashlib.sha384 if version == 2 else hashlib.sha256

    text = str(hybrid_public_key or "")
    if not text.startswith(pk_prefix):
        raise ValueError(f"Clean-room public key is not a {pk_prefix} key.")
    raw = _b64url_decode(text[len(pk_prefix):])
    if len(raw) != X_LEN + kem_pub_len:
        raise ValueError("Hybrid public key has the wrong length.")
    x_pub = raw[:X_LEN]
    kem_pub = raw[X_LEN:]

    eph_sk, eph_hpke = generate_keypair()
    eph_pub = _b64url_decode(eph_hpke[len("hpke1."):])
    ss_x = _exchange(bytes(eph_sk), x_pub)
    _zero(eph_sk)

    _, _, kem_encaps, _ = _load_mlkem_backend(alg)
    kem_ct, ss_kem = kem_encaps(kem_pub)

    key = _hkdf(ss_x + ss_kem, eph_pub + kem_ct, info, 32, digestmod=digestmod)
    iv = os.urandom(HYBRID_IV_LEN)
    sealed = AESGCM(key).encrypt(iv, bytes(plaintext), info)
    return ct_prefix + _b64url(eph_pub + kem_ct + iv + sealed)


def _hybrid_open_version(x25519_private: bytes, mlkem_secret: bytes, wrapped: str, version: int) -> bytearray:
    ct_prefix = "hybrid2." if version == 2 else "hybrid1."
    pk_prefix = "hybrid2.pk." if version == 2 else "hybrid1.pk."
    kem_ct_len = KEM1024_CT_LEN if version == 2 else KEM_CT_LEN
    alg = "ML-KEM-1024" if version == 2 else "ML-KEM-768"
    info = HYBRID2_INFO if version == 2 else HYBRID_INFO
    digestmod = hashlib.sha384 if version == 2 else hashlib.sha256

    text = str(wrapped or "")
    if not text.startswith(ct_prefix) or text.startswith(pk_prefix):
        raise ValueError(f"Wrapped key is not a {ct_prefix[:-1]} seal.")
    packed = _b64url_decode(text[len(ct_prefix):])
    minimum = X_LEN + kem_ct_len + HYBRID_IV_LEN + HYBRID_TAG_LEN
    if len(packed) < minimum:
        raise ValueError("Hybrid seal is truncated.")
    eph_pub = packed[:X_LEN]
    kem_ct = packed[X_LEN : X_LEN + kem_ct_len]
    iv = packed[X_LEN + kem_ct_len : X_LEN + kem_ct_len + HYBRID_IV_LEN]
    sealed = packed[X_LEN + kem_ct_len + HYBRID_IV_LEN :]

    ss_x = _exchange(bytes(x25519_private), eph_pub)
    _, _, _, kem_decaps = _load_mlkem_backend(alg)
    ss_kem = kem_decaps(bytes(mlkem_secret), kem_ct)

    key = bytearray(_hkdf(ss_x + ss_kem, eph_pub + kem_ct, info, 32, digestmod=digestmod))
    try:
        return bytearray(AESGCM(bytes(key)).decrypt(iv, sealed, info))
    finally:
        _zero(key)


def hybrid_seal(hybrid_public_key: str, plaintext: bytes) -> str:
    return _hybrid_seal_version(hybrid_public_key, plaintext, version=1)


def hybrid_open(x25519_private: bytes, mlkem_secret: bytes, wrapped: str) -> bytearray:
    return _hybrid_open_version(x25519_private, mlkem_secret, wrapped, version=1)


def hybrid2_seal(hybrid_public_key: str, plaintext: bytes) -> str:
    return _hybrid_seal_version(hybrid_public_key, plaintext, version=2)


def hybrid2_open(x25519_private: bytes, mlkem_secret: bytes, wrapped: str) -> bytearray:
    return _hybrid_open_version(x25519_private, mlkem_secret, wrapped, version=2)


def open_any_wrapped(wrapped: str, x25519_private: bytes, mlkem_secret: bytes | None = None) -> bytearray:
    text = str(wrapped or "")
    if text.startswith("hybrid2.") and not text.startswith("hybrid2.pk."):
        if mlkem_secret is None:
            raise ValueError("ML-KEM-1024 secret key is required to open a hybrid2 seal.")
        return hybrid2_open(x25519_private, mlkem_secret, text)
    if text.startswith("hybrid1.") and not text.startswith("hybrid1.pk."):
        if mlkem_secret is None:
            raise ValueError("ML-KEM-768 secret key is required to open a hybrid1 seal.")
        return hybrid_open(x25519_private, mlkem_secret, text)
    if text.startswith("hpke1."):
        return open_wrapped(x25519_private, text)
    raise ValueError("Unsupported wrapped key format.")


def seal_canseal(key: bytes, plaintext: bytes, key_type: str, owner_id: str) -> bytes:
    nonce = os.urandom(12)
    header = {
        "v": 1,
        "alg": "AES-256-GCM",
        "nonce": _b64url(nonce),
        "keyType": key_type,
        "ownerId": owner_id,
    }
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, None)
    return b"CANSEAL1\n" + json.dumps(header).encode("utf-8") + b"\n" + ciphertext


def decrypt_canseal(key: bytes, blob: bytes) -> bytearray:
    if not blob.startswith(b"CANSEAL1\n"):
        raise ValueError("Dataset or model file is not a CANSEAL1 envelope.")
    rest = blob[len(b"CANSEAL1\n"):]
    line, _, ciphertext = rest.partition(b"\n")
    header = json.loads(line.decode("utf-8"))
    if header.get("alg") != "AES-256-GCM":
        raise ValueError("CANSEAL1 envelope is not AES-256-GCM.")
    nonce = _b64url_decode(header["nonce"])
    return bytearray(AESGCM(key).decrypt(nonce, ciphertext, None))


def _selftest() -> None:
    dek = os.urandom(32)

    kp1 = generate_hybrid_keypair()
    w1 = hybrid_seal(kp1["hybridPublicKey"], dek)
    u1 = hybrid_open(kp1["x25519Private"], kp1["mlkemSecret"], w1)
    if bytes(u1) != dek:
        raise SystemExit("hybrid1 round trip failed")
    _zero(u1)
    _zero(kp1["x25519Private"])
    _zero(kp1["mlkemSecret"])

    kp2 = generate_hybrid2_keypair()
    w2 = hybrid2_seal(kp2["hybridPublicKey"], dek)
    u2 = hybrid2_open(kp2["x25519Private"], kp2["mlkemSecret"], w2)
    if bytes(u2) != dek:
        raise SystemExit("hybrid2 round trip failed")
    _zero(u2)
    _zero(kp2["x25519Private"])
    _zero(kp2["mlkemSecret"])

    blob = seal_canseal(dek, b"training-bytes", "DEK", "did:can:tdp")
    opened = decrypt_canseal(dek, blob)
    if bytes(opened) != b"training-bytes":
        raise SystemExit("CANSEAL1 round trip failed")
    _zero(opened)
    print(f"ok ({mlkem_backend_name('ML-KEM-768')}, {mlkem_backend_name('ML-KEM-1024')})")


def _open_stdin() -> None:
    payload = json.loads(sys.stdin.read())
    raw_private = _b64url_decode(payload["privateKey"])
    mlkem_secret = _b64url_decode(payload["mlkemSecretKey"]) if payload.get("mlkemSecretKey") else None
    plaintext = open_any_wrapped(payload["wrappedKey"], raw_private, mlkem_secret)
    sys.stdout.write(_b64url(bytes(plaintext)))
    _zero(plaintext)


def _keygen_stdout(level5: bool = False) -> None:
    kp = generate_hybrid2_keypair() if level5 else generate_hybrid_keypair()
    sys.stdout.write(
        json.dumps(
            {
                "hybridPublicKey": kp["hybridPublicKey"],
                "hpkePublicKey": kp["hpkePublicKey"],
                "privateKey": _b64url(bytes(kp["x25519Private"])),
                "mlkemSecretKey": _b64url(bytes(kp["mlkemSecret"])),
                "profile": kp["profile"],
                "backend": kp["backend"],
            }
        )
    )
    _zero(kp["x25519Private"])
    _zero(kp["mlkemSecret"])


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "selftest":
        _selftest()
    elif command == "open-stdin":
        _open_stdin()
    elif command == "keygen-hybrid":
        _keygen_stdout(level5=False)
    elif command == "keygen-hybrid2":
        _keygen_stdout(level5=True)
    else:
        raise SystemExit("usage: guest_key.py selftest|open-stdin|keygen-hybrid|keygen-hybrid2")
