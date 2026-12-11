# Confidential AI Network — Architecture & Code Map

A single-page developer map tracing the four core end-to-end flows and Production Readiness (PRR) surfaces across the repository.

## 1. Runtime Topology

| Layer | Directory | Tech Stack | Responsibility |
|-------|-----------|------------|----------------|
| **Portal UI** | `frontend/` | React 18, MUI 5, React Query, lazy routes | Role portals (TDP, TDC, TSP/CCRP, Auditor, AppAdmin) |
| **Control Plane API** | `backend/` | Node 20, Express, Sequelize (PostgreSQL) | Contracts, datasets, auth/IAM, CAN JCS/CCR, key release, provenance |
| **Shared Value Objects** | `shared/valueObjects/` | TypeScript (`strict: true`) | Shared domain models & validators |
| **Training & Inference** | `training/`, `inference/`, `backend/local-training/` | Node + Python 3.12 (PyTorch, Opacus) | Container/native/Linux-TEE job dispatch, DP-SGD training, `hybrid2.` in-guest unwrap |
| **TEE Guest Edge (Minimal TCB)** | `rust/can-guest-agent/` | Rust (zeroize, FIPS 203 ML-KEM-1024 + X25519) | High-assurance in-enclave keygen, `hybrid2.` unwrap, `report_data` binding |
| **Marketing & Docs** | `marketing-website/`, `docs/` | Static HTML / Jekyll / Markdown | Product site, architecture docs, engineering blog |

---

## 2. The Four Core End-to-End Flows

### Flow A — Identity, Roles & Authentication
1. **OIDC / Keycloak / Wallet Auth:** `backend/routes/auth.js` mounts modular sub-routers in `backend/routes/auth/{profileOnboarding,didWallet,passwordReset}.js`.
2. **Token Verification & RBAC:** `backend/middleware/auth.js` validates JWT/Keycloak tokens and attaches `req.user` (`TDP`, `TDC`, `TSP`/`CCRP`, `Auditor`, `AppAdmin`).
3. **Frontend Session & Lazy Routing:** `frontend/src/contexts/UserContext.js` + `frontend/src/App.js` (theme in `frontend/src/theme/canTheme.js`).

### Flow B — Ricardian Contract Creation & Dual PQC Signing
1. **Contract Lifecycle & Validation:** `backend/routes/contracts.js`, `backend/services/contractService.js`, `backend/services/contractSigningGate.js`.
2. **Dual Classical + Post-Quantum Signing (`dual1.`):**
   - `backend/services/signingKeyService.js` (DB, OpenBao/Vault Transit, Azure Key Vault, PKCS#11 HSM backends)
   - `backend/services/dualContractSigning.js` + `backend/services/pqc.js` (`ECDSA_P256 + ML-DSA-65 / ML-DSA-87`, NIST FIPS 204).
3. **Portal UI:** `frontend/src/pages/CreateRicardianContract.js`, `frontend/src/pages/ContractDetail.js`, `frontend/src/components/contracts/{ContractStatusChips,JsonTreeView}.js`.

### Flow C — Hardware-Attested Key Release & In-Guest `hybrid2.` Unwrap
1. **Owner Key Broker & Policy Gate:** `backend/services/ownerKeyBroker.js`, `backend/services/keyReleaseClient.js`, `backend/services/keyReleasePolicy.js` (fail-closed on debug guests, missing/unbound `report_data`, or unapproved measurements).
2. **Hardware Quote Verification:**
   - AMD SEV-SNP: `backend/services/sevSnpQuote.js` + `training/azure_guest_quote.py`
   - Intel TDX Quote v4: `backend/services/tdxQuote.js`
3. **Hybrid PQC Transport (`hybrid1.` / `hybrid2.`):**
   - Control plane seal: `backend/services/pqc.js` (`ML-KEM-768`/`ML-KEM-1024` + `X25519` → HKDF → `AES-256-GCM`)
   - In-guest unwrap: `backend/local-training/guest_key.py` + `backend/local-training/mlkem768_pure.py` (Python) and `rust/can-guest-agent/` (Rust minimal-TCB binary).

### Flow D — Confidential DP Training & Merkle Audit Provenance
1. **Execution Dispatch:** `training/tdcTrainingExecutionService.js`, `training/linuxCcrRunner.js`, `training/localDockerTrainingRunner.js`.
2. **Trainer & Differential Privacy:** `backend/local-training/train.py`, `backend/local-training/dp_config.py`, `backend/local-training/trainer_helpers.py`, `backend/local-training/ml_metadata.py` (pickle-free `.safetensors`, strict DP epsilon/delta cap).
3. **Audit & Merkle Proofs:** `backend/routes/can-provenance.js`, `backend/services/canProvenanceService.js`, `frontend/src/pages/AuditorAuditTree.js`.

---

## 3. Production Readiness (PRR) Surfaces

| Surface | Path | Purpose |
|---------|------|---------|
| **Fail-Fast Config** | `backend/config/env.js` | Validates env schema at boot; enforces production DB & JWT invariants |
| **Structured Redacted Logs** | `backend/services/logger.js` | JSON logs in production, automatic secret/token/DEK redaction |
| **Request Correlation** | `backend/middleware/requestContext.js` | Propagates/mints `X-Request-Id` on every request & response |
| **Error Taxonomy** | `backend/middleware/errorHandler.js` | Typed `AppError` hierarchy & uniform `{ error, code, message, requestId }` envelope |
| **Health & Metrics** | `backend/server.js`, `backend/services/metricsService.js` | `/healthz` (liveness), `/readyz` (PostgreSQL + key-release readiness), `/metrics` (Prometheus) |
| **Presubmit CI** | `.github/workflows/ci.yml`, `scripts/verify-repo-hygiene.js` | Fast (< 2 min) hermetic Jest + pytest + Rust + frontend build + hygiene gate |

---

## 4. Fast Local Verification

```bash
npm run demo:walkthrough   # 5-second zero-Docker crypto walkthrough (dual1 + hybrid2 + TDX + Merkle)
npm run verify:hygiene     # License, .nvmrc, doc anchors, zero hardcoded paths
npm run ci:local           # Full local presubmit (hygiene + Jest + pytest + frontend build)
```
