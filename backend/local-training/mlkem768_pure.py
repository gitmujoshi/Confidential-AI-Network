"""Pure-Python FIPS 203 ML-KEM-768 and ML-KEM-1024 fallback (stdlib hashlib only).

Used by guest_key.py when native liboqs-python (oqs) is not installed.
Parameters match NIST FIPS 203 Table 2:
  - ML-KEM-768  (Level 3): n=256, q=3329, k=3, eta1=2, eta2=2, du=10, dv=4
                           ek=1184 B, dk=2400 B, ct=1088 B, ss=32 B
  - ML-KEM-1024 (Level 5): n=256, q=3329, k=4, eta1=2, eta2=2, du=11, dv=5
                           ek=1568 B, dk=3168 B, ct=1568 B, ss=32 B
"""

import hashlib
import os

N = 256
Q = 3329
SS_LEN = 32

# Default ML-KEM-768 constants preserved for backward compatibility
K = 3
ETA1 = 2
ETA2 = 2
DU = 10
DV = 4
EK_LEN = 1184
DK_LEN = 2400
CT_LEN = 1088

EK1024_LEN = 1568
DK1024_LEN = 3168
CT1024_LEN = 1568

ZETA = 17


def _bitrev7(x: int) -> int:
    r = 0
    for _ in range(7):
        r = (r << 1) | (x & 1)
        x >>= 1
    return r


ZETAS = [pow(ZETA, _bitrev7(i), Q) for i in range(128)]
ZETAS_BASE = [pow(ZETA, 2 * _bitrev7(i) + 1, Q) for i in range(128)]
INV_128 = pow(128, Q - 2, Q)


def _H(data: bytes) -> bytes:
    return hashlib.sha3_256(data).digest()


def _G(data: bytes) -> tuple[bytes, bytes]:
    d = hashlib.sha3_512(data).digest()
    return d[:32], d[32:]


def _J(data: bytes) -> bytes:
    return hashlib.shake_256(data).digest(32)


def _PRF(eta: int, seed: bytes, b: int) -> bytes:
    return hashlib.shake_256(seed + bytes([b])).digest(64 * eta)


def _ntt(f: list[int]) -> list[int]:
    a = f[:]
    i = 1
    length = 128
    while length >= 2:
        for start in range(0, N, 2 * length):
            zeta = ZETAS[i]
            i += 1
            for j in range(start, start + length):
                t = (zeta * a[j + length]) % Q
                a[j + length] = (a[j] - t) % Q
                a[j] = (a[j] + t) % Q
        length //= 2
    return a


def _inv_ntt(f: list[int]) -> list[int]:
    a = f[:]
    i = 127
    length = 2
    while length <= 128:
        for start in range(0, N, 2 * length):
            zeta = ZETAS[i]
            i -= 1
            for j in range(start, start + length):
                t = a[j]
                a[j] = (t + a[j + length]) % Q
                a[j + length] = (zeta * (a[j + length] - t)) % Q
        length *= 2
    return [(x * INV_128) % Q for x in a]


def _multiply_ntts(f: list[int], g: list[int]) -> list[int]:
    h = [0] * N
    for i in range(128):
        a0, a1 = f[2 * i], f[2 * i + 1]
        b0, b1 = g[2 * i], g[2 * i + 1]
        gamma = ZETAS_BASE[i]
        h[2 * i] = (a0 * b0 + a1 * b1 * gamma) % Q
        h[2 * i + 1] = (a0 * b1 + a1 * b0) % Q
    return h


def _poly_add(a: list[int], b: list[int]) -> list[int]:
    return [(x + y) % Q for x, y in zip(a, b, strict=True)]


def _poly_sub(a: list[int], b: list[int]) -> list[int]:
    return [(x - y) % Q for x, y in zip(a, b, strict=True)]


def _sample_ntt(rho: bytes, j: int, i: int) -> list[int]:
    stream = hashlib.shake_128(rho + bytes([j, i])).digest(840)
    a = []
    pos = 0
    while len(a) < N:
        if pos + 3 > len(stream):
            stream = hashlib.shake_128(rho + bytes([j, i])).digest(len(stream) + 504)
        b0, b1, b2 = stream[pos], stream[pos + 1], stream[pos + 2]
        pos += 3
        d1 = b0 + 256 * (b1 & 0x0F)
        d2 = (b1 >> 4) + 16 * b2
        if d1 < Q:
            a.append(d1)
        if d2 < Q and len(a) < N:
            a.append(d2)
    return a


def _sample_poly_cbd(eta: int, buf: bytes) -> list[int]:
    bits = int.from_bytes(buf, "little")
    f = [0] * N
    mask = (1 << eta) - 1
    for i in range(N):
        x = (bits >> (2 * i * eta)) & mask
        y = (bits >> ((2 * i + 1) * eta)) & mask
        a = x.bit_count()
        b = y.bit_count()
        f[i] = (a - b) % Q
    return f


def _compress(d: int, x: int) -> int:
    return (((x << d) + (Q // 2)) // Q) & ((1 << d) - 1)


def _decompress(d: int, y: int) -> int:
    return ((y * Q) + (1 << (d - 1))) >> d


def _byte_encode(d: int, f: list[int]) -> bytes:
    val = 0
    shift = 0
    mask = (1 << d) - 1
    for x in f:
        val |= (x & mask) << shift
        shift += d
    return val.to_bytes((N * d) // 8, "little")


def _byte_decode(d: int, buf: bytes) -> list[int]:
    val = int.from_bytes(buf, "little")
    mask = (1 << d) - 1
    mod = Q if d == 12 else (1 << d)
    out = [0] * N
    for i in range(N):
        out[i] = ((val >> (i * d)) & mask) % mod
    return out


def _kpke_keygen(d_seed: bytes, k: int, eta1: int) -> tuple[bytes, bytes]:
    rho, sigma = _G(d_seed + bytes([k]))
    a_hat = [[_sample_ntt(rho, j, i) for j in range(k)] for i in range(k)]
    s = [_sample_poly_cbd(eta1, _PRF(eta1, sigma, i)) for i in range(k)]
    e = [_sample_poly_cbd(eta1, _PRF(eta1, sigma, k + i)) for i in range(k)]
    s_hat = [_ntt(p) for p in s]
    e_hat = [_ntt(p) for p in e]
    t_hat = []
    for i in range(k):
        acc = [0] * N
        for j in range(k):
            acc = _poly_add(acc, _multiply_ntts(a_hat[i][j], s_hat[j]))
        t_hat.append(_poly_add(acc, e_hat[i]))
    ek_pke = b"".join(_byte_encode(12, p) for p in t_hat) + rho
    dk_pke = b"".join(_byte_encode(12, p) for p in s_hat)
    return ek_pke, dk_pke


def _kpke_encrypt(ek_pke: bytes, m: bytes, r_seed: bytes, k: int, eta1: int, eta2: int, du: int, dv: int) -> bytes:
    t_hat = [_byte_decode(12, ek_pke[384 * i : 384 * (i + 1)]) for i in range(k)]
    rho = ek_pke[384 * k :]
    a_hat = [[_sample_ntt(rho, j, i) for j in range(k)] for i in range(k)]
    y = [_sample_poly_cbd(eta1, _PRF(eta1, r_seed, i)) for i in range(k)]
    e1 = [_sample_poly_cbd(eta2, _PRF(eta2, r_seed, k + i)) for i in range(k)]
    e2 = _sample_poly_cbd(eta2, _PRF(eta2, r_seed, 2 * k))
    y_hat = [_ntt(p) for p in y]
    u = []
    for i in range(k):
        acc = [0] * N
        for j in range(k):
            acc = _poly_add(acc, _multiply_ntts(a_hat[j][i], y_hat[j]))
        u.append(_poly_add(_inv_ntt(acc), e1[i]))
    mu = [_decompress(1, x) for x in _byte_decode(1, m)]
    acc_v = [0] * N
    for i in range(k):
        acc_v = _poly_add(acc_v, _multiply_ntts(t_hat[i], y_hat[i]))
    v = _poly_add(_poly_add(_inv_ntt(acc_v), e2), mu)
    c1 = b"".join(_byte_encode(du, [_compress(du, x) for x in p]) for p in u)
    c2 = _byte_encode(dv, [_compress(dv, x) for x in v])
    return c1 + c2


def _kpke_decrypt(dk_pke: bytes, c: bytes, k: int, du: int, dv: int) -> bytes:
    c1_len = 32 * du * k
    c1, c2 = c[:c1_len], c[c1_len:]
    u = [[_decompress(du, x) for x in _byte_decode(du, c1[32 * du * i : 32 * du * (i + 1)])] for i in range(k)]
    v = [_decompress(dv, x) for x in _byte_decode(dv, c2)]
    s_hat = [_byte_decode(12, dk_pke[384 * i : 384 * (i + 1)]) for i in range(k)]
    acc = [0] * N
    for i in range(k):
        acc = _poly_add(acc, _multiply_ntts(s_hat[i], _ntt(u[i])))
    w = _poly_sub(v, _inv_ntt(acc))
    return _byte_encode(1, [_compress(1, x) for x in w])


def _keygen_params(k: int, eta1: int, d: bytes | None = None, z: bytes | None = None) -> tuple[bytes, bytes]:
    d_bytes = os.urandom(32) if d is None else d
    z_bytes = os.urandom(32) if z is None else z
    ek_pke, dk_pke = _kpke_keygen(d_bytes, k, eta1)
    ek = ek_pke
    dk = dk_pke + ek + _H(ek) + z_bytes
    return ek, dk


def _encaps_params(ek: bytes, k: int, eta1: int, eta2: int, du: int, dv: int, ek_len: int, m: bytes | None = None) -> tuple[bytes, bytes]:
    if len(ek) != ek_len:
        raise ValueError(f"ML-KEM encapsulation key must be {ek_len} bytes")
    m_bytes = os.urandom(32) if m is None else m
    k_shared, r_seed = _G(m_bytes + _H(ek))
    c = _kpke_encrypt(ek, m_bytes, r_seed, k, eta1, eta2, du, dv)
    return c, k_shared


def _decaps_params(dk: bytes, c: bytes, k: int, eta1: int, eta2: int, du: int, dv: int, dk_len: int, ct_len: int) -> bytes:
    if len(dk) != dk_len:
        raise ValueError(f"ML-KEM decapsulation key must be {dk_len} bytes")
    if len(c) != ct_len:
        raise ValueError(f"ML-KEM ciphertext must be {ct_len} bytes")
    dk_pke = dk[: 384 * k]
    ek_pke = dk[384 * k : 768 * k + 32]
    h_ek = dk[768 * k + 32 : 768 * k + 64]
    z = dk[768 * k + 64 : 768 * k + 96]
    m_prime = _kpke_decrypt(dk_pke, c, k, du, dv)
    k_prime, r_prime = _G(m_prime + h_ek)
    k_bar = _J(z + c)
    c_prime = _kpke_encrypt(ek_pke, m_prime, r_prime, k, eta1, eta2, du, dv)
    same = 1 if len(c) == len(c_prime) else 0
    diff = 0
    for a, b in zip(c, c_prime, strict=False):
        diff |= a ^ b
    mask = 0xFF if (same and diff == 0) else 0x00
    return bytes((a & mask) | (b & (mask ^ 0xFF)) for a, b in zip(k_prime, k_bar, strict=True))


def keygen(d: bytes | None = None, z: bytes | None = None) -> tuple[bytes, bytes]:
    return _keygen_params(3, 2, d=d, z=z)


def encaps(ek: bytes, m: bytes | None = None) -> tuple[bytes, bytes]:
    return _encaps_params(ek, 3, 2, 2, 10, 4, EK_LEN, m=m)


def decaps(dk: bytes, c: bytes) -> bytes:
    return _decaps_params(dk, c, 3, 2, 2, 10, 4, DK_LEN, CT_LEN)


def keygen_1024(d: bytes | None = None, z: bytes | None = None) -> tuple[bytes, bytes]:
    return _keygen_params(4, 2, d=d, z=z)


def encaps_1024(ek: bytes, m: bytes | None = None) -> tuple[bytes, bytes]:
    return _encaps_params(ek, 4, 2, 2, 11, 5, EK1024_LEN, m=m)


def decaps_1024(dk: bytes, c: bytes) -> bytes:
    return _decaps_params(dk, c, 4, 2, 2, 11, 5, DK1024_LEN, CT1024_LEN)
