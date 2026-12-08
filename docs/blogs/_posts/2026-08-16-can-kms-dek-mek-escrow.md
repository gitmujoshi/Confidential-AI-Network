---
layout: post
title: "KMS for Confidential AI Network — DEK, MEK, and dual-key escrow"
date: 2026-08-16
categories: [security]
tags: [can, kms, dek, mek, encryption, escrow, depa, tee]
permalink: /security/2026/08/16/can-kms-dek-mek-escrow/
excerpt: "How CAN separates dataset keys (DEK) and model keys (MEK), why the platform must not hold plaintext, and how escrow gates release until contract and attestation conditions are met."
canonical: docs/architecture/KMS_TRAINING_ENVIRONMENT_ARCHITECTURE.md
---

*Key management for multi-party training: ciphertext everywhere outside the clean room, dual-key escrow before train, cloud KMS as the outer key service—not a shared “god key” for the lake.*

**Companion:** [Multi-party key management design]({% post_url 2026-12-08-multi-party-key-management-ccr %}) · [TEE execution — attest, verify contract, then decrypt]({% post_url 2026-08-16-can-tee-attest-decrypt-train %}) · [Azure confidential computing (SKR / Key Vault)]({% post_url 2026-08-17-azure-confidential-computing-deep-dive %}) · **Lifecycle source of truth:** [Participant onboarding & E2E](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/guides/PARTICIPANT_ONBOARDING_AND_E2E_LIFECYCLE.md) · **Product loop:** [Contract to governed prediction]({% post_url 2026-08-14-can-contract-to-prediction %})

> **Status:** Local and dev use the mock release (`CAN_PRINCIPAL_KEY_MODE=signals` or `mock`). The API records the release time and does not store key bytes. `CAN_KEY_RELEASE_PROFILE=production` refuses that mock, a mock TEE claim, and a debug-enabled TEE. A revoked or expired contract, a replayed nonce, or an exhausted release budget blocks the release. Both owner keys are required before training. Sealed output is recorded as ciphertext plus a sha256, and the escrow deadline is the output lease. `azure-skr` verifies an Azure Attestation JWT and returns the encrypted Key Vault blob. The API does not decrypt it. Trustee, Confidential Space, and Nitro call their endpoints after the quote check and fail closed when that endpoint or quote is missing. The owner broker SDK seals with a hybrid X25519 and ML-KEM-768 wrap unless `CAN_PQC_MODE=classical`, signs the receipt with Ed25519 and ML-DSA-65, and renews a short lease. The inventory is [PQC readiness](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/security/PQC_READINESS.md). SCITT stores the receipt only when the ledger is enabled. The guide is [Key Orchestrator](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/security/KEY_MANAGEMENT_DESIGN.md#key-orchestrator). What the Training Data Provider, the Training Data Consumer, and the CCRP each run is [What each party sets up](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/security/KEY_MANAGEMENT_DESIGN.md#what-each-party-sets-up).

## Key Orchestrator

The Key Orchestrator sits inside the clean room. It validates every contract, generates a one-run keypair in protected memory, and asks each owner's Key Broker Service for a release in parallel. Training starts only after every required data owner and the model owner have released. One refusal or timeout tears the room down and wipes memory.

It does not decide whether a key may be released. That decision stays with the owner's KBS: hardware and TCB checks, a fresh nonce bound to the clean-room public key and the contract, the owner's policy, and a privacy-budget reservation in the same transaction as the release. A pass wraps the keys to `pk_ccr` and records a receipt. A data owner is never on the model-key path, and the model owner is never on a data-key path.

The contract names the assets. Each dataset's owner is a data-key broker. The model publisher is the model-key broker. The clean-room session created with the job is the room those brokers attest. Portal **Start training** reads that owner list from `metadata.kbsEndpoint`. A catalog key id is not a broker address. The job records one data-key time and one model-key time, and only after every owner in the request has released. The walk is [Datasets, models, and the clean room](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/security/KEY_MANAGEMENT_DESIGN.md#datasets-models-and-the-clean-room).

---

## 1. Why KMS matters in CAN

CAN is inspired by iSPIRT’s **[DEPA](https://depa.world)** (Data Empowerment and Protection Architecture): use-bound, accountable sharing—not a central data lake. Cryptographically that means:

1. The **platform must not** hold principal-owned dataset or model keys in plaintext.  
2. **Ciphertext** may live in object storage or the catalog path; **plaintext** exists only inside an attested clean room for a bounded job window.  
3. Training starts only when **both** data and model keys are released under contract + attestation policy (**dual-key escrow**).

Without that discipline, “confidential training” collapses to “trust the operator’s disk.”

---

## 2. Two principal-owned keys

| Key | Name | Owner | Protects | Typical algorithm |
| --- | --- | --- | --- | --- |
| **DEK** | Data Encryption Key | **TDP** / data principal | Training dataset | AES-256-GCM (design) |
| **MEK** | Model Encryption Key | **TDC** / model owner | Base model / weights IP | AES-256-GCM (design) |

```mermaid
flowchart TB
  TDP["TDP"]
  TDC["TDC"]
  Store["Object storage / catalog<br/>ciphertext only"]
  Escrow["CAN / JCS escrow<br/>release signals"]
  TEE["CCR / TEE<br/>plaintext window"]

  TDP -->|"encrypt with DEK"| Store
  TDC -->|"encrypt with MEK"| Store
  TDP -.->|"DEK release if policy OK"| Escrow
  TDC -.->|"MEK release if policy OK"| Escrow
  Escrow -->|"both ready"| TEE
  Store -->|"pull ciphertext"| TEE
```

**Rule of thumb:** DEK and MEK are **not** the same as cloud “customer managed keys” for disk encryption of the portal database. Those are infrastructure. DEK/MEK are **workload secrets for the training job**, owned by parties to the Ricardian contract.

---

## 3. What “KMS” means in this stack

CAN talks to **key services** at two layers:

| Layer | Examples | Role |
| --- | --- | --- |
| **Cloud KMS / Vault** | OCI Vault, Azure Key Vault, AWS KMS, GCP KMS | Wrap/store customer keys, HSM-backed operations, IAM-bound use |
| **CAN / JCS coordination** | `/api/can/jcs/*` job escrow | Record **when** DEK/MEK may be released; bind to contract + CCR session; timeout → destroy |

Wizard fields such as `kmsConfigs` on contracts capture **which provider / region / key id** the parties expect for the clean-room path. The CCRP / TSP offering must be able to run in an environment that can use those keys under IAM and attestation policy.

Deep design notes in-repo:

- [KMS_TRAINING_ENVIRONMENT_ARCHITECTURE.md](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/architecture/KMS_TRAINING_ENVIRONMENT_ARCHITECTURE.md)  
- [MULTI_TENANT_KMS_ARCHITECTURE.md](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/architecture/MULTI_TENANT_KMS_ARCHITECTURE.md)  
- [DECENTRALIZED_KMS_ARCHITECTURE.md](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/architecture/DECENTRALIZED_KMS_ARCHITECTURE.md)

---

## 4. Dual-key escrow (the gate before train)

Target sequence:

1. Contract is **SIGNED** (all required parties).  
2. CCRP provisions a clean-room session (TEE / confidential VM / attested K8s job).  
3. Job enters escrow: waiting for **DEK released** and **MEK released**.  
4. Each principal releases **only after** verifying attestation + contract binding (see [TEE post]({% post_url 2026-08-16-can-tee-attest-decrypt-train %})).  
5. When every required owner has released, training may start.  
6. Hard timeout → session **EXPIRED** / CCR **DESTROYED**. A later key is refused.

**What runs:** the orchestrator asks each dataset owner's broker and the model publisher's broker. The local broker seals to `pk_ccr` with HPKE. The API stores the release time and does not keep key bytes. `POST .../key-released` is still the direct signal for one owner. A hardware guest that decrypts inside the TEE is still the target.

```bash
# Illustrative — see CAN_QUICKSTART in the repo
POST /api/can/jcs/jobs
POST /api/can/jcs/jobs/{id}/attestation   # bundle (simulated today)
POST /api/can/jcs/jobs/{id}/key-released  # keyType: DEK
POST /api/can/jcs/jobs/{id}/key-released  # keyType: MEK
# → release → CCR executor may start
```

---

## 5. Encryption modes (maturity)

| Mode | Who encrypts | Who holds DEK/MEK | Decrypt where | Maturity |
| --- | --- | --- | --- | --- |
| Local demo / Docker train | Often staged plaintext or demo artifacts | N/A for host path | Host trainer | **Live** (host path) |
| Platform-assisted encrypt | Platform path | Risk: platform custody | Varies | Partial / legacy paths |
| TDP/TDC local encrypt | Principal before upload | Principal only | TEE after attested release | **Design** ([TDP flow](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/flows/TDP_ENCRYPTED_DATASET_TEE_FLOW.md) · [TDC flow](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/flows/TDC_ENCRYPTED_AI_MODEL_TEE_FLOW.md)) |
| CAN principal DEK/MEK | Dataset owner and model publisher | Each owner's broker | Clean-room session. Locally the HPKE key is in the API process | **Shipped for the mock broker.** Hardware TEE delivery is still the target |

For stakeholder demos of *contracts → train → infer*, the [local Docker path]({% post_url 2026-08-14-can-contract-to-prediction %}) is the right story. For *keys and clean rooms*, see [KMS / DEK·MEK]({% post_url 2026-08-16-can-kms-dek-mek-escrow %}) and [TEE attest → decrypt]({% post_url 2026-08-16-can-tee-attest-decrypt-train %}).

---

## 6. What auditors should ask

| Question | Good answer |
| --- | --- |
| Does the SaaS hold DEK/MEK plaintext? | **No** in the target model; Phase 1 API refuses key material. |
| When does decrypt happen? | Only after **contract verification** + **hardware (or simulated) attestation** + **dual release**. |
| What if escrow times out? | Session destroyed; no lingering training window. |
| How does this relate to Open-GMASE? | OPA can gate **start_training** even after keys exist; KMS/TEE answer *where plaintext may exist*, G-MASE answers *whether the side effect may run*. |

---

## 7. Takeaways

1. **DEK ≠ MEK** — data principal and model owner keep separate custody.  
2. **Dual-key escrow** is the economic and cryptographic AND-gate before train.  
3. **Cloud KMS** wraps infrastructure and customer keys; **CAN/JCS** orchestrates release against the Ricardian contract.  
4. Local demos cover product UX; **attested key delivery into TEE** is the clean-room target.

Next: [TEE execution — attestation, contract check, decrypt-in-memory]({% post_url 2026-08-16-can-tee-attest-decrypt-train %}).
