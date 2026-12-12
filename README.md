# Confidential AI Network

**CAN** is a multi-party platform for governed AI training: Training Data Providers (TDPs), Training Data Consumers (TDCs), and Confidential Clean Room Providers (CCRPs) negotiate **Ricardian contracts**, run training in protected environments, and retain an **auditable trail** on a confidential ledger (SCITT CCF).

Inspired by India’s **iSPIRT** [**DEPA** (Data Empowerment and Protection Architecture)](https://depa.world) — consent-based, accountable data sharing for the AI era.

This repository also hosts the **agent-governance stack** that gates CAN side effects and SecOps tool proposals:

| Layer | Path | What it is |
| --- | --- | --- |
| **Open-GMASE Core** | [`open-gmase-core/`](open-gmase-core/) | Apache 2.0 community edition of **G-MASE** (Governed Multi-Agent SecOps Environment) — SPIFFE/SPIRE, OPA/Rego, BAML schemas, starter MCP agents |
| **CompliancePulse AI** | [`compliancepulse-ai/`](compliancepulse-ai/) | Open-core **commercial / SaaS control plane** for agent governance — audit ingest, policy APIs, multi-tenant roadmap |

**Website & Blog:** [dpi-apps.space](https://dpi-apps.space) · [Engineering notes](https://blog.dpi-apps.space/notes/) · [PQC & encryption paper](https://blog.dpi-apps.space/security/2026/12/09/encryption-and-post-quantum/) · [Multi-party key management](https://blog.dpi-apps.space/security/2026/12/08/multi-party-key-management-ccr/) · [CAN: contract to prediction](https://blog.dpi-apps.space/product/2026/08/14/can-contract-to-prediction/) · [G-MASE](https://blog.dpi-apps.space/security/2026/08/14/gmase-deep-dive/) · [CompliancePulse](https://blog.dpi-apps.space/security/2026/08/14/compliancepulse-ai-deep-dive/)

---

## Business use cases

### Governed data sharing for AI training

A **TDC** needs another party’s data to train a model but cannot accept a bulk export or a handshake deal. CAN publishes **dataset metadata and policies** in a catalog; the TDC creates a contract with explicit terms (use, duration, geography, price). All parties sign before training starts.

**Outcome:** No training without agreement; contract state and signatures are recorded for audit.

### Confidential clean room execution

A **CCRP** offers **isolated compute** — confidential VMs, enclaves, or segmented Kubernetes — where data and models are used only inside attested environments.

**Outcome:** TDP data and TDC model IP stay protected; execution happens where policy allows.

### Regulated and cross-border collaboration

Healthcare, finance, and public-sector teams must prove **who accessed what, when, and under which policy**. CAN combines Keycloak role-based access, dataset classification, residency controls, differential privacy options, and ledger-backed provenance.

**Outcome:** Evidence for GDPR, HIPAA, SOX, and emerging AI governance without ad-hoc approvals.

### Federated catalog without a central data lake

**TDPs** retain sovereignty over data; **TDCs** discover and contract for governed access paths instead of copying entire corpora into a shared warehouse. Optional training artifacts or dev-time Hub references point trainers at the right source.

**Outcome:** Monetize and share data safely without building a monolithic lake.

### Enterprise security operations

Platform and security teams need **defense in depth** (WAF, API gateway, private networking, vault-backed secrets) and **SIEM export** to Splunk, Sentinel, OCI Logging, or webhooks.

**Outcome:** CAN fits existing SOC workflows — alerts, investigations, retention — not a siloed training tool.

### DEPA `/v1` clients

The portal keeps using CAN `/api` on port 5001. PRD clients use the gateway on port 8000. That gateway is a translation layer, not a separate orchestrator.

Three checks sit on that surface:

- **Organization onboarding** verifies a compact JWT credential against `DEPA_VC_ISSUER_PEM` and `DEPA_VC_TRUSTED_ISSUERS`, then registers the organization.
- **Hardware attestation** verifies AMD SEV-SNP quotes (`POST /api/tdc/training/jobs/:jobId/sev-snp-quote` against `SEV_SNP_ARK_PEM`, rejecting `GUEST_POLICY` debug mode) and Intel TDX v4 quotes (`POST /api/tdc/training/jobs/:jobId/tdx-quote` against `TDX_ROOT_CA_PEM`, rejecting TD debug mode), bound to `SHA-512(canonicalJson(nonces) || "|" || pkCcr)`. Without a verified hardware quote, jobs stay labeled `SIMULATED`.
- **PII tombstone** appends an audit row for an Auditor or AppAdmin. The provenance leaf stays. This is not a filing with an external SRO.

Details: [gateway/README.md](gateway/README.md).

### Who uses CAN

| Role | What they do | Start here |
|------|----------------|------------|
| **TDC** | Browse datasets, create/sign contracts, run training | [User guide](docs/USER_GUIDE.md) · [Training](docs/training/README.md) |
| **TDP** | Publish datasets, approve contracts, monitor usage | [User guide](docs/USER_GUIDE.md) |
| **CCRP** | Host compliant environments, monitor jobs | [User guide](docs/USER_GUIDE.md) · [CCRP training](docs/training/README.md) |
| **AppAdmin** | Users, health, audit | [Admin guide](docs/ADMIN_GUIDE.md) |
| **Auditor** | Read-only contracts + Merkle audit trees | [Auditor role](docs/features/AUDITOR_ROLE.md) |
| **Platform / SRE** | Deploy and operate in cloud | [Deployment hub](docs/deployment/README.md) · [Production docs](docs/production/README.md) |
| **Security / GRC** | Controls and evidence | [Security](docs/production/README.md) · [SIEM](docs/production/SIEM_INTEGRATION_FRAMEWORK.md) · [G-MASE](https://gitmujoshi.github.io/Confidential-AI-Network/security/2026/08/14/gmase-deep-dive/) · [CompliancePulse](https://gitmujoshi.github.io/Confidential-AI-Network/security/2026/08/14/compliancepulse-ai-deep-dive/) |
| **Developers** | Extend APIs and integrations | [Developer guide](docs/DEVELOPER_GUIDE.md) |

### Typical workflow

```mermaid
flowchart LR
  TDP["TDP publishes dataset"]
  TDC["TDC creates contract"]
  Sign["Parties sign"]
  CCRP["TSP names existing cluster"]
  Train["Training job runs"]
  Audit["Ledger + audit trail"]

  TDP --> TDC --> Sign --> CCRP --> Train --> Audit
```

### Related: Open-GMASE & CompliancePulse

CAN can call **Open-GMASE** OPA packs before training start / inference deploy / predict (`GMASE_TRAINING_GATE`, `GMASE_INFERENCE_GATE`, default on). Decisions land in CAN AuditLogs as `GMASE_TOOL_DECISION` and, by default, forward to **CompliancePulse** `POST /api/v1/audit/ingest` (`http://localhost:3001`; set `COMPLIANCEPULSE_INGEST_URL=false` to disable). That forwards the **governance decision**, not training data or model weights.

| Project | Path | Role |
| --- | --- | --- |
| **G-MASE** | Architecture + blog | Governed Multi-Agent SecOps Environment — swarm pattern (orchestrator / triage / forensic / remediation) |
| **Open-GMASE Core** | [`open-gmase-core/`](open-gmase-core/) | Apache 2.0 community reference (SPIFFE, OPA, starter agents). Quick start: `cd open-gmase-core && docker compose up -d` |
| **CompliancePulse AI** | [`compliancepulse-ai/`](compliancepulse-ai/) | Open-core commercial control plane (ingest, trail, policy APIs; multi-tenant SaaS still roadmap) |
| **CAN ↔ G-MASE demo** | [`docs/guides/CAN_GMASE_DEMO_SLICE.md`](docs/guides/CAN_GMASE_DEMO_SLICE.md) | Runnable seam + [blog walkthrough](https://gitmujoshi.github.io/Confidential-AI-Network/guides/2026/08/14/can-gmase-demo-slice/) |
| **Deep dives** | Pages | [G-MASE](https://gitmujoshi.github.io/Confidential-AI-Network/security/2026/08/14/gmase-deep-dive/) · [CompliancePulse AI](https://gitmujoshi.github.io/Confidential-AI-Network/security/2026/08/14/compliancepulse-ai-deep-dive/) · [Unified framework](https://gitmujoshi.github.io/Confidential-AI-Network/security/2026/08/14/unified-governed-agentic-secops-framework/) |

```mermaid
flowchart LR
  CAN["CAN side effects<br/>train / deploy / predict"]
  OG["Open-GMASE OPA<br/>open_gmase/can_contracts"]
  AL["CAN AuditLogs<br/>GMASE_TOOL_DECISION"]
  CP["CompliancePulse<br/>audit/ingest"]

  CAN -->|authorize fail-closed| OG
  OG -->|allow / deny| CAN
  CAN --> AL
  AL -->|default forward| CP
```

---

## Documentation

Full index: **[docs/README.md](docs/README.md)**

### Get started

| I want to… | Document |
|------------|----------|
| Deploy to local, Azure, GCP, AWS, or OCI | [Deployment hub](docs/deployment/README.md) |
| Run locally | [Quick start](docs/getting-started/QUICK_START.md) |
| Fix setup / auth | [Troubleshooting](docs/getting-started/TROUBLESHOOTING.md) · `./fix-auth.sh` |
| Demo to stakeholders | [Local demo runbook](docs/training/LOCAL_DEMO_RUNBOOK.md) |
| Full party lifecycle (canonical) | [Participant onboarding & E2E](docs/guides/PARTICIPANT_ONBOARDING_AND_E2E_LIFECYCLE.md) |
| Use the product (roles) | [User guide](docs/USER_GUIDE.md) |
| Try Open-GMASE + CompliancePulse with CAN | [CAN_GMASE_DEMO_SLICE.md](docs/guides/CAN_GMASE_DEMO_SLICE.md) · [blog](https://gitmujoshi.github.io/Confidential-AI-Network/guides/2026/08/14/can-gmase-demo-slice/) |
| Read G-MASE / CompliancePulse deep dives | [G-MASE](https://gitmujoshi.github.io/Confidential-AI-Network/security/2026/08/14/gmase-deep-dive/) · [CompliancePulse](https://gitmujoshi.github.io/Confidential-AI-Network/security/2026/08/14/compliancepulse-ai-deep-dive/) |

### Architecture and implementation

| Topic | Document |
|-------|----------|
| System architecture | [ARCHITECTURE.md](docs/ARCHITECTURE.md) · [UML 4+1](docs/architecture/UML_4PLUS1_ARCHITECTURE.md) |
| **Enterprise Linux On-Premises** | [ENTERPRISE_LINUX_ONPREM_ARCHITECTURE.md](docs/architecture/ENTERPRISE_LINUX_ONPREM_ARCHITECTURE.md) |
| **Post-quantum readiness & KMS** | [PQC_READINESS.md](docs/security/PQC_READINESS.md) · [KEY_MANAGEMENT_DESIGN.md](docs/security/KEY_MANAGEMENT_DESIGN.md) |
| **ML training design** | [ML_TRAINING_DESIGN.md](docs/architecture/ML_TRAINING_DESIGN.md) |
| Role user guides (screenshots) | [docs/guides/role-user-guides/README.md](docs/guides/role-user-guides/README.md) |
| Backend services | [BACKEND_SERVICES_DOCUMENTATION.md](docs/implementation/BACKEND_SERVICES_DOCUMENTATION.md) |
| SCITT CCF integration | [SCITT CCF README](docs/features/scitt/SCITT_CCF_INTEGRATION_README.md) |
| Contract signing | [Contract signing index](docs/features/contract-signing/CONTRACT_SIGNING_INDEX.md) |
| API reference | [API_REFERENCE.md](docs/api/API_REFERENCE.md) |
| DEPA `/v1` façade | [gateway/README.md](gateway/README.md) · [DEPA_V1_FACADE.md](docs/api/DEPA_V1_FACADE.md) |
| Developer workflow | [DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md) |

### Training and integrations

| Topic | Document |
|-------|----------|
| Training overview | [training/README.md](docs/training/README.md) |
| TDC training runtime | [TDC_TRAINING_RUNTIME.md](docs/training/TDC_TRAINING_RUNTIME.md) |
| Hugging Face Hub (dev catalog) | [HUGGINGFACE.md](docs/integrations/HUGGINGFACE.md) |
| CAN vs Samyog comparison | [SAMYOG_CAN_COMPARISON.md](docs/integrations/SAMYOG_CAN_COMPARISON.md) |

### Production and cloud

| Topic | Document |
|-------|----------|
| Production overview (business + ops) | [production/README.md](docs/production/README.md) |
| Production deployment | [PRODUCTION_DEPLOYMENT_GUIDE.md](docs/production/PRODUCTION_DEPLOYMENT_GUIDE.md) |
| Production architecture | [PRODUCTION_ARCHITECTURE.md](docs/production/PRODUCTION_ARCHITECTURE.md) |
| OCI security & new-env runbook | [OCI_SECURITY_ARCHITECTURE.md](docs/production/OCI_SECURITY_ARCHITECTURE.md) |
| Azure security & new-env runbook | [AZURE_SECURITY_ARCHITECTURE.md](docs/production/AZURE_SECURITY_ARCHITECTURE.md) |
| OCI IAM, WAF, API Gateway | [OCI_IAM_AND_EDGE_CONFIG.md](docs/deployment/OCI_IAM_AND_EDGE_CONFIG.md) |
| Azure IAM, Front Door, APIM | [AZURE_IAM_AND_EDGE_CONFIG.md](docs/deployment/AZURE_IAM_AND_EDGE_CONFIG.md) |
| OCI / Azure readiness | [OCI_READINESS.md](docs/deployment/OCI_READINESS.md) · [AZURE_READINESS.md](docs/deployment/AZURE_READINESS.md) |
| Deployment hub (env files, each target) | [deployment/README.md](docs/deployment/README.md) |
| SIEM integration | [SIEM_INTEGRATION_FRAMEWORK.md](docs/production/SIEM_INTEGRATION_FRAMEWORK.md) |

### Testing

| Topic | Document |
|-------|----------|
| Testing guide | [TESTING_GUIDE.md](docs/development/TESTING_GUIDE.md) |
| E2E (Playwright) | [frontend/tests/e2e/README.md](frontend/tests/e2e/README.md) |

---

## Quick start (local development)

```bash
# Start the full stack (API, UI, Keycloak, SCITT CCF, PostgreSQL)
./start-system.sh

# Health and auth checks
npm run status
npm run test:login --prefix backend

# SCITT CCF management
./manage-scitt-ccf.sh status
./manage-scitt-ccf.sh test

# Fix common auth issues
./fix-auth.sh
```

**Configuration:** copy `config/examples/config.env.example` to `config.env` and `secrets.env.example` to `secrets.env`. Every parameter and each environment’s extra inputs are in the [deployment hub](docs/deployment/README.md).

**Repository layout**

| Path | Purpose |
|------|---------|
| `frontend/` | React UI |
| `backend/` | Node.js API |
| `open-gmase-core/` | Open-GMASE Core (OPA/SPIRE community packs) |
| `compliancepulse-ai/` | CompliancePulse AI (control-plane research / open-core path) |
| `docker/` | Compose stacks and Dockerfiles |
| `scripts/` | Startup, deploy, utilities — [scripts/README.md](scripts/README.md) |
| `deployment/` | OCI/Azure Terraform and deploy scripts |
| `docs/` | Documentation index |
| `docs/blogs/` | GitHub Pages site source |

---

## Application architecture (summary)

Four layers: **React UI** → **Node.js API + Keycloak** → **SCITT CCF / TEE** → **PostgreSQL + ledger**.

```mermaid
flowchart LR
  subgraph L1["Presentation"]
    UI[React UI]
  end
  subgraph L2["Application"]
    API[Node.js API]
    IAM[Keycloak]
  end
  subgraph L3["Confidential ledger"]
    SCITT[SCITT CCF]
    TEE[TEE Provider]
  end
  subgraph L4["Persistence"]
    DB[(PostgreSQL)]
    Ledger[(SCITT Ledger)]
  end
  UI --> API --> IAM
  API --> SCITT --> TEE
  SCITT --> Ledger
  API --> DB
```

**Production on OCI or Azure** uses compartment/resource-group isolation, WAF → API gateway → Kubernetes (OKE/AKS), private database endpoints, and vault-backed secrets. Detailed diagrams, CIDR tables, IAM runbooks, and Terraform modules are in the [OCI](docs/production/OCI_SECURITY_ARCHITECTURE.md) and [Azure](docs/production/AZURE_SECURITY_ARCHITECTURE.md) security architecture guides — not duplicated here.

---

## Key capabilities

- **Multi-party Ricardian contracts** — TDP, TDC, TSP/CCRP workflows with digital signing (`database`, `azure-keyvault`, `azure-mhsm`, `vault-transit` OpenBao/Vault, `pkcs11` HSM) and optional dual classical + FIPS 204 `ML-DSA-65/87` (`dual1.`) signatures
- **Hybrid post-quantum clean-room key wrapping** — default `hybrid1.` (`X25519 + ML-KEM-768 + AES-256-GCM`) and optional Level 5 `hybrid2.` (`X25519 + ML-KEM-1024 + HKDF-SHA384 + AES-256-GCM`), including in-guest decapsulation in `guest_key.py` ([PQC readiness](docs/security/PQC_READINESS.md))
- **SCITT CCF ledger** — high-throughput, confidential-computing-friendly audit trail (plus Merkle audit tree in PostgreSQL)
- **TDC training jobs** — contract-bound training across `Local` (`local-docker`, `local-native` Mac MPS, `local-mlx`), `Enterprise Linux (OnPrem)` (Kata Confidential Containers `linux-coco-k8s` & measured libvirt KVM `linux-kvm-snp`), `Azure AKS`, `GCP GKE`, and `OCI OKE` (API path); `AWS` returns HTTP 501 for training (EKS supported for inference deploy). NLP jobs support **Opacus DP-SGD** with fail-closed budget caps, Wilson 95% evaluation intervals, and optional `safetensors` export ([runtime doc](docs/training/TDC_TRAINING_RUNTIME.md) · [ML design](docs/architecture/ML_TRAINING_DESIGN.md))
- **Open-GMASE policy gates** — fail-closed OPA on train / deploy / predict; Inference UI shows ALLOW/DENY
- **CompliancePulse ingest** — default forward of `GMASE_TOOL_DECISION` to CP audit trail (research ingest path; multi-tenant SaaS separate)
- **CCRP training console** — deploy and monitor jobs via API and `/ccrp/training-environment`
- **SIEM export** — canonical audit events to Splunk, Microsoft Sentinel, OCI Logging, or HTTP webhooks

---

## Testing

**Frontend E2E** (from `frontend/`):

```bash
npm run test:e2e:install
npm run test:e2e:chromium
npm run test:e2e:api    # CAN JCS + Hugging Face + NLP DP API (latter skips unless E2E_WAIT_FOR_LOCAL_TRAINING=true)
# Opt-in full NLP DP path (API + /tdc/training UI panel):
E2E_WAIT_FOR_LOCAL_TRAINING=true npm run test:e2e:nlp-dp
```

Backend must be healthy at `http://localhost:5001/health`.

**Backend** (from `backend/`):

```bash
npm run test:unit
npm run test:integration
```

See [TESTING_GUIDE.md](docs/development/TESTING_GUIDE.md) for CI, HF env flags, and SCITT CCF test patterns.

---

## Verification, API docs & enclave edge

Run the full local presubmit gate (repo hygiene, backend ESLint + TypeScript `checkJs` + Jest, Python `ruff` + `pytest`, Rust `clippy` + `cargo test`, frontend ESLint + Vite 5 build):

```bash
npm run ci:local
npm run demo:walkthrough   # ~250 ms zero-Docker PQC (ML-KEM-1024 + ML-DSA-87) + TDX + Merkle verification
```

- **Interactive API docs:** `GET /api/docs` (Swagger UI) and `GET /api/openapi.json` (OpenAPI 3.1.0).
- **Observability probes:** `GET /healthz`, `GET /readyz`, `GET /metrics` (Prometheus exposition).
- **Architecture map:** [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md) · **Rust TEE enclave edge:** [rust/can-guest-agent/README.md](rust/can-guest-agent/README.md).

---

## Technology stack

| Layer | Technologies |
|-------|----------------|
| Frontend | React 18, Vite 5, Material-UI, React Router, Axios |
| Backend | Node.js 20, Express, Sequelize, PostgreSQL 15+, TypeScript (`checkJs`) |
| Enclave Edge | Rust (`rust/can-guest-agent`: ML-KEM-768/1024 + X25519 + `zeroize` + `configfs-tsm`) |
| Identity | Keycloak (OIDC / JWT) |
| Ledger | SCITT CCF (Microsoft) |
| Infrastructure | Docker Compose (dev), Kubernetes (prod), Terraform (OCI/Azure) |

---

## Contributing

1. Fork the repository  
2. Create a feature branch (`git checkout -b feature/your-feature`)  
3. Commit with a clear message  
4. Open a Pull Request  

Run `npm run status` and relevant tests before submitting.

---

## Glossary (essential terms)

| Term | Meaning |
|------|---------|
| **CAN** | Confidential AI Network — this platform |
| **TDC** | Training Data Consumer — requests training on contracted data |
| **TDP** | Training Data Provider — owns and publishes datasets |
| **CCRP** | Confidential Clean Room Provider — hosts secure training environments |
| **G-MASE** | Governed Multi-Agent SecOps Environment — SecOps swarm pattern under zero-trust sidecars |
| **Open-GMASE Core** | Apache 2.0 community G-MASE reference (`open-gmase-core/`) |
| **CompliancePulse AI** | Commercial / SaaS control-plane path for agent governance (`compliancepulse-ai/`) |
| **Ricardian contract** | Human-readable legal terms plus machine-enforceable structure |
| **SCITT CCF** | Confidential consortium ledger for tamper-evident contract records |
| **TEE** | Trusted Execution Environment — hardware-isolated enclave for confidential processing |
| **DEPA** | India’s iSPIRT **Data Empowerment and Protection Architecture** ([depa.world](https://depa.world)) |
| **PET** | Privacy-Enhancing Technology (DP, federated learning, secure MPC, etc.) |
| **Differential privacy (DP)** | Privacy guarantee via ε (epsilon) and δ (delta) budgets on training outputs |
| **DP-SGD** | Differentially Private SGD — clipped noisy gradients during training |
| **Opacus** | PyTorch library implementing DP-SGD in our NLP trainer (`train.py`) |
| **privacyMetrics** | Spent ε, δ, mechanism on completed jobs — TDC **Privacy metrics** panel |
| **Hugging Face (HF) Hub** | External model/dataset registry; dev catalog references Hub repos |
| **local-docker** | `TRAINING_EXECUTION_MODE` — `train.py` in Docker (cross-platform, Opacus DP) |
| **local-native** | Host `train.py` on Apple Silicon — PyTorch **MPS** + same HF/Opacus stack as Docker |
| **local-mlx** | Host **Apple MLX** trainer on Mac — fast GPU dev, no DP |
| **MLX** | Apple’s ML framework for Apple Silicon GPU |
| **MPS** | Metal Performance Shaders — PyTorch GPU backend on macOS |
| **SIEM** | Security analytics export (Splunk, Sentinel, OCI Logging, webhooks) |
| **OPA** | Open Policy Agent — Rego policy engine used by Open-GMASE gates |

**Full glossary** (training modes, LoRA, CAN JCS, KMS, …): [docs/GLOSSARY.md](docs/GLOSSARY.md).

Extended cloud/IAM/networking tables: [ARCHITECTURE.md](docs/ARCHITECTURE.md), [OCI](docs/production/OCI_SECURITY_ARCHITECTURE.md) / [Azure](docs/production/AZURE_SECURITY_ARCHITECTURE.md) security docs.

---

## License and support

- **License:** MIT (see `package.json`; Open-GMASE Core is Apache 2.0, see [`open-gmase-core/LICENSE`](open-gmase-core/LICENSE))  
- **Docs:** [docs/README.md](docs/README.md) · [Website](https://dpi-apps.space) · [Blog](https://blog.dpi-apps.space/)  
- **Issues:** GitHub Issues  

---

*Last updated: 2026-12-11*
