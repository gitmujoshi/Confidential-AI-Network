# Post-quantum readiness

This page is the cryptographic inventory for the running CAN API, clean-room guest, and contract signing layer. The explanation for a general reader and for an engineer is the note [Encryption, and why post-quantum cryptography changes the lock on the session](https://blog.dpi-apps.space/security/2026/12/09/encryption-and-post-quantum/). It follows the 3 December 2026 statements from [RSA](https://www.rsa.com/news/statements/rsa-statement-on-the-transition-to-post-quantum-cryptography/) and [NIST](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security), and the transition dates in [NIST IR 8547](https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf) (October 2026).

RSA and NIST both say to deploy ML-KEM (FIPS 203) and ML-DSA (FIPS 204) now, and to keep classical algorithms working while that move happens. NIST deprecates quantum-vulnerable public-key algorithms after 2030 and disallows them under NIST guidance after 2035. A larger RSA or elliptic-curve key does not replace that move. The December 2026 lattice-research reports do not withdraw ML-KEM or ML-DSA.

## What the clean room and signing layer do

| Use | Algorithm now | Quantum-vulnerable public key |
| --- | --- | --- |
| Seal a DEK or MEK to the clean-room session (default Level 3) | Hybrid: X25519 + ML-KEM-768 + HKDF-SHA256 + AES-256-GCM (`hybrid1.`) | Opening needs both private keys. `CAN_PQC_MODE=classical` uses X25519 HPKE only, and is refused in `CAN_KEY_RELEASE_PROFILE=production` by `assertProductionPqcPolicy()` unless `CAN_ALLOW_CLASSICAL_IN_PRODUCTION=true` |
| Seal a DEK or MEK (optional Level 5 profile) | Hybrid: X25519 + ML-KEM-1024 + HKDF-SHA384 + AES-256-GCM (`hybrid2.`, `CAN_PQC_PROFILE=level5` / `cnsa2`) | Opening needs both private keys; cross-language Node (`@noble/post-quantum`) ↔ Python (`guest_key.py`) parity verified |
| In-guest clean-room decrypt (`guest_key.py` / `guest_entry.py`) | In-guest X25519 + ML-KEM-768 (`hybrid1.`) or ML-KEM-1024 (`hybrid2.`) via `liboqs-python` (`oqs`) when installed or pure-Python FIPS 203 fallback (`mlkem768_pure.py`); private keys zeroed after unwrap | Opening needs both private keys inside the guest process; `CAN_PQC_MODE=classical` remains X25519-only |
| Release receipt | Ed25519, plus FIPS 204 ML-DSA-65 (Level 3) or ML-DSA-87 (Level 5) when the broker is this SDK | The Ed25519 signature still verifies on its own; verifiers can enforce both halves |
| Contract signature (`SIGNING_KEY_BACKEND`) | Classical ECDSA-P256 / RSA via `database`, `azure-keyvault`, `azure-mhsm`, `vault-transit` (OpenBao / HashiCorp Vault Transit), or `pkcs11` HSM — plus optional dual classical + FIPS 204 ML-DSA-65/87 (`dual1.`, `CAN_DUAL_PQC_SIGNING=true`) | Classical-only unless `CAN_DUAL_PQC_SIGNING=true` or algorithm includes `+ML-DSA-65`/`+ML-DSA-87`. Dual-PQC keys require **both** halves to verify and reject single-algorithm downgrades |
| Older direct `key-released` wrap | RSA-OAEP SHA-256 to `tlsPublicKey` | Yes. Kept so an existing caller still releases |
| Portal sign-in | Keycloak RS256 | Yes. The identity provider owns that token (upstream Keycloak PQC OIDC tracking) |
| Hardware attestation quotes | AMD SEV-SNP (ECDSA-P384 VCEK chained to `SEV_SNP_ARK_PEM`, debug bit refused) and Intel TDX v4 (ECDSA-P256 PCK chained to `TDX_ROOT_CA_PEM`, debug bit refused), bound to `SHA-512(canonicalJson(nonces) \|\| "\|" \|\| pkCcr)` | Yes. Quotes are hardware evidence produced by CPU silicon; they are not re-signed as ML-DSA |
| Hashes and symmetric encryption on the hybrid seal | SHA-256 / SHA-384 / SHA-512 and AES-256-GCM | The public-key migration does not retire these |

The session public key is `hybrid1.pk.` (Level 3 default) or `hybrid2.pk.` (Level 5 when `CAN_PQC_PROFILE=level5`) and is built in `backend/services/pqc.js` (API side) and `backend/local-training/guest_key.py` (in-guest decrypt path). When `CAN_GUEST_DECRYPT=true`, the guest generates and holds both the X25519 and ML-KEM private keys in guest memory and zeroes them after unwrapping. The attestation report records `mlKemAlgorithm` and `mlKemPublicKey`. A simulated report stays simulated until a verified SEV-SNP or Intel TDX v4 quote is accepted.

`CAN_PQC_MODE=classical` is an explicit development escape hatch. Unset, or `hybrid`, is the default; in `CAN_KEY_RELEASE_PROFILE=production`, `CAN_PQC_MODE=classical` fails closed with `PQC_CLASSICAL_FORBIDDEN_IN_PRODUCTION` unless `CAN_ALLOW_CLASSICAL_IN_PRODUCTION=true` is explicitly set.

## What this page does not claim

Setting `CAN_PQC_PROFILE=level5` selects NIST Category 5 (`ML-KEM-1024`, `ML-DSA-87`, `HKDF-SHA384`) parameter strength, **not** CNSA 2.0 compliance certification or FIPS 140-3 HSM validation. The hybrid encodings (`hybrid1.` and `hybrid2.`) are this repository's combiners, not the IETF X-Wing draft. Verified SEV-SNP and Intel TDX quotes remain elliptic-curve hardware signatures from AMD/Intel silicon. Keycloak OIDC tokens (`RS256`) and SPIRE workload SVIDs remain classical pending upstream ML-DSA releases. A local Docker guest without confidential hardware is still a container process on the API host.
