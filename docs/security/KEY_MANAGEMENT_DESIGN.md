# Key Management Design Document

Two key systems are documented here. They are not the same key.

**Part 1. Principal-owned DEK and MEK.** The dataset owner holds the data key. The model publisher holds the model key. The Key Orchestrator coordinates release into the clean room and does not decide trust. Start at [Principal-owned DEK and MEK](#principal-owned-dek-and-mek). The longer design, including the threat model, owner storage, and the control matrix, is [Multi-party key management for the confidential clean room](https://blog.dpi-apps.space/security/2026/12/08/multi-party-key-management-ccr/). That note is the design. Part 1 is what this repository runs.

**Part 2. Portal signing keys.** These are the keys a party uses to sign a contract. They are created at registration. Start at [Overview](#overview).

### Contents

**Principal-owned keys and the Key Broker**

- [Principal-owned DEK and MEK](#principal-owned-dek-and-mek)
- [Key release policy](#key-release-policy)
- [Key Orchestrator](#key-orchestrator)
- [Datasets, models, and the clean room](#datasets-models-and-the-clean-room)
- [What each party sets up](#what-each-party-sets-up)
- [How a principal configures the broker and how a key is released](#how-a-principal-configures-the-broker-and-how-a-key-is-released)
- [Contract fields, the broker address, and the file copy](#contract-fields-the-broker-address-and-the-file-copy)
- [Local guest in the training container](#local-guest-in-the-training-container)
- [Post-quantum readiness](#post-quantum-readiness)

**Portal signing keys**

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Key Lifecycle Management](#key-lifecycle-management)
4. [Supported Algorithms](#supported-algorithms)
5. [Configuration Management](#configuration-management)
6. [Security Model](#security-model)
7. [API Design](#api-design)
8. [Database Schema](#database-schema)
9. [Integration Points](#integration-points)
10. [Deployment Considerations](#deployment-considerations)
11. [Monitoring & Auditing](#monitoring--auditing)
12. [Troubleshooting](#troubleshooting)

---

## Principal-owned DEK and MEK

Read this section when a dataset owner and a model publisher hold their own keys. Do it after the contract is signed. Portal **Start training** creates the CAN job and calls the brokers. On the local profile a missing broker URL uses the in-process mock and the recorded report stays **simulated**. `CAN_KEY_RELEASE_PROFILE=production` does not launch the runner until a verified SEV-SNP quote is posted for the job and every owner has a broker URL.

The sections below follow the release itself:

1. [Key release policy](#key-release-policy) — the escrow states.
2. [Key Orchestrator](#key-orchestrator) — who decides trust, and what runs today.
3. [What each party sets up](#what-each-party-sets-up) and [How a principal configures the broker](#how-a-principal-configures-the-broker-and-how-a-key-is-released) — the broker process and the three HTTP calls.
4. [Contract fields, the broker address, and the file copy](#contract-fields-the-broker-address-and-the-file-copy) — which contract fields are a vault reference, which value is the broker URL, and how files enter the job.
5. [Local guest in the training container](#local-guest-in-the-training-container) — the optional path that opens the seal inside the training container.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontFamily': 'ui-sans-serif, system-ui, sans-serif', 'fontSize': '15px', 'primaryColor': '#E7EEF6', 'primaryTextColor': '#1C2834', 'primaryBorderColor': '#1F3A5F', 'lineColor': '#5C6B7A', 'secondaryColor': '#F3EFE6', 'tertiaryColor': '#F7F8FA'}}}%%
flowchart LR
  subgraph Owners["Each owner decides release"]
    direction TB
    TDP["Training Data Provider<br/>DEK broker"]
    TDC["Training Data Consumer<br/>MEK broker"]
  end

  subgraph Room["Clean-room session"]
    direction TB
    API["CAN API<br/>orchestrateOwners"]
    PK["One-run pk_ccr"]
  end

  subgraph Files["File copy, separate from release"]
    direction TB
    HOST["API host<br/>or one deployment store"]
    JOB["Job directory<br/>dataset files"]
  end

  API -->|"POST /nonce, /release"| TDP
  API -->|"POST /nonce, /release"| TDC
  TDP -->|"HPKE seal to pk_ccr"| PK
  TDC -->|"HPKE seal to pk_ccr"| PK
  HOST --> JOB
```

The orchestrator asks each broker on its own. A seal is readable only with that session's private key. One refusal drops every seal from the round. The contract names the dataset and the model. The broker address is `owners[].endpoint` on the orchestrate call.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontFamily': 'ui-sans-serif, system-ui, sans-serif', 'fontSize': '15px', 'actorBkg': '#E7EEF6', 'actorBorder': '#1F3A5F', 'actorTextColor': '#1C2834', 'signalColor': '#1F3A5F', 'signalTextColor': '#1C2834', 'noteBkgColor': '#F3EFE6', 'noteBorderColor': '#1F3A5F'}}}%%
sequenceDiagram
  autonumber
  actor Caller
  participant API as CAN API
  participant DEK as TDP broker
  participant MEK as TDC broker

  Caller->>API: POST /api/can/jcs/jobs
  Note over API: Escrow OPEN, about 10 minutes<br/>Report stays simulated on this path
  Caller->>API: POST .../orchestrate with owners
  par Each owner, on its own
    API->>DEK: POST /nonce then POST /release
    DEK-->>API: DEK sealed to pk_ccr, receipt, lease
  and
    API->>MEK: POST /nonce then POST /release
    MEK-->>API: MEK sealed to pk_ccr, receipt, lease
  end
  API-->>Caller: Receipts only. No key bytes
  Note over API: Both seals recorded, job BOTH_READY
  Caller->>API: POST .../release
  Note over API: Job RELEASED, session RUNNING
```

### Key release policy

Release is a signal on a CAN job, not a copy of the key.

1. Create the job with `POST /api/can/jcs/jobs`. Escrow opens as `OPEN` and expires about **10 minutes** later.
2. Read `GET /api/can/jcs/jobs/{jobId}/attestation` and encrypt the DEK or MEK to `tlsPublicKey` with RSA-OAEP SHA-256. The dataset owner and the model owner each POST `{ "keyType", "attestedPublicKey", "wrappedKey" }` to `POST /api/can/jcs/jobs/{jobId}/key-released`. The API checks the wrap, zeroes the key bytes, and stores the time and the principal id.
3. One signal moves the job to `DEK_RECEIVED` or `MEK_RECEIVED`. Both move it to `BOTH_READY`.
4. `POST /api/can/jcs/jobs/{jobId}/release` is accepted only in `BOTH_READY`. The job becomes `RELEASED` and the clean-room session becomes `RUNNING`. Any other state is rejected.
5. After the deadline the state is `EXPIRED` or `CANCELLED`. A later signal is refused.
6. Portal **Start training** runs the orchestrated release, not this manual escrow. **Deploy for inference** does not run it. The recorded report stays **simulated** until `POST /api/tdc/training/jobs/{jobId}/sev-snp-quote` accepts a real AMD SEV-SNP report. That route checks the VCEK chain against the pinned ARK. When the body includes `expectedReportData`, the report data must match it or the route returns `REPORT_UNBOUND` and does not start the runner.
7. A revoked or expired contract, a replayed nonce, an unbound attestation, or an exhausted release budget (`cap`, `consumed`, `cost`) returns 409 and does not release the key.
8. `POST /api/can/jcs/jobs/{jobId}/seal-output` records sealed ciphertext and a sha256 after both keys are in and the escrow deadline is still open. The API stores the hash and the ciphertext length, not the artifact.
9. Local and dev use `CAN_PRINCIPAL_KEY_MODE=signals` or `mock`. `CAN_KEY_RELEASE_PROFILE=production` refuses that mock at startup. `azure-skr`, `trustee`, `confidential-space`, `nitro-enclave`, and `attested-tls` stay off unless selected. Each one returns a key only after its attestation check. A missing endpoint or quote fails closed.

The orchestrate call in the next sections is how a broker seals the key. It records the same DEK and MEK times. It does not return key bytes to the caller. The direct `key-released` body above is the older signal that posts a wrap the API checks and then zeroes.

### Key Orchestrator

The **Key Orchestrator** is the coordination engine running **inside** the Confidential Clean Room (CCR) Trusted Execution Environment (TEE). It is the conductor of a multi-party handshake: it validates contracts, generates a temporary one-run encryption keypair inside protected memory, talks to **each owner's Key Broker Service (KBS)** independently in parallel, enforces an **all-or-nothing barrier** before training starts, and keeps key leases alive while the job runs.

The **Key Orchestrator does not make trust or release decisions on its own**. Each data owner and model owner runs or configures their own KBS and verifier, and that service decides whether this CCR is trustworthy for their data or model.

**What runs today.** Local and dev stay on the mock KMS (`signals` or `mock`). The API records the release time and stores no key bytes. The clean-room session key is an X25519 key plus an ML-KEM-768 key in the API process. The default seal is `hybrid1.` and needs both private keys to open. `CAN_PQC_MODE=classical` keeps the X25519 HPKE seal. The attestation bundle stays **simulated** until a verified SEV-SNP guest report is stored. `MockOwnerKbs` seals to a `hybrid1.pk` key with that hybrid wrap, seals to an `hpke1.` key with HPKE (RFC 9180, X25519, HKDF-SHA256, AES-128-GCM), and still accepts the older RSA-OAEP wrap. The receipt is Ed25519 and, for this SDK, also ML-DSA-65. It issues a one-minute lease, and renews that lease only while it is still valid. An expired lease blocks sealed output. The receipt is appended to SCITT only when `SCITT_CCF_ENABLED=true` and the ledger returns a claim id. Otherwise the signature stays on the job event and no claim id is invented. `ProductionOwnerKbs` is the owner process. It refuses a mock quote, checks the owner verifier, then seals. `azure-skr`, `trustee`, `confidential-space`, and `nitro-enclave` call their endpoints only after the attestation check and return an encrypted blob. They do not decrypt it. A missing endpoint, root certificate, or quote fails closed. `attested-tls` accepts an HPKE-wrapped key only after `verifySevSnpQuote` succeeds. A GPU measurement string is not a quote. A signed GPU token is verified against the owner's reference. The inventory is [Post-quantum readiness](#post-quantum-readiness).

The running orchestrator is the CAN API method `orchestrateOwners`. The CCRP does not install a second orchestrator service.

#### What the Key Orchestrator does

* **Validates contracts up front.** It checks signatures, validity windows, and revocation status for every contract in the run. If anything fails, it halts.
* **Generates an ephemeral keypair (`sk_ccr`, `pk_ccr`).** One keypair for the run, inside TEE memory. Each owner's KBS wraps its data encryption keys to `pk_ccr`, so only that CCR instance can unwrap them with `sk_ccr`.
* **Drives parallel per-owner requests.** It contacts each owner's KBS on its own. It does not route one owner's keys through another owner's infrastructure.
* **Enforces the all-required barrier.** Training starts only after every required data owner and the model owner have released their keys. If one refuses or times out, the CCR tears down and zeroizes memory.
* **Manages short-lived leases.** It renews key leases with each KBS during the job so a revocation can still block output.

#### How it talks to each owner's KBS

Each owner — data owner A, data owner B, and the model owner as a first-class owner — operates an **Owner Key Domain**: their own KMS or HSM, KBS, verifier, reference values, and release policy.

**1. Challenge and bound attestation**

For each owner `i`, in parallel, the CCR:

1. Requests a fresh single-use nonce `n_i` from `KBS_i`.
2. Generates hardware evidence whose report data binds `n_i`, `pk_ccr`, the `contract_hash`, and `owner_id_i`.
3. Sends the evidence, `pk_ccr`, and the contract bundle to `KBS_i`.

**2. Verification, policy, and budget on the KBS**

`KBS_i`, with its verifier and the contract service, checks:

* **Hardware and TCB.** The hardware signature chain is valid, the TCB version is acceptable, debug mode is off, and the CCR image and init-data measurements match the owner's reference values. GPU runs include composite CPU and GPU evidence.
* **Binding and freshness.** The report data matches the expected binding, and the nonce has not been used.
* **Policy and contract.** The owner's release policy holds: approved contract hash, active contract, unexpired terms, and, for the model owner, the approved pipeline and output types.
* **Privacy budget.** When a budget applies, `KBS_i` reserves it in the same transaction as the release.

**3. Wrapped key, receipt, and log**

* When the checks pass, `KBS_i` wraps the DEKs to `pk_ccr` with HPKE, returns the wrapped keys and a signed release receipt, and appends the receipt to the transparency log.
* Owners can use different backends in one run, for example Trustee for one owner and Azure or GCP for another. The CCR uses one key-release client. Each owner still applies their own policy to the verified claims.

#### Why this shape

* **No cross-owner trust.** A data owner is not on the model-key path. The model owner is not on a data-key path.
* **Fail closed.** If a KBS is down, a policy fails, or a contract is revoked during the run, keys are not released and leases are not renewed, so output stays blocked.
* **Zeroized on exit.** Keys stay in TEE memory for the run and are wiped at teardown.

The CCR calls one owner SDK per owner. The module is `backend/sdk/owner-kbs.js`. `MockOwnerKbs` is the local broker. `HttpOwnerKbsClient` posts `POST {endpoint}/nonce` and `POST {endpoint}/release` to an owner's process. `orchestrateRelease` runs those calls in parallel. If one owner refuses or does not answer, every wrapped key from that round is dropped and the job stays unreleased. `POST /api/can/jcs/jobs/{jobId}/orchestrate` uses the job's clean-room public key and does not return key bytes.

#### Datasets, models, and the clean room

A signed contract is the list the clean room works from. The training data consumer selects one to three datasets and a base model, and names the tech service provider who hosts the room. The orchestrator then asks the owner of each of those assets for a key. The provider hosts the room. The provider does not hold the data key or the model key.

| Asset | Who owns it | Key the broker releases | Who the clean room asks |
|---|---|---|---|
| Dataset | The training data provider on the dataset's `ownerId` | DEK, the data encryption key for that dataset | That provider's Key Broker |
| Base model | The training data consumer who published the model | MEK, the model encryption key | That consumer's Key Broker |
| Clean-room session | Created for this job. The tech service provider hosts it | One-run `sk_ccr` / `pk_ccr` | No broker. This is the room the brokers attest |

`POST /api/can/jcs/jobs` with `contractId` and `ccrProvider` opens the job and a clean-room session in `REQUESTED`. Escrow starts `OPEN` and expires about 10 minutes later. The session id is stored on the job. The attestation bundle and the one-run public key belong to that session. Locally the report stays simulated. On the default path the X25519 private key and the ML-KEM-768 private key stay in the API process under that session id. The API opens a wrapped key only to check the binding, then zeroes those bytes.

The catalog and the contract name the assets. They do not name a broker. `encryption_key_id` and `attestation_policy` on a dataset, and `kmsConfigs` on the contract, are references stored with the row. `POST /api/can/jcs/jobs/{jobId}/orchestrate` does not read `datasetSelections`, `aiModelIds`, or those fields. The caller supplies `owners`:

* One `{ ownerId, keyType: "DEK", endpoint }` for each dataset owner.
* One `{ ownerId, keyType: "MEK", endpoint }` for the model owner.

`endpoint` is `mock` for the local broker, or the base URL of that owner's process (`POST /nonce`, `POST /release`, `POST /lease`). Two datasets from one provider are one data-key owner. Two datasets from two providers are two data-key owners, and each broker is called on its own. The model owner is a separate call.

The job records one data-key time and one model-key time. The orchestrator records those signals only after every owner in the request has returned a key wrapped to `pk_ccr`. One refusal drops the wrapped keys from that round and leaves escrow unchanged. The first accepted data-key signal and the first accepted model-key signal move the job to `BOTH_READY` and the session to `READY`. `POST /api/can/jcs/jobs/{jobId}/release` then moves the job to `RELEASED` and the session to `RUNNING`.

The dataset row can store `metadata.ownerObjectUrl` and `metadata.kbsEndpoint`. The model row can store `metadata.kbsEndpoint` and `metadata.outputObjectUrl`. The dataset form has both dataset fields. When an owner URL is set, the local job downloads that https object and fails the job if the download fails. `CAN_REQUIRE_OWNER_STORAGE=true` refuses a start that is missing an owner object URL or an output URL. A local Docker job that used an owner URL deletes that staged copy when the run finishes, and PUTs `model.bin` to the output URL. A missing file or a refused PUT fails the job. Uploads that do not set an owner URL still land on the API host, and `DATASET_STORAGE_BACKEND` still copies them to one deployment store. A training Job on AKS or GKE requests `nvidia.com/gpu` when the contract sets `gpuCount`. A confidential GPU also requires a node labeled `can.gpu/mode=confidential`. Local Docker refuses a confidential GPU. The attestation report stays simulated until a verified SEV-SNP quote is accepted.

An owner who keeps the key in Azure Key Vault has that owner's broker present the room's Azure Attestation token. Key Vault returns an encrypted blob. `POST /api/can/jcs/jobs/{jobId}/azure-key-release` records that release when `CAN_PRINCIPAL_KEY_MODE=azure-skr`. The blob is not decrypted and is not wrapped again. Portal **Start training** calls `orchestrateOwners` with the broker URL stored on the dataset or model. It does not read a broker URL from the contract.

#### What each party sets up

The Key Orchestrator is the CAN API method `orchestrateOwners`. The CCRP does not install a second orchestrator service. Portal **Start training** calls it. A caller can still create the job and post the owner list. The procedure for each broker is the next section. Broker HTTP checks `X-CAN-Kbs-Caller` against `CAN_KBS_CALLER_TOKEN` when that token is set. A production profile without the token refuses the broker with `KBS_CALLER_REQUIRED`. A local profile without the token still accepts the call. A local Docker run renews http broker leases before it writes the result. Mock leases stay in the API process and are not renewed.

**Training Data Provider.** Run your own data-key broker. `ownerId` is the dataset `ownerId`. `keyType` is `DEK`. The process serves `POST /nonce`, `POST /release`, and `POST /lease` on the base URL you give the caller as `endpoint`. Two of your datasets are one broker. The SDK sample is [backend/sdk/OWNER_KBS.md](../../backend/sdk/OWNER_KBS.md). Mount those three routes on that base URL. `MockOwnerKbs` is the local broker and holds the data key in that process. For guest decrypt, put the raw 32-byte key in `CAN_GUEST_KEY_DIR` as `encodeURIComponent(ownerId)__DEK`. `encryption_key_id` on the dataset row is stored with the row. It is not this URL. `ProductionOwnerKbs` is the production broker. It refuses a mock quote, checks your verifier, then seals. `CAN_KEY_RELEASE_PROFILE=production` refuses the mock broker.

**Training Data Consumer.** Run the same kind of process for the model key. `keyType` is `MEK`. The guest-decrypt file suffix is `__MEK`. This broker is separate from every dataset owner's broker.

**CCRP.** Run this CAN API and the training job. You host the clean-room session. You do not hold the data key or the model key.

1. `POST /api/can/jcs/jobs` with `contractId` and `ccrProvider`. Escrow opens for about 10 minutes. The attestation report on this path stays simulated, and the one-run private key stays in the API process.
2. `POST /api/can/jcs/jobs/{jobId}/orchestrate` with `owners`. Pass one `{ ownerId, keyType: "DEK", endpoint }` for each dataset owner and one `{ ownerId, keyType: "MEK", endpoint }` for the model publisher. `endpoint` is `mock` when that broker is the local mock on this API, or the owner's base URL.
3. One refusal leaves escrow unchanged. When every owner has released, the job is `BOTH_READY`. `POST /api/can/jcs/jobs/{jobId}/release` moves it to `RELEASED`.
4. Contract `kmsConfigs` names a vault. On Azure, `CONTRACT_KMS_ENFORCE=true` checks that vault before the Job is submitted. That check does not select a Key Broker.

#### How a principal configures the broker and how a key is released

Each principal runs a broker beside their own key service. The CAN API does not create that key, and it does not store the key bytes.

**Training Data Provider, data key (DEK).**

1. Keep the dataset key in your own KMS or HSM. The catalog field `encryption_key_id` is a label on the dataset row. It is not the address the orchestrator calls.
2. Run a process that implements `issueNonce()`, `release({ nonce, pkCcr, contract, evidence, budget })`, and `renewLease({ leaseId })`. Mount them as `POST /nonce`, `POST /release`, and `POST /lease` on one base URL. The sample is [backend/sdk/OWNER_KBS.md](../../backend/sdk/OWNER_KBS.md). If you mount the sample under `/kbs`, the `endpoint` you give the caller is that base URL including `/kbs`.
3. Set `ownerId` to the dataset `ownerId` and `keyType` to `DEK`. Two of your datasets share this one broker. A second provider is a second broker.
4. For a local guest run, put the raw 32-byte key in `CAN_GUEST_KEY_DIR` as `encodeURIComponent(ownerId)__DEK`. For any other caller, give them the base URL as `endpoint`.
5. `ProductionOwnerKbs` is the production process. It refuses a mock quote, runs `verifyOwnerEvidence`, then seals the key to `pk_ccr` with HPKE. `CAN_KEY_RELEASE_PROFILE=production` refuses `MockOwnerKbs`.

**Training Data Consumer, model key (MEK).** Use the same three routes with `keyType` `MEK` and a different process from every dataset broker. The local guest file suffix is `__MEK`.

**Release, one owner at a time.** `POST /api/can/jcs/jobs/{jobId}/orchestrate` runs these calls. The HTTP response to that caller has the receipt and no key bytes.

| Step | Request | What must succeed |
|---|---|---|
| 1. Nonce | `POST {endpoint}/nonce` with `{ ownerId, keyType }` | A single-use nonce, valid for two minutes |
| 2. Release | `POST {endpoint}/release` with that nonce, `pkCcr`, `contract`, `evidence`, and `budget` | The quote check for a production broker, then a hybrid seal of the DEK or MEK when `pkCcr` is `hybrid1.pk`, or an HPKE seal when it is `hpke1.`, a signed receipt, and a one-minute lease |
| 3. Lease | `POST {endpoint}/lease` with `{ ownerId, keyType, leaseId }` | A renewal while the lease is still valid. A refusal blocks sealed output |

The orchestrator calls every owner in the `owners` list in parallel. One refusal or a broker that does not answer drops every sealed key from that round and leaves escrow unchanged. When every owner has sealed a key, the job records one `dekReceivedAt` and one `mekReceivedAt` and moves to `BOTH_READY`. `POST /api/can/jcs/jobs/{jobId}/release` is accepted only in that state. It moves the job to `RELEASED` and the session to `RUNNING`.

On the path that runs now, `pk_ccr` is a `hybrid1.pk` key in the API process unless `CAN_PQC_MODE=classical`, and the attestation report stays simulated. A local mock broker can seal without a hardware quote. A production broker refuses that quote.

#### Contract fields, the broker address, and the file copy

The contract names the assets and a vault. It does not carry the broker URL, and it does not carry an owner object URL. The Key Orchestrator cannot discover either value by reading the contract.

| Field | Where it is written | What the orchestrator does with it | What the file copy does with it |
|---|---|---|---|
| `datasetSelections` | Contract. The wizard stores the datasets the Training Data Consumer picked | Not read. The caller copies each dataset `ownerId` into `owners[]` as a DEK entry | The training job copies those dataset ids into the job directory |
| `aiModelIds` | Contract. The selected base model | Not read. The caller adds the model publisher as the MEK entry | The job record lists the model id. There is no model object URL on the model row, and the job does not download a model from the publisher's store |
| `encryption_key_id`, `attestation_policy` | Dataset row | Not read | Not read |
| `environmentSpecs.kms` and `kmsConfigs` | Contract. The wizard copies `provider`, `keyId`, `algorithm`, `rotationPeriod`, `keyName`, and `region`. An OCI contract stores `provider: OCI_VAULT`, `vaultOcid`, and `masterKeyOcid` | Not read. On Azure, `CONTRACT_KMS_ENFORCE=true` requires `kmsConfigs.vaultUrl` and `kmsConfigs.keyId` before an AKS Job is submitted. The wizard default does not set `vaultUrl` | Not read |
| `owners[].endpoint` | Body of `POST /api/can/jcs/jobs/{jobId}/orchestrate`. `mock`, or the owner's base URL | This is the only broker address the release uses | Not used for files |

`POST /api/can/jcs/jobs` takes `contractId` and `ccrProvider`. That creates the job and the clean-room session. It does not contact a broker and it does not copy files.

**Dataset files today.** A Training Data Provider upload is saved at `backend/uploads/datasets/<datasetId>/`. When `DATASET_STORAGE_BACKEND` is `azure-blob`, `aws-s3`, `gcp-gcs`, or `oci-object`, the same upload copies each file into that one deployment store. A local training job then copies the host directory into `backend/local-training/runs/<jobId>/inputs/datasets/<datasetId>/` and mounts it at `/inputs/datasets/<datasetId>`. If the host directory is missing, the job downloads the objects recorded on the dataset row from that same deployment store. A missing CLI, account, or object fails the copy. An AKS or GKE Job uses the cluster the TSP already saved. It does not read a per-owner bucket from the contract.

**Model files today.** The contract's model id is metadata on the job. The trainer does not fetch a model object from a URL on the contract. A model may store `metadata.outputObjectUrl`. A finished local Docker job PUTs `model.bin` to that https URL and fails the job if the PUT is refused.

**Owner-hosted ciphertext.** A dataset may store `metadata.ownerObjectUrl`. Training downloads that https object into the job directory and deletes the staged copy when a local Docker job finishes. `CAN_REQUIRE_OWNER_STORAGE=true` refuses a start that is missing the dataset URL or the model output URL. Chunked AEAD, a signed object manifest, and a per-run storage grant are not built. The local container remains a process on the API host, and the attestation report stays simulated until a verified quote is accepted. The earlier review note is [CAN_GAP_DECISION_MEMO.md](../features/can/CAN_GAP_DECISION_MEMO.md).

`CAN_GUEST_DECRYPT=true` with `CAN_LOCAL_TRAINING_MODE=docker` moves the one-run private keys (`X25519 + ML-KEM-768` by default, or `X25519 + ML-KEM-1024` when `CAN_PQC_PROFILE=level5`) into the training container. The steps are in the next section. Rebuild `contractmanagement/local-trainer:latest` before that run.

## Post-quantum readiness

On 3 December 2026, [RSA said](https://www.rsa.com/news/statements/rsa-statement-on-the-transition-to-post-quantum-cryptography/) it will adopt the NIST post-quantum standards ahead of the published timeline, keep a cryptographic inventory, and avoid a rushed cutover. The same day, [NIST said](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security) ML-KEM and ML-DSA remain the standards to deploy, and that a lattice-research report does not change that. [NIST IR 8547](https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf) (October 2026) deprecates quantum-vulnerable public-key algorithms after 2030 and disallows them under NIST guidance after 2035. Larger RSA or elliptic-curve keys are not a substitute.

The clean-room session publishes a hybrid keypair: `hybrid1.pk.` (`X25519 + ML-KEM-768`, Level 3 default) or `hybrid2.pk.` (`X25519 + ML-KEM-1024`, optional Level 5 via `CAN_PQC_PROFILE=level5`). The owner broker seals the data key or model key so that opening it needs both private keys (`hybrid1.` or `hybrid2.`). The release receipt keeps its Ed25519 signature and adds an ML-DSA-65 (or ML-DSA-87) signature. `CAN_PQC_MODE=classical` leaves the seal on X25519 HPKE for local dev, and is refused in `CAN_KEY_RELEASE_PROFILE=production` unless `CAN_ALLOW_CLASSICAL_IN_PRODUCTION=true`. Contract signing supports `SIGNING_KEY_BACKEND=database|azure-keyvault|azure-mhsm|vault-transit|pkcs11` and optional dual classical + FIPS 204 `ML-DSA-65/87` (`dual1.`, `CAN_DUAL_PQC_SIGNING=true`), requiring both halves to verify.

These paths stay on their current algorithms:

- The older `key-released` call still accepts an RSA-OAEP wrap to `tlsPublicKey`.
- Keycloak sign-in stays RS256 (upstream IdP owned).
- Hardware quotes stay AMD SEV-SNP (`ECDSA-P384` VCEK → `SEV_SNP_ARK_PEM`) and Intel TDX v4 (`ECDSA-P256` PCK → `TDX_ROOT_CA_PEM`), bound via `SHA-512(canonicalJson(nonces) || "|" || pkCcr)` with debug mode refused.
- AES-256-GCM protects the hybrid seals (`hybrid1.` and `hybrid2.`). The older HPKE seal still uses AES-128-GCM.

`CAN_PQC_PROFILE=level5` provides FIPS 203/204 Category 5 parameter strength without claiming CNSA 2.0 compliance certification, FIPS 140-3 HSM validation, or IETF X-Wing standardization. The full inventory is [PQC readiness](PQC_READINESS.md).

#### Local guest in the training container

`CAN_GUEST_DECRYPT=true` together with `CAN_LOCAL_TRAINING_MODE=docker` (or on an Enterprise Linux `OnPrem` Kata CoCo / KVM confidential VM) is the path that decrypts inside the training container. On a standard Docker host without confidential hardware, the container is not a hardware TEE and `reportFormat` stays `SIMULATED`.

1. The image entry is `guest_entry.py`. Rebuild `contractmanagement/local-trainer:latest` after this change. Without `GUEST_DECRYPT=1` that entry starts `train.py`, so portal **Start training** is unchanged.
2. With the flag, the container generates ephemeral `X25519 + ML-KEM-768` (`hybrid1.pk.`) — or `X25519 + ML-KEM-1024` (`hybrid2.pk.`) when `CAN_PQC_PROFILE=level5` — inside guest memory (preferring `liboqs-python` and falling back to pure-Python FIPS 203 `mlkem768_pure.py`) and writes only public keys to `/outputs/guest-public.json`.
3. The API drops its copy of the private keys, then asks each owner broker to seal to that guest hybrid public key. It does not open the wrap. The HTTP orchestrate route still returns no key bytes. The executor writes the sealed keys to `/inputs/guest/sealed-release.json` for this container only.
4. The guest opens the `hybrid2.` / `hybrid1.` / `hpke1.` seals, decrypts `CANSEAL1` files into `$WORK_DIR` (RAM-backed `tmpfs` `/work` on Linux CoCo, `/tmp/guest-plain` on local Docker), zeroes both X25519 and ML-KEM private keys, and starts `train.py` on those files.

A dataset or model file must be a `CANSEAL1` envelope: the line `CANSEAL1`, one JSON line (`alg` `AES-256-GCM`, `nonce`, `keyType`, `ownerId`), then the AES-256-GCM ciphertext. A directory with no envelope stops the job with `GUEST_CIPHERTEXT_REQUIRED`. A mock broker with no key file stops the job with `GUEST_KEY_MISSING` and the container is stopped. Put the raw 32-byte owner key in `CAN_GUEST_KEY_DIR` as `encodeURIComponent(ownerId)__DEK` or `__MEK`. A remote broker uses `CAN_DATASET_KBS_URL` or `CAN_MODEL_KBS_URL`, or `kbsEndpoint` on the row. `CAN_KEY_RELEASE_PROFILE=production` still refuses the mock broker.


## Overview

The Key Management system provides secure generation, storage, and management of digital signing keys for the Contract Management System. It integrates with HashiCorp Vault for secure key storage, Keycloak for authentication and authorization, and supports multiple cryptographic algorithms for different security requirements.

### Scope note (this part is portal signing keys)

This part covers portal signing keys for contract signatures and SCITT records. Those keys are created at registration and managed through the Keycloak-authenticated APIs.

Principal-owned data keys and model keys are [Part 1](#principal-owned-dek-and-mek). The platform does not generate those keys. The release path in code is `backend/services/keyReleaseClient.js`, `backend/services/keyReleasePolicy.js`, and `backend/sdk/owner-kbs.js`.

### Key Features
- **Multi-Algorithm Support**: ECDSA-P256, RSA-2048, RSA-4096
- **Vault Integration**: Secure key storage using HashiCorp Vault
- **User Registration Integration**: Automatic key generation during user registration
- **Existing Key Support**: Import and use user's existing keys
- **Environment-Based Configuration**: Configurable through environment variables
- **Role-Based Access**: Integrated with Keycloak authentication
- **Audit Logging**: Comprehensive logging of all key operations
- **SCITT CCF Integration**: Keys used for immutable signature storage

### Security Requirements
- **Vault Storage**: All private keys stored securely in HashiCorp Vault
- **Access Control**: Only authenticated users can access their keys through backend APIs
- **Frontend Isolation**: Frontend never directly accesses Vault or private keys
- **Audit Trail**: All key operations logged for compliance
- **Key Rotation**: Support for regular key rotation
- **Secure Generation**: Cryptographically secure key generation

---

## Architecture

### System Components

Portal signing keys only. This is not the DEK or MEK path in Part 1. The API is the only component that talks to Vault, the database, Keycloak, and the ledger. The browser receives key metadata.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontFamily': 'ui-sans-serif, system-ui, sans-serif', 'fontSize': '15px', 'primaryColor': '#E7EEF6', 'primaryTextColor': '#1C2834', 'primaryBorderColor': '#1F3A5F', 'lineColor': '#5C6B7A', 'secondaryColor': '#F3EFE6', 'tertiaryColor': '#F7F8FA'}}}%%
flowchart TB
  UI["Portal<br/>Generate, import, list"]
  API["Signing-key API"]

  UI -->|"Session, metadata only"| API

  API --> KC["Keycloak<br/>User and role"]
  API --> Vault["HashiCorp Vault<br/>Private key"]
  API --> DB["Database<br/>Key id, status, public key"]
  API --> Ledger["SCITT CCF<br/>Signature receipt"]
```

### Key Management Service Architecture
```javascript
class KeyManagementService {
  constructor() {
    this.loadConfiguration();
  }

  // Configuration Management
  loadConfiguration() { /* Load from environment variables */ }
  reloadConfiguration() { /* Hot-reload configuration */ }
  getConfiguration() { /* Get current configuration */ }

  // Key Generation
  generateKeyPair(options) { /* Generate new key pair */ }
  generateKeyPairAsync(algorithm) { /* Async key generation */ }

  // Key Management
  generateKeyId() { /* Generate unique key ID */ }
  validateKeyData(keyData) { /* Validate key format */ }

  // Encryption/Decryption
  encryptPrivateKey(privateKey, password) { /* Encrypt private key */ }
  decryptPrivateKey(encryptedData, password) { /* Decrypt private key */ }

  // Signing Operations
  generateSignature(data, privateKey, algorithm) { /* Generate signature */ }
  verifySignature(data, signature, publicKey, algorithm) { /* Verify signature */ }

  // Algorithm Support
  getSupportedAlgorithms() { /* Get supported algorithms */ }
  getAlgorithmInfo(algorithm) { /* Get algorithm information */ }
  getAlgorithmDescription(algorithm) { /* Get human-readable description */ }
}
```

---

## 🔐 Vault Integration

### HashiCorp Vault Setup
The system uses HashiCorp Vault for secure key storage instead of database encryption:

```bash
# Vault Configuration (config.env)
VAULT_ADDR=http://localhost:8200
VAULT_KEYS_PATH=secret/contract-management/keys

# Vault Authentication (secrets.env)
VAULT_TOKEN=<vault-token>
```

### Vault Authentication Methods

#### 1. Token Authentication (Current Implementation)
The backend uses a Vault token for authentication:

```javascript
// Vault Client Configuration
const vault = require('node-vault')({
  apiVersion: 'v1',
  endpoint: process.env.VAULT_ADDR,
  token: process.env.VAULT_TOKEN  // From secrets.env
});
```

#### 2. Cloud KMS Integration
Vault can integrate with cloud KMS services for enhanced security:

##### Azure Key Vault Integration
```javascript
// Azure Key Vault through Vault
const vault = require('node-vault')({
  apiVersion: 'v1',
  endpoint: process.env.VAULT_ADDR,
  token: process.env.VAULT_TOKEN
});

// Enable Azure Key Vault secrets engine
await vault.enableSecretEngine({
  type: 'azure',
  path: 'azure',
  config: {
    subscription_id: process.env.AZURE_SUBSCRIPTION_ID,
    tenant_id: process.env.AZURE_TENANT_ID,
    client_id: process.env.AZURE_CLIENT_ID,
    client_secret: process.env.AZURE_CLIENT_SECRET
  }
});
```

##### AWS KMS Integration
```javascript
// AWS KMS through Vault
const vault = require('node-vault')({
  apiVersion: 'v1',
  endpoint: process.env.VAULT_ADDR,
  token: process.env.VAULT_TOKEN
});

// Enable AWS KMS secrets engine
await vault.enableSecretEngine({
  type: 'aws',
  path: 'aws',
  config: {
    access_key: process.env.AWS_ACCESS_KEY_ID,
    secret_key: process.env.AWS_SECRET_ACCESS_KEY,
    region: process.env.AWS_REGION
  }
});
```

##### Google Cloud KMS Integration
```javascript
// Google Cloud KMS through Vault
const vault = require('node-vault')({
  apiVersion: 'v1',
  endpoint: process.env.VAULT_ADDR,
  token: process.env.VAULT_TOKEN
});

// Enable GCP KMS secrets engine
await vault.enableSecretEngine({
  type: 'gcpkms',
  path: 'gcpkms',
  config: {
    credentials: process.env.GOOGLE_APPLICATION_CREDENTIALS,
    project: process.env.GOOGLE_CLOUD_PROJECT
  }
});
```

##### Oracle Cloud Infrastructure (OCI) KMS Integration
```javascript
// OCI KMS through Vault
const vault = require('node-vault')({
  apiVersion: 'v1',
  endpoint: process.env.VAULT_ADDR,
  token: process.env.VAULT_TOKEN
});

// Enable OCI KMS secrets engine
await vault.enableSecretEngine({
  type: 'oci',
  path: 'oci',
  config: {
    user_ocid: process.env.OCI_USER_OCID,
    tenancy_ocid: process.env.OCI_TENANCY_OCID,
    fingerprint: process.env.OCI_FINGERPRINT,
    private_key_path: process.env.OCI_PRIVATE_KEY_PATH,
    region: process.env.OCI_REGION
  }
});
```

#### 2. Alternative Authentication Methods

##### AppRole Authentication (Recommended for Production)
```javascript
// AppRole Authentication
const vault = require('node-vault')({
  apiVersion: 'v1',
  endpoint: process.env.VAULT_ADDR
});

// Authenticate using AppRole
const result = await vault.approleLogin({
  role_id: process.env.VAULT_ROLE_ID,
  secret_id: process.env.VAULT_SECRET_ID
});

vault.token = result.auth.client_token;
```

##### AWS IAM Authentication
```javascript
// AWS IAM Authentication
const vault = require('node-vault')({
  apiVersion: 'v1',
  endpoint: process.env.VAULT_ADDR
});

// Authenticate using AWS IAM
const result = await vault.awsIamLogin({
  role: process.env.VAULT_AWS_ROLE,
  iam_request_url: process.env.VAULT_AWS_REQUEST_URL,
  iam_request_body: process.env.VAULT_AWS_REQUEST_BODY,
  iam_request_headers: process.env.VAULT_AWS_REQUEST_HEADERS
});

vault.token = result.auth.client_token;
```

##### Kubernetes Authentication
```javascript
// Kubernetes Authentication
const vault = require('node-vault')({
  apiVersion: 'v1',
  endpoint: process.env.VAULT_ADDR
});

// Authenticate using Kubernetes service account
const result = await vault.kubernetesLogin({
  role: process.env.VAULT_K8S_ROLE,
  jwt: process.env.VAULT_K8S_JWT  // From service account token
});

vault.token = result.auth.client_token;
```

### Vault Token Management

#### Token Renewal
```javascript
class VaultKeyService {
  constructor() {
    this.vault = require('node-vault')({
      apiVersion: 'v1',
      endpoint: process.env.VAULT_ADDR,
      token: process.env.VAULT_TOKEN
    });
    this.setupTokenRenewal();
  }

  setupTokenRenewal() {
    // Renew token every 30 minutes
    setInterval(async () => {
      try {
        await this.vault.tokenRenewSelf();
        console.log('✅ Vault token renewed successfully');
      } catch (error) {
        console.error('❌ Failed to renew Vault token:', error);
        // Implement fallback authentication or alert
      }
    }, 30 * 60 * 1000); // 30 minutes
  }
}
```

#### Token Validation
```javascript
async validateVaultConnection() {
  try {
    const result = await this.vault.tokenLookupSelf();
    console.log('✅ Vault connection validated');
    return {
      valid: true,
      token: result.data.id,
      ttl: result.data.ttl,
      renewable: result.data.renewable
    };
  } catch (error) {
    console.error('❌ Vault connection failed:', error);
    return { valid: false, error: error.message };
  }
}
```

### Vault Key Storage Structure
```
secret/contract-management/keys/
├── users/
│   ├── {userId}/
│   │   ├── {keyId}/
│   │   │   ├── private_key    # Encrypted private key
│   │   │   ├── public_key     # Public key (for verification)
│   │   │   ├── metadata       # Key metadata (algorithm, created_at, etc.)
│   │   │   └── status         # Key status (active, revoked, expired)
│   │   └── ...
│   └── ...
└── system/
    ├── encryption_keys/       # System encryption keys
    └── audit_logs/           # Key operation audit logs
```

### Vault Policies and Permissions

#### Contract Management Policy
```hcl
# Vault policy for contract management system
path "secret/contract-management/keys/users/*" {
  capabilities = ["read", "write", "update", "delete"]
}

path "secret/contract-management/keys/system/*" {
  capabilities = ["read", "write", "update", "delete"]
}

# Allow token renewal
path "auth/token/renew-self" {
  capabilities = ["update"]
}

# Allow token lookup
path "auth/token/lookup-self" {
  capabilities = ["read"]
}
```

#### User-Specific Policy (Advanced)
```hcl
# Policy for specific user access
path "secret/contract-management/keys/users/{{identity.entity.id}}/*" {
  capabilities = ["read", "write", "update", "delete"]
}

# Deny access to other users' keys
path "secret/contract-management/keys/users/*" {
  capabilities = ["deny"]
}
```

#### Environment-Specific Configuration
```bash
# Development Environment
VAULT_ADDR=http://localhost:8200
VAULT_TOKEN=hvs.dev.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# Production Environment
VAULT_ADDR=https://vault.company.com
VAULT_ROLE_ID=contract-management-role
VAULT_SECRET_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
VAULT_KEYS_PATH=secret/prod/contract-management/keys
```

### Cloud KMS Integration Options

#### 1. Azure Key Vault Integration
```bash
# Azure Key Vault Configuration
AZURE_SUBSCRIPTION_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_TENANT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_CLIENT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
AZURE_KEY_VAULT_URL=https://your-keyvault.vault.azure.net/
AZURE_KEY_VAULT_KEY_NAME=contract-signing-key
```

**Vault Setup for Azure:**
```bash
# Enable Azure Key Vault secrets engine
vault secrets enable -path=azure azure

# Configure Azure Key Vault
vault write azure/config \
    subscription_id=$AZURE_SUBSCRIPTION_ID \
    tenant_id=$AZURE_TENANT_ID \
    client_id=$AZURE_CLIENT_ID \
    client_secret=$AZURE_CLIENT_SECRET

# Create Azure Key Vault role
vault write azure/roles/contract-management \
    key_name=$AZURE_KEY_VAULT_KEY_NAME \
    key_ops="encrypt,decrypt,sign,verify"
```

#### 2. AWS KMS Integration
```bash
# AWS KMS Configuration
AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY
AWS_REGION=us-east-1
AWS_KMS_KEY_ID=arn:aws:kms:us-east-1:123456789012:key/12345678-1234-1234-1234-123456789012
```

**Vault Setup for AWS:**
```bash
# Enable AWS KMS secrets engine
vault secrets enable -path=aws aws

# Configure AWS KMS
vault write aws/config/root \
    access_key=$AWS_ACCESS_KEY_ID \
    secret_key=$AWS_SECRET_ACCESS_KEY \
    region=$AWS_REGION

# Create AWS KMS role
vault write aws/roles/contract-management \
    credential_type=iam_user \
    policy_document='{
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Action": [
                    "kms:Encrypt",
                    "kms:Decrypt",
                    "kms:Sign",
                    "kms:Verify"
                ],
                "Resource": "'$AWS_KMS_KEY_ID'"
            }
        ]
    }'
```

#### 3. Google Cloud KMS Integration
```bash
# Google Cloud KMS Configuration
GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account-key.json
GOOGLE_CLOUD_PROJECT=your-project-id
GOOGLE_CLOUD_REGION=us-central1
GOOGLE_CLOUD_KEY_RING=contract-management-keys
GOOGLE_CLOUD_CRYPTO_KEY=signing-key
```

**Vault Setup for GCP:**
```bash
# Enable Google Cloud KMS secrets engine
vault secrets enable -path=gcpkms gcpkms

# Configure Google Cloud KMS
vault write gcpkms/config \
    credentials=@/path/to/service-account-key.json \
    project=$GOOGLE_CLOUD_PROJECT

# Create GCP KMS role
vault write gcpkms/roles/contract-management \
    project=$GOOGLE_CLOUD_PROJECT \
    key_ring=$GOOGLE_CLOUD_KEY_RING \
    crypto_key=$GOOGLE_CLOUD_CRYPTO_KEY \
    key_algorithm=EC_SIGN_P256_SHA256
```

#### 4. Oracle Cloud Infrastructure (OCI) KMS Integration
```bash
# OCI KMS Configuration
OCI_USER_OCID=ocid1.user.oc1..xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OCI_TENANCY_OCID=ocid1.tenancy.oc1..xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OCI_FINGERPRINT=xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx
OCI_PRIVATE_KEY_PATH=/path/to/oci-private-key.pem
OCI_REGION=us-ashburn-1
OCI_VAULT_OCID=ocid1.vault.oc1.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OCI_KEY_OCID=ocid1.key.oc1.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

**Vault Setup for OCI:**
```bash
# Enable OCI KMS secrets engine
vault secrets enable -path=oci oci

# Configure OCI KMS
vault write oci/config \
    user_ocid=$OCI_USER_OCID \
    tenancy_ocid=$OCI_TENANCY_OCID \
    fingerprint=$OCI_FINGERPRINT \
    private_key_path=$OCI_PRIVATE_KEY_PATH \
    region=$OCI_REGION

# Create OCI KMS role
vault write oci/roles/contract-management \
    vault_ocid=$OCI_VAULT_OCID \
    key_ocid=$OCI_KEY_OCID
```

### Cloud KMS Service Implementation

#### Unified Cloud KMS Service
```javascript
class CloudKMSService {
  constructor(provider, config) {
    this.provider = provider;
    this.config = config;
    this.vault = require('node-vault')({
      apiVersion: 'v1',
      endpoint: process.env.VAULT_ADDR,
      token: process.env.VAULT_TOKEN
    });
  }

  async initialize() {
    switch (this.provider) {
      case 'azure':
        await this.initializeAzure();
        break;
      case 'aws':
        await this.initializeAWS();
        break;
      case 'gcp':
        await this.initializeGCP();
        break;
      case 'oci':
        await this.initializeOCI();
        break;
      default:
        throw new Error(`Unsupported cloud provider: ${this.provider}`);
    }
  }

  async initializeAzure() {
    await this.vault.enableSecretEngine({
      type: 'azure',
      path: 'azure',
      config: {
        subscription_id: this.config.subscriptionId,
        tenant_id: this.config.tenantId,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret
      }
    });
  }

  async initializeAWS() {
    await this.vault.enableSecretEngine({
      type: 'aws',
      path: 'aws',
      config: {
        access_key: this.config.accessKeyId,
        secret_key: this.config.secretAccessKey,
        region: this.config.region
      }
    });
  }

  async initializeGCP() {
    await this.vault.enableSecretEngine({
      type: 'gcpkms',
      path: 'gcpkms',
      config: {
        credentials: this.config.credentials,
        project: this.config.project
      }
    });
  }

  async initializeOCI() {
    await this.vault.enableSecretEngine({
      type: 'oci',
      path: 'oci',
      config: {
        user_ocid: this.config.userOcid,
        tenancy_ocid: this.config.tenancyOcid,
        fingerprint: this.config.fingerprint,
        private_key_path: this.config.privateKeyPath,
        region: this.config.region
      }
    });
  }

  async encryptKey(keyData, keyId) {
    const path = `${this.provider}/encrypt/contract-management`;
    return await this.vault.write(path, {
      key_id: keyId,
      plaintext: Buffer.from(JSON.stringify(keyData)).toString('base64')
    });
  }

  async decryptKey(encryptedData, keyId) {
    const path = `${this.provider}/decrypt/contract-management`;
    const result = await this.vault.write(path, {
      key_id: keyId,
      ciphertext: encryptedData
    });
    return JSON.parse(Buffer.from(result.data.plaintext, 'base64').toString());
  }
}
```

#### Environment Configuration for Cloud KMS
```bash
# Cloud KMS Provider Selection
CLOUD_KMS_PROVIDER=azure  # Options: azure, aws, gcp, oci, vault

# Azure Key Vault
AZURE_SUBSCRIPTION_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_TENANT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_CLIENT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# AWS KMS
AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY
AWS_REGION=us-east-1

# Google Cloud KMS
GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account-key.json
GOOGLE_CLOUD_PROJECT=your-project-id

# Oracle Cloud KMS
OCI_USER_OCID=ocid1.user.oc1..xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OCI_TENANCY_OCID=ocid1.tenancy.oc1..xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OCI_FINGERPRINT=xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx
OCI_PRIVATE_KEY_PATH=/path/to/oci-private-key.pem
OCI_REGION=us-ashburn-1
```

### Cloud KMS Deployment Considerations

#### 1. Azure Key Vault Deployment
**Advantages:**
- Native Azure integration
- Hardware Security Module (HSM) support
- Compliance certifications (SOC 2, ISO 27001)
- Managed service with high availability

**Configuration:**
```bash
# Azure Key Vault Environment Variables
AZURE_SUBSCRIPTION_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_TENANT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_CLIENT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
AZURE_KEY_VAULT_URL=https://your-keyvault.vault.azure.net/
AZURE_KEY_VAULT_KEY_NAME=contract-signing-key
```

**Vault Integration:**
```bash
# Enable Azure Key Vault secrets engine
vault secrets enable -path=azure azure

# Configure Azure Key Vault
vault write azure/config \
    subscription_id=$AZURE_SUBSCRIPTION_ID \
    tenant_id=$AZURE_TENANT_ID \
    client_id=$AZURE_CLIENT_ID \
    client_secret=$AZURE_CLIENT_SECRET
```

#### 2. AWS KMS Deployment
**Advantages:**
- Native AWS integration
- CloudHSM support for FIPS 140-2 Level 3
- Integration with AWS IAM
- Pay-per-use pricing model

**Configuration:**
```bash
# AWS KMS Environment Variables
AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY
AWS_REGION=us-east-1
AWS_KMS_KEY_ID=arn:aws:kms:us-east-1:123456789012:key/12345678-1234-1234-1234-123456789012
```

**Vault Integration:**
```bash
# Enable AWS KMS secrets engine
vault secrets enable -path=aws aws

# Configure AWS KMS
vault write aws/config/root \
    access_key=$AWS_ACCESS_KEY_ID \
    secret_key=$AWS_SECRET_ACCESS_KEY \
    region=$AWS_REGION
```

#### 3. Google Cloud KMS Deployment
**Advantages:**
- Native GCP integration
- Cloud HSM support
- Integration with Google Cloud IAM
- Global key management

**Configuration:**
```bash
# Google Cloud KMS Environment Variables
GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account-key.json
GOOGLE_CLOUD_PROJECT=your-project-id
GOOGLE_CLOUD_REGION=us-central1
GOOGLE_CLOUD_KEY_RING=contract-management-keys
GOOGLE_CLOUD_CRYPTO_KEY=signing-key
```

**Vault Integration:**
```bash
# Enable Google Cloud KMS secrets engine
vault secrets enable -path=gcpkms gcpkms

# Configure Google Cloud KMS
vault write gcpkms/config \
    credentials=@/path/to/service-account-key.json \
    project=$GOOGLE_CLOUD_PROJECT
```

#### 4. Oracle Cloud KMS Deployment
**Advantages:**
- Native OCI integration
- Hardware Security Module (HSM) support
- Compliance with various standards
- Integration with OCI IAM

**Configuration:**
```bash
# Oracle Cloud KMS Environment Variables
OCI_USER_OCID=ocid1.user.oc1..xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OCI_TENANCY_OCID=ocid1.tenancy.oc1..xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OCI_FINGERPRINT=xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx
OCI_PRIVATE_KEY_PATH=/path/to/oci-private-key.pem
OCI_REGION=us-ashburn-1
OCI_VAULT_OCID=ocid1.vault.oc1.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OCI_KEY_OCID=ocid1.key.oc1.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

**Vault Integration:**
```bash
# Enable Oracle Cloud KMS secrets engine
vault secrets enable -path=oci oci

# Configure Oracle Cloud KMS
vault write oci/config \
    user_ocid=$OCI_USER_OCID \
    tenancy_ocid=$OCI_TENANCY_OCID \
    fingerprint=$OCI_FINGERPRINT \
    private_key_path=$OCI_PRIVATE_KEY_PATH \
    region=$OCI_REGION
```

### Multi-Cloud KMS Support

#### Provider Selection Logic
```javascript
class KeyManagementService {
  constructor() {
    this.provider = process.env.CLOUD_KMS_PROVIDER || 'vault';
    this.cloudKMS = null;
    
    if (this.provider !== 'vault') {
      this.cloudKMS = new CloudKMSService(this.provider, this.getCloudConfig());
    }
  }

  getCloudConfig() {
    switch (this.provider) {
      case 'azure':
        return {
          subscriptionId: process.env.AZURE_SUBSCRIPTION_ID,
          tenantId: process.env.AZURE_TENANT_ID,
          clientId: process.env.AZURE_CLIENT_ID,
          clientSecret: process.env.AZURE_CLIENT_SECRET
        };
      case 'aws':
        return {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
          region: process.env.AWS_REGION
        };
      case 'gcp':
        return {
          credentials: process.env.GOOGLE_APPLICATION_CREDENTIALS,
          project: process.env.GOOGLE_CLOUD_PROJECT
        };
      case 'oci':
        return {
          userOcid: process.env.OCI_USER_OCID,
          tenancyOcid: process.env.OCI_TENANCY_OCID,
          fingerprint: process.env.OCI_FINGERPRINT,
          privateKeyPath: process.env.OCI_PRIVATE_KEY_PATH,
          region: process.env.OCI_REGION
        };
      default:
        return {};
    }
  }

  async storeKey(userId, keyId, keyData) {
    if (this.cloudKMS) {
      // Use cloud KMS for encryption
      const encryptedData = await this.cloudKMS.encryptKey(keyData, keyId);
      return await this.vaultKeyService.storeKey(userId, keyId, {
        ...keyData,
        encryptedData: encryptedData
      });
    } else {
      // Use Vault's built-in encryption
      return await this.vaultKeyService.storeKey(userId, keyId, keyData);
    }
  }
}
```

### Security and Compliance Benefits

#### Cloud KMS Advantages
1. **Hardware Security Modules (HSM)**: All major cloud providers offer HSM-backed key management
2. **Compliance Certifications**: SOC 2, ISO 27001, FedRAMP, and other compliance standards
3. **Audit Logging**: Comprehensive audit trails for compliance requirements
4. **Key Rotation**: Automated key rotation capabilities
5. **Access Control**: Fine-grained access control through cloud IAM
6. **High Availability**: Managed services with 99.9%+ uptime
7. **Geographic Distribution**: Multi-region key storage for disaster recovery

#### Cost Considerations
- **Azure Key Vault**: Pay-per-operation model
- **AWS KMS**: Pay-per-request model with free tier
- **Google Cloud KMS**: Pay-per-operation model
- **Oracle Cloud KMS**: Pay-per-operation model

#### Migration Strategy
1. **Phase 1**: Implement Vault with local storage
2. **Phase 2**: Add cloud KMS integration as secrets engine
3. **Phase 3**: Migrate existing keys to cloud KMS
4. **Phase 4**: Implement cloud-specific features (HSM, compliance)

### Vault Setup and Initialization

#### 1. Local Vault Setup (Development)
```bash
# Start Vault in development mode
vault server -dev -dev-root-token-id="root"

# Set environment variables
export VAULT_ADDR="http://127.0.0.1:8200"
export VAULT_TOKEN="root"

# Enable KV secrets engine
vault secrets enable -path=secret kv-v2

# Create policy
vault policy write contract-management-policy contract-management-policy.hcl

# Create token with policy
vault token create -policy=contract-management-policy
```

#### 2. Production Vault Setup
```bash
# Initialize Vault (first time only)
vault operator init

# Unseal Vault (requires 3 of 5 unseal keys)
vault operator unseal <unseal-key-1>
vault operator unseal <unseal-key-2>
vault operator unseal <unseal-key-3>

# Login with root token
vault auth -method=token token=<root-token>

# Enable KV secrets engine
vault secrets enable -path=secret kv-v2

# Create AppRole
vault auth enable approle
vault write auth/approle/role/contract-management \
    token_policies="contract-management-policy" \
    token_ttl=1h \
    token_max_ttl=4h

# Get Role ID and Secret ID
vault read auth/approle/role/contract-management/role-id
vault write -f auth/approle/role/contract-management/secret-id
```

#### 3. Backend Vault Integration
```javascript
// Vault service initialization
class VaultKeyService {
  constructor() {
    this.vault = require('node-vault')({
      apiVersion: 'v1',
      endpoint: process.env.VAULT_ADDR,
      token: process.env.VAULT_TOKEN
    });
    
    this.keysPath = process.env.VAULT_KEYS_PATH || 'secret/contract-management/keys';
    this.initializeVault();
  }

  async initializeVault() {
    try {
      // Validate Vault connection
      const health = await this.vault.health();
      console.log('✅ Vault connection established');

      // Check if secrets engine is enabled
      const mounts = await this.vault.mounts();
      if (!mounts['secret/']) {
        throw new Error('KV secrets engine not enabled at secret/');
      }

      // Test write/read access
      await this.vault.write(`${this.keysPath}/test`, { test: 'value' });
      await this.vault.read(`${this.keysPath}/test`);
      await this.vault.delete(`${this.keysPath}/test`);
      
      console.log('✅ Vault initialization completed');
    } catch (error) {
      console.error('❌ Vault initialization failed:', error);
      throw error;
    }
  }
}
```

### Vault Service Integration
```javascript
class VaultKeyService {
  constructor() {
    this.vault = new VaultClient({
      endpoint: process.env.VAULT_ADDR,
      token: process.env.VAULT_TOKEN
    });
    this.keysPath = process.env.VAULT_KEYS_PATH || 'secret/contract-management/keys';
  }

  async storeKey(userId, keyId, keyData) {
    const path = `${this.keysPath}/users/${userId}/${keyId}`;
    return await this.vault.write(path, {
      private_key: keyData.privateKey,
      public_key: keyData.publicKey,
      metadata: JSON.stringify(keyData.metadata),
      status: keyData.status || 'active'
    });
  }

  async retrieveKey(userId, keyId) {
    const path = `${this.keysPath}/users/${userId}/${keyId}`;
    const result = await this.vault.read(path);
    return {
      privateKey: result.data.private_key,
      publicKey: result.data.public_key,
      metadata: JSON.parse(result.data.metadata),
      status: result.data.status
    };
  }

  async listUserKeys(userId) {
    const path = `${this.keysPath}/users/${userId}`;
    const result = await this.vault.list(path);
    return result.data.keys || [];
  }

  async revokeKey(userId, keyId) {
    const path = `${this.keysPath}/users/${userId}/${keyId}`;
    return await this.vault.write(path, { status: 'revoked' });
  }
}
```

---

## 👤 User Registration Integration

### Enterprise Key Management Integration
In enterprise scenarios, signing keys are owned and managed by individual parties in their own enterprise or cloud KMS systems. The application provides a secure interface for key registration and signing operations without storing private keys.

#### Key Registration Flow (Enterprise)
```javascript
// User Registration with Enterprise Key Registration
const registerUserWithEnterpriseKey = async (userData, enterpriseKeyInfo) => {
  // 1. Create user in Keycloak
  const keycloakUser = await keycloakService.createUser(userData);
  
  // 2. Create user in local database
  const localUser = await User.create({
    keycloakId: keycloakUser.id,
    name: userData.name,
    email: userData.email,
    partyType: userData.partyType,
    depaId: generateDEPAId(userData.partyType)
  });

  // 3. Register enterprise key (public key only)
  const keyRegistration = await registerEnterpriseKey(localUser.id, enterpriseKeyInfo);

  // 4. Store only public key and metadata
  await UserKey.create({
    userId: localUser.id,
    keyId: keyRegistration.keyId,
    keyType: enterpriseKeyInfo.keyType,
    publicKey: enterpriseKeyInfo.publicKey,
    keyStatus: 'active',
    enterpriseKeyId: enterpriseKeyInfo.enterpriseKeyId,
    enterpriseKMS: enterpriseKeyInfo.kmsProvider,
    createdAt: new Date()
  });

  return { user: localUser, keyId: keyRegistration.keyId };
};
```

### Enterprise Key Registration
```javascript
// Enterprise Key Registration Service
class EnterpriseKeyService {
  async registerEnterpriseKey(userId, keyInfo) {
    const keyId = this.generateKeyId();
    
    // Store only public key and enterprise metadata
    const keyData = {
      keyId,
      userId,
      keyType: keyInfo.keyType,
      publicKey: keyInfo.publicKey,
      enterpriseKeyId: keyInfo.enterpriseKeyId,
      enterpriseKMS: keyInfo.kmsProvider,
      keyStatus: 'active',
      metadata: {
        enterpriseName: keyInfo.enterpriseName,
        kmsProvider: keyInfo.kmsProvider,
        keyLocation: keyInfo.keyLocation,
        keyPurpose: 'contract_signing',
        registeredAt: new Date()
      }
    };

    // Store in database (no private key)
    await UserKey.create(keyData);
    
    return keyData;
  }

  async validateEnterpriseKey(publicKey, keyType) {
    // Validate public key format and type
    return keyManagementService.validatePublicKey(publicKey, keyType);
  }
}
```

### Enterprise Signing Workflows

#### 1. User KMS Credential Configuration

Users provide their cloud KMS credentials through a dedicated configuration interface:

**KMS Configuration Component** (`EnterpriseKMSConfiguration.js`):
- **Provider Selection**: Choose from Azure Key Vault, AWS KMS, Google Cloud KMS, or OCI KMS
- **Credential Input**: Secure form fields for provider-specific credentials
- **Connection Testing**: Validate credentials before saving
- **Key ID Configuration**: Specify the signing key identifier
- **Region/Vault Settings**: Configure location-specific settings

**Credential Storage**:
- **Encrypted Storage**: All credentials encrypted using HashiCorp Vault
- **Secret Naming**: `kms-config-{userId}-{provider}` format
- **Access Control**: User-specific credential access
- **Audit Logging**: Complete credential access tracking

**Supported Cloud Providers**:

*Azure Key Vault:*
```javascript
{
  vaultUrl: 'https://your-vault.vault.azure.net/',
  clientId: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
  clientSecret: 'your-client-secret',
  tenantId: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
}
```

*AWS KMS:*
```javascript
{
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'your-secret-access-key',
  region: 'us-east-1'
}
```

*Google Cloud KMS:*
```javascript
{
  projectId: 'your-project-id',
  location: 'us-central1',
  keyRing: 'contract-management-keys',
  cryptoKey: 'signing-key',
  serviceAccountKey: '{"type": "service_account", ...}'
}
```

*Oracle Cloud KMS:*
```javascript
{
  compartmentId: 'ocid1.compartment.oc1..xxxxxxxx',
  vaultId: 'ocid1.vault.oc1..xxxxxxxx',
  userId: 'ocid1.user.oc1..xxxxxxxx',
  fingerprint: 'xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx:xx',
  privateKey: '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----',
  region: 'us-ashburn-1'
}
```

#### 2. Remote Signing (Recommended for Enterprise)
The application provides signing requests to enterprise systems without accessing private keys:

```javascript
// Enterprise Remote Signing Service
class EnterpriseSigningService {
  async initiateSigningRequest(contractId, userId, keyId) {
    // 1. Get user's enterprise key info
    const userKey = await UserKey.findOne({
      where: { userId, keyId, keyStatus: 'active' }
    });

    if (!userKey || !userKey.enterpriseKeyId) {
      throw new Error('Enterprise key not found');
    }

    // 2. Generate signing request
    const signingRequest = await this.generateSigningRequest(contractId, userKey);

    // 3. Store signing request for tracking
    await SigningRequest.create({
      contractId,
      userId,
      keyId,
      requestId: signingRequest.requestId,
      status: 'pending',
      enterpriseKeyId: userKey.enterpriseKeyId,
      enterpriseKMS: userKey.enterpriseKMS,
      createdAt: new Date()
    });

    // 4. Send signing request to enterprise system
    await this.sendSigningRequestToEnterprise(signingRequest, userKey);

    return signingRequest;
  }

  async generateSigningRequest(contractId, userKey) {
    const contract = await Contract.findByPk(contractId);
    
    // Generate hash for signing
    const contractHash = crypto.createHash('sha256')
      .update(JSON.stringify({
        contractId: contract.contractId,
        contractData: contract.contractData,
        timestamp: Date.now()
      }))
      .digest('hex');

    return {
      requestId: this.generateRequestId(),
      contractId: contract.contractId,
      contractHash,
      publicKey: userKey.publicKey,
      keyType: userKey.keyType,
      enterpriseKeyId: userKey.enterpriseKeyId,
      enterpriseKMS: userKey.enterpriseKMS,
      timestamp: Date.now()
    };
  }

  async sendSigningRequestToEnterprise(signingRequest, userKey) {
    // Send to enterprise signing service
    const enterpriseEndpoint = this.getEnterpriseEndpoint(userKey.enterpriseKMS);
    
    const response = await fetch(`${enterpriseEndpoint}/api/signing/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${await this.getEnterpriseToken(userKey.enterpriseKMS)}`
      },
      body: JSON.stringify(signingRequest)
    });

    if (!response.ok) {
      throw new Error('Failed to send signing request to enterprise');
    }

    return await response.json();
  }
}
```

#### 2. Enterprise Signing Callback
Enterprise systems sign the contract and send back the signature:

```javascript
// Enterprise Signing Callback Handler
router.post('/api/signing/enterprise/callback', async (req, res) => {
  try {
    const { requestId, signature, enterpriseKeyId, timestamp } = req.body;

    // 1. Validate callback authenticity
    if (!await validateEnterpriseCallback(req)) {
      return res.status(401).json({ error: 'Invalid callback' });
    }

    // 2. Find signing request
    const signingRequest = await SigningRequest.findOne({
      where: { requestId, status: 'pending' }
    });

    if (!signingRequest) {
      return res.status(404).json({ error: 'Signing request not found' });
    }

    // 3. Verify signature using stored public key
    const userKey = await UserKey.findOne({
      where: { keyId: signingRequest.keyId }
    });

    const isValid = await keyManagementService.verifySignature(
      signingRequest.contractHash,
      signature,
      userKey.publicKey,
      userKey.keyType
    );

    if (!isValid) {
      return res.status(400).json({ error: 'Invalid signature' });
    }

    // 4. Create SCITT CCF signature claim
    const signatureClaim = {
      type: 'contract_signature',
      data: {
        contractId: signingRequest.contractId,
        signer: signingRequest.userId,
        signature: signature,
        algorithm: userKey.keyType,
        timestamp: timestamp,
        contractHash: signingRequest.contractHash,
        enterpriseKeyId: enterpriseKeyId,
        metadata: {
          system: 'Contract Management System',
          version: '1.0.0',
          enterpriseKMS: userKey.enterpriseKMS
        }
      }
    };

    // 5. Submit to SCITT CCF
    const scittCcfService = require('../services/scittCcfService');
    const scittResult = await scittCcfService.submitClaim(signatureClaim);

    // 6. Update signing request status
    await signingRequest.update({ 
      status: 'completed',
      signature: signature,
      scittClaimId: scittResult.claimId,
      completedAt: new Date()
    });

    res.json({ success: true, scittClaimId: scittResult.claimId });
  } catch (error) {
    console.error('Error processing enterprise signing callback:', error);
    res.status(500).json({ error: 'Failed to process signing callback' });
  }
});
```

#### 3. Enterprise Key Management Integration
```javascript
// Enterprise Key Management Integration
class EnterpriseKeyIntegration {
  async registerEnterpriseKey(userId, keyInfo) {
    // Validate enterprise key format
    if (!this.validateEnterpriseKey(keyInfo)) {
      throw new Error('Invalid enterprise key format');
    }

    // Store only public key and enterprise metadata
    const keyData = {
      userId,
      keyId: this.generateKeyId(),
      keyType: keyInfo.keyType,
      publicKey: keyInfo.publicKey,
      enterpriseKeyId: keyInfo.enterpriseKeyId,
      enterpriseKMS: keyInfo.kmsProvider,
      enterpriseName: keyInfo.enterpriseName,
      keyStatus: 'active',
      metadata: {
        keyLocation: keyInfo.keyLocation,
        keyPurpose: 'contract_signing',
        registeredAt: new Date()
      }
    };

    return await UserKey.create(keyData);
  }

  async validateEnterpriseKey(keyInfo) {
    // Validate public key format
    if (!keyManagementService.validatePublicKey(keyInfo.publicKey, keyInfo.keyType)) {
      return false;
    }

    // Validate enterprise key ID format
    if (!keyInfo.enterpriseKeyId || !keyInfo.kmsProvider) {
      return false;
    }

    return true;
  }

  async getEnterpriseEndpoint(kmsProvider) {
    const endpoints = {
      'azure': process.env.AZURE_KEY_VAULT_ENDPOINT,
      'aws': process.env.AWS_KMS_ENDPOINT,
      'gcp': process.env.GOOGLE_CLOUD_KMS_ENDPOINT,
      'oci': process.env.OCI_KMS_ENDPOINT
    };

    return endpoints[kmsProvider] || process.env.DEFAULT_ENTERPRISE_ENDPOINT;
  }
}
```

### Enterprise Signing API Endpoints

#### Register Enterprise Key
```http
POST /api/signing/enterprise/register
Authorization: Bearer <token>
Content-Type: application/json

{
  "keyType": "ECDSA-P256",
  "publicKey": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----",
  "enterpriseKeyId": "enterprise-key-123",
  "kmsProvider": "azure",
  "enterpriseName": "Acme Corp",
  "keyLocation": "Azure Key Vault"
}
```

#### Initiate Signing Request
```http
POST /api/signing/enterprise/sign
Authorization: Bearer <token>
Content-Type: application/json

{
  "contractId": "CONTRACT-123",
  "keyId": "KEY-456"
}
```

#### Enterprise Signing Callback
```http
POST /api/signing/enterprise/callback
Content-Type: application/json
X-Enterprise-Signature: <enterprise-signature>

{
  "requestId": "REQ-789",
  "signature": "signature-data",
  "enterpriseKeyId": "enterprise-key-123",
  "timestamp": 1640995200000
}
```

---

## 🌐 Frontend Access Pattern

### Frontend Never Directly Accesses Vault
The frontend follows a secure pattern where it never directly accesses Vault or private keys:

```javascript
// Frontend Key Management Flow
class KeyManagementAPI {
  constructor(apiService) {
    this.api = apiService;
  }

  // Frontend only calls backend APIs
  async generateKey(keyType = 'ECDSA-P256') {
    return await this.api.post('/api/signing/keys/generate', { keyType });
  }

  async listKeys() {
    return await this.api.get('/api/signing/keys');
  }

  async importKey(keyData) {
    return await this.api.post('/api/signing/keys/import', { keyData });
  }

  async exportKey(keyId) {
    return await this.api.get(`/api/signing/keys/${keyId}/export`);
  }

  async revokeKey(keyId) {
    return await this.api.delete(`/api/signing/keys/${keyId}`);
  }
}
```

### Backend API Layer
The backend acts as a secure proxy between frontend and Vault:

```javascript
// Backend API - Secure Vault Access
router.post('/keys/generate', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.localUser?.id || req.user.id;
    const { keyType = 'ECDSA-P256' } = req.body;

    // 1. Generate key pair
    const keyData = await keyManagementService.generateKeyPair({
      algorithm: keyType,
      userId
    });

    // 2. Store private key in Vault (secure)
    await vaultKeyService.storeKey(userId, keyData.keyId, keyData);

    // 3. Store only metadata in database
    const userKey = await UserKey.create({
      userId,
      keyId: keyData.keyId,
      keyType: keyData.keyType,
      publicKey: keyData.publicKey, // Only public key in DB
      keyStatus: 'active',
      createdAt: keyData.createdAt
    });

    // 4. Return only safe metadata to frontend
    res.json({ 
      success: true, 
      key: {
        id: userKey.id,
        keyId: userKey.keyId,
        keyType: userKey.keyType,
        keyStatus: userKey.keyStatus,
        createdAt: userKey.createdAt
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to generate key' });
  }
});
```

---

## Key Lifecycle Management

### 1. Key Generation

The private key is stored in Vault. The database row keeps the key id, the status, and the public key. The response to the browser is metadata.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontFamily': 'ui-sans-serif, system-ui, sans-serif', 'fontSize': '15px', 'actorBkg': '#E7EEF6', 'actorBorder': '#1F3A5F', 'actorTextColor': '#1C2834', 'signalColor': '#1F3A5F', 'signalTextColor': '#1C2834', 'noteBkgColor': '#F3EFE6', 'noteBorderColor': '#1F3A5F'}}}%%
sequenceDiagram
  autonumber
  actor User
  participant UI as Portal
  participant API as Signing-key API
  participant KC as Keycloak
  participant Vault as Vault
  participant DB as Database

  User->>UI: Generate signing key
  UI->>API: POST /api/signing/keys/generate
  API->>KC: Validate session
  KC-->>API: User and role
  API->>API: Generate key pair
  API->>Vault: Store private key
  API->>DB: Store key id, status, public key
  API-->>UI: Metadata only
  UI-->>User: Key id and status
```

### 2. Key Access

A list request returns metadata. The private key stays in Vault.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontFamily': 'ui-sans-serif, system-ui, sans-serif', 'fontSize': '15px', 'actorBkg': '#E7EEF6', 'actorBorder': '#1F3A5F', 'actorTextColor': '#1C2834', 'signalColor': '#1F3A5F', 'signalTextColor': '#1C2834'}}}%%
sequenceDiagram
  autonumber
  actor User
  participant UI as Portal
  participant API as Signing-key API
  participant DB as Database

  User->>UI: Open key list
  UI->>API: GET /api/signing/keys
  API->>DB: Read key id, status, public key
  DB-->>API: Metadata rows
  API-->>UI: Metadata only
  UI-->>User: Key list
```

### 3. Key Revocation

Revocation changes the status on the database row. A later signature check rejects that key.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontFamily': 'ui-sans-serif, system-ui, sans-serif', 'fontSize': '15px', 'actorBkg': '#E7EEF6', 'actorBorder': '#1F3A5F', 'actorTextColor': '#1C2834', 'signalColor': '#1F3A5F', 'signalTextColor': '#1C2834'}}}%%
sequenceDiagram
  autonumber
  actor User
  participant UI as Portal
  participant API as Signing-key API
  participant DB as Database

  User->>UI: Revoke key
  UI->>API: DELETE /api/signing/keys/:keyId
  API->>DB: Set key status to revoked
  DB-->>API: Status saved
  API-->>UI: Success
  UI-->>User: Key revoked
```

---

## Supported Algorithms

### ECDSA-P256 (Recommended)
- **Type**: Elliptic Curve Digital Signature Algorithm
- **Curve**: P-256 (prime256v1)
- **Key Size**: 256 bits
- **Security Level**: 128 bits
- **Performance**: Fast
- **Use Case**: Most applications, mobile devices

```javascript
{
  "name": "ECDSA-P256",
  "cryptoConfig": {
    "name": "ec",
    "namedCurve": "prime256v1"
  },
  "description": "Elliptic Curve Digital Signature Algorithm with P-256 curve. Recommended for most use cases."
}
```

### RSA-2048
- **Type**: Rivest-Shamir-Adleman
- **Key Size**: 2048 bits
- **Security Level**: 112 bits
- **Performance**: Moderate
- **Use Case**: Legacy systems, moderate security requirements

```javascript
{
  "name": "RSA-2048",
  "cryptoConfig": {
    "name": "rsa",
    "modulusLength": 2048
  },
  "description": "RSA algorithm with 2048-bit key length. Good balance of security and performance."
}
```

### RSA-4096
- **Type**: Rivest-Shamir-Adleman
- **Key Size**: 4096 bits
- **Security Level**: 150 bits
- **Performance**: Slow
- **Use Case**: High-security applications, long-term storage

```javascript
{
  "name": "RSA-4096",
  "cryptoConfig": {
    "name": "rsa",
    "modulusLength": 4096
  },
  "description": "RSA algorithm with 4096-bit key length. Maximum security but slower performance."
}
```

---

## Configuration Management

### Environment Variables
The key management system is fully configurable through environment variables:

```bash
# Key Management Configuration
KEY_ALGORITHMS=ECDSA-P256,RSA-2048,RSA-4096
DEFAULT_KEY_ALGORITHM=ECDSA-P256
KEY_ID_PREFIX=KEY
KEY_EXPIRY_DAYS=365
KEY_ENCRYPTION_ALGORITHM=aes-256-gcm
KEY_ENCRYPTION_SALT=salt
```

### Configuration Loading
```javascript
loadConfiguration() {
  // Parse supported algorithms from environment
  const algorithmsEnv = process.env.KEY_ALGORITHMS || 'ECDSA-P256,RSA-2048,RSA-4096';
  const supportedAlgorithms = algorithmsEnv.split(',').map(alg => alg.trim());
  
  // Build key algorithms configuration
  this.keyAlgorithms = {};
  
  if (supportedAlgorithms.includes('ECDSA-P256')) {
    this.keyAlgorithms['ECDSA-P256'] = { name: 'ec', namedCurve: 'prime256v1' };
  }
  
  if (supportedAlgorithms.includes('RSA-2048')) {
    this.keyAlgorithms['RSA-2048'] = { name: 'rsa', modulusLength: 2048 };
  }
  
  if (supportedAlgorithms.includes('RSA-4096')) {
    this.keyAlgorithms['RSA-4096'] = { name: 'rsa', modulusLength: 4096 };
  }
  
  // Set other configuration
  this.defaultAlgorithm = process.env.DEFAULT_KEY_ALGORITHM || 'ECDSA-P256';
  this.keyIdPrefix = process.env.KEY_ID_PREFIX || 'KEY';
  this.keyExpiryDays = parseInt(process.env.KEY_EXPIRY_DAYS) || 365;
  this.encryptionAlgorithm = process.env.KEY_ENCRYPTION_ALGORITHM || 'aes-256-gcm';
  this.encryptionSalt = process.env.KEY_ENCRYPTION_SALT || 'salt';
}
```

### Hot Configuration Reload
The system supports hot-reloading of configuration without restart:

```javascript
// Reload configuration from environment variables
keyManagementService.reloadConfiguration();

// Get current configuration
const config = keyManagementService.getConfiguration();
```

---

## Security Model

### Vault-Based Security
Private keys are stored securely in HashiCorp Vault with enterprise-grade security:

```javascript
// Vault provides built-in encryption and access control
class VaultKeyService {
  async storeKey(userId, keyId, keyData) {
    const path = `${this.keysPath}/users/${userId}/${keyId}`;
    
    // Vault handles encryption at rest automatically
    return await this.vault.write(path, {
      private_key: keyData.privateKey,  // Vault encrypts this
      public_key: keyData.publicKey,    // Stored for verification
      metadata: JSON.stringify(keyData.metadata),
      status: keyData.status || 'active'
    });
  }

  async retrieveKey(userId, keyId) {
    const path = `${this.keysPath}/users/${userId}/${keyId}`;
    
    // Vault handles decryption and access control
    const result = await this.vault.read(path);
    return {
      privateKey: result.data.private_key,  // Automatically decrypted
      publicKey: result.data.public_key,
      metadata: JSON.parse(result.data.metadata),
      status: result.data.status
    };
  }
}
```

### Multi-Layer Access Control
1. **Vault Authentication**: Backend authenticates with Vault using tokens
2. **Vault Authorization**: Vault policies control key access by user
3. **Application Authentication**: Keycloak JWT tokens for user authentication
4. **User Isolation**: Users can only access their own keys through backend APIs

### Security Features
- **Vault Encryption**: Enterprise-grade encryption at rest and in transit
- **Access Policies**: Fine-grained access control through Vault policies
- **Audit Logging**: Vault provides comprehensive audit trails
- **Key Rotation**: Easy key rotation with Vault's versioning
- **Secure Generation**: Uses Node.js crypto module for secure key generation
- **Unique Key IDs**: Each key has a unique identifier
- **Key Status Tracking**: Keys can be active, revoked, or expired
- **Last Used Tracking**: Track when keys were last used
- **No Frontend Access**: Frontend never directly accesses Vault or private keys

---

## API Design

### Key Management Endpoints

#### Get Configuration
```http
GET /api/signing/config
Authorization: Bearer <token>

Response:
{
  "success": true,
  "config": {
    "supportedAlgorithms": ["ECDSA-P256", "RSA-2048", "RSA-4096"],
    "defaultAlgorithm": "ECDSA-P256",
    "keyIdPrefix": "KEY",
    "keyExpiryDays": 365,
    "encryptionAlgorithm": "aes-256-gcm",
    "algorithms": [
      {
        "name": "ECDSA-P256",
        "description": "Elliptic Curve Digital Signature Algorithm with P-256 curve. Recommended for most use cases.",
        "info": {
          "name": "ec",
          "namedCurve": "prime256v1"
        }
      }
    ]
  }
}
```

#### List User Keys
```http
GET /api/signing/keys
Authorization: Bearer <token>

Response:
{
  "success": true,
  "keys": [
    {
      "id": 1,
      "keyId": "KEY-abc123-def456",
      "keyType": "ECDSA-P256",
      "keyStatus": "active",
      "createdAt": "2025-01-01T00:00:00Z",
      "lastUsedAt": "2025-01-01T12:00:00Z"
    }
  ]
}
```

#### Generate New Key
```http
POST /api/signing/keys/generate
Authorization: Bearer <token>
Content-Type: application/json

{
  "keyType": "ECDSA-P256"
}

Response:
{
  "success": true,
  "key": {
    "id": 1,
    "keyId": "KEY-abc123-def456",
    "keyType": "ECDSA-P256",
    "keyStatus": "active",
    "createdAt": "2025-01-01T00:00:00Z"
  }
}
```

#### Import Key
```http
POST /api/signing/keys/import
Authorization: Bearer <token>
Content-Type: application/json

{
  "keyData": {
    "keyId": "KEY-imported-123",
    "keyType": "ECDSA-P256",
    "publicKey": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
  }
}

Response:
{
  "success": true,
  "key": {
    "id": 2,
    "keyId": "KEY-imported-123",
    "keyType": "ECDSA-P256",
    "keyStatus": "active",
    "createdAt": "2025-01-01T00:00:00Z"
  }
}
```

#### Delete Key
```http
DELETE /api/signing/keys/:keyId
Authorization: Bearer <token>

Response:
{
  "success": true
}
```

#### Export Key
```http
GET /api/signing/keys/:keyId/export
Authorization: Bearer <token>

Response:
{
  "success": true,
  "keyData": {
    "keyId": "KEY-abc123-def456",
    "keyType": "ECDSA-P256",
    "publicKey": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----",
    "createdAt": "2025-01-01T00:00:00Z"
  }
}
```

---

## Database Schema

### User Keys Table
```sql
CREATE TABLE user_keys (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    key_id VARCHAR(255) NOT NULL UNIQUE,
    key_type VARCHAR(50) NOT NULL,
    public_key TEXT NOT NULL,
    private_key TEXT, -- Encrypted private key
    key_status VARCHAR(20) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMP,
    
    CONSTRAINT fk_user_keys_user_id FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT chk_key_status CHECK (key_status IN ('active', 'revoked', 'expired')),
    CONSTRAINT chk_key_type CHECK (key_type IN ('ECDSA-P256', 'RSA-2048', 'RSA-4096'))
);

-- Indexes
CREATE INDEX idx_user_keys_user_id ON user_keys(user_id);
CREATE INDEX idx_user_keys_key_id ON user_keys(key_id);
CREATE INDEX idx_user_keys_key_status ON user_keys(key_status);
CREATE INDEX idx_user_keys_created_at ON user_keys(created_at);
```

### Signing Events Table
```sql
CREATE TABLE signing_events (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    contract_id INTEGER REFERENCES contracts(id),
    event_type VARCHAR(100) NOT NULL,
    event_data JSONB,
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    
    CONSTRAINT fk_signing_events_user_id FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT fk_signing_events_contract_id FOREIGN KEY (contract_id) REFERENCES contracts(id)
);

-- Indexes
CREATE INDEX idx_signing_events_user_id ON signing_events(user_id);
CREATE INDEX idx_signing_events_contract_id ON signing_events(contract_id);
CREATE INDEX idx_signing_events_event_type ON signing_events(event_type);
CREATE INDEX idx_signing_events_created_at ON signing_events(created_at);
```

---

## Integration Points

### Keycloak Integration
```javascript
// Authentication middleware for key operations
const authenticateKeyAccess = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const user = await keycloakService.validateToken(token);
    
    if (!user.valid) {
      return res.status(401).json({ error: 'Invalid token' });
    }
    
    req.user = user;
    next();
  } catch (error) {
    res.status(401).json({ error: 'Authentication required' });
  }
};
```

### SCITT CCF Integration
```javascript
// Key usage in signature generation
const generateSignature = async (contractData, keyId, userId) => {
  // Get user's key
  const userKey = await UserKey.findOne({
    where: { keyId, userId, keyStatus: 'active' }
  });
  
  if (!userKey) {
    throw new Error('Key not found or inactive');
  }
  
  // Generate signature
  const signature = await keyManagementService.generateSignature(
    contractData,
    userKey.privateKey, // In production, decrypt first
    userKey.keyType
  );
  
  // Submit to SCITT CCF
  const scittResult = await scittCcfService.submitClaim({
    type: 'contract_signature',
    data: {
      contractId: contractData.id,
      signer: userId,
      signature: signature.signature,
      algorithm: signature.algorithm,
      timestamp: signature.timestamp
    }
  });
  
  return scittResult;
};
```

---

## Deployment Considerations

### Environment Configuration
```bash
# Production Environment Variables
KEY_ALGORITHMS=ECDSA-P256,RSA-4096
DEFAULT_KEY_ALGORITHM=ECDSA-P256
KEY_ID_PREFIX=PROD-KEY
KEY_EXPIRY_DAYS=730
KEY_ENCRYPTION_ALGORITHM=aes-256-gcm
KEY_ENCRYPTION_SALT=production-salt-value
```

### Security Considerations
- **Salt Management**: Use strong, unique salt values for encryption
- **Key Rotation**: Implement regular key rotation policies
- **Access Logging**: Enable comprehensive audit logging
- **Backup Security**: Secure backup of encrypted keys
- **HSM Integration**: Consider Hardware Security Module for production

### Performance Considerations
- **Key Caching**: Cache frequently used keys in memory
- **Database Indexing**: Proper indexing for key lookups
- **Algorithm Selection**: Choose appropriate algorithms for performance needs
- **Connection Pooling**: Use database connection pooling

---

## Monitoring & Auditing

### Key Operations Audit
```javascript
// Audit logging for key operations
const logKeyOperation = async (userId, operation, keyId, metadata = {}) => {
  await SigningEvent.create({
    userId,
    eventType: `key_${operation}`,
    eventData: {
      keyId,
      operation,
      timestamp: new Date(),
      ...metadata
    },
    ipAddress: req.ip,
    userAgent: req.get('User-Agent')
  });
};
```

### Monitoring Metrics
- **Key Generation Rate**: Number of keys generated per time period
- **Key Usage Rate**: Number of keys used for signing per time period
- **Key Revocation Rate**: Number of keys revoked per time period
- **Algorithm Distribution**: Distribution of key algorithms in use
- **Error Rates**: Key operation error rates

### Alerting
- **Failed Key Operations**: Alert on failed key generation or access
- **Suspicious Activity**: Alert on unusual key access patterns
- **Key Expiry**: Alert on keys approaching expiry
- **High Usage**: Alert on unusually high key usage

---

## Troubleshooting

### Common Issues

#### Key Generation Failures
```bash
Error: Failed to generate key pair
Solution: Check algorithm configuration and Node.js crypto support
```

#### Key Access Denied
```bash
Error: Key not found or inactive
Solution: Verify key exists and user has access permissions
```

#### Encryption/Decryption Errors
```bash
Error: Invalid key format
Solution: Check encryption algorithm and salt configuration
```

#### Database Connection Issues
```bash
Error: Database connection failed
Solution: Check database connectivity and user permissions
```

### Debug Commands
```bash
# Test key generation
curl -X POST http://localhost:5001/api/signing/keys/generate \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"keyType": "ECDSA-P256"}'

# List user keys
curl -X GET http://localhost:5001/api/signing/keys \
  -H "Authorization: Bearer $TOKEN"

# Get configuration
curl -X GET http://localhost:5001/api/signing/config
```

---

## 📚 References

### Documentation
- [Node.js Crypto Module](https://nodejs.org/api/crypto.html)
- [Web Crypto API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API)
- [ECDSA Specification](https://tools.ietf.org/html/rfc6090)
- [RSA Specification](https://tools.ietf.org/html/rfc8017)

### Standards
- [FIPS 186-4: Digital Signature Standard](https://csrc.nist.gov/publications/detail/fips/186/4/final)
- [RFC 7517: JSON Web Key (JWK)](https://tools.ietf.org/html/rfc7517)
- [RFC 7518: JSON Web Algorithms (JWA)](https://tools.ietf.org/html/rfc7518)

---

**Document Version**: 1.0  
**Last Updated**: 2025-01-11  
**Maintained By**: Contract Management System Team
