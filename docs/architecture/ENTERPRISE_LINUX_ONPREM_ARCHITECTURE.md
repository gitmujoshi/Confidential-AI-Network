# Enterprise Linux On-Premises Architecture (Zero Public Cloud Dependencies)

| | |
|---|---|
| Status | **Phases 1, 2, and 3 shipped** (zero-cloud control plane; `OnPrem` / `LinuxCcr` runner for Kata CoCo K8s & KVM SEV-SNP; air-gapped `AMD_KDS_BASE_URL` / mounted PEM quote collector; `vault-transit` & `pkcs11` signing key backends; production PQC fallback guard; in-guest `hybrid1.` X25519 + ML-KEM-768 keygen & decapsulation; `SHA-512(canonical(nonces) \| pkCcr)` hardware `report_data` binding; offline Intel TDX v4 quote verifier; and `safetensors` checkpoint export). **Phase 4 (full PQC signature transition & CNSA 2.0 Level 5 profile) remains a future target** clearly marked below. |
| Last updated | 10 December 2026 |
| Scope | Running the complete Confidential AI Network (CAN) on enterprise Linux infrastructure using open-source Linux tools, bare-metal confidential hardware, self-hosted key custody, and post-quantum cryptography (PQC) readiness — **as an additive target alongside full support for Azure, GCP, AWS, and OCI**. |
| Out of scope | Payment settlement and regulatory certification. Cloud-specific IaC details remain in their canonical pages ([Deployment Hub](../deployment/README.md), [Multi-Cloud Patterns](../production/MULTI_CLOUD_SECURITY_ARCHITECTURE_PATTERNS.md)). |
| Related canonical docs | [System Architecture](../ARCHITECTURE.md) · [Key Management Design](../security/KEY_MANAGEMENT_DESIGN.md) · [PQC Readiness](../security/PQC_READINESS.md) · [ML Training Design](ML_TRAINING_DESIGN.md) · [UML 4+1 Architecture](UML_4PLUS1_ARCHITECTURE.md) · [Deployment Hub](../deployment/README.md) |

---

## 1. Objective and Non-Goals

**Objective.** Provide a complete engineering specification to deploy and operate the Confidential AI Network (CAN) entirely on enterprise Linux infrastructure—bare metal, private virtualization, or on-premises Kubernetes—with zero runtime dependencies on public cloud services, **while preserving full first-class support for Azure, Google Cloud (GCP), Amazon Web Services (AWS), and Oracle Cloud Infrastructure (OCI)** in the same codebase and control plane.

**Design principles.**

1. **Additive, cloud-neutral pluggability.** Enterprise Linux (`OnPrem`) is added as a peer provider alongside `Local`, `Azure`, `GCP`, `OCI`, and `AWS`. Every existing cloud runner, identity adapter, storage backend, and key-release client remains supported. A single CAN deployment can run entirely cloud-free on Linux, entirely on a public cloud, or in a hybrid multi-party topology (for example, an on-premises Linux data owner collaborating with an Azure AKS or GCP GKE clean room).
2. **Zero public cloud calls required when running on Linux.** In the enterprise Linux profile, identity, databases, object storage, container registries, policy evaluation, key custody, attestation certificate chains, and confidential compute all resolve inside enterprise-controlled Linux infrastructure (including air-gapped networks).
3. **Owner-retained trust.** Each Training Data Provider (TDP) and Training Data Consumer (TDC) operates their own Key Broker Service (KBS) and Hardware Security Module (HSM) or Vault. The CAN control plane coordinates the handshake and stores no raw dataset or model key bytes.
4. **Fail closed everywhere.** A missing kubeconfig, missing Linux Trusted Security Module (TSM) device, unverified hardware quote, unreachable Open Policy Agent (OPA), missing owner storage URL, or exceeded differential-privacy budget halts the job instead of silently downgrading to unattested execution.
5. **Honest maturity separation.** Simulated attestation is never labeled as hardware-verified AMD SEV-SNP, Intel TDX, or Confidential Space. Configuration labels (such as SOX, FedRAMP, or CCPA) remain deployment metadata rather than certifications.

**Non-goals.**

- Claiming Commercial National Security Algorithm Suite 2.0 (CNSA 2.0) compliance out of the box. The default PQC parameter set in this repository is NIST general-purpose Level 3 (`ML-KEM-768` and `ML-DSA-65`); section 5.5 details the upgrade path to Level 5 (`ML-KEM-1024` and `ML-DSA-87`).
- Providing a mathematical privacy proof across the entire platform. Differential privacy (DP) applies to the Opacus DP-SGD text classifier-head path and acts as an enforced budget cap on that job (see [ML Training Design](ML_TRAINING_DESIGN.md)).
- Defending against a compromised CPU silicon vendor root of trust (AMD Root Key or Intel Provisioning Certification Root).

---

## 2. Reference Deployment Topology

An enterprise Linux deployment separates the system into three network and trust zones. Each zone can run on dedicated bare-metal Linux servers or separate on-premises Kubernetes clusters.

```text
+================================================================================+
|  ZONE 1: CAN CONTROL PLANE (Enterprise Linux / On-Premises Kubernetes)         |
|                                                                                |
|  [NGINX / HAProxy]  TLS 1.3 (X25519MLKEM768) + mTLS                            |
|     |--> React Portal (:3000)                                                  |
|     |--> CAN Express API + Key Orchestrator (:5001)                            |
|     |--> DEPA /v1 Gateway Facade (:8000)                                       |
|                                                                                |
|  Supporting Linux Services:                                                    |
|     PostgreSQL 16 (contracts, jobs, Merkle audit tree)   Redis 7 (sessions)    |
|     Keycloak 26+ (OIDC, federated to Enterprise LDAP/AD)                       |
|     Open Policy Agent / open-gmase-opa (:8181)           SPIRE Server (mTLS)   |
|     OpenBao / Vault + PKCS#11 HSM (contract signing)     Local SCITT/CCF (opt) |
|                                                                                |
|  Offline Supply Chain Mirrors (Air-Gap Ready):                                 |
|     Harbor OCI Registry (signed images)   Local AMD KDS / Intel PCCS Cache     |
|     Internal PyPI Wheelhouse              Internal Hugging Face Mirror         |
+================================================================================+
          |  1. Ricardian contract signed (TDP -> TSP)            ^
          |  2. Launch confidential workload (K8s CoCo / KVM)     | 5. Manifest, metrics,
          v                                                       |    audit leaf
+================================================================================+
|  ZONE 2: CONFIDENTIAL CLEAN ROOM — TSP / CCRP (Bare-Metal Linux TEE Hosts)     |
|                                                                                |
|  Hardware: AMD EPYC (SEV-SNP) or Intel Xeon (TDX) + Optional NVIDIA H100/B200  |
|  Host OS:  Linux >= 6.7 (KVM, QEMU 9+, OVMF) + Kata Confidential Containers    |
|                                                                                |
|  +--------------------------------------------------------------------------+  |
|  |  Confidential Guest VM (Encrypted RAM, Measured Boot)                    |  |
|  |  - Linux configfs-tsm (/sys/kernel/config/tsm/report)                    |  |
|  |  - Ephemeral X25519 + ML-KEM-768 keypair generated inside guest RAM      |  |
|  |  - guest_entry.py: collects quote -> unwraps hybrid1. keys -> decrypts   |  |
|  |    data in tmpfs -> runs train.py (PyTorch + Opacus) -> emits manifest   |  |
|  +--------------------------------------------------------------------------+  |
+================================================================================+
          |  3. Quote + hybrid1.pk. (nonce-bound)                 | 4. HTTPS mTLS
          v                                                       v    GET data / PUT model
+================================================================================+
|  ZONE 3: OWNER TRUST DOMAINS (TDP Data Owners & TDC Model Owners — Linux)      |
|                                                                                |
|  [Owner Key Broker Service]   CNCF Trustee KBS or CAN ProductionOwnerKbs       |
|     - Verifies SEV-SNP / TDX quote against pinned AMD ARK / Intel Root         |
|     - Checks measurement allow-list, TCB SPL, debug=0, contract, lease         |
|     - Unwraps DEK/MEK in Owner PKCS#11 HSM / OpenBao                           |
|     - Re-wraps to guest pk_ccr (hybrid1.: X25519 + ML-KEM-768 + AES-256-GCM)   |
|     - Signs release receipt (Ed25519 + ML-DSA-65)                              |
|                                                                                |
|  [Owner Object Storage]       Self-hosted MinIO or Ceph RGW (AES-256-GCM)      |
|     - Serves encrypted datasets via metadata.ownerObjectUrl                    |
|     - Receives trained model via metadata.outputObjectUrl                      |
+================================================================================+
```

---

## 3. Multi-Cloud & On-Premises Compatibility Matrix

Enterprise Linux (`OnPrem`) sits beside `Local`, `Azure`, `GCP`, `OCI`, and `AWS` behind the same contract, key-release, and storage interfaces. Every public cloud path remains supported.

### 3.1 Unified Provider Matrix (Preserving Azure, GCP, AWS, and OCI)

| Surface | Enterprise Linux (`OnPrem`) | `Local` | `Azure` | `GCP` | `OCI` | `AWS` |
|---|---|---|---|---|---|---|
| **Training runner** (`trainingExecutionRouter.js`) | `linux-ccr` (`linux-coco-k8s` / `linux-kvm-snp`, **shipped**) | `local-docker`, `local-native`, `local-mlx` (**shipped**; local only) | `azure-ccr` — existing AKS cluster (**shipped**) | `gcp-ccr` — existing GKE cluster (**shipped**) | `oci-oke-job` — existing OKE runner scaffold (**shipped**; does not submit K8s Job) | HTTP `501` (**shipped**; creates no `TrainingJob`; Nitro CCR slot preserved) |
| **Human IdP** (`AUTH_PROVIDER`) | `keycloak` (LDAP/AD federated, **shipped**) | `keycloak` (**shipped**) | `entra` or `keycloak` (**shipped**) | `gcp-identity` (**shipped**) | `oci-iam` (**shipped**) | `cognito` (**shipped**) |
| **Contract signing** (`SIGNING_KEY_BACKEND`) | `vault-transit` / `pkcs11` (**shipped** in `signingKeyService.js`), `database` (**shipped**) | `database` (**shipped**) | `azure-keyvault` / `azure-mhsm` (**shipped**) | `database` today; Cloud KMS hook | `database` today; OCI Vault hook | `database` today; AWS KMS hook |
| **Attested key release** (`CAN_PRINCIPAL_KEY_MODE` / owner broker) | `ProductionOwnerKbs` (`hybrid1.`), `trustee`, `attested-tls` (**shipped**) | `mock` / `signals` (refused in production), `ProductionOwnerKbs` (**shipped**) | `azure-skr` (Key Vault / MHSM, **shipped**) | `confidential-space` (**shipped**) | `trustee` / `ProductionOwnerKbs` (**shipped**) | `nitro-enclave` (**shipped** in `cloudKeyRelease.js`) |
| **Storage backend** (`DATASET_STORAGE_BACKEND` & owner URLs) | MinIO / Ceph RGW via HTTPS `ownerObjectUrl` / `outputObjectUrl` (**shipped**) | `local` or HTTPS owner URL (**shipped**) | `azure-blob` or HTTPS owner URL (**shipped**) | `gcp-gcs` or HTTPS owner URL (**shipped**) | `oci-object` or HTTPS owner URL (**shipped**) | `aws-s3` or HTTPS owner URL (**shipped**) |
| **Secrets injection** | `secrets.env`, OpenBao / Vault Agent, External Secrets Operator | `secrets.env` | Azure Key Vault + External Secrets | GCP Secret Manager + External Secrets | OCI Vault + External Secrets | AWS Secrets Manager + External Secrets |

**Cross-environment hybrid runs.** Because owner brokers speak plain HTTPS (`/nonce`, `/release`, `/lease`) with `hybrid1.` (`X25519 + ML-KEM-768`) wraps and datasets use standard HTTPS `ownerObjectUrl` / `outputObjectUrl`, participants do not have to be on the same cloud or on-premises:
- A data owner (TDP) can hold datasets on enterprise Linux MinIO and keys in an on-premises PKCS#11 HSM while the clean room (TSP) runs on an existing Azure AKS or GCP GKE cluster.
- Conversely, an on-premises bare-metal Linux SEV-SNP clean room can train on datasets hosted by a TDP on AWS S3, Azure Blob, GCP GCS, or OCI Object Storage (via HTTPS pre-signed URLs) and release keys from cloud KMS or Trustee brokers.

### 3.2 What Runs Without Public Cloud Today vs. Target Additions

| Capability | Status in this repository today | Target addition for enterprise Linux production |
|---|---|---|
| Portal, CAN API, DEPA `/v1` gateway | **Shipped** — Node.js 20, React, Express, zero cloud SDK required | Package behind `nginx`/`HAProxy` with TLS 1.3 hybrid PQC (`X25519MLKEM768`) |
| Relational store & Merkle audit log | **Shipped** — PostgreSQL + built-in Merkle provenance tree | Enterprise HA PostgreSQL (Patroni + pgBackRest) with TLS |
| Human identity & RBAC | **Shipped** — self-hosted Keycloak (`KEYCLOAK_ENABLED=true`) for TDP, TDC, TSP, AppAdmin, Auditor | Federate Keycloak to enterprise LDAP/Active Directory; plan OIDC ML-DSA upgrade |
| Policy enforcement gate | **Shipped** — self-hosted OPA (`open-gmase-opa`, fail-closed) | Run HA OPA sidecar or cluster service with signed Rego bundles |
| Owner object storage | **Shipped** — HTTPS `GET` (`ownerObjectUrl`) and `PUT` (`outputObjectUrl`), `CAN_REQUIRE_OWNER_STORAGE=true` | Point URLs at self-hosted MinIO or Ceph RGW with mTLS and short-lived pre-signed grants |
| Owner Key Broker & PQC seal | **Shipped** — `ProductionOwnerKbs`, `HttpOwnerKbsClient`, hybrid X25519 + ML-KEM-768 (`hybrid1.`), Ed25519 + ML-DSA-65 receipts, `releaseTrusteeKey` for CNCF Trustee | Wire owner HSM/OpenBao unwrap into `ProductionOwnerKbs` and add in-guest ML-KEM decapsulation |
| SEV-SNP report verification | **Shipped** — offline `verifySevSnpQuote` (`backend/services/sevSnpQuote.js`) against pinned `SEV_SNP_ARK_PEM`; `configfs-tsm` reader in `training/azure_guest_quote.py` | Generalize quote collector to read local KDS cache (`AMD_KDS_BASE_URL`), bind `report_data` to broker nonces + `pk_ccr`, and add Intel TDX verifier |
| Confidential compute runner | **Partial** — `Local` runs host Docker/native/MLX; Kubernetes runners are bound to `Azure`, `GCP`, `OCI` | Add `LinuxCcr` / `OnPrem` runner supporting on-premises Kubernetes + Kata CoCo and direct KVM/QEMU SEV-SNP |
| Contract signing key custody | **Partial** — `database` (cloud-free) or `azure-keyvault` / `azure-mhsm` | Add `SIGNING_KEY_BACKEND=vault-transit` (OpenBao/Vault) and `SIGNING_KEY_BACKEND=pkcs11` (enterprise HSM) |
| ML training & provenance | **Shipped** — `train.py`, `ml_metadata.py` (`run_manifest.json`, Wilson CI, fail-closed DP budget gate) | Upgrade `torch>=2.6` (CVE-2025-32434), hash-lock requirements, mirror Hugging Face weights internally |

---

## 4. Required Linux Tools, Services, and Libraries

### 4.1 Hardware, Firmware, and Linux OS Prerequisites

| Component | Requirement / Recommended Stack | Role |
|---|---|---|
| **CPU (Confidential Compute)** | **AMD EPYC 9004 (Genoa) / 9005 (Turin) / 7003 (Milan)** with SEV-SNP enabled in BIOS, or **Intel 4th/5th Gen Xeon** with Intel TDX | Hardware memory encryption, integrity protection, and signed attestation reports |
| **GPU (Optional Confidential AI)** | **NVIDIA H100 / H200 / B200** in Confidential Computing (CC) mode (`nvidia-smi conf-compute`) | Encrypted PCIe bounce buffers and hardware-signed GPU attestation reports |
| **Host Linux Distribution** | RHEL 9.4+, Ubuntu 24.04 LTS, or SLES 15 SP6 | Enterprise-supported base OS |
| **Host & Guest Linux Kernel** | **Linux >= 6.7** (6.8+ or 6.12 LTS recommended) | Native `configfs-tsm` (`/sys/kernel/config/tsm/report`) unified attestation ABI for both SEV-SNP and TDX; upstream KVM SEV-SNP host support (merged in 6.11; backported in enterprise distros) |
| **Hypervisor & Virtual Firmware** | **KVM**, **QEMU >= 9.0**, **OVMF / EDK2** (measured confidential build), **libvirt >= 10.0** | Launching measured confidential VMs |
| **Linux Security Modules** | **SELinux** (enforcing) or **AppArmor**, **seccomp-bpf**, **cgroups v2**, **dm-verity** / **LUKS2** | Host hardening, rootfs integrity for guest images, and encrypted local scratch |

### 4.2 Control-Plane, Identity, Storage, and Orchestration Tools

| Layer                                    | Tool / Service                                                                                    | Recommended Version                 | Purpose                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **API & Portal Runtime**                 | Node.js LTS, npm, React                                                                           | Node 20 LTS or 22 LTS               | Runs CAN API (`:5001`), DEPA `/v1` gateway (`:8000`), and builds static portal assets                                    |
| **Reverse Proxy & TLS Termination**      | **NGINX** or **HAProxy** (compiled against OpenSSL 3.5+)                                          | NGINX 1.27+ / HAProxy 3.0+          | Ingress TLS 1.3 with hybrid PQC (`X25519MLKEM768`) and mTLS termination                                                  |
| **Database**                             | **PostgreSQL** (+ Patroni, pgBackRest)                                                            | PostgreSQL 15 or 16                 | Contracts, training jobs, datasets, models, Merkle audit tree, Keycloak DB                                               |
| **Session & Cache Store**                | **Redis** or **Valkey**                                                                           | Redis 7.x / Valkey 8.x              | Session management and rate limiting                                                                                     |
| **Human Identity Provider**              | **Keycloak**                                                                                      | 26.x                                | OIDC/OAuth2 authentication, RBAC (`TDP`, `TDC`, `TSP`, `AppAdmin`, `Auditor`), enterprise LDAP/AD federation             |
| **Workload Identity**                    | **SPIFFE / SPIRE** (`spire-server`, `spire-agent`)                                                | 1.10+                               | Short-lived X.509 SVIDs for service-to-service mTLS across control plane, brokers, and storage                           |
| **Policy Engine**                        | **Open Policy Agent (OPA)**                                                                       | 0.68+                               | `open-gmase-opa` policy gate (`:8181`) authorizing contract and training side effects                                    |
| **Container Runtime & Orchestrator**     | **containerd** + **Kubernetes** (`kubeadm`, **RKE2**, or **OpenShift**) or **Podman** + `systemd` | Kubernetes 1.30+                    | Control-plane hosting and confidential workload scheduling                                                               |
| **Confidential Containers**              | **Kata Containers** + **Confidential Containers (CoCo)** (`kata-qemu-snp` / `kata-qemu-tdx`)      | CoCo 0.10+ / Kata 3.8+              | Runs standard OCI training containers inside hardware-isolated SEV-SNP or TDX micro-VMs                                  |
| **Key Broker (Option A — Standard)**     | **CNCF Trustee** (`kbs` + `attestation-service` + `rvps`)                                         | 0.10+                               | Attestation-gated key release; already supported by `releaseTrusteeKey` in `backend/services/cloudKeyRelease.js`         |
| **Key Broker (Option B — Embedded SDK)** | CAN `ProductionOwnerKbs` (`backend/sdk/owner-kbs.js`)                                             | Repo current                        | Lightweight Node.js owner broker with native `hybrid1.` ML-KEM-768 seal, Ed25519+ML-DSA-65 receipts, and 1-minute leases |
| **Secrets & Signing Engine**             | **OpenBao** (Linux Foundation) or **HashiCorp Vault**                                             | OpenBao 2.1+ / Vault 1.17+          | Transit signing engine, dynamic credentials, PKI CA, and External Secrets Operator backend                               |
| **Hardware Security Module**             | Enterprise **PKCS#11 HSM** (Thales Luna, Utimaco, YubiHSM 2; **SoftHSMv2** for dev/CI)            | PKCS#11 v3.0 / v3.2                 | Non-extractable owner KEKs and party contract signing keys                                                               |
| **Owner Object Storage**                 | **MinIO** or **Ceph RGW**                                                                         | Current LTS                         | Self-hosted S3-compatible / HTTPS storage serving `ownerObjectUrl` and receiving `outputObjectUrl`                       |
| **Container & Artifact Registry**        | **Harbor** (+ **Cosign** / Sigstore)                                                              | Harbor 2.11+                        | Air-gapped OCI registry with vulnerability scanning, digest pinning, and image signature verification                    |
| **Attestation CLI & Cert Cache**         | `snpguest`, `sevctl` (AMD), **Intel DCAP PCCS** (TDX), **NVIDIA** `nvtrust`                       | Latest stable                       | Host firmware checks, offline VCEK/ASK/ARK caching, TDX PCK caching, and GPU attestation                                 |
| **Transparency Ledger (Optional)**       | Self-hosted **SCITT / CCF** (or local Linux CCF node)                                             | Optional (`SCITT_CCF_ENABLED=true`) | Append-only transparency receipts for approvals and key-release events                                                   |
| **Observability**                        | **Prometheus**, **OpenTelemetry Collector**, **Grafana**, **Loki**                                | Current LTS                         | Metrics scraping, structured log aggregation, and SLO alerting                                                           |

### 4.3 Cryptographic, PQC, and ML Libraries

#### Control plane and owner broker (Node.js)

| Library / Package | Role | Notes |
|---|---|---|
| `@noble/post-quantum` (`0.8.0`, bundled via `npm run build:pqc` to `backend/services/vendor/ml-kem.js` and `ml-dsa.js`) | `ML-KEM-768` (FIPS 203) key encapsulation and `ML-DSA-65` (FIPS 204) signatures | **Shipped today.** Pure JS, audited, zero native build toolchain needed |
| Node.js built-in `crypto` (backed by OpenSSL 3.x) | X25519, Ed25519, ECDSA-P384 (SEV-SNP quote verification), HKDF-SHA256, AES-256-GCM, SHA-256/SHA-512 | **Shipped today.** Upgrade Node/OpenSSL runtime to OpenSSL 3.5+ for native FIPS 203/204 TLS |
| `pkcs11js` or `graphene-pk11` | PKCS#11 bridge to enterprise Linux HSM shared libraries (`.so`) | **Design target** for `SIGNING_KEY_BACKEND=pkcs11` and owner HSM KEK unwrap |
| `node-vault` or standard `https` client | OpenBao / Vault Transit signing and KV/unwrap calls | **Design target** for `SIGNING_KEY_BACKEND=vault-transit` |

#### Transport layer (Linux OS)

| Library / Package                                 | Role                                                                                                | Notes                                                                             |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **OpenSSL >= 3.5** (native FIPS 203/204/205)      | System TLS 1.3 hybrid key exchange (`X25519MLKEM768` / `SecP256r1MLKEM768`) and ML-DSA certificates | Preferred on RHEL 10 / Ubuntu 25+ / custom NGINX builds                           |
| `liboqs` **+** `oqs-provider` (Open Quantum Safe) | Drop-in OpenSSL 3.0–3.4 provider enabling `X25519MLKEM768` and `mldsa65`                            | Required when enterprise Linux ships OpenSSL 3.0–3.2 (e.g., RHEL 9, Ubuntu 24.04) |

#### Confidential training guest (Python inside container / VM)

| Library / Package                                                      | Version / Requirement                                                        | Role                                                                                                                |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `cryptography`                                                         | `>= 43.0.3`                                                                  | X25519, AES-256-GCM, HKDF-SHA256 (`CANSEAL1` and HPKE in `guest_key.py`)                                            |
| `liboqs-python` (with compiled `liboqs.so`) or `kyber-py` / `pqcrypto` | Audited C-backed `liboqs >= 0.12` preferred                                  | **Design target:** in-guest `ML-KEM-768` keygen and decapsulation so `sk_mlkem` stays inside confidential guest RAM |
| `torch` / `torchvision`                                                | `2.2.2` today; **upgrade to** `>= 2.6.0` **recommended**                     | Model training (`torch>=2.6` resolves CVE-2025-32434 in `torch.load`)                                               |
| `safetensors`                                                          | `>= 0.4.5`                                                                   | Safe tensor serialization (avoids `pickle` deserialization attacks)                                                 |
| `opacus`                                                               | `1.5.2` (compat-tested with `torch`)                                         | Differentially private SGD (DP-SGD) with Rényi DP (`rdp`) accountant                                                |
| `transformers`, `datasets`, `accelerate`, `scikit-learn`               | Pinned via hash-locked `requirements.lock` (`pyarrow==24.0.0` on NumPy 1.26) | Model architectures, tokenizers, and tabular baselines                                                              |
| `nv-attestation-sdk` (optional, GPU nodes)                             | NVIDIA CC release                                                            | Local or remote verification of H100/B200 GPU SPDM attestation evidence                                             |

---

## 5. Post-Quantum Cryptography (PQC) Readiness Architecture

### 5.1 Standards Baseline and Timeline Alignment

This design aligns with:

- **NIST FIPS 203** (ML-KEM — Module-Lattice-Based Key-Encapsulation Mechanism)
- **NIST FIPS 204** (ML-DSA — Module-Lattice-Based Digital Signature Algorithm)
- **NIST FIPS 205** (SLH-DSA — Stateless Hash-Based Digital Signature Algorithm; optional conservative fallback for long-lived root artifacts)
- **NIST IR 8547 (October 2026):** Deprecates quantum-vulnerable public-key algorithms (RSA, ECDSA, EdDSA, ECDH) after **2030** and disallows them under NIST guidance after **2035**.
- **3 December 2026 RSA and NIST statements:** Deploy ML-KEM and ML-DSA now in hybrid configurations alongside classical algorithms, maintain a complete cryptographic inventory, and avoid disruptive cutovers that break working classical controls.
- **OMB M-26-15:** Federal high-value systems target PQC key establishment by **31 December 2030** and PQC signatures by **31 December 2031**.

Symmetric encryption (`AES-256-GCM`) and cryptographic hashing (`SHA-256`, `SHA-512`) are retained; Grover's algorithm reduces brute-force search from $2^{256}$ to $2^{128}$, which remains secure.

### 5.2 Complete Cryptographic Inventory and Enterprise Linux Migration Plan

| Boundary                                                         | Current Algorithm (Shipped)                                                         | Threat                                         | Enterprise Linux PQC Target                                                                                                                                         | Migration Priority               |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| **Clean-room DEK/MEK wrap** (`backend/services/pqc.js`)          | Hybrid **X25519 + ML-KEM-768** $\to$ HKDF-SHA256 $\to$ **AES-256-GCM** (`hybrid1.`) | Harvest-now, decrypt-later                     | **Shipped** on API orchestrator. Move private key generation and decapsulation **into the confidential guest** (`guest_key.py`)                                     | **P0 (High — Guest unwrap)**     |
| **Owner broker release receipt** (`backend/sdk/owner-kbs.js`)    | **Ed25519 + ML-DSA-65** dual signature                                              | Future signature forgery                       | **Shipped** in SDK. Extend to HSM-backed ML-DSA-65 when PKCS#11 v3.2 firmware ships                                                                                 | **Shipped (SDK) / P2 (HSM)**     |
| **Control-plane Ingress & East-West TLS**                        | Classical TLS 1.3 (X25519 / ECDHE)                                                  | Harvest-now, decrypt-later on network links    | Terminate TLS 1.3 with `X25519MLKEM768` key share on NGINX/HAProxy (OpenSSL 3.5+ or `oqs-provider`) and mTLS between API, brokers, and MinIO                        | **P0 (Immediate Linux config)**  |
| **Dataset & model encryption at rest** (`CANSEAL1`, MinIO/Ceph)  | **AES-256-GCM**, **SHA-256**                                                        | Grover search (128-bit security margin)        | Retain **AES-256-GCM** and **SHA-256/SHA-512**. Ensure no legacy AES-128 wraps remain on long-lived data                                                            | **Retain (Verify AES-256 only)** |
| **Local training guest** (`backend/local-training/guest_key.py`) | **X25519** HPKE (AES-128-GCM)                                                       | Harvest-now, decrypt-later + host key exposure | Add `ML-KEM-768` via `liboqs-python` in guest image; open `hybrid1.` inside guest RAM; retire X25519-only guest path                                                | **P0**                           |
| **Legacy** `key-released` **wrap**                               | **RSA-OAEP** SHA-256 to `tlsPublicKey`                                              | Harvest-now, decrypt-later                     | Disable via policy flag in enterprise production (`CAN_ALLOW_LEGACY_RSA_WRAP=false`) once all callers use `hybrid1.`                                                | **P1**                           |
| **Ricardian contract signatures**                                | ECDSA-P256 (DB or Azure Key Vault)                                                  | Long-lived contract repudiation / forgery      | Move to **OpenBao Transit / PKCS#11 HSM**; emit dual **ECDSA-P256 + ML-DSA-65** signatures when HSM/Vault plugin supports FIPS 204                                  | **P1**                           |
| **Portal authentication tokens**                                 | **Keycloak RS256**                                                                  | Short-lived session token forgery (post-CRQC)  | Short token lifetimes (5–15 min) today; upgrade Keycloak to ML-DSA / composite JWT signing when Keycloak and JOSE standards finalize                                | **P2 (Track upstream)**          |
| **Workload identity (SPIFFE SVIDs)**                             | X.509 ECDSA-P256 (1-hour TTL)                                                       | Active impersonation (post-CRQC)               | Short TTLs + TLS 1.3 `X25519MLKEM768` transport; migrate SPIRE CA to ML-DSA once X.509 PQC profiles stabilize                                                       | **P2 (Track upstream)**          |
| **Hardware attestation quote**                                   | **AMD SEV-SNP ECDSA-P384** / **Intel TDX ECDSA-P256**                               | Hardware-bound silicon root                    | **Silicon vendor owned.** Cannot be re-signed by CAN. Mitigate by verifying quotes inside live short-lived TLS 1.3 PQC channels and binding fresh single-use nonces | **Vendor-dependent**             |

### 5.3 Hybrid Wire Format and In-Guest Unwrap Specification

The repository's existing hybrid seal (`backend/services/pqc.js`) uses:

- **Public key:** `hybrid1.pk.<base64url(x25519_pub[32] || mlkem768_ek[1184])>` (total 1,216 raw bytes).
- **Ciphertext:** `hybrid1.<base64url(eph_x25519_pub[32] || mlkem768_ct[1088] || iv[12] || aes256gcm_ct || tag[16])>`.
- **Key derivation:**
  $$
  \text{IKM} = \text{SS}_{\text{X25519}} \parallel \text{SS}_{\text{ML-KEM-768}}, \quad \text{salt} = \text{eph\_pub} \parallel \text{kem\_ct}, \quad \text{info} = \texttt{"CAN-HYBRID-MLKEM768-X25519-v1"}
  $$
  $$
  K_{\text{AES-256}} = \text{HKDF-SHA256}(\text{IKM}, \text{salt}, \text{info}, 32)
  $$
- **AEAD:** AES-256-GCM with `AAD = info`. Opening requires **both** the X25519 private key and the ML-KEM-768 decapsulation key.

**Important compatibility note:** This combiner is repository-specific and is distinct from the IETF X-Wing draft (`draft-connolly-cfrg-xwing-kem`). Interoperability with third-party Trustee KBS instances can either:

1. Run a thin CAN broker adapter in front of Trustee that performs `hybrid1.` re-wrapping inside the owner's trust boundary, or
2. Add a versioned `xwing1.` format in `backend/services/pqc.js` and `guest_key.py` once IETF X-Wing and HPKE-PQ finalize in both `@noble/post-quantum` and Trustee.

### 5.4 Disabling PQC Fallback in Production

Today `CAN_PQC_MODE` defaults to `hybrid`, with `classical` / `off` as an escape hatch. For enterprise Linux production:

- Keep `CAN_PQC_MODE=hybrid`.
- Add startup policy validation: when `CAN_KEY_RELEASE_PROFILE=production`, refuse `CAN_PQC_MODE=classical` unless an explicit break-glass flag (`CAN_ALLOW_CLASSICAL_IN_PRODUCTION=true`) is set and logged to the audit trail.

### 5.5 Parameter Profiles: General-Purpose vs. CNSA 2.0 Target

| Property | CAN Default (Implemented) | High-Assurance / CNSA 2.0 Target (Future Profile) |
|---|---|---|
| **NIST Security Category** | Category 3 (General Purpose) | Category 5 (National Security Systems) |
| **Key Encapsulation** | `ML-KEM-768` (ek 1,184 B, ct 1,088 B) + `X25519` | `ML-KEM-1024` (ek 1,568 B, ct 1,568 B) |
| **Digital Signatures** | `ML-DSA-65` + `Ed25519` | `ML-DSA-87` (or `SLH-DSA-256` for root/firmware) |
| **Symmetric & Hash** | `AES-256-GCM`, `SHA-256` / `SHA-512` | `AES-256-GCM`, `SHA-384` / `SHA-512` |
| **CNSA 2.0 Claim** | **Not claimed** | Requires FIPS 140-3 validated HSM modules + full Level 5 suite |

---

## 6. Detailed Design for the Four Enterprise Linux Gaps

### 6.1 Generic On-Premises Confidential Runner (`LinuxCcr` / `OnPrem`)

**Current state.** `training/trainingExecutionRouter.js` recognizes `Local`, `Azure`, `GCP`, `OCI`, and `AWS` (501). `Local` is strictly constrained to host `local-docker`, `local-native`, or `local-mlx`.

**Target design.** Add `OnPrem` (alias `Linux`) as a first-class `tspCloudProvider` alongside `Local`, `Azure`, `GCP`, `OCI`, and `AWS` — keeping every existing provider's behavior intact (`Local` stays local host only; `Azure` and `GCP` submit to the TSP's existing AKS/GKE cluster; `OCI` keeps its existing OKE runner; `AWS` continues returning HTTP 501 without creating a `TrainingJob` until an AWS confidential runner is implemented). `OnPrem` supports two execution modes configured on the TSP Cloud Provider card (never on the contract):

1. `linux-coco-k8s` **(On-premises Kubernetes + Kata Confidential Containers)**
   - Submits a Kubernetes `batch/v1` `Job` to the TSP's existing on-premises cluster (`kubeconfigPath` on the TSP account or `LINUX_CCR_KUBECONFIG` on the API host).
   - Sets `spec.template.spec.runtimeClassName` to the cluster's confidential runtime (`kata-qemu-snp` for AMD SEV-SNP or `kata-qemu-tdx` for Intel TDX).
   - Selects confidential bare-metal nodes (`nodeSelector: { 'can.linux/tee': 'sev-snp' }` or `'tdx'`, plus optional `'can.gpu/mode': 'confidential'` and `nvidia.com/gpu` resource limits when `gpuCount > 0`).
   - Mounts `/sys/kernel/config/tsm` (Linux `configfs-tsm`) and an in-memory `emptyDir` (`medium: Memory`) for decrypted dataset/model staging so plaintext never touches host disk.
   - Pulls the trainer image **by immutable SHA-256 digest** from the enterprise Harbor registry (`harbor.corp.local/can/trainer@sha256:...`).
2. `linux-kvm-snp` **(Direct Bare-Metal KVM/QEMU via** `libvirt`**)**
   - For enterprises that do not run Kubernetes on GPU/TEE nodes.
   - Launches an ephemeral SEV-SNP or TDX VM using `libvirt` XML generated per job:
     - Measured OVMF firmware (`OVMF_CODE.sev.fd`), pinned Linux kernel + initramfs (containing `guest_entry.py`, `guest_key.py`, `train.py`, `ml_metadata.py`), and `dm-verity` rootfs.
     - `<launchSecurity type="sev-snp">` with `policy` enforcing debug disabled (`debug = 0`), SMT policy as approved by the owner, and known guest measurement (`LAUNCH_DIGEST`).
     - Encrypted/RAM-backed scratch volume destroyed (`wipe` + VM undefine) on job completion or abort.

**Fail-closed rules.**

- Missing `kubeconfigPath` (for `linux-coco-k8s`) or unreachable `libvirtd` socket (for `linux-kvm-snp`) fails the job with HTTP 400/502 and never falls back to host Docker.
- `Local` TSP contracts continue to run local host training only.

### 6.2 Hardware-Bound Guest Attestation and In-Guest Hybrid Unwrap

**Closing two current gaps.** Today:

1. `training/azure_guest_quote.py` writes only `job_id` into `inblob` and fetches AMD certificates from the public internet (`https://kdsintf.amd.com/...`).
2. `backend/local-training/guest_entry.py` emits `reportFormat: "SIMULATED"` and holds only an X25519 key (`guest_key.py`), whereas `ML-KEM-768` runs in the API process.

**Target air-gapped protocol (executed inside the SEV-SNP or TDX guest VM):**

```text
Guest VM (SEV-SNP / TDX)               CAN API Orchestrator               Owner KBS (TDP & TDC)
  |                                            |                                    |
  | 1. Generate ephemeral (sk_x, pk_x) +       |                                    |
  |    (sk_mlkem768, pk_mlkem768) in RAM       |                                    |
  |    pk_ccr = hybrid1.pk.(pk_x || pk_mlkem)  |                                    |
  |                                            |                                    |
  | 2. Request broker nonces ----------------->| 3. POST {endpoint}/nonce --------->|
  |                                            |    (Header: X-CAN-Kbs-Caller)      |
  |<--- nonces[ownerId] + contract digest -----|<--- single-use 2-min nonces -------|
  |                                            |                                    |
  | 4. Compute report_data (64 bytes):         |                                    |
  |    SHA-512(canonical(nonces) || pk_ccr)    |                                    |
  |    Write inblob -> /sys/kernel/config/tsm/report/can-quote/inblob               |
  |    Read outblob (1,184 B SEV-SNP report)   |                                    |
  |    Load VCEK + ASK from local KDS cache    |                                    |
  |    (AMD_KDS_BASE_URL or mounted cert dir)  |                                    |
  |                                            |                                    |
  | 5. POST /api/tdc/training/jobs/:id/sev-snp-quote                                |
  |    { report, vcekPem, askPem, pkCcr,       |                                    |
  |      nonceBundle } ----------------------->|                                    |
  |                                            | 6. Verify locally (SEV_SNP_ARK_PEM)|
  |                                            |    Verify report_data binding      |
  |                                            | 7. POST {endpoint}/release ------->|
  |                                            |    { nonce, pkCcr, evidence,       |
  |                                            |      contract }                    |
  |                                            |    Owner KBS independently verifies|
  |                                            |    VCEK->ASK->ARK, measurement,    |
  |                                            |    TCB SPL, debug=0, report_data,  |
  |                                            |    contract status, release budget |
  |                                            |    Unwraps DEK/MEK in Owner HSM,   |
  |                                            |    seals hybrid1. to pk_ccr,       |
  |                                            |    signs Ed25519 + ML-DSA-65       |
  |<--- sealed hybrid1. DEKs + MEK ------------|<--- wrappedKey + receipt + lease --|
  |                                            |                                    |
  | 8. Decapsulate ML-KEM-768 + X25519 in RAM  |                                    |
  |    Zero sk_x and sk_mlkem768 immediately   |                                    |
  | 9. GET encrypted datasets from MinIO/Ceph (ownerObjectUrl)                      |
  |    Decrypt CANSEAL1 into tmpfs RAM         |                                    |
  | 10. Run train.py -> assert_dp_budget ->    |                                    |
  |     write metrics.json + run_manifest.json |                                    |
  | 11. Renew broker leases -> encrypt & PUT   |                                    |
  |     model.bin to outputObjectUrl           |                                    |
  | 12. Zero DEKs/MEK, wipe tmpfs, exit        |                                    |
```

**Key properties achieved:**

- Neither the CAN API host nor the bare-metal Linux hypervisor admin ever sees `sk_x25519`, `sk_mlkem768`, plaintext DEKs, plaintext MEK, or plaintext training data.
- `report_data` cryptographically binds the hardware measurement to **both** the fresh single-use broker nonces and the guest's hybrid public key `hybrid1.pk.`, closing the current ordering gap where a quote is posted before broker nonces are issued.
- Zero public internet access is required because VCEK/ASK certificates are served from the enterprise KDS cache (`AMD_KDS_BASE_URL` or mounted PEMs) and verified against the pinned `SEV_SNP_ARK_PEM`.
- For Intel TDX hosts, add a parallel `tdxQuote.js` verifier (checking the TDX v4 Quote ECDSA-P256 signature against the locally cached Intel PCK certificate chain from an on-premises Intel DCAP PCCS) behind the same `/sys/kernel/config/tsm/report` guest reader.

### 6.3 Enterprise Linux Signing and KMS Backend (`SIGNING_KEY_BACKEND`)

**Current state.** `backend/services/azureSigningKeys.js` supports `SIGNING_KEY_BACKEND=database` or `azure-keyvault` / `azure-mhsm`.

**Target design.** Refactor signing key custody behind a provider module (`backend/services/signingKeyService.js`) with four backends:

| `SIGNING_KEY_BACKEND` | Backing Store | Private Key Location | Algorithms |
|---|---|---|---|
| `database` | PostgreSQL (existing) | Encrypted in app DB | ECDSA-P256 / Ed25519 (dev/local) |
| `vault-transit` (**new**) | Self-hosted **OpenBao** or **HashiCorp Vault** Transit engine | Inside Vault/OpenBao (sealed by enterprise HSM auto-unseal) | ECDSA-P256 today; ML-DSA-65 via PQC transit plugin |
| `pkcs11` (**new**) | Enterprise **PKCS#11 HSM** (`PKCS11_MODULE_PATH`, `PKCS11_SLOT`, `PKCS11_PIN_FILE`) | Non-extractable inside HSM (`CKA_EXTRACTABLE=false`) | ECDSA-P256 today; ML-DSA-65 on PKCS#11 v3.2 HSM firmware |
| `azure-keyvault` / `azure-mhsm` | Existing cloud backend | Azure Key Vault / Managed HSM | ECDSA-P256 |

**Owner Key Broker HSM integration.** Wire `ProductionOwnerKbs` (`backend/sdk/owner-kbs.js`) to accept an `unwrapKey(keyId, wrappedDek)` provider backed by either OpenBao Transit or PKCS#11, so owner KEKs never leave the owner's HSM while wrapped DEKs are re-sealed with `hybrid1.` to the guest's `pk_ccr`.

### 6.4 Air-Gapped Supply Chain, Certificate Caching, and Model Artifact Security

Enterprise Linux clusters commonly operate without outbound internet access. Four local mirrors eliminate every external runtime fetch:

1. **Container images (Harbor):** Build `contractmanagement/local-trainer` with a digest-pinned Linux base image (`FROM python:3.11-slim@sha256:...`), push to Harbor, sign with Cosign, and reference by `@sha256:` digest in every job spec. Pass `TRAINER_IMAGE_DIGEST` into `run_manifest.json`.
2. **Python dependencies (Wheelhouse + Hash Lock):** Generate a fully pinned lockfile (`pip-compile --generate-hashes`) including transitive dependencies (preventing regressions such as the `pyarrow 26` / NumPy 1.26 conflict recorded in [ML Training Design](ML_TRAINING_DESIGN.md)), and build with `pip install --no-index --find-links=/wheelhouse --require-hashes`.
3. **Model & dataset weights (Internal Mirror):** Mirror approved base models and datasets internally, set `HF_ENDPOINT=https://hf-mirror.corp.local` and `HF_HUB_OFFLINE=1`, pin explicit dataset `revision` SHAs, upgrade `torch>=2.6` (CVE-2025-32434), and require `safetensors` format instead of `pickle` / unsafe `torch.load`.
4. **AMD KDS & Intel PCCS Cache:** Run an internal cron/sync job on a DMZ node to pre-fetch AMD VCEK certificates (indexed by `product/chip_id?blSPL=...`) and the ASK/ARK chain for every EPYC CPU in the clean-room rack, serving them over internal HTTPS (`AMD_KDS_BASE_URL=https://kds-cache.corp.local/vcek/v1`). For Intel TDX racks, run an on-premises Intel DCAP Provisioning Certificate Caching Service (PCCS).

---

## 7. Security Invariants, Threat Model, and Failure Modes

### 7.1 Threat Model (Enterprise Linux)

| Adversary | Capabilities | Primary Mitigation | Residual Risk |
|---|---|---|---|
| **Bare-metal host root / hypervisor admin** | Full root on TSP Linux host, memory dumps, disk inspection, packet capture | SEV-SNP / TDX encrypted RAM; measured boot; in-guest hybrid keygen & unwrap; `tmpfs` plaintext staging; no host-visible keys | Side channels (cache/timing), availability denial (admin can kill VM), compromised CPU firmware |
| **Network eavesdropper (Harvest-Now, Decrypt-Later)** | Records all east-west traffic, wrapped keys, and encrypted objects | TLS 1.3 `X25519MLKEM768` on all links; `hybrid1.` (`X25519 + ML-KEM-768 + AES-256-GCM`) key wraps; AES-256-GCM at rest | Legacy classical paths if enabled (`RSA-OAEP`, X25519-only guest before P0 lands) |
| **Compromised CAN API operator** | Modifies API code, alters contract state, replays quotes | Owner brokers independently verify hardware quotes, measurements, nonces, and contract hashes; API holds no owner KEKs or guest private keys | Availability denial; registry integrity mitigated by optional SCITT ledger and Merkle audit checks |
| **Malicious or buggy trainer image** | Attempts to exfiltrate data or bypass DP | Measured guest image digest allow-listed by owner brokers; egress network policy restricting guest to owner URLs and API only; `assert_dp_budget` gate | Covert channels inside legitimate model weights (mitigated partially by DP-SGD on supported paths and output review) |
| **Malicious model / dataset payload** | Crafted pickle or malicious `torch.load` checkpoint | Verify `modelSha256` from `run_manifest.json`; upgrade to `torch>=2.6`; migrate to `safetensors` / `skops` | Present until O2 and O5 from [ML Training Design](ML_TRAINING_DESIGN.md) are completed |

### 7.2 Fail-Closed Error Codes

All existing API, broker, and trainer codes remain unchanged, with five additions for enterprise Linux confidential hardware:

| Code | Layer | Trigger | Behavior |
|---|---|---|---|
| `TSM_UNAVAILABLE` | Guest (`guest_entry.py`) | `/sys/kernel/config/tsm/report` missing or unreadable | Container exits non-zero; no simulated quote is fabricated |
| `KDS_CACHE_MISS` | Guest / API | VCEK or ASK missing from local `AMD_KDS_BASE_URL` cache | Quote rejected; job stays pending/failed |
| `MEASUREMENT_MISMATCH` | Owner KBS | SEV-SNP `LAUNCH_DIGEST` or TDX `MRTD`/`RTMR` not in owner's allow-list | Key not released (`403`) |
| `TCB_OUTDATED` | Owner KBS | CPU microcode / SNP firmware SPL below owner minimum or `policy.debug != 0` | Key not released (`403`) |
| `HSM_UNAVAILABLE` | API / Owner KBS | OpenBao Transit or PKCS#11 HSM unreachable | Contract signing or key unwrap fails closed (`503`); no silent fallback to DB keys |
| `OWNER_STORAGE_REQUIRED` (409) | API | Existing: `CAN_REQUIRE_OWNER_STORAGE=true` with missing owner URL | Job not created |
| `OWNER_KBS_REQUIRED` (409) | API | Existing: production profile without owner broker URLs | Job stays pending |
| `REPORT_UNBOUND` (400) | API / KBS | Existing: `report_data` mismatch against nonce + `pk_ccr` | Quote rejected |
| `KBS_CALLER_REQUIRED` (503) / `KBS_CALLER_REJECTED` (401) | Owner KBS | Existing: missing or mismatched `X-CAN-Kbs-Caller` | Key not released |
| `DP_CONFIG_INVALID`, `DP_UNSUPPORTED_PATH`, `DP_TARGET_UNACHIEVABLE`, `DP_ACCOUNTANT_FAILED`, `DP_SPENT_EXCEEDS_CAP`, `DP_SPENT_EXCEEDS_TARGET` | Trainer | Existing: DP validation or budget breach | Job fails before `model.bin` is written |

---

## 8. Network Matrix and Enterprise Linux Configuration

### 8.1 Network Ports and Protocols

| Source | Destination | Port / Protocol | Protection |
|---|---|---|---|
| User browsers | NGINX / HAProxy | `443/tcp` HTTPS | TLS 1.3 (`X25519MLKEM768`) |
| NGINX | Portal (`:3000`), CAN API (`:5001`), DEPA Gateway (`:8000`), Keycloak (`:8443`) | Internal TCP | Loopback or mTLS (SPIFFE SVID) |
| CAN API | PostgreSQL (`:5432`), Redis (`:6379`), OPA (`:8181`), OpenBao (`:8200`) | Internal TCP | mTLS + network policy |
| CAN API | Owner KBS (Zone 3) | `443/tcp` HTTPS | TLS 1.3 PQC + `X-CAN-Kbs-Caller` + mTLS |
| Confidential Guest VM | CAN API (`:5001`) | `443/tcp` HTTPS | Bearer guest quote token (`CAN_GUEST_QUOTE_TOKEN`) + TLS 1.3 PQC |
| Confidential Guest VM | Owner MinIO / Ceph RGW (Zone 3) | `443/tcp` HTTPS | Egress-allow-listed mTLS / pre-signed object URLs |
| Confidential Guest VM | Local KDS Cache / Harbor | `443/tcp` HTTPS | Read-only internal network policy (no public internet egress) |

### 8.2 Target Environment Configuration (Zero-Cloud Profile)

```bash
# Identity & control plane (self-hosted Linux)
KEYCLOAK_ENABLED=true
KEYCLOAK_URL=https://idp.corp.local:8443
AUTH_PROVIDER=keycloak

# Policy gate (self-hosted OPA)
GMASE_OPA_URL=http://opa.corp.local:8181

# Key release & PQC (production fail-closed)
CAN_KEY_RELEASE_PROFILE=production
CAN_PQC_MODE=hybrid
CAN_REQUIRE_OWNER_STORAGE=true
CAN_KBS_CALLER_TOKEN=<from-openbao-or-secrets.env>
SEV_SNP_ARK_PEM=/etc/can/certs/amd-genoa-ark.pem
AMD_KDS_BASE_URL=https://kds-cache.corp.local/vcek/v1

# Signing key custody (target backends — database works today)
SIGNING_KEY_BACKEND=vault-transit          # or pkcs11
VAULT_ADDR=https://openbao.corp.local:8200
# PKCS11_MODULE_PATH=/usr/lib64/libCryptoki2_64.so

# On-premises confidential clean room (target runner)
LINUX_CCR_MODE=linux-coco-k8s              # or linux-kvm-snp
LINUX_CCR_KUBECONFIG=/etc/can/kubeconfigs/tsp-snp-cluster.yaml
LINUX_CCR_RUNTIME_CLASS=kata-qemu-snp

# Air-gapped ML runtime
LOCAL_TRAINING_IMAGE=harbor.corp.local/can/local-trainer@sha256:<digest>
HF_ENDPOINT=https://hf-mirror.corp.local
HF_HUB_OFFLINE=1
HF_DATASETS_OFFLINE=1
```

---

## 9. Verification Checklist (Enterprise Linux)

1. **Host & kernel readiness:** Confirm Linux kernel `>= 6.7`, SEV-SNP or TDX enabled (`dmesg | grep -iE 'sev-snp|tdx'`), and `/sys/kernel/config/tsm/report` mounted inside a test confidential pod/VM.
2. **Offline quote verification:** Run `python3 training/azure_guest_quote.py --self-test` and verify SEV-SNP (`backend/services/sevSnpQuote.js`) and Intel TDX v4 (`backend/services/tdxQuote.js`) quotes with `cd backend && npx jest --coverage=false tests/unit/tdx-quote-and-binding.test.js`.
3. **Enterprise Linux runner & Vault/PKCS#11 signing:** Run `cd backend && npx jest --coverage=false tests/unit/linux-ccr-runner.test.js tests/unit/vault-signing-keys.test.js tests/unit/tsp-cloud-providers.test.js`.
4. **Hybrid PQC Level 3 & Level 5 (`hybrid1.` / `hybrid2.`) + Dual ML-DSA signing:** Run `cd backend && npx jest --coverage=false tests/unit/pqc-hybrid.test.js tests/unit/pqc-phase4-level5-dual-signing.test.js tests/unit/owner-kbs-sdk.test.js tests/unit/owner-release-gate.test.js`.
5. **Trainer, in-guest hybrid PQC & DP budget gate:** Run `python3 -m pytest backend/local-training/tests -q && python3 backend/local-training/guest_key.py selftest`.
6. **Zero-egress test:** Block all outbound internet traffic from the control-plane and clean-room subnets via `nftables` / Kubernetes `NetworkPolicy` and execute a full contract lifecycle (register $\to$ TDP sign $\to$ TSP sign $\to$ attest $\to$ owner broker release $\to$ train $\to$ manifest & Merkle audit).

---

## 10. Phased Implementation Status

| Phase | Status | Key Deliverables Implemented |
|---|---|---|
| **Phase 1 — Zero-cloud baseline** | **Implemented** | Deploy Keycloak, PostgreSQL, OPA, CAN API, DEPA gateway, React portal, MinIO, and Harbor on Linux; run `local-docker` with `ProductionOwnerKbs` and `hybrid1.` PQC seals. Attestation remains labeled `SIMULATED` without hardware quotes. |
| **Phase 2 — On-premises K8s CoCo, KVM & Vault/HSM signing** | **Implemented** | Added `OnPrem` (`Enterprise Linux`) TSP provider across API + portal UI; `training/linuxCcrRunner.js` (`linux-coco-k8s` Kata CoCo Jobs + `linux-kvm-snp` measured libvirt XML + abort teardown); air-gapped `AMD_KDS_BASE_URL` & mounted VCEK/ASK PEMs in `training/azure_guest_quote.py`; `backend/services/vaultSigningKeys.js` + `signingKeyService.js` (`SIGNING_KEY_BACKEND=vault-transit` and `pkcs11`, failing closed with `HSM_UNAVAILABLE`); `assertProductionPqcPolicy()` failing closed when `CAN_PQC_MODE=classical` in production. |
| **Phase 3 — In-guest PQC, Intel TDX & nonce-bound quotes** | **Implemented** | Upgraded `backend/local-training/guest_key.py` + `guest_entry.py` with in-guest `X25519 + ML-KEM-768` (`liboqs-python` preferred, pure-Python FIPS 203 `mlkem768_pure.py` fallback) and key zeroization; canonical `SHA-512(canonicalJson(nonces) \|\| "\|" \|\| pkCcr)` `report_data` binding (`backend/services/reportBinding.js` & `azure_guest_quote.py`); SEV-SNP `GUEST_POLICY` debug-bit (`DEBUG_REFUSED`) rejection; offline Intel TDX v4 quote verifier (`backend/services/tdxQuote.js` + `POST /api/tdc/training/jobs/:jobId/tdx-quote`); optional `safetensors` checkpoint export + `run_manifest.json` recording (`CAN_REQUIRE_SAFETENSORS=1`). |
| **Phase 4 — Level 5 PQC (`ML-KEM-1024` / `ML-DSA-87`) & dual contract signing** | **Implemented (app-layer)** | Added `CAN_PQC_PROFILE=level5` (`cnsa2` alias) with `hybrid2.` (`X25519 + ML-KEM-1024 + HKDF-SHA384 + AES-256-GCM`) across Node (`@noble/post-quantum`) and Python (`guest_key.py` / `mlkem768_pure.py`) with cross-language byte-for-byte interop; added `dual1.` dual classical + FIPS 204 `ML-DSA-65`/`ML-DSA-87` contract signing (`backend/services/dualContractSigning.js` + `signingKeyService.js`, `CAN_DUAL_PQC_SIGNING=true`) requiring both halves to verify and rejecting single-algorithm downgrades. **Upstream / external dependencies still tracked:** FIPS 140-3 HSM firmware certification, Keycloak native PQC OIDC signing, and SPIRE ML-DSA SVIDs. |
