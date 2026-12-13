# Confidential AI Network — Customer Technical Briefing & FAQ

**Audience:** customer security, platform, and ML engineering teams  
**Companion deck:** [customer-technical-briefing.html](./customer-technical-briefing.html) (arrow keys to present)  
**Live site copy:** https://dpi-apps.space/docs/technical-briefing.html  

Last updated: 2026-12-13

---

## 1. Elevator technical summary

Confidential AI Network (CAN) is a **multi-party control plane** for training AI without bulk raw-data handoffs:

1. Parties negotiate and **digitally sign** a Ricardian contract.
2. Training starts a **clean-room session** bound to that contract.
3. **Owner brokers** release DEK (dataset) and MEK (model) keys wrapped to the session — the orchestrator records release *time*, not key bytes.
4. Compute runs locally, on-prem, or on **existing** AKS / GKE / OKE clusters.
5. Optional **Opacus DP-SGD** enforces a privacy budget (ε) on supported text paths.
6. Auditors verify **Merkle trees** (and SCITT receipts when enabled).

---

## 2. Clean rooms

### What it is
A contract-bound execution session hosted by a Tech Service Provider (TSP / CCRP). The TSP provides infrastructure; **owners keep principal keys**.

### Execution targets
| Target | Notes |
|--------|--------|
| Local Docker / native | Demo & CI. Attestation labeled **simulated** until a real quote is posted. |
| On-prem Linux | Kata CoCo / KVM paths documented for air-gapped style deployments. |
| Azure AKS / GCP GKE / OCI OKE | Submit Jobs to **your** existing cluster. Missing kubeconfig **fails closed**. |
| AWS training start | Returns **HTTP 501** today. |

### FAQ
**Does the TSP see plaintext data?**  
Not by design. Ciphertext enters the room; unwrap targets the session key. With `CAN_GUEST_DECRYPT=true`, unwrap happens in guest memory and keys are zeroed after use.

**Is local Docker a hardware TEE?**  
No. It is process isolation on the API host. Do not treat it as SEV-SNP/TDX.

**Who creates the cloud cluster?**  
You. CAN does not create cloud subscriptions or clusters.

---

## 3. Encryption & key release

### Principal-owned keys
| Asset | Key | Owner |
|-------|-----|--------|
| Dataset | DEK (AES-256-GCM) | TDP / data principal |
| Base model | MEK | Model publisher |
| Session | hybrid `pk_ccr` / `sk_ccr` | Clean-room session |

### Default seal (Level 3)
- **hybrid1.** = X25519 + **ML-KEM-768** + HKDF-SHA256 + AES-256-GCM  
- Opening needs **both** private keys.  
- Optional Level 5: **hybrid2.** = X25519 + **ML-KEM-1024** (`CAN_PQC_PROFILE=level5`).  
- Receipts: Ed25519 + **ML-DSA-65** (or ML-DSA-87 at Level 5).  
- `CAN_PQC_MODE=classical` is a **dev escape hatch**; refused in `CAN_KEY_RELEASE_PROFILE=production` unless explicitly overridden.

### Production posture
`CAN_KEY_RELEASE_PROFILE=production` keeps jobs pending until:
1. A **verified SEV-SNP quote** is posted (bound to session key / report data), and  
2. Every owner has a **broker URL**.

### FAQ
**Where are plaintext keys stored?**  
Owner brokers hold principal keys. Session private keys stay with the session (API process locally, or guest when guest-decrypt is on). The control plane stores release timestamps, not DEK/MEK bytes.

**Does hybrid wrapping mean CNSA 2.0 certified?**  
No. Level 5 selects NIST Category 5 *parameters*. It is not CNSA 2.0 or FIPS 140-3 HSM certification.

---

## 4. Attestation

| Technology | Verify chain | Binding |
|------------|--------------|---------|
| AMD SEV-SNP | ECDSA-P384 VCEK → `SEV_SNP_ARK_PEM` | `SHA-512(canonicalJson(nonces) \|\| "\|" \|\| pkCcr)` |
| Intel TDX v4 | ECDSA-P256 PCK → `TDX_ROOT_CA_PEM` | Same binding idea |

Debug mode is refused. Unbound report data → `REPORT_UNBOUND` (runner does not start).

**Azure SKR note:** `azure-skr` can verify attestation JWTs and return encrypted KV blobs; it does **not** decrypt blobs into the control plane.

---

## 5. Differential privacy & privacy loss (ε)

### What ships
- Supported on **text** training (e.g. DistilBERT) via **Opacus DP-SGD** on the **classifier head**.
- Contract knobs: `epsilon`, `delta`, `maxGradNorm`, budget cap.
- Completed jobs expose `results.privacyMetrics` (spent ε from accountant, target, cap, δ, mechanism).
- Spent ε above `budgetCap` → **fail closed** before writing `model.bin`.
- Unsupported task + DP on → `DP_UNSUPPORTED_PATH`.

### How to read ε
- **ε (epsilon)** = privacy-loss budget for the configured mechanism. Lower ε ⇒ stronger privacy, usually less utility.
- **δ** = small failure probability in (ε, δ)-DP.
- There is **no universal ε** that equals “HIPAA safe.” Risk committees set targets; CAN reports spent ε.

### What DP does *not* replace
Encryption + attestation protect confidentiality during compute. DP limits what the **released model** can leak about individuals in the training set. Use both when both threats matter.

### Scope honesty
Guarantee covers the **classifier head**, not frozen backbone pre-training data, and not arbitrary model architectures platform-wide.

---

## 6. Audit & provenance

- **Ricardian contracts:** human terms + digital signatures (TDP then TSP).
- **Merkle audit tree:** sealed root in DB; leaf inclusion proofs for auditors.
- **SCITT CCF:** claim IDs when the ledger is enabled; if disabled, signatures remain on job events (no invented claim IDs).
- **Auditor role:** read-only — no sign / train / key release.

---

## 7. Additional FAQ

**Q: Can we rotate DEKs?**  
A: Owner-broker responsibility. Session keys are ephemeral per job/session.

**Q: Confidential GPUs?**  
A: Cloud Jobs can request GPUs; confidential GPU needs nodes labeled `can.gpu/mode=confidential`. Local Docker refuses confidential GPU mode.

**Q: Identity?**  
A: Keycloak OIDC (RS256 today). Enterprise registration creates party signing keys (ECDSA-P256 recommended). Optional dual classical + ML-DSA signing.

**Q: AWS?**  
A: Training start is not implemented (501).

**Q: Open source?**  
A: Yes — MIT / Apache 2.0. Self-host the full stack.

---

## 8. Suggested pilot checklist

1. Local `./start-system.sh` + product tour.  
2. Multi-party register → sign → train (DP on and off).  
3. Inspect privacy metrics, provenance, Auditor Merkle verify.  
4. Point TSP at non-prod AKS/GKE; confirm fail-closed without kubeconfig.  
5. Lab: production key-release profile + real SEV-SNP quote against pinned ARK.  
6. Joint threat model: key custody, trainer image provenance, egress.

---

## 9. References

- [Key management design](../security/KEY_MANAGEMENT_DESIGN.md)  
- [PQC readiness](../security/PQC_READINESS.md)  
- [User guide](../USER_GUIDE.md)  
- Blog: [Encryption & post-quantum](https://blog.dpi-apps.space/security/2026/12/09/encryption-and-post-quantum/)  
- Blog: [Multi-party key management CCR](https://blog.dpi-apps.space/security/2026/12/08/multi-party-key-management-ccr/)  
- [Product tour](https://blog.dpi-apps.space/product-tour/)  
- Contact: hello@dpi-apps.space  
