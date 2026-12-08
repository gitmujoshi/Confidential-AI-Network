---
layout: post
title: "Multi-party key management for the confidential clean room"
date: 2026-12-08
categories: [security]
tags: [can, kms, dek, mek, kbs, attestation, ccr, depa]
permalink: /security/2026/12/08/multi-party-key-management-ccr/
excerpt: "Design for owner-held dataset and model keys, attestation-gated release into a confidential clean room, and a review of what this repository runs today."
canonical: docs/security/KEY_MANAGEMENT_DESIGN.md
---

*Draft v0.2, 8 December 2026. Each data owner and the model owner keep their long-term keys. The clean room receives a wrapped data key only after that owner's own broker accepts the evidence for this contract and this run.*

**What runs in this repository:** [Key management design, Part 1](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/security/KEY_MANAGEMENT_DESIGN.md#principal-owned-dek-and-mek) · [DEK and MEK escrow]({% post_url 2026-08-16-can-kms-dek-mek-escrow %}) · [Attest, then decrypt]({% post_url 2026-08-16-can-tee-attest-decrypt-train %})

## Review

The two uploaded copies of this paper are the same file. This note is that design, with the review kept separate from the design so a target is not read as a shipped control.

The status words in [section 13](#13-security-properties-and-residual-risk) describe a companion reference package named `can_keys`. That package is not this repository. "Implemented" there is not a statement about the CAN API that is deployed.

What this repository runs today:

- The Key Orchestrator is `orchestrateOwners` in the API process. It is not a process inside a hardware TEE. The one-run key is an X25519 key and an ML-KEM-768 key in that process unless guest decrypt mode is on. The guest mode keeps X25519 only. A release receipt keeps Ed25519 and adds ML-DSA-65. `CAN_PQC_MODE=classical` leaves the seal on X25519 HPKE. The default is hybrid. The inventory is the [PQC readiness note](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/security/PQC_READINESS.md). Portal **Start training** calls the orchestrator. The local profile records a simulated report. `CAN_KEY_RELEASE_PROFILE=production` refuses a mock quote and does not launch until a verified SEV-SNP quote is posted. The sequence is in the [UML 4+1 process view](https://github.com/gitmujoshi/Confidential-AI-Network/blob/main/docs/architecture/UML_4PLUS1_ARCHITECTURE.md).
- The owner broker seals with HPKE (RFC 9180), signs a receipt, and renews a one-minute lease. Broker HTTP checks `X-CAN-Kbs-Caller` against `CAN_KBS_CALLER_TOKEN` when that token is set. Production without the token returns `KBS_CALLER_REQUIRED`. The CAN API checks the header `X-CAN-Principal-Id` on `/api/can/*`.
- The contract does not store the broker URL. The dataset and the model store `metadata.kbsEndpoint`. Portal **Start training** creates the CAN job and calls those brokers. The local profile uses the in-process mock when a URL is missing. A production profile waits until every owner has a broker URL and a verified SEV-SNP quote is posted.
- A dataset may store `metadata.ownerObjectUrl` and a model may store `metadata.outputObjectUrl`. Training downloads the https object and PUTs `model.bin` to the output URL. `CAN_REQUIRE_OWNER_STORAGE=true` refuses a start that is missing either URL. Uploads that leave the URL blank still copy to the API host and to the one configured storage backend. Chunked encryption and a per-run storage grant are not built.
- A Ricardian contract is signed after the data provider signs and then the clean-room provider signs.
- Local Docker is the training path that has been run end to end. Azure and GCP submit a Job to a cluster the provider already runs, and fail closed when the kubeconfig path is missing. AWS training returns 501.
- A privacy budget, when set, is a cap on releases. It is not a proof of differential privacy. A receipt is written to SCITT only when that ledger is enabled. The auditor Merkle check is in this database. It is not an external filing.

The draft itself records work that is not built in the reference package: a real verifier, the storage layer, the Environment Compiler, signed run authorizations, the Policy Binder dry-run, sealed delivery of private settings, TLS channel binding, GPU evidence checks, and the transparency log. Section 6.1 says nothing is configured by hand. Section 6.6 says those compilers and the dry-run are not built, and that private settings are passed in inside the room. Section 13 marks HPKE as partial because that package still plans the library. This repository's broker SDK already seals with HPKE.

The rest of this page is the design.

## 1. Purpose and scope

Encryption keys owned by data owners (training data providers) and model owners (training data consumers) are released to a confidential clean room in a DEPA-style training architecture. The design covers the key hierarchy, attestation-gated release, a separate trust path per owner, policy, output protection, revocation, audit, and a backend interface for more than one TEE platform and key service.

In scope: key lifecycle, release protocols, the policy model, verifier and KMS integration, audit, operations, the threat model, the contract-driven control plane, owner storage across clouds, image approval, and attestation details.

Out of scope: contract negotiation, payment, the training pipeline internals, and the differential-privacy algorithms themselves. Only budget accounting at the key-release boundary is covered.

## 2. Background

In the DEPA training framework, data providers encrypt datasets with keys held in their own KMS, and the clean room obtains those keys after the KMS verifies an attestation report. A review of the public specification left these gaps, which this design closes:

- Attestation evidence is a SHOULD and its form is a MAY. Attestation-gated release is mandatory here.
- Freshness, binding of evidence to a clean-room key, TCB version checks, and reference-value provenance are not specified.
- The model owner's key path is ambiguous. Model confidentiality from providers is a stated goal, so the model owner has a path of their own.
- Privacy-budget tracking sits in the KMS without defining atomicity or composition across providers.
- Contract validity is checked only at launch. Mid-run revocation and teardown are not covered.
- The registry operator is a single trust anchor, with no transparency mechanism.

## 3. Goals and non-goals

| Id | Goal |
| --- | --- |
| G1 | Long-term keys never leave their owner's KMS or HSM. |
| G2 | Each owner decides, by their own policy and verifier, whether to release. No party depends on another party's infrastructure for that decision. |
| G3 | A released key is usable only inside the attested clean-room instance, for the approved contract, for a bounded time. |
| G4 | The trained model and proprietary model inputs are never visible to data owners, the clean-room operator, or the cloud provider. |
| G5 | Every release, policy change, and reference-value change is auditable by the owners it affects. |
| G6 | Trustee, a cloud key-release service, and a development mock plug in behind one interface. |

Non-goals: protection against bugs in certified pipeline code beyond the output gate, the budget, and the audit; defense against a fully compromised TEE hardware root of trust; availability when a key-broker operator is malicious. An owner can always refuse release.

## 4. Actors

| Actor | Role | Trusted for |
| --- | --- | --- |
| Data owner (TDP) | Datasets, KEKs, broker, release policy | Own keys and own policy only |
| Model owner (TDC) | Weights, config, output key | Own keys and own policy only |
| Clean-room operator (TSP) | Launches and hosts the room | Nothing with plaintext or keys; availability only |
| Cloud provider | Hosts the hardware | Nothing beyond the TEE vendor trust boundary |
| Verifier | Validates evidence and emits claims | Correct verification. Each owner chooses or runs their own |
| Registry / contract service | Identities, signed contracts, certified code list | Integrity of contract state, made auditable on the transparency log |
| TEE hardware vendor | Root of trust for attestation | Correct hardware isolation and signing |
| Auditor | Reads the transparency log | Nothing. Read-only |

The CAN control plane (Contract Manager, Environment Compiler, and Run Controller) and the TSP can request and launch. They hold no keys and decide nothing on an owner's behalf. Owners trust their own KMS or HSM and their own verifier configuration. They do not need to trust each other, the operator, or the cloud.

## 5. Threat model

| Id | Threat | Primary mitigation |
| --- | --- | --- |
| T1 | A malicious operator or cloud admin reads keys or data | TEE memory protection. Keys are delivered only to the attested ephemeral key |
| T2 | Replay of a captured attestation or release message | A per-request nonce bound into the evidence report data |
| T3 | Forged or downgraded evidence (old TCB, debug mode) | The verifier checks the vendor certificate chain, TCB minimums, and a debug-off claim |
| T4 | An unapproved image or config requests keys | Measurements and the init-data hash are checked against the owner's reference values |
| T5 | Release to a different contract than the owner approved | The contract hash is bound into the report data. The contract references the policy hash |
| T6 | Certified code leaks data through outputs | Output release gate, privacy budget, reproducible builds, audit |
| T7 | Budget exhaustion by retries or crash replays | The owner broker decrements the budget in the same transaction as the release |
| T8 | The contract is revoked mid-run | Short leases. The output gate requires a fresh lease from every owner |
| T9 | One owner's broker or KMS is compromised | Per-owner isolation. The blast radius is that owner's datasets |
| T10 | The registry tampers with contracts or reference values | Signed contracts, an append-only transparency log, and owner-held reference values |
| T11 | TEE side channels and TCB vulnerabilities | TCB version policy, fast reference-value revocation, defense in depth |
| T12 | A development backend is used in production | The production profile refuses the mock verifier. Key namespaces are separate |
| T13 | Image supply-chain compromise | Reproducible builds, signed images, independent rebuilds |
| T14 | Storage tampering, substitution, or rollback | Signed manifests pinned in the contract, authenticated encryption, retention locks |
| T15 | Evidence relay or man-in-the-middle | Report-data binding, and TLS channel binding |

## 6. Architecture

Each owner operates an independent key domain. The clean room contains a Key Orchestrator that makes one release request per owner, in parallel. One refusal tears the room down.

```mermaid
flowchart LR
  subgraph owners [Owner key domains]
    TDP[TDP KMS and broker]
    TDC[TDC KMS and broker]
  end
  subgraph room [Clean room]
    ORCH[Key Orchestrator]
    GATE[Output release gate]
  end
  TDP -->|HPKE wrap to pk_ccr| ORCH
  TDC -->|HPKE wrap to pk_ccr| ORCH
  ORCH --> GATE
```

| Component | Role |
| --- | --- |
| Owner KMS or HSM | Holds the KEK. Wraps and unwraps. Never exports the KEK |
| Key broker | Owner-run HTTP service. Runs the handshake, calls the verifier, evaluates policy, and returns wrapped keys |
| Verifier and reference values | Validates hardware evidence and compares measurements with values that owner approved. The policy and the reference values stay with the owner |
| Key Orchestrator | Checks the contract, generates the ephemeral key pair, drives the parallel releases, enforces the all-required barrier, and manages leases |
| Output sealer and release gate | Encrypts results to the model owner and releases them only when the contract constraints and fresh leases hold |
| Contract service | Stores signed contracts and revocation state. Sits with the Environment Compiler and the Run Controller |
| Transparency log | Append-only record of releases, policy hashes, and reference-value updates |

### 6.1 Contract-driven control plane

The signed multi-part contract is the source of truth for a collaboration. The design compiles it into the training environment, the key-release bindings, the KMS key grants, and the authorization for each run.

| Service | Work |
| --- | --- |
| Contract Manager | Drafting, validation, signatures, and lifecycle |
| Environment Compiler | Turns the contract into a clean-room specification: image, resources, and the configuration supplied after boot |
| Run Controller | Checks each run request against the contract's run templates and tracks run state |
| Policy Binder | On the owner side, dry-runs the contract against that owner's policy and reference values before the owner signs |

The control plane can only request. Each owner's broker still verifies the running environment against that owner's policy. A compromised control plane can launch the wrong environment or deny service. It cannot obtain a key.

### 6.2 Contract parts

Every owner signs the whole bundle, so no party is bound by terms it has not seen.

| Part | Authored by | What it drives |
| --- | --- | --- |
| Parties and identities | All | Owner ids, signing keys, and each owner's broker endpoint |
| Dataset part, one per data owner | That data owner | Dataset ids and version hashes, a KMS key id (never key material), allowed purposes, per-dataset privacy budget, retention |
| Model part | Model owner | Model and weights ids, KMS key id, pipeline reference, output public key |
| Environment part | Proposed by the model owner, approved by all | Image digest and build provenance, allowed TEE platforms and minimum TCB, CPU, GPU, memory, egress rules |
| Run part | All | Allowed run templates, bounds on privacy-relevant parameters, whether the model owner commits private settings, maximum runs, schedule window |
| Release policy part | Each owner | Hash of that owner's release policy and the source of its reference values |
| Output part | All | Allowed artifact types, release constraints, recipient |
| Validity and revocation | All | Not-before and not-after, who may revoke, termination rules |

### 6.3 What the contract compiles into

The owner's KMS holds the KEK. The broker is the only principal allowed to ask it to unwrap a data key. A key grant is scoped to a contract id, the dataset ids named in that contract, and the contract's validity window. The dataset id and contract id are bound as context, so a data key unwrapped for one contract cannot be requested under another. The owner creates the grant when the contract activates and removes it on expiry or revocation. No other party holds an unwrap permission.

The release policy is the gate in front of that grant. The broker calls the KMS only after the policy approves the verified claims. A grant alone never releases a key, and a passing attestation alone never bypasses the grant.

| Artifact | Compiled from | Enforced by | Owned by |
| --- | --- | --- | --- |
| Clean-room spec and init data | Environment part. The contract is bound through report data | Each owner's verifier, by measurements of the image and init data | Control plane for the spec. Owners for the reference values |
| Release policy binding | Release policy parts and dataset parts | Owner broker policy engine | Each owner |
| KMS key grants | Dataset and model parts, validity | Owner KMS or HSM | Each owner |
| Run authorizations | Run part and budgets | Run Controller, and again by each owner broker | Control plane and owners |
| Output release rules | Output part | Clean-room release gate and the model owner's broker | Model owner |
| Storage access grants | Dataset and model parts, plus the run | Owner grant issuer and the owner's storage permissions | Each owner |

### 6.4 Lifecycle

1. **Draft.** The Contract Manager checks the schema and cross-part consistency. Every dataset in a run template exists, every owner has a release-policy part, and the environment part names an image all parties can verify.
2. **Owner review.** Each owner's Policy Binder dry-runs the contract. The owner adds the approved image digest to its own verifier. That action is logged.
3. **Sign.** Every owner signs the contract hash. The signatures and the hash go to the transparency log.
4. **Activate.** Each broker registers the contract. The owner creates the KMS grants.
5. **Provision.** The Environment Compiler turns the environment part into a specification. The room boots from the approved image. Measured init data names only the contract-service identity. The contract bundle, the broker endpoints, and the run authorization are supplied after boot, and the room's code validates them before use.
6. **Authorize a run.** The Run Controller accepts a request only if it fits a template. It issues a signed run authorization with a run id and a run-specification hash.
7. **Release and train.** The orchestrator runs the release protocol and adds the run id and the run-specification hash to the attestation report data. Each broker checks the template and reserves that run's budget.
8. **Output.** The release gate applies the output part before sealing results to the model owner.
9. **Terminate.** Owners remove KMS grants, brokers stop releasing, leases lapse, and the room tears down.

| Decision | Made by | Cannot be overridden by |
| --- | --- | --- |
| Is this environment acceptable for my data? | That owner's broker policy and reference values | The control plane, other owners, the operator |
| Is this run permitted? | The run part, checked by the Run Controller and again by each broker | The operator, or the control plane alone |
| Is the contract still valid? | Each broker, from its own revocation state | The control plane |
| How much privacy budget is left? | That owner's ledger | Any other party |
| Who may read the output? | The output key pinned in the signed contract | The operator |

### 6.5 Reference package

The `can_keys` package that accompanies the draft covers contract signing and hash binding, per-dataset budgets, revocation, the owner broker, and the orchestrator. It also covers run templates, a minimal Run Controller, and binding of the run id and run-specification hash into the report data. Each broker enforces the template, the bounds on privacy-relevant parameters, the commitment to private settings, the run limit, and run-id uniqueness. The model owner's other hyper-parameters are committed by a salted hash, so owners and the control plane never see them.

Not yet in that package: delivery of the private settings sealed through the model owner's broker (the code takes them as an input inside the room), the Environment Compiler, signed run authorizations, and the Policy Binder dry-run.

### 6.6 Owner storage

The data owner, the model owner, and the TSP may each use a different cloud, or on-premises storage.

1. Data stays at home. Nothing is permanently migrated into the TSP's cloud.
2. The storage service is untrusted. Data is encrypted on the client before upload. Provider server-side encryption stays on as defense in depth. It is not the trust boundary.
3. Keys never follow the data. The KEK lives in the owner's own KMS or HSM. Data keys are released only by the owner's broker under attestation.
4. Access is granted per run. The room reaches storage through a short-lived, scoped grant issued by the owner's broker after attestation.
5. The room and the broker use small adapter interfaces, so the same protocol works across providers.

Ciphertext may be cached, encrypted, in the TSP's region. Keys and grants always come from the owner's broker.

Each dataset is split into chunks and each chunk is encrypted with AES-256-GCM under the dataset data key. The chunk index and dataset version are bound as associated data. Use an established streaming construction. Each dataset version has a signed manifest: chunk hashes or a Merkle root, sizes, the schema hash, the wrapped data key, and the KEK id. The dataset part of the contract pins the manifest hash. The room verifies the signature and the hash before reading. One data key covers one dataset or shard. The KEK never leaves the owner's KMS.

The broker returns the wrapped data key and a storage access grant in the same release response, bound to the run. The grant is read-only, prefix-scoped, and short-lived: a pre-signed URL or a temporary credential. The room streams chunks, verifies them against the manifest, and decrypts in TEE memory. Ciphertext is not the secret. Grants limit scraping and egress cost. The environment part may read directly from the owner's store, stage an encrypted copy in the TSP's region, or place the room near the data. Allowed regions are part of the environment part.

| Party | Stores | Key service |
| --- | --- | --- |
| Data owner | Ciphertext chunks, signed manifests, audit-log copies | Owner's KMS or HSM |
| Model owner | Encrypted initial weights and config, a drop box for sealed results | Owner's KMS or HSM |
| TSP | The running room, an optional ciphertext cache, sanitized run metrics | None. The TSP holds no keys |

Results are sealed to the model owner's output key and written through a write-only drop grant (one object name, a size cap, a short lifetime). Checkpoints and scratch are encrypted with a run key that exists only in the TEE and are deleted at teardown. Resuming after a restart is a new run.

A new dataset version is a new manifest and a new data key. KEK rotation re-wraps data keys and leaves the ciphertext in place. Data-key rotation re-encrypts the data. Destroying the KEK and the wrapped data keys makes every copy unreadable, including staged copies.

| Interface | Operations |
| --- | --- |
| ObjectStore | `get_range`, `put`, `list`. Adapters for S3, Azure Blob, GCS, and on-premises |
| AccessGrantIssuer | `issue_read_grant(prefix, ttl, run_id)` and `issue_write_grant(object, max_size, ttl, run_id)`, inside the broker |
| KeyService | `unwrap_dek(dataset_id, wrapped_dek)`. Adapters for AWS KMS, Azure Key Vault or Managed HSM, Cloud KMS, and PKCS#11 |

The environment part lists every endpoint the room may reach: owner brokers, owner storage, and verifiers. All other egress is denied. The measured code derives that allowlist from the validated environment part.

Open items in the draft: chunk sizes and read timing are visible to the storage provider; who pays for cross-cloud transfer belongs in the commercial terms; the TSP's cloud decides which attestation backends are required; the reference package does not yet include the storage layer.

### 6.7 Image approval

The TEE does not stop an unapproved image from booting. It ensures that an unapproved image receives no keys and no data. Approval is each owner's reference values.

| Stage | What happens | Who |
| --- | --- | --- |
| 1. Reproducible build | The image is built from pinned inputs, with an SBOM and build provenance | Image publisher (model owner or TSP) |
| 2. Independent rebuild | Owners, or a party they trust, rebuild from source and compare digests | Each owner or its delegate |
| 3. Reference values | The owner adds the expected measurement. The change is signed, needs two people, and is logged | Each owner |
| 4. Contract pin | The environment part names the digest and the expected measurement. Every owner signs | All parties |
| 5. Boot and attest | Hardware evidence reports the measurements that loaded and the init-data hash | Room and TEE hardware |
| 6. Broker check | The measurement must be in the owner's approved set, and the init data must name the contract service this owner trusts | Each owner broker |
| 7. Ongoing control | On a vulnerability the owner removes the measurement or raises the minimum TCB. New releases stop and leases lapse | Each owner |

The measurement covers the boot chain, a read-only root with integrity checking, the container image by digest, and init data that names the contract service and the egress-enforcement mode. Contract-specific endpoints are not measured. The measured code validates them from the signed contract. Debug is off. There is no SSH and no exec into the guest. Anything loaded after boot is digest-checked, or it falls outside what the owner approved. SNP launch measurement, TDX measurement registers, and Nitro PCRs are mapped to the same claims.

A new image version has a new digest. Mutable tags are never accepted. An owner may approve more than one measurement during a transition. Removing a reference value stops new releases at once. Minimum TCB and security version numbers keep an old vulnerable image revoked.

Approved code is not proven safe code. A bug in an approved image can still leak through outputs. The reference package checks the image against the owner's approved set and requires init data that names the trusted contract service. It uses a mock verifier, so real measurement extraction belongs to the verifier adapter.

## 7. Key hierarchy

| Key | Owner | Location | Purpose | Lifetime |
| --- | --- | --- | --- | --- |
| Owner KEK | Each data or model owner | Owner HSM or KMS | Wraps data keys | Long-term, rotated on a schedule |
| Dataset data key | Data owner | Wrapped, beside the ciphertext | Encrypts a dataset or shard (AES-256-GCM) | Per dataset version |
| Model data key | Model owner | Wrapped, beside the ciphertext | Encrypts initial weights and proprietary config | Per model version |
| Clean-room ephemeral key pair | The room instance | TEE memory only | Receives HPKE-wrapped data keys | Single run |
| Output key | Model owner | Public key shared. Private key in the owner's KMS | Seals the trained model and artifacts | Per engagement |
| Contract signing key | Each participant | Owner HSM | Signs contracts. Never used to encrypt data | Long-term, separate from KEKs |
| Manifest signing key | The owner | The contract signing key | Signs dataset manifests | Same as the signing key |
| Run key | The room | TEE memory only | Checkpoints and scratch | That run |
| Lease secret | Delivered sealed with each release | TEE memory | Renews leases | That release |
| Log signing key | Transparency log | Log service | Signs receipts | Long-term |

Data keys are wrapped to the clean-room ephemeral public key with HPKE (RFC 9180). Development uses a separate KEK namespace so a mock-released key cannot decrypt production data.

## 8. Protocols

### 8.1 Provisioning

The owner generates a data key, encrypts the dataset or model, wraps the data key under the KEK, and stores the wrap with the ciphertext. The owner registers the dataset reference, the terms, and the policy hash. The owner publishes reference values for approved images to their own verifier and records that update. The owner signs the contract that names the dataset, the policy hash, and the approved configuration.

### 8.2 Run-time release

The room has booted with measured init data that names the contract-service identity. It then receives the contract bundle, the broker endpoints, and the run specification. The contract is bound to each request through the report data. A run specification carries a run id, a template id, the public parameters, and a commitment to the private settings.

1. The orchestrator verifies every contract signature, the validity window, and revocation. Any failure terminates the run.
2. It generates `(sk_ccr, pk_ccr)` inside the TEE.
3. For each owner, in parallel, it requests a fresh nonce, obtains evidence whose report data is `H(nonce || pk_ccr || contract_hash || owner_id || run_id || run_spec_hash)`, and sends the evidence, `pk_ccr`, the contract bundle, and the run specification.
4. The broker, through its verifier, checks the hardware signature chain, TCB at or above the owner's minimum, debug disabled, image and init-data measurements, report-data binding, nonce freshness, and, for a GPU run, composite CPU and GPU evidence.
5. The broker evaluates the owner's policy over the verified claims, including contract status.
6. If the dataset has a privacy budget, the broker decrements it in the same transaction as the release.
7. The broker HPKE-wraps the data keys to `pk_ccr`, returns them with a signed receipt, and appends the receipt to the transparency log.
8. The pipeline starts only after every required owner has released. If any owner refuses, the room tears down and zeroizes. A partial release exposes nothing, because released keys exist only in TEE memory.

The model owner uses the same protocol for initial weights and configuration. A data owner is never on the model-key path, and the model owner is never on a data-key path. The model-owner policy also pins the approved pipeline measurement and the permitted output types.

### 8.3 Budget, leases, output, teardown

The budget ledger lives in the owner broker. Reservation and release are one transaction. The default is that budget is consumed at release. A crash after release does not refund it, because the room cannot prove that no information escaped. A refund before any decryption is an explicit owner opt-in. Each owner enforces only their own dataset budget. The contract states how a combined guarantee is computed. That statement is accounting. It is not, by itself, a mathematical privacy proof.

Each release carries a short lease. The orchestrator renews it with each broker during the run. The output gate requires a fresh lease from every owner. A revoked contract or an expired lease blocks output. Revocation cannot recall a key already in TEE memory. It stops further releases and blocks output.

Output sealing:

1. The room encrypts the trained model and artifacts to the model owner's output public key with HPKE.
2. The gate checks the budget used, the allowed artifact types, metric thresholds, and fresh leases.
3. The room produces an output attestation covering the pipeline measurement, the contract hash, the run id, and the output hash. The statement is logged.
4. Only then is the sealed output handed to the model owner. The operator and the cloud see ciphertext.

Teardown zeroizes key material and emits a teardown statement. That statement is best-effort evidence, not proof. KEK rotation re-wraps data keys. Data-key rotation re-encrypts. Reference values and TCB minimums are updated by the owner under a two-person rule and are logged. Raising a TCB minimum revokes the affected platforms immediately.

### 8.4 Broker request checks

The broker authenticates a room by what it proves, not by who it claims to be or where it connects from. The report data is `H(nonce, pk_ccr, contract_hash, owner_id, run_id, run_spec_hash)`. Every failure returns the same `403 release_denied`. The specific reason is written only to the owner's audit log.

| # | Check | If it fails |
| --- | --- | --- |
| 1 | Size, rate, and schema | Rejected before any cryptography |
| 2 | Single-use nonce | Denied |
| 3 | Contract service, signatures, validity, revocation, membership, datasets | Denied |
| 4 | Run template, public-parameter bounds, private-settings commitment, run limit, unused run id | Denied |
| 5 | Hardware signature chain, report-data binding, freshness | Denied |
| 6 | Policy over claims: TEE type, no debug, TCB, approved image, init data naming the trusted contract service | Denied |
| 7 | One transaction: reserve the run slot and the budget, unwrap in the KMS, seal to `pk_ccr`, write the audit entry | Rolled back and denied |

Before production use of this design: bind the TLS channel to the attestation by including a certificate or exporter hash in the report data; replace the mock verifier with an adapter that validates the vendor chain, TCB, and any GPU evidence; use shared nonce, lease, and run stores when running replicas; keep the admin plane behind mTLS, with the two-person rule for policy changes.

### 8.5 Evidence by platform

Field names below are from vendor documentation at the time of the draft. Confirm them before implementing an adapter. The binding digest is 32 bytes. For SEV-SNP and TDX it goes into the 64-byte field, zero-padded or expanded with SHA-512. For Nitro it goes into `user_data` or `nonce`. For Confidential Space it is encoded as a nonce within the allowed length. The verifier recomputes the expected value.

| Platform | Evidence | Binding field |
| --- | --- | --- |
| AMD SEV-SNP | Attestation report, 0x4A0 bytes. VCEK signs it. Chain is VCEK, AMD SEV CA, AMD root | `REPORT_DATA`, 64 bytes, chosen by the guest. Launch measurement is 48 bytes. `HOST_DATA` can carry an init-data digest |
| Intel TDX | Quote v4 from the TD report | `REPORTDATA`, 64 bytes. `MRTD` plus `RTMR0`–`RTMR3`. Debug is a TD attribute bit |
| AWS Nitro Enclaves | CBOR `COSE_Sign1` (ES384), Nitro PKI | `user_data` up to 1,024 bytes, plus nonce and public-key fields. PCR0 image, PCR1 kernel, PCR2 application |
| GCP Confidential Space | OIDC attestation token | `eat_nonce`. Claims include hardware model, debug status, container image digest, and a TCB date |
| Azure confidential containers | Hardware report verified by Microsoft Azure Attestation, which issues a token | Runtime data supplied with the request. The draft did not confirm this field |

Normalized claims: `tee_type`, `debug`, `image_measurement`, `init_data_hash`, `tcb`, `report_data_ok`, `evidence_age`, and, for a GPU run, `gpu_cc_mode`.

Verification steps: parse and reject unknown versions; validate the chain to a pinned vendor root, or the token signature, issuer, audience, and expiry; verify the evidence signature; recompute the binding and compare in constant time; reject a consumed or expired nonce and evidence older than the owner's age limit; check debug flags; check TCB, including that an SNP VCEK's TCB matches the report and that TDX uses current collateral; normalize claims; return the claims, a hash of the raw evidence, the verifier identity and version, and a timestamp.

Reference values come from the owner's build review, per platform and per image, with a version, a signer, and a validity window. A format such as CoRIM can carry them. Updates follow the two-person rule.

When the room uses confidential GPUs, the evidence is composite. GPU evidence uses the same request nonce, the GPU vendor's trust chain, and that vendor's firmware reference values. Some services fold GPU state into their own token. Confirm the current formats before implementing.

The DEPA key-release steps map as follows.

| DEPA step | This design |
| --- | --- |
| Request | The room calls the owner broker's nonce endpoint |
| Challenge | The broker returns a single-use nonce |
| Attestation | The room sends evidence, `pk_ccr`, the contract bundle, and the run specification |
| Response | The broker returns sealed keys, a receipt, and a lease, only if validation succeeds |

The receipt carries a hash of each evidence blob. Raw evidence stays in the owner's storage for that owner's audit period. The receipt also records the verifier version and the reference-value version. If vendor collateral cannot be refreshed and the cache has expired, fail closed.

Launch-time measurement does not prove runtime integrity. Where the platform has runtime registers, the room extends them and the policy includes them. Attestation does not stop side channels. Verifiers can disagree. Each owner relies on its own verifier.

## 9. Policy

Release policy is code, evaluated by the owner broker over verified claims. The contract references it by hash. The control plane never edits an owner's policy. It supplies the fields the policy reads. The sketch below is illustrative. Claim names depend on the verifier.

```
package release
default allow = false
allow {
  input.claims.tee_type != "mock"
  not input.claims.debug_enabled
  input.claims.tcb_svn >= data.min_tcb_svn
  input.claims.image_measurement == data.approved_ccr_images[_]
  input.claims.init_data_hash == data.contract_service_init_data
  input.claims.report_data_bound
  input.claims.nonce_fresh
  input.contract.hash == data.approved_contract_hash
  input.contract.status == "valid"
  input.contract.expires_at > input.now
  input.budget.reserved
}
```

Deny by default. No wildcard measurements. Explicit expiry. Every policy change is a signed, logged event.

## 10. Backends

```
Verifier.verify(evidence, nonce, expected_report_data) -> Claims
KeyReleaseClient.request_key(owner_endpoint, evidence_provider, pk_ccr, contract_bundle, run_spec)
    -> ReleaseReceipt + WrappedKey
```

Policy is evaluated over claims and does not depend on the backend. A backend that cannot produce a required claim fails the policy in production. One owner may release through Azure while another uses Trustee, in the same run.

| Backend | Verifier | Key service | Notes in the draft |
| --- | --- | --- | --- |
| Confidential Containers with Trustee | Trustee Attestation Service and a reference-value service | Trustee KBS | Each owner runs their own instance. If one guest cannot address several brokers, use the orchestrator with a broker client |
| Azure secure key release | Microsoft Azure Attestation | Key Vault Premium or Managed HSM | Aligns with the public DEPA reference |
| GCP Confidential Space | Google attestation | Cloud KMS through workload identity pools | Each party sets its own pool policy |
| AWS Nitro Enclaves | Nitro attestation | KMS with a recipient attestation condition | The draft treats the isolation model as weaker and acceptable only under an explicit owner policy |
| Mock | In-process | Local test KMS | Development only. The production profile refuses to start with it |

Development guardrails: a separate KEK namespace, a `tee_type` claim that production policy rejects for mock, a startup check that fails the production profile if any mock component is configured, and output marked non-production.

## 11. Transparency and operations

The target log is SCITT with a CCF ledger. It records release receipts (owner, contract hash, run id, measurements, nonce, timestamp, budget consumed), policy hashes and policy changes, reference-value and TCB-minimum updates, signed contracts and revocations, and output attestation statements. Each owner runs a monitor that alerts on a release they did not expect.

Operations: KEKs are generated in HSMs with a witnessed ceremony, with a backup in a second HSM or site. Loss of every KEK copy is permanent data loss. The broker and the verifier fail closed. Reference values need two-person approval and are tied to a reproducible build. On a disclosed platform vulnerability, raise the minimum TCB, revoke the affected measurements, and log the change. Playbooks cover broker compromise, registry compromise, and a contract dispute. Each owner monitors release latency, denial reasons, budget consumption, and lease renewals.

## 12. Properties and residual risk

| Property | Enforced by | Residual risk |
| --- | --- | --- |
| Keys usable only inside the attested room | HPKE to `pk_ccr`, bound in the report data | TEE vulnerabilities and side channels |
| Release only for the approved contract | Contract hash in the report data. The contract references the policy hash | Policy bugs. Review and tests |
| No operator or cloud visibility of the model | Output sealed to the model owner's key | Metadata: sizes and timing |
| Replay resistance | Single-use nonces | Verifier clock or nonce-store faults |
| Bounded budget consumption | Atomic reservation in the broker | Composition across datasets is a contract statement |
| Revocation | Leases and the output gate | A key already in memory cannot be recalled |
| Certified code does not exfiltrate | Output gate, budget, reproducible builds, audit | A bug in approved code remains the largest application-layer risk |

The control matrix in the draft groups controls as Implemented, Partial, Planned, or Owner-operated **in the `can_keys` package**. Selected rows:

| Domain | Control | Threats | Status in `can_keys` |
| --- | --- | --- | --- |
| Identity | Admin plane separate from the data plane | T9, T10 | Implemented |
| Identity | Two-person approval for policy changes | T4, T10 | Implemented |
| Identity | mTLS and SPIFFE or OIDC on the admin plane | T9, T10 | Planned |
| Keys | Per-dataset data keys with envelope encryption | T1, T9 | Implemented |
| Keys | HPKE seal to the ephemeral key, with owner, dataset, and contract as context | T1, T5 | Partial. The package still plans the RFC 9180 library |
| Attestation | Single-use nonces | T2 | Implemented |
| Attestation | Report data binds nonce, room key, contract, owner, and run | T2, T5, T15 | Partial. The package uses mock evidence |
| Attestation | Real verifier: vendor chain, TCB, debug off, freshness | T3, T11 | Planned |
| Attestation | TLS channel binding | T15 | Planned |
| Attestation | GPU evidence verification | T3, T11 | Planned |
| Supply chain | Reproducible builds, signed images, digest-only admission | T4, T13 | Planned |
| Data | Chunked encryption, signed manifests, scoped storage grants, encrypted scratch | T1, T6, T14 | Planned |
| Application | Production profile rejects the mock verifier. Fail closed on verifier or KMS failure | T3, T12 | Implemented |
| Privacy | Atomic budget reservation, run templates, output gate, lease expiry | T5–T8 | Implemented in the package |
| Privacy | Certified differentially private training code and membership-inference testing | T6 | Planned |
| Audit | Hash-chained audit log per owner | T10 | Implemented in the package |
| Audit | Transparency log with owner monitors, and a per-run evidence bundle | T4, T9, T10 | Planned |

Remaining gaps the draft names: side channels and memory handling in the Python reference (T1); a shared nonce store for replicas (T2); the real verifier is not built (T3); approved code can still be flawed (T4); cross-owner budget composition is only a contract statement (T7); keys in memory cannot be recalled (T8); the transparency log is not built in the package (T10); the image pipeline is not built (T13); the storage layer is not built (T14); channel binding is planned (T15). The draft records no remaining gap it could name for T5 (wrong contract) or T12 (development mode in production), given the controls above.

## 13. Tests and roadmap

Negative tests: bad signature, stale TCB, debug on, wrong measurement, wrong init data, wrong contract hash, expired or revoked contract, replayed or expired nonce, wrong `pk_ccr` binding, parameters out of bounds, a reused run id, and a private-settings commitment mismatch. Fault injection: one owner refuses, one owner times out, a crash after release, and a broker restart during budget reservation. Concurrency tests on the budget transaction. The draft's suite has 24 tests, including run-template, private-commitment, and contract-independent-measurement cases. Also required: an end-to-end test per backend, a mixed-backend run, and a red-team exercise focused on key exfiltration and output channels.

| Phase | Deliverable |
| --- | --- |
| 0 | Interfaces, mock verifier, production-profile guardrails, protocol and policy schema |
| 1 | Single-owner release on one real backend (Trustee), and the negative test suite |
| 2 | Multi-owner parallel release with the barrier, the model-owner path, and HPKE output sealing |
| 3 | Azure, GCP, and AWS backends, mixed-backend runs, and real verifier adapters. The storage layer is added beside this phase |
| 4 | Atomic budget ledger, leases, and the output release gate |
| 5 | Transparency log, monitors, and runbooks. The Environment Compiler, signed run authorizations, the Policy Binder dry-run, the conformance profile, and sealed delivery of private settings are added beside this phase |

The draft's December 2026 status for the reference package: multi-owner release with an all-or-nothing barrier, atomic budget, leases, the output gate, run templates, run binding, the private-settings commitment, and a contract-independent measurement are done there. The storage layer, the compiler, signed run authorizations, the dry-run, the conformance gate, sealed private settings, and real verifier adapters are not.

## 14. Open questions

1. Can the guest address several broker endpoints, or is the orchestrator with a broker client required?
2. Who hosts reference values for the clean-room image: each owner, or a signed feed that owners may override?
3. Should the default budget rule stay "no refund," and which contracts justify an opt-in refund?
4. How are composite CPU and GPU claims normalized across backends?
5. What is the minimum TCB policy for each platform, and who updates it?
6. How should cross-dataset composition be written in the contract so an owner can check it?
7. Contract-specific endpoints are not measured. What evidence shows an owner that the measured code is enforcing the egress allowlist it derived from the contract?
