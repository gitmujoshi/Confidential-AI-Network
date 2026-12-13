# Confidential AI Network — Customer Technical Briefing & FAQ

**Audience:** customer security, platform, and ML engineering teams; customer-facing field engineers  
**Companion deck:** [customer-technical-briefing.html](./customer-technical-briefing.html) (← → navigate · **N** = speaker notes · Print includes notes)  
**Live site copy:** https://dpi-apps.space/docs/technical-briefing.html  

Last updated: 2026-12-13

---

## 1. Elevator technical summary

Confidential AI Network (CAN) is a **multi-party control plane** for training AI without bulk raw-data handoffs:

1. Parties negotiate and **digitally sign** a Ricardian contract.
2. Training starts a **Confidential Clean Room (CCR)** session bound to that contract.
3. **Owner brokers** release DEK (dataset) and MEK (model) keys wrapped to the session — the orchestrator records release *time*, not key bytes.
4. Compute runs locally, on-prem, or on **existing** AKS / GKE / OKE clusters, ideally inside a **TEE** (SEV-SNP / TDX) with verified quotes.
5. Optional **Opacus DP-SGD** enforces a privacy budget (ε) on supported text paths.
6. Auditors verify **Merkle trees** (and SCITT receipts when enabled).

---

## 2. Threat model CAN addresses

### Design intent (in scope)

| Threat | CAN response |
|--------|----------------|
| Curious CCR host without owner keys | Ciphertext in; DEK/MEK wrapped to session `pk_ccr`; unwrap intended in guest memory when guest-decrypt is on |
| Control-plane DB compromise | Orchestrator stores release timestamps, not DEK/MEK plaintext; Keycloak OIDC for API access |
| Fake / unbound / debug TEE | Verify SEV-SNP/TDX chains; refuse debug; `REPORT_UNBOUND` if report data ≠ bound session key |
| One owner refuses / times out | All-required barrier; drop wraps from that round; job stays unreleased |
| Stale key lease | ~1 minute leases; expired lease blocks sealed output |
| Over-budget DP model release | Spent ε &gt; `budgetCap` → fail closed before writing `model.bin` |
| Missing cloud target | No auto-provision; missing kubeconfig fails closed |

### Residual / out of scope (do not oversell)

- Owner who already holds plaintext of their own asset  
- Supply-chain compromise of the trainer image the customer builds and pins  
- Endpoint malware on analyst laptops  
- Hardware TEE silicon / advanced side-channel class breaks beyond vendor posture  
- “Env flag = CNSA 2.0 / FIPS 140-3 certified”  
- Local Docker labeled as hardware confidential compute  

### Customer still owns

Image signing / SBOM / admission policy · egress from the room · broker/HSM ops · risk-committee ε targets and BAAs · pinned attestation roots and measurement allow-lists.

---

## 3. CCR — Confidential Clean Room

### Definition

A **contract-bound** execution session for one signed job. The TSP / **CCRP** (Confidential Clean Room Provider) hosts infrastructure. Owners keep principal keys. The Key Orchestrator is the CAN API method `orchestrateOwners` — not a second product the CCRP installs, and not a DEK/MEK escrow.

### Lifecycle states that matter

| State | Meaning |
|-------|---------|
| `REQUESTED` | Job + session opened; escrow window (~10 min) |
| `READY` / `BOTH_READY` | Every required owner released a wrap to `pk_ccr` |
| `RELEASED` / `RUNNING` | Guest may unwrap and train |
| Production pending | `CAN_KEY_RELEASE_PROFILE=production` waits on verified quote + broker URLs |

### Execution targets

| Target | Notes |
|--------|--------|
| Local Docker / native | Demo & CI. Attestation labeled **simulated**. Not a hardware TEE. |
| On-prem Linux | Kata CoCo / KVM SEV-SNP or TDX for air-gapped style deployments. |
| Azure AKS / GCP GKE / OCI OKE | Submit Jobs to **your** existing cluster. Missing kubeconfig **fails closed**. |
| AWS training start | Returns **HTTP 501** today. |

### CCR FAQ

**Does the TSP/CCRP see plaintext data?**  
Not by design. Ciphertext enters the room; unwrap targets the session key. With `CAN_GUEST_DECRYPT=true`, unwrap happens in guest memory and keys are zeroed after use.

**Can one data owner see another owner’s keys?**  
No. Each owner’s KBS is contacted independently. No cross-owner trust path.

**Is local Docker a hardware TEE?**  
No. Process isolation on the API host. Do not treat it as SEV-SNP/TDX.

---

## 4. TEE — Trusted Execution Environment

### What it is

Hardware-backed isolation so the host OS / hypervisor operator cannot casually read guest plaintext.

| Technology | Verify chain | Binding |
|------------|--------------|---------|
| AMD SEV-SNP | ECDSA-P384 VCEK → `SEV_SNP_ARK_PEM` | `SHA-512(canonicalJson(nonces) \|\| "\|" \|\| pkCcr)` |
| Intel TDX v4 | ECDSA-P256 PCK → `TDX_ROOT_CA_PEM` | Same binding idea |

Debug mode is refused. Unbound report data → `REPORT_UNBOUND` (runner does not start). Minimal-TCB guest path: Rust `can-guest-agent` (in-enclave keygen, hybrid unwrap, `report_data` binding).

### Simulated vs verified

| Mode | What to tell the customer |
|------|---------------------------|
| Simulated | Local Docker / API-host process. **Not** SEV-SNP/TDX. |
| Verified quote | Guest posts SEV-SNP or TDX report; API verifies chain + binding. |
| Production profile | Pending until verified quote + owner broker URLs; classical PQC mode refused unless override. |

**Azure SKR note:** `azure-skr` can verify attestation JWTs and return encrypted KV blobs; it does **not** decrypt blobs into the control plane.

---

## 5. Encryption & key release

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
- Level 5 selects NIST Category 5 *parameters* — not CNSA 2.0 or FIPS 140-3 HSM certification.

---

## 6. Differential privacy & privacy loss (ε)

### What ships

- Supported on **text** training (e.g. DistilBERT) via **Opacus DP-SGD** on the **classifier head**.
- Contract knobs: `epsilon`, `delta`, `maxGradNorm`, budget cap.
- Completed jobs expose `results.privacyMetrics` (spent ε from accountant, target, cap, δ, mechanism).
- Spent ε above `budgetCap` → **fail closed** before writing `model.bin`.
- Unsupported task + DP on → `DP_UNSUPPORTED_PATH`.

### How to read ε

- **ε** = privacy-loss budget for the configured mechanism. Lower ε ⇒ stronger privacy, usually less utility.
- **δ** = small failure probability in (ε, δ)-DP.
- There is **no universal ε** that equals “HIPAA safe.”

### What DP does *not* replace

Encryption + attestation protect confidentiality during compute. DP limits what the **released model** can leak about individuals in the training set.

---

## 7. Audit & provenance

- **Ricardian contracts:** human terms + digital signatures (TDP then TSP).
- **Merkle audit tree:** sealed root in DB; leaf inclusion proofs for auditors.
- **SCITT CCF:** claim IDs when the ledger is enabled; if disabled, signatures remain on job events (no invented claim IDs).
- **Auditor role:** read-only — no sign / train / key release.

---

## 8. Language discipline (field enablement)

| Say | Don't say |
|-----|-----------|
| Simulated attestation on local Docker | “This demo is running in a hardware TEE” |
| CCR hosted by TSP; owners hold keys | “We escrow all customer keys” |
| Spent ε measured for this DP path | “ε=1 means HIPAA compliant” |
| Level 5 = NIST Category 5 parameters | “We are CNSA 2.0 / FIPS certified” |
| AWS training start is 501 today | “AWS is fully supported” |
| SCITT claim ids only when ledger enabled | “Every run has a public transparency receipt” |

---

## 9. Suggested pilot checklist

1. Local `./start-system.sh` + product tour — label attestation simulated.  
2. Multi-party register → sign → train (DP on and off).  
3. Inspect privacy metrics, provenance, Auditor Merkle verify.  
4. Point TSP at non-prod AKS/GKE; confirm fail-closed without kubeconfig.  
5. Lab: production key-release profile + real SEV-SNP or TDX quote against pinned roots.  
6. Joint threat model: key custody, trainer image provenance, egress, ε targets.

---

## 10. Speaker notes appendix (teach-the-teacher)

Use these when presenting the HTML deck. Press **N** in the deck to show the same coaching text live.

### Title
Open with the customer problem (multi-party data, no bulk handoff). Teach vocabulary consistently: TEE ≠ local Docker; CCR is the contract-bound room; ε is privacy loss, not “HIPAA safe.” Promise honesty on maturity.

### Agenda
Three teaching blocks customers confuse: (1) threat model, (2) CCR vs TEE, (3) ε vs encryption. Time-box tip: through TEE + one encryption + DP guarantee + maturity; FAQ in Q&A.

### Problem
Three stakeholders: Security (keys, fail-closed), ML (utility under DP), Compliance (replayable provenance). CAN is a control plane — not a replacement for their IdP, KMS, or cluster.

### Trust boundaries
TDP owns data keys; TDC proposes/consumes; TSP/CCRP hosts the room; Auditor is read-only. Push back on “platform can decrypt everything” — orchestrator records release *time*, not key bytes.

### Threat model (overview / defended / residual)
Read in-scope threats slowly; then explicitly state non-claims. Local Docker is not a hardware TEE. Malicious owner who already holds plaintext is out of scope. Offer a joint pilot threat-model workshop.

### Architecture
Control plane (identity, contracts, orchestration metadata) vs CCR guest (ephemeral plaintext). Each owner’s KBS decides trust. Orchestrator = `orchestrateOwners` API method.

### CCR definition / lifecycle / targets / FAQ
CCR = session; CCRP = host role. Walk REQUESTED → BOTH_READY → RUNNING; unhappy path = one broker refuses. Never call local Docker “confidential hardware.” AWS = 501.

### TEE definition / honesty / binding
Define hardware isolation first. SEV-SNP and TDX verify paths. Never relabel demo Docker. Report data binds session `pk_ccr`; unbound → `REPORT_UNBOUND`. Azure SKR does not decrypt into control plane.

### Encryption / PQC / FAQ
Orchestrator is not customer data KMS. Hybrid needs both classical + ML-KEM keys (not IETF X-Wing). Level 5 ≠ CNSA/FIPS badge. IdP tokens remain RS256 today.

### DP / guarantees
ε is a dial, not a compliance stamp. Head-only Opacus path. Encryption/TEE ≠ DP — compose them.

### Audit / maturity / FAQ / pilot / language / close
SCITT honesty; leave maturity matrix up in Q&A; turn pilot checklist into SOW; enforce language table; close with concrete ask (workshop + TEE choice + owners for kubeconfig/brokers/roots).

---

## 11. References

- [Key management design](../security/KEY_MANAGEMENT_DESIGN.md)  
- [PQC readiness](../security/PQC_READINESS.md)  
- [Enterprise Linux on-prem TEE architecture](../architecture/ENTERPRISE_LINUX_ONPREM_ARCHITECTURE.md)  
- [User guide](../USER_GUIDE.md)  
- Blog: [Encryption & post-quantum](https://blog.dpi-apps.space/security/2026/12/09/encryption-and-post-quantum/)  
- Blog: [Multi-party key management CCR](https://blog.dpi-apps.space/security/2026/12/08/multi-party-key-management-ccr/)  
- [Product tour](https://blog.dpi-apps.space/product-tour/)  
- Contact: hello@dpi-apps.space  
