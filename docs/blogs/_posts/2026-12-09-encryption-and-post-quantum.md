---
layout: post
title: "Encryption, and why post-quantum cryptography changes the lock on the session"
date: 2026-12-09
categories: [security]
tags: [pqc, ml-kem, ml-dsa, encryption, hybrid, nist, rsa]
permalink: /security/2026/12/09/encryption-and-post-quantum/
excerpt: "A two-part paper. Part I explains encryption and the post-quantum transition for a general reader. Part II gives the algorithms, the dates, the hybrid construction, and what Confidential AI Network runs today."
canonical: docs/security/PQC_READINESS.md
---

*9 December 2026. Part I is for a reader who wants the idea without the parameter sizes. Part II is for a security engineer who has to decide what to change, and when. The inventory of what this repository actually runs is [PQC readiness](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/security/PQC_READINESS.md).*

A cryptographically relevant quantum computer does not exist today. The December 2026 statements from [RSA](https://www.rsa.com/news/statements/rsa-statement-on-the-transition-to-post-quantum-cryptography/) and [NIST](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security) both say so. The rumor that artificial intelligence had broken RSA-2048 is unfounded. The reason institutions are moving anyway is that some secrets sealed this year still have to be secret in the 2030s, and the lock used to seal them can be recorded now and opened later.

## Part I. For a general reader

### Two locks, and only one of them is in trouble

When a bank, a hospital, or this network “encrypts” something, two different locks are involved. People usually hear only the word encryption, so the two locks get collapsed into one.

The first lock agrees a secret between two parties who have never shared a password. One side publishes a public key. Anyone can use that public key to seal a message. Only the holder of the matching private key can open it. This is also how a signature works, run in the other direction: the holder of the private key produces a mark that anyone can check with the public key. Browsers, payment networks, software updates, and the seal on a dataset key all depend on this lock. The public algorithms in wide use for it are RSA and elliptic curves. Elliptic-curve names that show up in products include X25519, P-256, P-384, ECDSA, and Ed25519.

The second lock protects the actual bytes, once a secret exists. That lock is symmetric: the same key locks and unlocks. AES is the one in ordinary use. A fingerprint of a file, SHA-256, is a third tool and is not encryption. It tells you whether the bytes changed. It does not hide them.

A future quantum computer changes the first lock. It does not hand an attacker the key to AES-256. The worry, and the migration, are about the lock that starts the session and about the signatures that say who sent it.

### What “quantum” means here

A quantum computer is not a faster laptop. For most everyday programs it is not a useful machine at all. It is useful for a short list of mathematical problems that today’s public-key algorithms were built on.

RSA is secure because factoring a huge number, built as the product of two secret primes, is painfully slow on ordinary computers. Elliptic-curve algorithms are secure because a related one-way problem on a curve is painfully slow. In 1994 Peter Shor published an algorithm that, on a large enough quantum computer, solves both problems in a time that grows gently as the key gets bigger. Adding more bits to an RSA key, or moving from a smaller curve to a larger one, does not remove that algorithm. The replacement has to be a different mathematical problem.

The replacements that NIST has standardized are lattice problems. ML-KEM, from FIPS 203, agrees a shared secret. ML-DSA, from FIPS 204, produces a signature. A third standard, SLH-DSA in FIPS 205, is a signature built only from hash functions, for organizations that want a conservative alternative to lattices. This network uses ML-KEM and ML-DSA. It does not use SLH-DSA.

### Why anyone is worried before the machine exists

The machine that can run Shor’s algorithm at cryptographic size has not been built. That fact is easy to pair with the wrong conclusion, which is that the migration can wait until the machine is announced.

The attacker this migration is about does not need the machine on the day they steal the data. They need a copy of the sealed data, and patience. A recorded TLS session, a wrapped dataset key, a wrapped model key, or a backup of a database can sit on a disk for a decade. The day a cryptographically relevant quantum computer exists, every recorded session whose public-key step was RSA or an elliptic curve becomes readable. Secrets that only had to last a day are a small problem. A medical record, a model weight, a long-term contract, or a dataset key that must stay confidential into the 2030s is the problem. The shorthand for this is harvest now, decrypt later.

Signatures have a related, slightly different problem. A quantum computer does not “decrypt” an old signature. Once it can derive a private key from a public key, it can forge new signatures under that public key. Software-update keys, document seals, and identity tokens that are supposed to stay unforgeable for many years are the ones that move first.

There is a second, more ordinary reason for the noise. Replacing public-key algorithms inside a large institution takes years: an inventory, new libraries, new certificates, hardware security modules, partners who have not upgraded, and a long period when both algorithms have to work. NIST’s current guidance deprecates the vulnerable public-key algorithms after 2030 and disallows them under NIST guidance after 2035. Starting in 2026 is what makes a 2030 date achievable. Starting in 2030 is how an institution misses it.

### What the December 2026 announcements said

On 3 December 2026, RSA and NIST both told operators to accelerate the move to post-quantum algorithms, and to keep the classical algorithms working while that move happens. NIST pointed at a revised, more aggressive deprecation timeline still to come, and at [NIST IR 8547](https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf) (October 2026) for the dates already written down. RSA’s operational advice was to keep a cryptographic inventory and to avoid a hasty reconfiguration that breaks systems which are still safe against today’s computers.

A research note circulating at the same time claimed that artificial intelligence had broken RSA-2048. RSA and the 30 November 2026 CIRG assessment both rejected that claim. Separately, lattice-research papers published in December 2026 did not withdraw ML-KEM or ML-DSA. The algorithms being deployed are the ones NIST already standardized. The news did not reveal a break of the classical internet, and it did not reveal a break of the replacements.

### What a careful organization does

The work is an inventory, then a planned replacement of the public-key steps that protect long-lived secrets, with both algorithms in place until the new one has been operated for real.

The inventory answers a boring list of questions. Which RSA keys and which elliptic-curve keys does this system still use? Which of them protect data that must stay secret past 2030? Which signatures must still be unforgeable past 2030? Which of them sit in a vendor product, such as a sign-in service or a hardware quote, that this system does not get to rewrite? Which symmetric ciphers are AES-128, where a quantum search is a more serious reduction, and which are already AES-256?

The replacement, for key agreement, is usually hybrid for the first several years. The sender seals the secret so that opening it requires the classical private key and the post-quantum private key. A flaw found later in the new lattice scheme leaves the classical lock intact. A quantum computer that breaks the classical lock leaves the lattice lock intact. Signatures follow the same pattern: keep the classical signature, and add a post-quantum signature beside it, until verifiers everywhere understand the new one.

Confidential AI Network has started that pattern for the clean-room session. Part II says exactly what was changed, and what was deliberately left alone.

## Part II. For a security engineer

### Threat model

Let a cryptographically relevant quantum computer be a machine that runs Shor’s algorithm on RSA moduli and elliptic-curve groups at the sizes used in production. No public estimate puts that machine in operation in 2026. The planning assumption used by NIST is that some high-value ciphertext recorded now will still be sensitive when such a machine could exist, and that migration lead time is measured in years.

| Primitive | Best generic quantum attack | Consequence at current sizes |
| --- | --- | --- |
| RSA, finite-field Diffie–Hellman | Shor | Polynomial-time break. A larger modulus does not restore a security margin. |
| ECDH, ECDSA, EdDSA, X25519 | Shor | Same break, on the elliptic-curve discrete log. A larger curve does not restore a margin. |
| AES-128 | Grover, ≈ 2^64 quantum operations | Below the bar most guidance now wants for long-term data. |
| AES-256 | Grover, ≈ 2^128 quantum operations | Remains the symmetric choice for data that must outlive the public-key transition. |
| SHA-256 preimage | Grover | A 128-bit quantum search. Collision resistance degrades less sharply than key search. NIST has not withdrawn SHA-256. |
| ML-KEM, ML-DSA | No known attack analogous to Shor | Security rests on module-lattice problems. December 2026 papers did not withdraw the standards. |
| SLH-DSA | Attacks reduce to the underlying hash | Conservative signature. Larger and slower. Not used in this repository. |

Harvest-now, decrypt-later applies to key-establishment transcripts and to anything wrapped under a public key that can be recorded. It does not apply to a pure AES ciphertext whose key was never wrapped under RSA or a curve, and it does not retroactively “open” a signature. Signature migration is about forgery under long-lived public keys once the discrete log falls.

### Parameter sets that matter in practice

ML-KEM-768 is the NIST general-purpose set. The encapsulation key is 1,184 bytes, the ciphertext is 1,088 bytes, and the shared secret is 32 bytes. ML-KEM-1024 is the set named by the national-security CNSA 2.0 profile. ML-DSA-65 is the matching general-purpose signature. ML-DSA-87 is the CNSA 2.0 signature. This repository uses ML-KEM-768 and ML-DSA-65. A deployment that must meet CNSA 2.0 is a different parameter choice, and this service does not claim that profile.

X25519 public keys stay 32 bytes. AES-256-GCM uses a 32-byte key, a 12-byte nonce, and a 16-byte tag. Those sizes are why a hybrid wrap is dominated by the lattice ciphertext, not by the classical half.

### The hybrid seal this repository builds

`backend/services/pqc.js` seals a data key or a model key to the clean-room session. The session public key is the string `hybrid1.pk.` followed by the base64url encoding of `X25519 public (32) || ML-KEM-768 encapsulation key (1184)`.

Sealing does all of the following.

1. Generate an ephemeral X25519 key pair and compute the Diffie–Hellman shared secret against the recipient’s X25519 half.
2. Encapsulate to the recipient’s ML-KEM-768 half. That produces a 1,088-byte ciphertext and a second shared secret.
3. Concatenate the two shared secrets as HKDF input keying material. The salt is `ephemeral X25519 public || ML-KEM ciphertext`. The info string is `CAN-HYBRID-MLKEM768-X25519-v1`. The hash is SHA-256. The output is 32 bytes.
4. Encrypt the payload with AES-256-GCM under that 32-byte key. The same info string is the additional authenticated data.
5. Wipe the shared secrets and the ephemeral private key.
6. Emit `hybrid1.` and the base64url encoding of `ephemeral public (32) || KEM ciphertext (1088) || IV (12) || ciphertext || tag (16)`.

Opening runs the same steps with the recipient’s X25519 private key and ML-KEM decapsulation key. Either private key, alone, is not sufficient.

This combiner is specific to this repository. It is not the IETF X-Wing construction, and a peer that implements X-Wing will not open a `hybrid1.` wrap. `CAN_PQC_MODE=classical`, or `off`, skips the lattice half and keeps the existing X25519 HPKE seal (RFC 9180, HKDF-SHA256, AES-128-GCM). Unset means hybrid.

The release receipt from the owner SDK remains an Ed25519 signature and, in hybrid mode, gains an ML-DSA-65 signature over the same receipt, with the ML-DSA public key carried alongside. A verifier that understands only Ed25519 still accepts the classical half. A verifier that wants the post-quantum half checks ML-DSA-65 as well.

### Dates, and which date applies to whom

| Instrument | What it asks for | Date |
| --- | --- | --- |
| NIST IR 8547 (October 2026) | Deprecate RSA, ECDSA, and EdDSA for the uses NIST covers | After 2030 |
| NIST IR 8547 | Disallow those algorithms under NIST guidance | After 2035 |
| NIST and RSA statements, 3 December 2026 | Deploy ML-KEM and ML-DSA now, keep classical algorithms during the move, keep an inventory, avoid a rushed cutover | Immediate |
| OMB M-26-15 | Post-quantum key establishment on federal high-value systems | 31 December 2030 |
| OMB M-26-15 | Post-quantum signatures on those systems | 31 December 2031 |
| CNSA 2.0 | New national-security-system acquisitions use the larger sets (ML-KEM-1024, ML-DSA-87) | From 1 January 2027 |
| CNSA 2.0 | Full transition for those systems | 31 December 2031 |

A commercial product that quotes CNSA 2.0 because it implemented ML-KEM-768 has mixed two profiles. The general-purpose sets and the national-security sets are both “post-quantum.” They are not interchangeable in a compliance claim.

### Inventory for this network *(updated 10 December 2026)*

The clean-room path is the one a harvest-now adversary would record, because a wrapped data key or model key is exactly a long-lived secret under a public key. That path is hybrid by default across both the API and the in-guest trainer. Following the Enterprise Linux Phases 2–4 work on 10 December 2026, the table below reflects what runs today:

| Use | Algorithm in this repository | Quantum-vulnerable public key | Why it is in this state |
| --- | --- | --- | --- |
| Seal a DEK or MEK to the clean-room session (default Level 3) | X25519 + ML-KEM-768 + HKDF-SHA256 + AES-256-GCM (`hybrid1.`) | Opening needs both private keys | Default. `CAN_PQC_MODE=classical` is refused in `CAN_KEY_RELEASE_PROFILE=production` unless `CAN_ALLOW_CLASSICAL_IN_PRODUCTION=true` |
| Seal a DEK or MEK (optional Level 5 profile) | X25519 + ML-KEM-1024 + HKDF-SHA384 + AES-256-GCM (`hybrid2.`, `CAN_PQC_PROFILE=level5`) | Opening needs both private keys | Opt-in NIST Category 5 parameter set across Node (`@noble/post-quantum`) and Python (`guest_key.py`) |
| In-guest clean-room decrypt (`guest_key.py` / `guest_entry.py`) | In-guest X25519 + ML-KEM-768 (`hybrid1.`) or ML-KEM-1024 (`hybrid2.`) via `liboqs-python` or pure-Python FIPS 203 `mlkem768_pure.py`; private keys zeroed after unwrap | Opening needs both private keys inside the guest | Closes the earlier guest-only X25519 gap when `CAN_GUEST_DECRYPT=true` |
| Release receipt | Ed25519, plus FIPS 204 ML-DSA-65 (or ML-DSA-87 under `level5`) from this owner SDK | The Ed25519 half still verifies alone | Hybrid signature. Classical verifiers keep working |
| Contract signature (`SIGNING_KEY_BACKEND`) | Classical ECDSA-P256 / RSA via `database`, `azure-keyvault`, `azure-mhsm`, `vault-transit` (OpenBao/Vault), or `pkcs11` HSM — plus optional dual classical + FIPS 204 ML-DSA-65/87 (`dual1.`, `CAN_DUAL_PQC_SIGNING=true`) | Classical unless dual PQC signing is enabled | Dual-PQC keys require **both** halves to verify and reject single-algorithm downgrades |
| Older direct `key-released` wrap | RSA-OAEP with SHA-256, to `tlsPublicKey` | Yes | Kept so an existing caller can still release |
| Portal sign-in | Keycloak RS256 | Yes | The identity provider owns the token (upstream Keycloak PQC OIDC tracking) |
| Hardware attestation quotes | AMD SEV-SNP (ECDSA-P384 VCEK → `SEV_SNP_ARK_PEM`) and Intel TDX v4 (ECDSA-P256 PCK → `TDX_ROOT_CA_PEM`), debug mode refused, bound to `SHA-512(canonicalJson(nonces) \|\| "\|" \|\| pkCcr)` | Yes | Hardware evidence produced by AMD/Intel silicon; not re-signed as ML-DSA |
| Symmetric layer of the hybrid seal | AES-256-GCM and SHA-256 / SHA-384 | The public-key migration does not retire these | AES-256 is the Grover-resistant choice already in the seal |

Attestation stays a simulated report until a verified SEV-SNP or Intel TDX v4 quote is posted. Hybrid sealing does not turn a simulated report into a hardware quote.

### Residual risk

* **Recorded classical wraps.** Anything sealed under the RSA-OAEP path or older classical-only sessions can be retained and opened if Shor’s algorithm becomes practical. New clean-room seals in the default mode are not in that set.
* **Combiner specificity.** `CAN-HYBRID-MLKEM768-X25519-v1` (`hybrid1.`) and `CAN-HYBRID-MLKEM1024-X25519-v2` (`hybrid2.`) are specific to this repository and have not been reviewed as an IETF standard. A peer organization that needs a named standard combiner (such as X-Wing) should treat these encodings as private to this system.
* **Lattice assumptions.** ML-KEM and ML-DSA are young relative to RSA. Running them beside X25519 and classical signatures is the mitigation.
* **Upstream identity tokens.** Keycloak OIDC tokens (`RS256`) and SPIRE workload SVIDs remain classical until upstream ML-DSA support ships.
* **Compliance certification vs parameter strength.** Selecting `CAN_PQC_PROFILE=level5` chooses NIST Category 5 (`ML-KEM-1024`, `ML-DSA-87`) parameters, not CNSA 2.0 compliance certification or FIPS 140-3 HSM validation.

### What we are not claiming

RSA-2048 has not been broken by a model. A cryptographically relevant quantum computer is not operating. AES-256-GCM on the hybrid seal does not need to be replaced as part of this transition. A larger elliptic-curve key is not a substitute for ML-KEM. This repository does not claim CNSA 2.0 compliance certification, FIPS 140-3 HSM validation, or IETF X-Wing standardization.

## Sources

* NIST, “NIST statement on the implications of recent research for cryptographic security,” 3 December 2026. <https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security>
* RSA, “RSA statement on the transition to post-quantum cryptography,” 3 December 2026. <https://www.rsa.com/news/statements/rsa-statement-on-the-transition-to-post-quantum-cryptography/>
* NIST IR 8547, *Transition to Post-Quantum Cryptography Standards*, October 2026. <https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf>
* FIPS 203, Module-Lattice-Based Key-Encapsulation Mechanism (ML-KEM). FIPS 204, Module-Lattice-Based Digital Signature Algorithm (ML-DSA). FIPS 205, Stateless Hash-Based Digital Signature Algorithm (SLH-DSA).
* Shor, P. W. “Algorithms for quantum computation: discrete logarithms and factoring.” FOCS 1994.
* The running inventory and the mode switch: [docs/security/PQC_READINESS.md](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/security/PQC_READINESS.md). The implementation: `backend/services/pqc.js`.
