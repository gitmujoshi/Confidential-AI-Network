# Post-quantum readiness

This page is the cryptographic inventory for the running CAN API. The explanation for a general reader and for an engineer is the note [Encryption, and why post-quantum cryptography changes the lock on the session](https://blog.dpi-apps.space/security/2026/12/09/encryption-and-post-quantum/). It follows the 3 December 2026 statements from [RSA](https://www.rsa.com/news/statements/rsa-statement-on-the-transition-to-post-quantum-cryptography/) and [NIST](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security), and the transition dates in [NIST IR 8547](https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf) (October 2026).

RSA and NIST both say to deploy ML-KEM (FIPS 203) and ML-DSA (FIPS 204) now, and to keep classical algorithms working while that move happens. NIST deprecates quantum-vulnerable public-key algorithms after 2030 and disallows them under NIST guidance after 2035. A larger RSA or elliptic-curve key does not replace that move. The December 2026 lattice-research reports do not withdraw ML-KEM or ML-DSA.

## What the clean room does

| Use | Algorithm now | Quantum-vulnerable public key |
| --- | --- | --- |
| Seal a DEK or MEK to the clean-room session | Hybrid: X25519 and ML-KEM-768, then AES-256-GCM. The wrap is `hybrid1.` | Opening needs both private keys. `CAN_PQC_MODE=classical` uses X25519 HPKE only |
| Release receipt | Ed25519, plus ML-DSA-65 when the broker is this SDK | The Ed25519 signature still verifies on its own |
| Older direct `key-released` wrap | RSA-OAEP SHA-256 to `tlsPublicKey` | Yes. Kept so an existing caller still releases |
| Portal sign-in | Keycloak RS256 | Yes. The identity provider owns that token |
| Contract signature | Database key, or Azure Key Vault when selected | Yes. Party signing is a separate key from the DEK and MEK |
| SEV-SNP quote | ECDSA-P384, VCEK chained to the pinned AMD ARK | Yes. The quote is hardware evidence. It is not re-signed as ML-DSA |
| Local training guest | X25519 inside the container | Yes. The guest image does not decapsulate ML-KEM |
| Hashes and symmetric encryption on the hybrid seal | SHA-256 and AES-256-GCM | The public-key migration does not retire these |

The session public key is `hybrid1.pk.` and is built in `backend/services/pqc.js`. The private halves stay in the API process, with the existing X25519 key, until the session ends. The attestation report records `mlKemAlgorithm` and `mlKemPublicKey`. A simulated report stays simulated.

`CAN_PQC_MODE=classical` is the escape hatch. Unset, or `hybrid`, is the default.

## What this page does not claim

This service is not a national-security CNSA 2.0 deployment. That profile names ML-KEM-1024 and ML-DSA-87. The parameters here are ML-KEM-768 and ML-DSA-65, the NIST general-purpose sets. The hybrid encoding is this repository's combiner. It is not the IETF X-Wing draft. A verified SEV-SNP quote is still an elliptic-curve signature over the AMD report. The local Docker guest is still a process on the API host.
