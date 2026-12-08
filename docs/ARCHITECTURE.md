# 🏗️ System Architecture

> **Documentation map:** Canonical docs live under topic folders — see **[README.md](README.md)**. Deep dives: [architecture/](architecture/), [features/](features/), [security/](security/), [production/](production/).

Complete technical architecture documentation for the Contract Management System. This guide consolidates all architecture and technical design information.

## 📋 Table of Contents

1. [System Overview](#system-overview)
2. [Architecture Components](#architecture-components)
3. [Confidential AI Network (CAN)](#confidential-ai-network-can)
3. [SCITT CCF Integration Architecture](#scitt-ccf-integration-architecture)
4. [Merkle Tree Provenance Architecture](#merkle-tree-provenance-architecture)
5. [Multi-Cloud TEE Provisioning Architecture](#multi-cloud-tee-provisioning-architecture)
6. [TDC Model Upload & TEE Integration Architecture](#tdc-model-upload--tee-integration-architecture)
7. [CCRP Environment Monitoring Architecture](#ccrp-environment-monitoring-architecture)
8. [Authentication & Authorization](#authentication--authorization)
9. [Database Design](#database-design)
10. [API Architecture](#api-architecture)
11. [Frontend Architecture](#frontend-architecture)
12. [Legacy System Integration](#legacy-system-integration-deprecated)
13. [Secret Management](#secret-management)
14. [Differential Privacy Architecture](#differential-privacy-architecture)
15. [LUKS Encryption Architecture](#luks-encryption-architecture)
16. [Security Architecture](#security-architecture)
17. [Deployment Architecture](#deployment-architecture)
18. [Testing Architecture](#testing-architecture)

## 🎯 System Overview

### **High-Level Architecture**

```mermaid
graph TB
    subgraph "Contract Management System"
        subgraph "Presentation Layer"
            Frontend["Frontend<br/>(React)<br/>Port: 3000"]
        end
        
        subgraph "Application Layer"
            Backend["Backend<br/>(Node.js)<br/>Port: 5001"]
            Keycloak["Keycloak<br/>(IAM)<br/>Port: 8080"]
        end
        
        subgraph "Contract Router Service"
            Router["Contract Router<br/>Service"]
            Ethereum["Ethereum<br/>Service"]
            SCITT["SCITT CCF<br/>Service"]
            Migration["Migration<br/>Orchestrator"]
        end
        
        subgraph "Data Layer"
            PostgreSQL["PostgreSQL<br/>(Primary)<br/>Port: 5432"]
            SCITTLedger["SCITT CCF<br/>Ledger<br/>Port: 8000"]
            LegacySystem["Legacy<br/>System<br/>Port: 8545"]
        end
    end
    
    Frontend <--> Backend
    Backend <--> Keycloak
    Backend --> Router
    Router --> Ethereum
    Router --> SCITT
    Router --> Migration
    Backend --> PostgreSQL
    SCITT --> SCITTLedger
    Legacy --> LegacySystem
```

### **System Components**
- **Frontend**: React.js with Material-UI
- **Backend**: Node.js with Express.js
- **Database**: PostgreSQL with Sequelize ORM
- **Authentication**: Keycloak IAM
- **Legacy System**: Traditional blockchain (deprecated)
- **SCITT CCF**: High-performance confidential computing ledger
- **Provenance Tracking**: Merkle Tree-based lineage with SCITT CCF integration
- **Multi-Cloud TEE**: AWS Nitro, Azure SGX, GCP Confidential VMs, OCI TEE
- **Model Management**: Encrypted AI model upload and TEE-based decryption
- **Environment Monitoring**: Real-time CCRP dashboard with metrics and alerts
- **Secret Management**: HashiCorp Vault
- **Cloud Providers**: AWS, Azure, GCP, OCI

## 🤝 Confidential AI Network (CAN)

The **Confidential AI Network (CAN)** is a **parallel “CAN path”** implemented alongside the existing portal workflow. It is designed to align with the design doc trust model:

- **Principal-owned keys**: For CAN jobs, the platform **must not generate, hold, or receive** principal-owned **DEK/MEK** or plaintext assets.
- **Attestation-first**: Key release is intended to be gated by CCR/TEE attestation (MVP uses a simulated bundle).
- **Escrow + deadline enforcement**: A Job Coordination Service (JCS) manages an escrow state machine with a hard timeout.
- **Provenance event stream**: CAN emits an append-only, **hash-chained** event log for auditability.

### CAN components (current implementation)

**Backend routes**
- `backend/routes/can-jcs.js` — create job, attestation, `orchestrate`, `renew-leases`, `key-released`, `azure-key-release`, `seal-output`, release to the scheduler, SSE events, training status
- `backend/routes/can-ccr.js` — CCR session key delivery. Raw key bytes are rejected. A wrapped key is checked and then discarded
- `backend/routes/can-provenance.js` — provenance event query

**Backend services**
- `backend/services/canJcsService.js` — escrow state machine, clean-room session, and the Key Orchestrator
- `backend/sdk/owner-kbs.js` — owner Key Broker the orchestrator calls (`MockOwnerKbs`, `ProductionOwnerKbs`, `HttpOwnerKbsClient`)
- `backend/services/keyReleaseClient.js`, `keyReleasePolicy.js`, `hpke.js`, `pqc.js`, `azureKeyRelease.js`, `cloudKeyRelease.js` — mock release, policy, HPKE, the ML-KEM-768 hybrid seal, and cloud brokers that fail closed
- `backend/services/canEscrowSweeper.js` — background sweeper for overdue jobs
- `backend/services/canProvenanceService.js` — append-only hash-chain events
- `backend/services/canWebhookDispatcher.js` — best-effort event webhooks (HMAC signed)
- `backend/services/canLocalCcrpExecutor.js` — triggers local training for `ccrProvider=local` (simulate/docker)

**Backend models / tables**
- `can_jcs_jobs` — JCS jobs (`jobId`, `contractId` as string, `escrowState`, `escrowDeadline`, `ccrProvider`, `trainingJobId`)
- `can_jcs_events` — job event stream (for SSE + debugging)
- `can_ccr_sessions` — CCR session records
- `can_jcs_attestations` — stored attestation bundles
- `can_provenance_events` — tamper-evident CAN provenance (hash chained)

### CAN job flow

The sequence, including a refused broker and Azure Secure Key Release, is in [UML 4+1 §2.3–2.6](architecture/UML_4PLUS1_ARCHITECTURE.md). In short:

1. `POST /api/can/jcs/jobs` opens the job and a clean-room session in `REQUESTED`. The session key is hybrid X25519 and ML-KEM-768 unless `CAN_PQC_MODE=classical`. The attestation bundle is simulated unless a verified guest report is stored.
2. Portal **Start training** calls `orchestrateOwners`. It asks each dataset owner's Key Broker for the DEK and the model publisher's broker for the MEK, using `metadata.kbsEndpoint`. One refusal drops the round. A direct caller can still post `owners`.
3. When every owner returns a key wrapped to `pk_ccr`, the job records `dekReceivedAt` and `mekReceivedAt` and the session becomes `READY`.
4. `POST .../release` moves the job to `RELEASED` and the session to `RUNNING`. A local provider may then link a training job.
5. `POST .../key-released` remains the direct signal for one owner who wraps a key to `tlsPublicKey`. The API checks the wrap, zeroes the bytes, and stores the time.

Portal **Start training** runs this sequence on the local profile and records a simulated report. A production profile waits for a verified SEV-SNP quote.

### Identity/Auth notes (MVP vs target)

- **Portal users** continue to use **Keycloak JWT Bearer tokens**.
- **CAN principals** are authenticated separately from Keycloak users.
  - **MVP (dev/test)**: `X-CAN-Principal-Id` header (`backend/middleware/canPrincipalAuth.js`)
  - **Target**: certificate-based principal auth + short-lived tokens (per design doc)

## 🧩 Architecture Components

### **Frontend Layer**
```
frontend/
├── src/
│   ├── components/          # Reusable UI components
│   ├── pages/               # Page-level components
│   ├── services/            # API service layer
│   ├── contexts/            # React context providers
│   ├── utils/               # Utility functions
│   └── styles/              # CSS and styling
├── public/                  # Static assets
└── tests/                   # Frontend tests
```

**Key Features**:
- **Component-Based Architecture**: Modular, reusable components
- **State Management**: React Context for global state
- **Routing**: React Router for navigation
- **API Integration**: Axios for HTTP requests
- **UI Framework**: Material-UI for consistent design

### **Backend Layer**
```
backend/
├── routes/                  # API route handlers
│   ├── contractSigning.js  # Unified contract signing API (includes enterprise signing)
│   ├── auth.js             # Authentication routes
│   ├── contracts.js        # Contract management routes
│   ├── datasets.js         # Dataset management routes
│   ├── users.js            # User management routes
│   ├── scitt-ccf.js        # SCITT CCF integration routes
│   └── [other routes...]   # Additional API routes
├── services/                # Business logic layer
│   ├── scittCcfService.js  # SCITT CCF integration service
│   ├── contractSigningService.js  # Traditional signing service
│   ├── enterpriseSigningService.js # Enterprise signing service
│   ├── cloudKmsService.js  # Cloud KMS integration service
│   ├── contractRouterService.js  # Contract routing service
│   ├── systemHealthMonitor.js   # Health monitoring service
│   └── legacyService.js         # Legacy system service (deprecated)
├── models/                  # Database models
│   ├── ScittClaim.js       # SCITT CCF claims model
│   ├── EnterpriseKey.js    # Enterprise key model
│   ├── SigningRequest.js   # Signing request model
│   ├── SystemHealthLog.js  # Health logging model
│   └── Contract.js         # Enhanced contract model
├── middleware/              # Express middleware
├── scripts/                 # Utility scripts
├── tests/                   # Backend tests
└── config/                  # Configuration files
```

**Key Features**:
- **RESTful API**: Standard HTTP endpoints
- **Service Layer**: Business logic separation
- **Database ORM**: Sequelize for database operations
- **Authentication**: JWT token validation
- **Validation**: Request/response validation
- **SCITT CCF Architecture**: Primary ledger with legacy system support

### **Database Layer**
```
Database Schema:
├── users                    # User accounts and profiles
├── contracts               # Contract management (enhanced with SCITT CCF)
├── datasets                # Dataset information
├── ai_models              # AI model metadata
├── ccrp_cloud_credentials # Cloud provider credentials
├── scitt_claims           # SCITT CCF claims storage
├── system_health_log      # System health monitoring
├── enterprise_keys        # Enterprise signing keys
├── signing_requests       # Contract signing requests
├── signatures             # Digital signatures
├── signing_events         # Signing event logs
├── user_keys              # User signing keys
├── audit_logs             # System audit logs
├── privacy_budgets        # Differential privacy budgets
├── privacy_budget_logs    # Privacy budget consumption logs
├── privacy_operations_logs # Privacy operations logs
├── provenance_captures    # Data provenance tracking
├── provenance_nodes       # Provenance graph nodes
├── provenance_verifications # Provenance verifications
├── merkle_trees           # Merkle tree structures
├── notifications          # System notifications
├── training_environments  # Training environment configurations
├── training_jobs          # Training job records
├── contract_templates     # Contract templates
├── constraint_categories  # Data constraint categories
├── constraint_fields      # Constraint field definitions
├── constraint_values      # Constraint values
├── consents               # User consent records
├── data_breaches          # Data breach records
├── data_processing_records # Data processing records
├── grievances             # User grievance records
├── environment_costs      # Environment cost tracking
└── environment_resources  # Environment resource tracking
```

## 🔗 SCITT CCF Integration Architecture

### **What is SCITT CCF?**

SCITT CCF (Supply Chain Integrity Transparency and Trust) is Microsoft's high-performance ledger application built on Confidential Consortium Framework (CCF). It provides:

- **10-100x Performance**: Massive throughput improvement over Ethereum
- **Confidential Computing**: Hardware-level TEE (Trusted Execution Environment) support
- **Standards Compliance**: IETF SCITT working group standards
- **Enterprise Ready**: Production-grade infrastructure

### **SCITT CCF Architecture Components**

#### **1. Contract Router Service**
The central orchestrator that intelligently routes contract operations:

```mermaid
graph TB
    subgraph "Contract Router Service"
        subgraph "Core Components"
            RouteSelection["Route Selection<br/>Algorithm"]
            FallbackLogic["Fallback Logic<br/>& Recovery"]
            HealthCheck["Health Check<br/>Integration"]
        end
        
        subgraph "Service Integration"
            EthereumService["Ethereum<br/>Service"]
            SCITTService["SCITT CCF<br/>Service"]
            MigrationOrchestrator["Migration<br/>Orchestrator"]
        end
    end
    
    RouteSelection --> EthereumService
    RouteSelection --> SCITTService
    FallbackLogic --> EthereumService
    FallbackLogic --> SCITTService
    HealthCheck --> EthereumService
    HealthCheck --> SCITTService
    MigrationOrchestrator --> EthereumService
    MigrationOrchestrator --> SCITTService
```

**Key Features**:
- **Intelligent Routing**: Automatically selects best system for each operation
- **Fallback Mechanisms**: Seamless fallback if primary system fails
- **Health Monitoring**: Real-time system health assessment
- **Migration Support**: Gradual migration from Ethereum to SCITT CCF

#### **2. SCITT CCF Service Layer**
Handles all interactions with the SCITT CCF Ledger:

```mermaid
graph TB
    subgraph "SCITT CCF Service Layer"
        subgraph "Core Operations"
            ClaimBuilder["Claim Builder<br/>& Submitter"]
            TEEAttestation["TEE Attestation<br/>& Validation"]
            ReceiptManager["Receipt Manager<br/>& Storage"]
        end
        
        subgraph "SCITT CCF Integration"
            HTTPClient["HTTP Client<br/>& API Calls"]
            Authentication["Authentication<br/>& Security"]
            ErrorHandling["Error Handling<br/>& Retry Logic"]
        end
    end
    
    ClaimBuilder --> HTTPClient
    TEEAttestation --> Authentication
    ReceiptManager --> ErrorHandling
    HTTPClient --> Authentication
    Authentication --> ErrorHandling
```

**Key Features**:
- **Claim Management**: Builds and submits SCITT CCF claims
- **TEE Integration**: Supports AMD SEV-SNP and virtual platforms
- **Receipt Handling**: Manages SCITT CCF receipts and verification
- **Local Storage**: Caches claims locally for fallback and auditing

#### **3. System Health Monitor**
Continuously monitors system health and performance:

```mermaid
graph TB
    subgraph "System Health Monitor"
        subgraph "Monitoring Components"
            HealthChecks["Health Checks<br/>& Monitoring"]
            PerformanceMetrics["Performance<br/>Metrics"]
            AlertSystem["Alert System<br/>& Notifications"]
        end
        
        subgraph "Data Collection"
            ResponseTime["Response Time<br/>Monitoring"]
            UptimeTracking["Uptime Tracking<br/>& Calculation"]
            ErrorRate["Error Rate<br/>& Analysis"]
        end
    end
    
    HealthChecks --> ResponseTime
    PerformanceMetrics --> UptimeTracking
    AlertSystem --> ErrorRate
    ResponseTime --> AlertSystem
    UptimeTracking --> AlertSystem
    ErrorRate --> AlertSystem
```

**Key Features**:
- **Real-time Monitoring**: Continuous health status tracking
- **Performance Metrics**: Response time, throughput, and error rate monitoring
- **Alert System**: Proactive notification of system issues
- **Historical Data**: Performance trend analysis and reporting

### **Migration Architecture**

#### **Hybrid Migration Strategy**
The system supports three migration modes:

```mermaid
graph LR
    subgraph "Migration Modes"
        LegacyOnly["LEGACY_ONLY<br/>Traditional<br/>System"]
        Hybrid["HYBRID<br/>Both Systems<br/>Simultaneously"]
        SCITTOnly["SCITT_CCF_ONLY<br/>High Performance<br/>Ledger Only"]
    end
    
    LegacyOnly --> Hybrid
    Hybrid --> SCITTOnly
    SCITTOnly -.-> LegacyOnly
```

**Migration Modes**:

1. **LEGACY_ONLY**:
   - Traditional system operation
   - No SCITT CCF integration
   - Legacy mode for troubleshooting

2. **HYBRID** (Recommended):
   - New contracts go to SCITT CCF
   - Existing contracts remain on legacy system
   - Automatic fallback if SCITT CCF fails
   - Gradual migration path

3. **SCITT_CCF_ONLY**:
   - All contracts use SCITT CCF
   - No Ethereum fallback
   - Maximum performance
   - Requires SCITT CCF to be fully operational

#### **Migration Flow**

```mermaid
flowchart TD
    A["Contract<br/>Creation<br/>Request"] --> B["Route Selection<br/>Algorithm"]
    B --> C["Target System<br/>(SCITT CCF or<br/>Ethereum)"]
    C --> D["Health Check<br/>& Validation"]
    D --> E["Execute<br/>Operation"]
    E --> F["Fallback Logic<br/>(if needed)"]
    F --> G["Operation<br/>Complete"]
    
    D -->|"Health Check Failed"| F
    E -->|"Operation Failed"| F
```

### **SCITT CCF Data Flow**

#### **Contract Creation Flow**

```mermaid
sequenceDiagram
    participant F as Frontend<br/>Contract Form
    participant B as Backend API<br/>/api/contracts
    participant R as Contract Router<br/>Service
    participant S as SCITT CCF<br/>Service
    participant L as SCITT CCF<br/>Ledger
    participant D as Database
    
    F->>B: Submit Contract
    B->>R: Route Contract
    R->>S: Process Contract
    S->>S: Build Claim
    S->>L: Submit Claim
    L-->>S: Return Receipt
    S->>D: Store Receipt & Update DB
    D-->>S: Confirm Storage
    S-->>R: Return Success
    R-->>B: Return Success
    B-->>F: Return Success
```

#### **Contract Retrieval Flow**

```mermaid
sequenceDiagram
    participant F as Frontend<br/>Contract List
    participant B as Backend API<br/>/api/contracts
    participant R as Contract Router<br/>Service
    participant S as SCITT CCF<br/>Service
    participant E as Ethereum<br/>Service
    participant D as Database
    
    F->>B: Request Contracts
    B->>R: Route Request
    R->>R: Check Source<br/>(SCITT CCF or Ethereum)
    
    alt SCITT CCF Source
        R->>S: Retrieve from SCITT CCF
        S-->>R: Return SCITT Data
    else Ethereum Source
        R->>E: Retrieve from Ethereum
        E-->>R: Return Ethereum Data
    end
    
    R->>D: Merge & Store Unified Data
    D-->>R: Confirm Storage
    R-->>B: Return Unified Data
    B-->>F: Return Contract List
```

### **Performance Architecture**

#### **Performance Comparison**

```mermaid
graph LR
    subgraph "Throughput Comparison"
        Legacy["Legacy<br/>System<br/>15-30 TPS"]
        SCITT["SCITT CCF<br/>Ledger<br/>1,500-3,000 TPS"]
        Improvement["Improvement<br/>Factor<br/>50-200x"]
    end
    
    Legacy --> SCITT
    SCITT --> Improvement
```

```mermaid
graph LR
    subgraph "Latency Comparison"
        LegacyLatency["Legacy<br/>System<br/>12-15 seconds"]
        SCITTLatency["SCITT CCF<br/>Ledger<br/>100-500ms"]
        LatencyImprovement["Improvement<br/>Factor<br/>24-150x"]
    end
    
    LegacyLatency --> SCITTLatency
    SCITTLatency --> LatencyImprovement
```

### **Security Architecture**

#### **TEE (Trusted Execution Environment) Support**

```mermaid
graph TB
    subgraph "TEE Architecture"
        AMD["AMD SEV-SNP<br/>Hardware TEE<br/>Production Ready"]
        Virtual["Virtual Platform<br/>Development<br/>& Testing Environment"]
        Future["Future TEE<br/>Support<br/>(Intel SGX, ARM CCA)"]
    end
    
    AMD --> Virtual
    Virtual --> Future
```

**TEE Features**:
- **Memory Encryption**: Hardware-level memory protection
- **Attestation**: Cryptographic proof of execution environment
- **Isolation**: Secure execution environment separation
- **Integrity**: Protection against tampering and attacks

#### **Confidential Computing Benefits**
- **Data Privacy**: Data remains encrypted during processing
- **Code Integrity**: Execution environment cannot be modified
- **Audit Trail**: Cryptographic proof of all operations
- **Compliance**: Meets regulatory requirements for data handling

## 🔗 Merkle Tree Provenance Architecture

### **Overview**

The system implements comprehensive data lineage tracking using Merkle trees integrated with SCITT CCF for cryptographically verifiable provenance. This ensures complete auditability and traceability of AI model training processes.

### **Provenance Architecture Components**

```mermaid
graph TB
    subgraph "Provenance Tracking System"
        subgraph "Core Services"
            ProvenanceService["Provenance Tracking<br/>Service"]
            MerkleTreeManager["Merkle Tree<br/>Manager"]
            NodeValidator["Provenance Node<br/>Validator"]
        end
        
        subgraph "Data Sources"
            TrainingData["Training Data<br/>Sources"]
            AIModels["AI Model<br/>Artifacts"]
            ExecutionLogs["Training Execution<br/>Logs"]
            ContractData["Contract<br/>Metadata"]
        end
        
        subgraph "Storage & Verification"
            ProvenanceDB["Provenance<br/>Database"]
            SCITTIntegration["SCITT CCF<br/>Integration"]
            CrossCloudVerify["Cross-Cloud<br/>Verification"]
        end
    end
    
    TrainingData --> ProvenanceService
    AIModels --> ProvenanceService
    ExecutionLogs --> ProvenanceService
    ContractData --> ProvenanceService
    
    ProvenanceService --> MerkleTreeManager
    ProvenanceService --> NodeValidator
    
    MerkleTreeManager --> ProvenanceDB
    NodeValidator --> SCITTIntegration
    SCITTIntegration --> CrossCloudVerify
```

### **Provenance Data Model**

#### **Provenance Node Structure**
```javascript
{
  nodeId: "unique_node_identifier",
  nodeType: "DATA|CODE|MODEL|EXECUTION|CONTRACT",
  contentHash: "sha256_content_hash",
  parentHash: "parent_node_hash",
  timestamp: "ISO_8601_timestamp",
  digitalSignature: "cryptographic_signature",
  metadata: {
    operation: "specific_operation_type",
    userId: "user_identifier",
    contractId: "contract_identifier",
    teeEnvironment: "tee_details",
    crossCloudVerifications: "verification_results"
  }
}
```

#### **Merkle Tree Structure**
```javascript
{
  sessionId: "training_session_identifier",
  rootHash: "merkle_tree_root_hash",
  nodes: ["array_of_node_hashes"],
  proofs: {
    "nodeId": "merkle_proof_path"
  },
  scittReceipt: "scitt_ccf_receipt",
  verificationStatus: "VERIFIED|PENDING|FAILED"
}
```

### **API Endpoints**

#### **Provenance Management** (`/api/provenance/`)
- `POST /initialize` - Initialize provenance tracking session
- `POST /nodes` - Create new provenance node
- `POST /trees/:sessionId/nodes` - Add node to Merkle tree
- `POST /nodes/:nodeId/verify` - Verify specific provenance node
- `POST /chains/:sessionId/verify` - Verify complete provenance chain
- `GET /reports/:sessionId` - Generate provenance report

### **Integration with Training Workflows**

```javascript
// Training orchestration with provenance
class TrainingOrchestrationService {
  async executeTrainingWorkflow(contractId, options) {
    // 1. Initialize provenance tracking
    const provenanceSession = await this.provenanceService
      .initializeProvenanceSession(contractId);
    
    // 2. Create provenance nodes for each training step
    await this.provenanceService.createProvenanceNode({
      nodeId: `data_ingestion_${sessionId}`,
      type: 'DATA',
      content: trainingDataMetadata,
      metadata: { operation: 'DATA_INGESTION' }
    });
    
    // 3. TEE environment provisioning with provenance
    const teeEnvironment = await this.provisionTEEEnvironment(contract);
    await this.provenanceService.createProvenanceNode({
      nodeId: `tee_provisioning_${sessionId}`,
      type: 'EXECUTION',
      content: teeEnvironment,
      metadata: { operation: 'TEE_PROVISIONING' }
    });
    
    // 4. Model training with continuous provenance tracking
    // ... training steps with provenance nodes
    
    // 5. Generate final provenance report
    return await this.provenanceService.getProvenanceReport(sessionId);
  }
}
```

### **Security Features**

#### **Cryptographic Verification**
- **Digital Signatures**: Each node cryptographically signed
- **Hash Chains**: Tamper-evident linked hash chains
- **Merkle Proofs**: Efficient verification of node inclusion
- **SCITT CCF Integration**: Immutable ledger storage

#### **Cross-Cloud Verification**
- **Multi-Provider Attestation**: Verification across cloud providers
- **TEE Integration**: Hardware-level execution verification
- **Consensus Mechanisms**: Multiple verification sources

### **Performance Characteristics**

| Operation | Complexity | Throughput | Use Case |
|-----------|------------|------------|----------|
| Node Creation | O(1) | 1000+ ops/sec | Real-time tracking |
| Merkle Tree Build | O(n log n) | 100+ trees/sec | Session management |
| Proof Generation | O(log n) | 500+ proofs/sec | Verification |
| Chain Verification | O(n) | 50+ chains/sec | Audit compliance |

## 🌐 Multi-Cloud TEE Provisioning Architecture

### **Overview**

Portal training does not create a cloud account or a cluster for a job. `resolveTrainingExecution` routes a signed contract by the TSP’s provider:

| TSP provider | What runs | Cluster identity |
|--------------|-----------|------------------|
| Local | `local-docker`, `local-native`, or `local-mlx`. `TRAINING_EXECUTION_MODE` applies only here. A non-local mode on a Local contract still runs `local-docker`. | This host |
| Azure | `azure-ccr` submits a Kubernetes Job to the TSP’s existing AKS cluster | Contract `environmentSpecs.cloudAccounts.Azure`, filled from `users.cloud_account.Azure` when a field is blank. Required: subscription, resource group, AKS name |
| GCP | `gcp-ccr` submits a Kubernetes Job to the TSP’s existing GKE cluster | Contract `environmentSpecs.cloudAccounts.GCP`, filled from `users.cloud_account.GCP`. Required: project, location, GKE name |
| OCI | `oci-oke-job` on the TSP’s existing OKE cluster | Contract OCI cluster and namespace |
| AWS | HTTP 501. No `TrainingJob` row is written | — |

The TDC wizard collects the Azure or GCP cluster fields. The kubeconfig path is saved on the TSP dashboard **Cloud Provider** card (`cloudAccount.<Provider>.kubeconfigPath`) or set as `AZURE_CCR_KUBECONFIG` / `GCP_CCR_KUBECONFIG` on the API host. It is not stored on the contract. A missing path returns the Job as **FAILED** (HTTP 502) and does not call `kubectl`. `POST /api/tdc/training/jobs/:jobId/sev-snp-quote` verifies a guest report against `SEV_SNP_ARK_PEM`. When the job is waiting for a quote, a verified report starts the stored runner and the owner brokers receive the same report, VCEK, and ASK. A report that does not match `expectedReportData` returns `REPORT_UNBOUND` and does not start the runner. Until that quote is accepted, the recorded report stays simulated. Key release is not collected as key bytes. The confidential AKS pool in Terraform is opt-in and is not applied by training start. The DEPA `/v1` surface for that quote, organization credentials, and provenance tombstones is the gateway documented in [gateway/README.md](../gateway/README.md).

The diagram and provider samples below describe a target TEE-provisioning service. `/api/multi-cloud-tee` is not mounted. The live start path is `POST /api/tdc/training/contracts/:contractId/start`.

### **Multi-Cloud TEE Architecture**

```mermaid
graph TB
    subgraph "Multi-Cloud TEE System"
        subgraph "TEE Provisioning Service"
            TEEService["TEE Provisioning<br/>Service"]
            ProviderManager["Cloud Provider<br/>Manager"]
            AttestationService["TEE Attestation<br/>Service"]
        end
        
        subgraph "Cloud Providers"
            AWS["AWS Nitro<br/>Enclaves"]
            Azure["Azure SGX<br/>VMs"]
            GCP["GCP Confidential<br/>VMs"]
            OCI["OCI Confidential<br/>Instances"]
        end
        
        subgraph "TEE Features"
            MemoryEncryption["Memory<br/>Encryption"]
            HardwareAttestation["Hardware<br/>Attestation"]
            NetworkIsolation["Network<br/>Isolation"]
            SecureStorage["Secure<br/>Storage"]
        end
    end
    
    TEEService --> ProviderManager
    ProviderManager --> AWS
    ProviderManager --> Azure
    ProviderManager --> GCP
    ProviderManager --> OCI
    
    AWS --> MemoryEncryption
    Azure --> HardwareAttestation
    GCP --> NetworkIsolation
    OCI --> SecureStorage
```

### **Provider-Specific Implementation**

#### **AWS Nitro Enclaves**
```javascript
class AWSProvider extends BaseTEEProvider {
  async provisionEnvironment(config) {
    return {
      id: `aws_${Date.now()}_${uuidv4()}`,
      provider: 'AWS',
      type: 'nitro-enclave',
      instanceType: config.instanceType || 'm5.large',
      teeFeatures: {
        memoryEncryption: true,
        cpuAttestation: true,
        attestationDocument: await this.generateAttestationDocument(),
        pcrs: await this.generatePCRs()
      },
      monitoring: {
        metricsEndpoint: `https://monitoring.${region}.amazonaws.com/enclaves/${environmentId}`,
        healthCheck: `https://${environmentId}.${region}.nitro-enclave.aws/health`
      }
    };
  }
}
```

#### **Azure SGX VMs**
```javascript
class AzureProvider extends BaseTEEProvider {
  async provisionEnvironment(config) {
    return {
      id: `azure_${Date.now()}_${uuidv4()}`,
      provider: 'Azure',
      type: 'sgx-enclave',
      vmSize: config.instanceType || 'Standard_DC2s',
      teeFeatures: {
        enclaveSize: '128MB',
        remoteAttestation: true,
        enclaveQuote: await this.generateSGXQuote(),
        mrenclave: crypto.randomBytes(32).toString('hex')
      }
    };
  }
}
```

### **API Endpoints**

#### **Multi-Cloud TEE APIs** (`/api/multi-cloud-tee/`)
- `GET /providers` - Available TEE providers and capabilities
- `POST /provision` - Provision TEE environment
- `POST /cost-estimate` - Calculate cost estimation
- `GET /environments/:environmentId` - Get environment status
- `GET /environments` - List user environments
- `DELETE /environments/:environmentId` - Terminate environment
- `POST /environments/:environmentId/verify-attestation` - Verify TEE attestation
- `GET /stats` - Multi-cloud TEE statistics

### **Cost Optimization**

#### **Provider Cost Comparison**
| Provider | Instance Type | Hourly Cost | TEE Premium | Total Cost |
|----------|---------------|-------------|-------------|------------|
| AWS | m5.large | $0.096 | 0% | $0.096 |
| Azure | Standard_DC2s | $0.133 | 10% | $0.146 |
| GCP | n2d-standard-2 | $0.078 | 10% | $0.086 |
| OCI | VM.Standard.E4.Flex | $0.060 | 0% | $0.060 |

#### **Intelligent Provider Selection**
```javascript
async selectOptimalProvider(requirements) {
  const providers = await this.getAvailableProviders();
  
  return providers
    .filter(p => this.meetsRequirements(p, requirements))
    .sort((a, b) => {
      const costA = this.calculateTotalCost(a, requirements);
      const costB = this.calculateTotalCost(b, requirements);
      
      // Consider cost, performance, and compliance
      return this.calculateScore(a, costA) - this.calculateScore(b, costB);
    })[0];
}
```

### **Attestation and Verification**

#### **Hardware Attestation Flow**
```mermaid
sequenceDiagram
    participant Client
    participant TEEService
    participant CloudProvider
    participant AttestationVerifier
    
    Client->>TEEService: Request TEE Environment
    TEEService->>CloudProvider: Provision TEE Instance
    CloudProvider-->>TEEService: TEE Instance + Attestation Report
    TEEService->>AttestationVerifier: Verify Attestation
    AttestationVerifier-->>TEEService: Verification Result
    TEEService-->>Client: Verified TEE Environment
```

#### **Cross-Provider Verification**
- **Attestation Standards**: Support for multiple attestation formats
- **Certificate Chains**: Validate hardware certificate chains
- **Consensus Verification**: Multi-provider attestation consensus
- **Continuous Monitoring**: Real-time attestation status monitoring

## 🤖 TDC Model Upload & TEE Integration Architecture

### **Overview**

The system provides a comprehensive AI model upload interface for Training Data Consumers (TDC) with integrated TEE-based model decryption for secure intellectual property protection during training.

### **TDC Model Upload Architecture**

```mermaid
graph TB
    subgraph "TDC Model Upload System"
        subgraph "Frontend Components"
            ModelUpload["TDC Model Upload<br/>Interface"]
            EncryptionConfig["Encryption<br/>Configuration"]
            TEEConfig["TEE Configuration<br/>Settings"]
        end
        
        subgraph "Backend Services"
            UploadAPI["Model Upload<br/>API"]
            ModelService["AI Model<br/>Service"]
            EncryptionService["Encryption<br/>Service"]
            TEEDecryption["TEE Model<br/>Decryption Service"]
        end
        
        subgraph "Storage & Security"
            ModelStorage["Encrypted Model<br/>Storage"]
            KeyManagement["Key Management<br/>Service"]
            AttestationVerify["Attestation<br/>Verification"]
        end
    end
    
    ModelUpload --> UploadAPI
    EncryptionConfig --> EncryptionService
    TEEConfig --> TEEDecryption
    
    UploadAPI --> ModelService
    ModelService --> EncryptionService
    EncryptionService --> ModelStorage
    EncryptionService --> KeyManagement
    
    TEEDecryption --> AttestationVerify
    AttestationVerify --> KeyManagement
```

### **Model Upload Workflow**

#### **Multi-Step Upload Process**
```javascript
// TDC Model Upload Component
const steps = [
  'Upload Model File',
  'Model Details & Encryption', 
  'TEE Configuration & Review'
];

const TDCModelUpload = () => {
  const [activeStep, setActiveStep] = useState(0);
  const [modelFile, setModelFile] = useState(null);
  const [modelDetails, setModelDetails] = useState({
    name: '',
    description: '',
    version: '1.0.0',
    modelType: '',
    architecture: '',
    framework: '',
    parameters: '',
    license: 'MIT'
  });
  const [encryptionConfig, setEncryptionConfig] = useState({
    enabled: true,
    algorithm: 'AES-256-GCM',
    keyManagementService: 'AzureKeyVault',
    keyRotationEnabled: true
  });
  const [teeConfig, setTeeConfig] = useState({
    enabled: true,
    provider: 'Azure',
    instanceType: 'Standard_DC4as_v5',
    attestationRequired: true,
    networkIsolation: true
  });
};
```

#### **Backend Model Processing**
```javascript
// AI Model Upload API
router.post('/upload', requireAuth, upload.single('modelFile'), async (req, res) => {
  try {
    const { user } = req;
    const { modelDetails, encryptionConfig, teeConfig } = req.body;
    
    // 1. Validate user permissions (TDC only)
    if (user.partyType !== 'TDC' && user.partyType !== 'AppAdmin') {
      return res.status(403).json({ error: 'Access denied' });
    }
    
    // 2. Process and encrypt model file
    const encryptedModel = await encryptionService.encryptModel(
      req.file.path, 
      encryptionConfig
    );
    
    // 3. Store model metadata
    const modelRecord = await aiModelService.createAiModel({
      ...modelDetails,
      filePath: encryptedModel.path,
      encryptionConfig,
      teeConfig,
      ownerId: user.id
    });
    
    // 4. Initialize provenance tracking
    await provenanceService.createProvenanceNode({
      nodeId: `model_upload_${modelRecord.id}`,
      type: 'MODEL',
      content: { modelId: modelRecord.id, ...modelDetails },
      metadata: { operation: 'MODEL_UPLOAD', userId: user.id }
    });
    
    res.status(201).json({ 
      success: true, 
      model: modelRecord 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

### **TEE Model Decryption Service**

#### **Secure Decryption Architecture**
```javascript
class TEEService {
  async requestModelDecryption(modelId, teeAttestationReport, decryptionContext) {
    // 1. Verify TEE attestation
    const attestationResult = await this.attestationService
      .verifyAttestation(teeAttestationReport, decryptionContext);
    
    if (!attestationResult.verified) {
      throw new Error(`TEE Attestation failed: ${attestationResult.reason}`);
    }
    
    // 2. Retrieve decryption key from KMS
    const decryptionKey = await this.keyManagementService
      .retrieveDecryptionKey(modelId, decryptionContext);
    
    // 3. Perform secure model decryption within TEE
    const decryptedModelPath = await this._simulateDecryption(modelId, decryptionKey);
    
    return {
      modelId,
      status: 'DECRYPTED',
      decryptedPath: decryptedModelPath,
      attestationVerified: true,
      keyReleased: true,
      timestamp: new Date()
    };
  }
}
```

### **TEE Integration API Endpoints**

#### **TEE Model Decryption** (`/api/tee/`)
- `POST /decrypt-model` - Request model decryption within TEE

#### **API Usage Example**
```javascript
// Request model decryption in TEE
const decryptionRequest = {
  modelId: 'model_12345',
  teeAttestationReport: 'base64_encoded_attestation',
  decryptionContext: {
    contractId: 'contract_67890',
    userId: 'user_123',
    trainingJobId: 'job_456'
  }
};

const response = await fetch('/api/tee/decrypt-model', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify(decryptionRequest)
});
```

### **Security Model**

#### **Encryption at Rest**
- **AES-256-GCM**: Industry-standard encryption for model files
- **Key Separation**: Model keys stored separately from encrypted data
- **Key Rotation**: Automatic key rotation every 30 days
- **Hardware Security**: HSM/KMS integration for key protection

#### **TEE-Based IP Protection**
- **Memory Encryption**: Model data encrypted in memory
- **Attestation Required**: Hardware attestation before key release
- **Network Isolation**: TEE environments network isolated
- **Debug Prevention**: Debug mode disabled in production TEEs

#### **Access Control**
- **Role-Based Access**: Only TDC users can upload models
- **Contract-Based Decryption**: Decryption tied to signed contracts
- **Audit Trail**: Complete audit trail of all operations
- **Provenance Integration**: Model operations tracked in provenance system

## 📊 CCRP Environment Monitoring Architecture

### **Overview**

Confidential Clean Room Providers (CCRP) require comprehensive monitoring and management capabilities for training environments. The system provides real-time monitoring, resource utilization tracking, and performance analytics.

### **Environment Monitoring Architecture**

```mermaid
graph TB
    subgraph "CCRP Monitoring System"
        subgraph "Frontend Dashboard"
            MonitoringDashboard["Environment Monitoring<br/>Dashboard"]
            MetricsCharts["Real-time Metrics<br/>& Charts"]
            AlertsPanel["Alerts & Notifications<br/>Panel"]
        end
        
        subgraph "Backend Services"
            MonitoringAPI["Environment Monitoring<br/>API"]
            MetricsCollector["Metrics Collection<br/>Service"]
            AlertService["Alert Management<br/>Service"]
        end
        
        subgraph "Data Sources"
            EnvironmentAgents["Environment<br/>Monitoring Agents"]
            CloudMetrics["Cloud Provider<br/>Metrics"]
            TEEMonitoring["TEE Performance<br/>Monitoring"]
            ResourceTracking["Resource Usage<br/>Tracking"]
        end
    end
    
    MonitoringDashboard --> MonitoringAPI
    MetricsCharts --> MetricsCollector
    AlertsPanel --> AlertService
    
    MonitoringAPI --> EnvironmentAgents
    MetricsCollector --> CloudMetrics
    AlertService --> TEEMonitoring
    TEEMonitoring --> ResourceTracking
```

### **Real-Time Monitoring Dashboard**

#### **Environment Monitoring Component**
```javascript
const CCRPEnvironmentMonitoring = () => {
  const { currentUser } = useUser();
  
  const { data: monitoringData, isLoading } = useQuery(
    ['environmentMonitoring', currentUser?.id],
    async () => {
      // Fetch environments for CCRP user
      const environmentsRes = await apiService.get(
        `/api/infrastructure/environments?userId=${currentUser.id}`
      );
      
      // Fetch monitoring data for each environment
      const monitoringPromises = environments.map(async (env) => {
        const res = await apiService.get(
          `/api/infrastructure/environments/${env.id}/monitor`
        );
        return { ...env, monitoring: res.data.monitoringData };
      });
      
      return Promise.all(monitoringPromises);
    },
    {
      refetchInterval: 15000, // Real-time updates every 15 seconds
    }
  );
  
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          <MonitorIcon sx={{ mr: 1 }} /> Environment Monitoring
        </Typography>
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Environment Name</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Provider</TableCell>
                <TableCell>CPU Usage</TableCell>
                <TableCell>Memory Usage</TableCell>
                <TableCell>Disk Usage</TableCell>
                <TableCell>Network I/O</TableCell>
                <TableCell>Last Updated</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {monitoringData?.map((env) => (
                <TableRow key={env.id}>
                  <TableCell>{env.name}</TableCell>
                  <TableCell>
                    <Chip 
                      label={env.status} 
                      color={getStatusChipColor(env.status)} 
                      size="small" 
                    />
                  </TableCell>
                  <TableCell>{env.provider}</TableCell>
                  <TableCell>
                    {env.monitoring?.cpuUsage ? 
                      `${env.monitoring.cpuUsage.toFixed(2)}%` : 'N/A'}
                  </TableCell>
                  <TableCell>
                    {env.monitoring?.memoryUsage ? 
                      `${env.monitoring.memoryUsage.toFixed(2)}%` : 'N/A'}
                  </TableCell>
                  <TableCell>
                    {env.monitoring?.diskUsage ? 
                      `${env.monitoring.diskUsage.toFixed(2)}%` : 'N/A'}
                  </TableCell>
                  <TableCell>
                    {env.monitoring?.networkIO ? 
                      `${env.monitoring.networkIO.toFixed(2)} MB/s` : 'N/A'}
                  </TableCell>
                  <TableCell>
                    {env.monitoring?.timestamp ? 
                      new Date(env.monitoring.timestamp).toLocaleString() : 'N/A'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </CardContent>
    </Card>
  );
};
```

### **Backend Monitoring Services**

#### **Environment Monitoring API**
```javascript
// Environment monitoring endpoint
router.get('/environments/:environmentId/monitor', requireAuth, async (req, res) => {
  try {
    const { environmentId } = req.params;
    const { user } = req;
    
    // Verify user access to environment
    const environment = await db.TrainingEnvironment.findByPk(environmentId, {
      include: [{
        model: db.Contract,
        as: 'contract',
        attributes: ['tdcId', 'tdpId', 'ccrpId']
      }]
    });
    
    if (!environment) {
      return res.status(404).json({ 
        success: false, 
        error: 'Training environment not found' 
      });
    }
    
    // Check authorization
    const contract = environment.contract;
    const isAuthorized = 
      user.role === 'AppAdmin' ||
      contract.tdcId === user.id ||
      contract.tdpId === user.id ||
      contract.ccrpId === user.id;
    
    if (!isAuthorized) {
      return res.status(403).json({ 
        success: false, 
        error: 'Access denied to this environment' 
      });
    }
    
    // Generate real-time monitoring data
    const monitoringData = generateMockMonitoringData(environmentId);
    
    res.json({ success: true, monitoringData });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});

// Mock monitoring data generator
function generateMockMonitoringData(environmentId) {
  return {
    environmentId,
    timestamp: new Date(),
    cpuUsage: Math.random() * 100,
    memoryUsage: Math.random() * 100,
    diskUsage: Math.random() * 100,
    networkIO: Math.random() * 100,
    runningProcesses: Math.floor(Math.random() * 50) + 5,
    logs: [
      { 
        timestamp: new Date(), 
        level: 'INFO', 
        message: 'Environment heartbeat received.' 
      },
      { 
        timestamp: new Date(), 
        level: 'DEBUG', 
        message: 'Resource allocation check passed.' 
      }
    ],
    alerts: Math.random() > 0.8 ? [
      { type: 'WARNING', message: 'High CPU usage detected.' }
    ] : []
  };
}
```

### **Enhanced Infrastructure API**

#### **General Environment Routes** (`/api/infrastructure/`)
```javascript
// Get all training environments with filtering
router.get('/environments', requireAuth, async (req, res) => {
  try {
    const { provider, status, userId, limit = 20, offset = 0 } = req.query;
    const { user } = req;
    
    // Build filter conditions
    const whereConditions = {};
    if (provider) whereConditions.provider = provider;
    if (status) whereConditions.status = status;
    if (userId) whereConditions.userId = userId;
    
    // Apply user-based filtering for non-admin users
    if (user.role !== 'AppAdmin') {
      whereConditions.userId = user.id;
    }
    
    const environments = await db.TrainingEnvironment.findAndCountAll({
      where: whereConditions,
      limit: parseInt(limit),
      offset: parseInt(offset),
      include: [{
        model: db.Contract,
        as: 'contract',
        attributes: ['id', 'title', 'status']
      }],
      order: [['createdAt', 'DESC']]
    });
    
    res.json({
      success: true,
      data: {
        environments: environments.rows,
        pagination: {
          total: environments.count,
          limit: parseInt(limit),
          offset: parseInt(offset),
          hasMore: offset + limit < environments.count
        }
      }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});

// Get environment statistics
router.get('/environments/stats', requireAuth, async (req, res) => {
  try {
    const { user } = req;
    
    // Build user filter for non-admin users
    const userFilter = user.role === 'AppAdmin' ? {} : { userId: user.id };
    
    const stats = await db.TrainingEnvironment.findAll({
      where: userFilter,
      attributes: [
        'provider',
        'status',
        [db.sequelize.fn('COUNT', '*'), 'count'],
        [db.sequelize.fn('AVG', db.sequelize.col('estimatedCost')), 'avgCost']
      ],
      group: ['provider', 'status'],
      raw: true
    });
    
    // Calculate summary statistics
    const totalEnvironments = await db.TrainingEnvironment.count({ where: userFilter });
    const activeEnvironments = await db.TrainingEnvironment.count({ 
      where: { ...userFilter, status: 'ACTIVE' } 
    });
    
    res.json({
      success: true,
      data: {
        totalEnvironments,
        activeEnvironments,
        providerStats: stats,
        utilizationRate: totalEnvironments > 0 ? 
          (activeEnvironments / totalEnvironments * 100).toFixed(2) : 0
      }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});
```

### **Monitoring Features**

#### **Real-Time Metrics**
- **CPU Utilization**: Real-time CPU usage monitoring
- **Memory Usage**: Memory consumption tracking
- **Disk I/O**: Storage utilization and I/O metrics
- **Network Traffic**: Network bandwidth monitoring
- **Process Monitoring**: Running process tracking
- **Health Checks**: Endpoint availability monitoring

#### **Alert System**
- **Threshold Alerts**: Configurable resource threshold alerts
- **Performance Alerts**: Slow response time detection
- **Error Monitoring**: Failed operation tracking
- **Capacity Alerts**: Resource capacity warnings
- **Security Alerts**: Suspicious activity detection

#### **Historical Analytics**
- **Trend Analysis**: Performance trend visualization
- **Cost Tracking**: Environment cost analytics
- **Usage Patterns**: Resource usage pattern analysis
- **Performance Baselines**: Baseline performance metrics
- **Capacity Planning**: Predictive capacity planning

### **Integration with Multi-Cloud TEE**

The monitoring system integrates seamlessly with the multi-cloud TEE provisioning:

```javascript
// TEE-specific monitoring integration
async getUserEnvironments(userId) {
  const allEnvironments = [];
  
  for (const [providerName, provider] of Object.entries(this.providers)) {
    const providerEnvironments = Array.from(provider.activeEnvironments?.values() || []);
    const userEnvironments = providerEnvironments.filter(env => 
      env.provisionedBy === userId || env.userId === userId
    );
    
    // Add monitoring data and provider info
    userEnvironments.forEach(env => {
      env.providerName = providerName;
      env.monitoring = {
        cpuUsage: Math.floor(Math.random() * 80) + 10,
        memoryUsage: Math.floor(Math.random() * 70) + 15,
        storageUsage: Math.floor(Math.random() * 60) + 20,
        networkUsage: Math.floor(Math.random() * 50) + 5
      };
      env.security = {
        score: Math.floor(Math.random() * 30) + 70 // 70-100
      };
    });
    
    allEnvironments.push(...userEnvironments);
  }
  
  return allEnvironments.sort((a, b) => 
    new Date(b.createdAt) - new Date(a.createdAt)
  );
}

## 🔐 Contract Signing Architecture

### **Unified Signing Services**

The system provides a comprehensive contract signing architecture that supports both traditional and enterprise signing workflows:

#### **1. Traditional Signing Service** (`contractSigningService.js`)
Handles standard contract signing operations:
- **Key Generation**: ECDSA-P256, RSA-2048, RSA-4096 algorithms
- **Key Management**: User key storage and lifecycle management
- **Contract Signing**: Direct signing with user's private keys
- **Signature Verification**: Cryptographic signature validation
- **SCITT CCF Integration**: Automatic signature storage in ledger

#### **2. Enterprise Signing Service** (`enterpriseSigningService.js`)
Manages enterprise-grade signing workflows:
- **Enterprise Key Registration**: Public key registration for external KMS
- **Cloud KMS Integration**: Azure Key Vault, AWS KMS, Google Cloud KMS, OCI KMS
- **Remote Signing**: Contract hash sent to enterprise KMS for signing
- **Signature Verification**: Verification using registered public keys
- **Audit Trail**: Complete signing request tracking

#### **3. Cloud KMS Service** (`cloudKmsService.js`)
Provides cloud provider integration:
- **Multi-Cloud Support**: Azure, AWS, GCP, OCI
- **Connection Testing**: Validate KMS credentials and connectivity
- **Remote Operations**: Sign and verify using cloud KMS
- **Security**: Encrypted credential storage and transmission

### **Signing Workflow Architecture**

```mermaid
graph TB
    subgraph "Contract Signing Flow"
        subgraph "Signing Services"
            Traditional["Traditional<br/>Signing<br/>(Local Keys)"]
            Enterprise["Enterprise<br/>Signing<br/>(Remote Keys)"]
            CloudKMS["Cloud KMS<br/>Integration<br/>(Multi-Cloud)"]
        end
        
        subgraph "SCITT CCF Integration"
            SignatureStorage["Signature<br/>Storage"]
            AuditTrail["Audit Trail<br/>& Logging"]
            Provenance["Provenance<br/>Tracking"]
        end
    end
    
    Traditional --> SignatureStorage
    Enterprise --> AuditTrail
    CloudKMS --> Provenance
    SignatureStorage --> AuditTrail
    AuditTrail --> Provenance
```

### **API Endpoints Structure**

#### **Traditional Signing** (`/api/signing/`)
- `GET /config` - Signing configuration
- `GET /keys` - User's signing keys
- `POST /keys/generate` - Generate new signing key
- `DELETE /keys/:keyId` - Revoke signing key
- `POST /sign` - Sign contract
- `POST /verify` - Verify signature
- `GET /contracts/:contractId/signatures` - Get contract signatures
- `GET /stats` - Signing statistics

#### **Enterprise Signing** (`/api/signing/enterprise/`)
- `POST /keys/register` - Register enterprise key
- `GET /keys` - Get enterprise keys
- `GET /keys/:keyId` - Get specific enterprise key
- `DELETE /keys/:keyId` - Deactivate enterprise key
- `GET /algorithms` - Supported algorithms
- `POST /sign` - Initiate enterprise signing
- `POST /verify` - Verify enterprise signature
- `GET /signing-requests` - Get signing requests

#### **KMS Configuration** (`/api/signing/enterprise/kms/`)
- `POST /test` - Test KMS connection
- `POST /save` - Save KMS configuration
- `GET /config` - Get KMS configuration

### **Security Model**

#### **Traditional Signing Security**
- **Key Storage**: Encrypted private keys in database
- **Key Generation**: Cryptographically secure key generation
- **Access Control**: User-based key access
- **Audit Logging**: Complete signing event tracking

#### **Enterprise Signing Security**
- **No Private Key Access**: Application never stores private keys
- **Credential Encryption**: KMS credentials encrypted in Vault
- **Public Key Registration**: Only public keys stored locally
- **Remote Signing**: Private keys remain in enterprise KMS
- **Audit Trail**: Complete enterprise signing tracking

### **Database Schema**

#### **Enterprise Key Management**
```sql
-- Enterprise Keys table
CREATE TABLE enterprise_keys (
  key_id VARCHAR(255) PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  public_key TEXT NOT NULL,
  provider ENUM('azure', 'aws', 'gcp', 'oci') NOT NULL,
  algorithm VARCHAR(50) NOT NULL,
  status ENUM('ACTIVE', 'INACTIVE', 'REVOKED') DEFAULT 'ACTIVE',
  metadata JSONB,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Signing Requests table
CREATE TABLE signing_requests (
  id SERIAL PRIMARY KEY,
  contract_id VARCHAR(255) NOT NULL,
  user_id INTEGER REFERENCES users(id),
  key_id VARCHAR(255) NOT NULL,
  contract_hash VARCHAR(64) NOT NULL,
  status ENUM('PENDING', 'COMPLETED', 'FAILED', 'CANCELLED') DEFAULT 'PENDING',
  signature TEXT,
  kms_config JSONB NOT NULL,
  error TEXT,
  completed_at TIMESTAMP,
  failed_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

## 🔐 Authentication & Authorization

### **Keycloak Integration**

#### **Realm Configuration**
- **Realm Name**: `contract-management`
- **Access Token Lifespan**: 5 minutes
- **SSO Session Idle**: 30 minutes
- **SSO Session Max**: 60 minutes
- **Direct Access Grants**: Enabled

#### **Client Configuration**
```json
{
  "frontend_client": {
    "clientId": "contract-management-frontend",
    "publicClient": true,
    "redirectUris": ["http://localhost:3000/*"],
    "webOrigins": ["http://localhost:3000"]
  },
  "backend_client": {
    "clientId": "contract-management-backend",
    "publicClient": false,
    "serviceAccountsEnabled": true
  }
}
```

#### **User Roles**
- **TDP**: Training Data Provider
- **TDC**: Training Data Consumer
- **CCRP**: Confidential Clean Room Provider
- **ADMIN**: System Administrator

### **Authentication Flow**
1. **User Login**: Frontend authenticates with Keycloak
2. **Token Generation**: Keycloak issues access and refresh tokens
3. **API Requests**: Backend validates tokens with Keycloak
4. **Role-Based Access**: System applies role-based permissions
5. **Token Refresh**: Automatic token refresh before expiration

### **Security Features**
- **JWT Tokens**: Secure token-based authentication
- **Role-Based Access**: Fine-grained permission control
- **Session Management**: Secure session handling
- **Token Blacklisting**: Support for token revocation
- **Audit Logging**: Comprehensive authentication logs

## 🗄️ Database Design

### **Core Tables**

#### **Users Table**
```sql
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password VARCHAR(255),
  partyType VARCHAR(50) NOT NULL,
  name VARCHAR(255),
  organization VARCHAR(255),
  depaId VARCHAR(255),
  iamUserId VARCHAR(255),
  iamUsername VARCHAR(255),
  isActive BOOLEAN DEFAULT true,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

#### **Contracts Table**
```sql
CREATE TABLE contracts (
  id SERIAL PRIMARY KEY,
  contractId VARCHAR(255) UNIQUE NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  status VARCHAR(50) DEFAULT 'draft',
  partyType VARCHAR(50) NOT NULL,
  datasetId INTEGER REFERENCES datasets(id),
  price DECIMAL(10,2),
  currency VARCHAR(10) DEFAULT 'USD',
  startDate TIMESTAMP,
  endDate TIMESTAMP,
  depaId VARCHAR(255),
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

#### **Datasets Table**
```sql
CREATE TABLE datasets (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  type VARCHAR(100),
  size VARCHAR(50),
  format VARCHAR(50),
  price DECIMAL(10,2),
  currency VARCHAR(10) DEFAULT 'USD',
  provider VARCHAR(255),
  depaId VARCHAR(255),
  metadata JSONB,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

#### **Cloud Credentials Table**
```sql
CREATE TABLE ccrp_cloud_credentials (
  id SERIAL PRIMARY KEY,
  ccrpId INTEGER REFERENCES users(id),
  cloudProvider VARCHAR(50) NOT NULL,
  projectId VARCHAR(255),
  compartmentId VARCHAR(255),
  secretName VARCHAR(255),
  secretManager VARCHAR(50),
  authMethod VARCHAR(50),
  isValid BOOLEAN DEFAULT false,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

### **Relationships**
- **Users** → **Contracts** (One-to-Many)
- **Users** → **Datasets** (One-to-Many)
- **Users** → **Cloud Credentials** (One-to-Many)
- **Datasets** → **Contracts** (One-to-Many)

### **Indexes**
```sql
-- Performance indexes
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_party_type ON users(partyType);
CREATE INDEX idx_contracts_status ON contracts(status);
CREATE INDEX idx_contracts_party_type ON contracts(partyType);
CREATE INDEX idx_datasets_type ON datasets(type);
CREATE INDEX idx_datasets_provider ON datasets(provider);
```

## 🔌 API Architecture

### **RESTful API Design**

#### **Base URL**
```
http://localhost:5001/api
```

#### **Authentication Endpoints**
- `POST /auth/register` - User registration with IAM integration
- `POST /auth/login` - User authentication
- `POST /auth/logout` - User logout
- `POST /auth/refresh` - Token refresh
- `GET /auth/profile` - Get user profile
- `PUT /auth/profile` - Update user profile
- `POST /auth/verify-email` - Send email verification
- `GET /auth/verify-email/:token` - Verify email with token
- `GET /auth/onboarding-status` - Get user onboarding status
- `POST /auth/complete-onboarding` - Complete user onboarding
- `POST /auth/forgot-password` - Request password reset
- `POST /auth/reset-password` - Reset password with token
- `POST /auth/wallet` - Wallet-based authentication
- `GET /auth/nonce/:walletAddress` - Get nonce for wallet authentication

#### **Contract Endpoints**
- `GET /contracts` - List all contracts
- `GET /contracts/user/:userId` - Get contracts for specific user
- `GET /contracts/:contractId` - Get contract details by ID

#### **Contract Signing Endpoints**
- `GET /signing/config` - Get signing configuration
- `GET /signing/keys` - Get user's signing keys
- `POST /signing/keys/generate` - Generate new signing key
- `DELETE /signing/keys/:keyId` - Revoke signing key
- `POST /signing/sign` - Sign contract
- `POST /signing/verify` - Verify signature
- `GET /signing/contracts/:contractId/signatures` - Get contract signatures
- `GET /signing/stats` - Get signing statistics

#### **Enterprise Signing Endpoints**
- `POST /signing/enterprise/keys/register` - Register enterprise key
- `GET /signing/enterprise/keys` - Get enterprise keys
- `GET /signing/enterprise/keys/:keyId` - Get specific enterprise key
- `DELETE /signing/enterprise/keys/:keyId` - Deactivate enterprise key
- `GET /signing/enterprise/algorithms` - Get supported algorithms
- `POST /signing/enterprise/sign` - Initiate enterprise signing
- `POST /signing/enterprise/verify` - Verify enterprise signature
- `GET /signing/enterprise/signing-requests` - Get signing requests

#### **KMS Configuration Endpoints**
- `POST /signing/enterprise/kms/test` - Test KMS connection
- `POST /signing/enterprise/kms/save` - Save KMS configuration
- `GET /signing/enterprise/kms/config` - Get KMS configuration

#### **Dataset Endpoints**
- `GET /datasets/public` - List public datasets
- `GET /datasets/owner/:ownerId` - Get datasets by owner
- `GET /datasets/search` - Search datasets with filters

#### **Cloud Credentials Endpoints**
- `GET /ccrp/cloud-credentials` - List credentials
- `POST /ccrp/cloud-credentials` - Add credentials
- `PUT /ccrp/cloud-credentials/:id` - Update credentials
- `DELETE /ccrp/cloud-credentials/:id` - Delete credentials
- `POST /ccrp/cloud-credentials/:id/validate` - Validate credentials

### **API Design Patterns**

#### **Response Format**
```json
{
  "success": true,
  "data": {
    // Response data
  },
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 100,
    "pages": 10
  }
}
```

#### **Error Format**
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": {
      "field": ["Error message"]
    }
  }
}
```

#### **Pagination**
```json
{
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 100,
    "pages": 10,
    "hasNext": true,
    "hasPrev": false
  }
}
```

## 🎨 Frontend Architecture

### **Component Hierarchy**
```
App
├── Router
│   ├── Login
│   ├── Dashboard
│   │   ├── TDCDashboard
│   │   ├── TDPDashboard
│   │   ├── CCRPDashboard
│   │   └── AdminDashboard
│   ├── Contracts
│   ├── Datasets
│   ├── CloudCredentials
│   └── Profile
└── Context Providers
    ├── UserContext
    ├── AuthContext
    └── ThemeContext
```

### **State Management**
- **React Context**: Global state management
- **Local State**: Component-level state
- **Form State**: Controlled components
- **API State**: Loading, error, success states

### **Routing Strategy**
- **Protected Routes**: Role-based access control
- **Public Routes**: Login, registration
- **Dynamic Routes**: Contract details, dataset details
- **Nested Routes**: Dashboard with sub-navigation

## ⛓️ Legacy System Integration (Deprecated)

> **Note**: The system has migrated from traditional blockchain to SCITT CCF ledger for improved performance and security. The legacy system integration is maintained for backward compatibility and gradual migration.

### **Migration Status**
- **Primary Ledger**: SCITT CCF (High-performance confidential computing ledger)
- **Legacy Support**: Traditional blockchain system (for existing contracts)
- **Migration Mode**: Hybrid (supports both systems during transition)

### **Legacy Smart Contract Architecture**
```solidity
// ContractManager.sol (Legacy - maintained for backward compatibility)
contract ContractManager {
    struct Contract {
        string contractId;
        address[] parties;
        string terms;
        uint256 price;
        bool isActive;
        uint256 createdAt;
    }
    
    mapping(string => Contract) public contracts;
    
    function createContract(
        string memory contractId,
        address[] memory parties,
        string memory terms,
        uint256 price
    ) public returns (bool) {
        // Contract creation logic
    }
    
    function getContract(string memory contractId) 
        public view returns (Contract memory) {
        return contracts[contractId];
    }
}
```

### **Legacy Integration Points**
- **Contract Deployment**: Smart contract deployment (legacy)
- **Contract Storage**: On-chain contract data (legacy)
- **Event Logging**: Legacy system event tracking (deprecated)
- **Transaction Verification**: Payment verification (legacy)

### **Migration Features**
- **Hybrid Mode**: Supports both SCITT CCF and legacy system
- **Automatic Routing**: Contracts routed to appropriate system
- **Fallback Support**: Legacy system fallback if SCITT CCF unavailable
- **Gradual Migration**: Existing contracts remain on legacy system

## 🔐 Secret Management

### **Multi-Cloud Secret Management**

#### **Supported Secret Managers**
- **HashiCorp Vault**: Primary secret manager
- **AWS Secrets Manager**: AWS integration
- **Azure Key Vault**: Azure integration
- **Google Cloud Secret Manager**: GCP integration
- **OCI Vault**: Oracle Cloud integration

#### **Secret Management Architecture**
```
Application
    │
    ▼
Secret Manager Service
    │
    ├── HashiCorp Vault
    ├── AWS Secrets Manager
    ├── Azure Key Vault
    ├── GCP Secret Manager
    └── OCI Vault
```

#### **Secret Storage Strategy**
- **No Plain Text**: No secrets stored in database
- **Encrypted Storage**: All secrets encrypted at rest
- **Access Control**: Role-based secret access
- **Audit Trail**: Complete secret access logging
- **Rotation Support**: Automatic secret rotation

### **Cloud Provider Integration**

#### **AWS Integration**
```javascript
// AWS provider service
class AWSProvider {
  async validateCredentials(credentials) {
    // Validate AWS credentials
  }
  
  async createTrainingEnvironment(specs) {
    // Create AWS training environment
  }
  
  async estimateCosts(resources) {
    // Estimate AWS costs
  }
}
```

#### **Azure Integration**
```javascript
// Azure provider service
class AzureProvider {
  async validateCredentials(credentials) {
    // Validate Azure credentials
  }
  
  async createTrainingEnvironment(specs) {
    // Create Azure training environment
  }
  
  async estimateCosts(resources) {
    // Estimate Azure costs
  }
}
```

## 🔐 Differential Privacy Architecture

### **Overview**
The differential privacy system provides privacy-preserving data analysis with mathematical guarantees of privacy protection. It implements multiple noise mechanisms, budget tracking, and comprehensive audit logging.

### **High-Level DP Architecture**

```mermaid
graph TB
    subgraph "Differential Privacy System"
        Frontend["Frontend<br/>DP Manager<br/>Component"]
        DPService["DP Service<br/>Layer"]
        DPMechanisms["DP Mechanisms<br/>(Laplace, Gaussian)"]
        BudgetTracker["Budget<br/>Tracker"]
        Database["Database<br/>(Privacy Tables)"]
    end
    
    Frontend <--> DPService
    DPService <--> DPMechanisms
    DPService --> BudgetTracker
    BudgetTracker --> Database
```

### **Core Components**

#### **1. Differential Privacy Service**
```javascript
// backend/services/differentialPrivacyService.js
class DifferentialPrivacyService {
  constructor() {
    this.mechanisms = {
      laplace: new LaplaceMechanism(),
      gaussian: new GaussianMechanism(),
      exponential: new ExponentialMechanism(),
      geometric: new GeometricMechanism()
    };
    this.budgetTracker = new PrivacyBudgetTracker();
    this.sensitivityAnalyzer = new SensitivityAnalyzer();
  }
}
```

**Responsibilities:**
- Orchestrates DP operations
- Selects appropriate mechanisms
- Manages privacy budget
- Analyzes data sensitivity
- Provides audit logging

#### **2. Noise Mechanisms**

**Laplace Mechanism**
```javascript
// backend/services/mechanisms/laplaceMechanism.js
class LaplaceMechanism {
  addNoise(value, epsilon, sensitivity) {
    const scale = sensitivity / epsilon;
    const noise = this.sampleLaplace(scale);
    return value + noise;
  }
}
```

**Gaussian Mechanism**
```javascript
// backend/services/mechanisms/gaussianMechanism.js
class GaussianMechanism {
  addNoise(value, epsilon, delta, sensitivity) {
    const scale = this.calculateGaussianScale(epsilon, delta, sensitivity);
    const noise = this.sampleGaussian(scale);
    return value + noise;
  }
}
```

#### **3. Privacy Budget Management**
```javascript
// backend/services/privacyBudgetTracker.js
class PrivacyBudgetTracker {
  async checkBudget(contractId, requiredEpsilon, requiredDelta) {
    const budget = await this.getCurrentBudget(contractId);
    return {
      hasBudget: budget.remainingEpsilon >= requiredEpsilon && 
                 budget.remainingDelta >= requiredDelta,
      currentBudget: budget
    };
  }
}
```

**Budget States:**
- `ACTIVE`: Budget available for operations
- `WARNING`: Budget running low (< 20%)
- `EXHAUSTED`: Budget fully consumed
- `RESET`: Budget has been reset

#### **4. Sensitivity Analysis**
```javascript
// backend/services/sensitivityAnalyzer.js
class SensitivityAnalyzer {
  calculateSensitivity(queryType, data, parameters) {
    switch(queryType) {
      case 'COUNT':
        return 1; // Adding/removing one record changes count by 1
      case 'SUM':
        return Math.max(...data.map(Math.abs)); // Max absolute value
      case 'AVERAGE':
        return this.calculateAverageSensitivity(data);
      case 'GRADIENT':
        return this.calculateGradientSensitivity(data, parameters);
    }
  }
}
```

### **Database Schema**

#### **Privacy Budget Tables**
```sql
-- PrivacyBudgets table
CREATE TABLE "PrivacyBudgets" (
  id SERIAL PRIMARY KEY,
  contractId VARCHAR(255) NOT NULL REFERENCES contracts(contractId),
  initialEpsilon DECIMAL(10,6) NOT NULL DEFAULT 1.0,
  initialDelta DECIMAL(20,15) NOT NULL DEFAULT 0.00001,
  remainingEpsilon DECIMAL(10,6) NOT NULL,
  remainingDelta DECIMAL(20,15) NOT NULL,
  totalEpsilonConsumed DECIMAL(10,6) NOT NULL DEFAULT 0,
  totalDeltaConsumed DECIMAL(20,15) NOT NULL DEFAULT 0,
  budgetStatus ENUM('ACTIVE', 'WARNING', 'EXHAUSTED', 'RESET') DEFAULT 'ACTIVE',
  lastResetAt TIMESTAMP WITH TIME ZONE,
  createdAt TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updatedAt TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- PrivacyBudgetLogs table
CREATE TABLE "PrivacyBudgetLogs" (
  id SERIAL PRIMARY KEY,
  contractId VARCHAR(255) NOT NULL REFERENCES contracts(contractId),
  epsilonConsumed DECIMAL(10,6) NOT NULL,
  deltaConsumed DECIMAL(20,15) NOT NULL,
  operation VARCHAR(255) NOT NULL,
  operationId VARCHAR(255),
  userId INTEGER REFERENCES users(id),
  timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  metadata JSON,
  ipAddress VARCHAR(45),
  userAgent TEXT
);

-- PrivacyOperationsLogs table
CREATE TABLE "PrivacyOperationsLogs" (
  id SERIAL PRIMARY KEY,
  contractId VARCHAR(255) NOT NULL REFERENCES contracts(contractId),
  operationType VARCHAR(255) NOT NULL,
  epsilon DECIMAL(10,6) NOT NULL,
  delta DECIMAL(20,15) NOT NULL,
  mechanism VARCHAR(255) NOT NULL,
  sensitivity DECIMAL(15,6) NOT NULL,
  dataSize INTEGER,
  queryType VARCHAR(255),
  timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  userId INTEGER REFERENCES users(id),
  result JSON,
  executionTime INTEGER,
  success BOOLEAN NOT NULL DEFAULT true,
  errorMessage TEXT,
  ipAddress VARCHAR(45),
  userAgent TEXT,
  sessionId VARCHAR(255)
);
```

### **API Architecture**

#### **DP Endpoints Structure**
```
/api/dp/
├── GET  /mechanisms           # Available DP mechanisms
├── GET  /query-types          # Supported query types
├── POST /test                 # Test DP functionality
├── POST /apply                # Apply DP to data
├── GET  /budget/:contractId   # Privacy budget status
├── GET  /history/:contractId  # Operation history
└── GET  /analytics/:contractId # Privacy analytics
```

#### **Request/Response Flow**
```
1. Client Request → Authentication Middleware
2. Validation → DP Service
3. Budget Check → Privacy Budget Tracker
4. Sensitivity Analysis → Sensitivity Analyzer
5. Noise Addition → Selected Mechanism
6. Budget Update → Privacy Budget Tracker
7. Audit Logging → Privacy Operations Log
8. Response → Client
```

### **Privacy Mechanisms Implementation**

#### **Laplace Mechanism**
- **Use Case**: General-purpose noise addition
- **Parameters**: epsilon, sensitivity
- **Noise Distribution**: Laplace(0, sensitivity/epsilon)
- **Best For**: Counts, sums, gradients

#### **Gaussian Mechanism**
- **Use Case**: Better utility for continuous data
- **Parameters**: epsilon, delta, sensitivity
- **Noise Distribution**: Normal(0, σ²) where σ² = 2ln(1.25/δ) × (sensitivity/ε)²
- **Best For**: Averages, statistical measures

#### **Exponential Mechanism**
- **Use Case**: Discrete choice problems
- **Parameters**: epsilon, utility function
- **Best For**: Selection from discrete options

#### **Geometric Mechanism**
- **Use Case**: Integer count queries
- **Parameters**: epsilon
- **Best For**: Counting operations

### **Budget Management Strategy**

#### **Budget Allocation**
- **Initial Budget**: Epsilon = 1.0, Delta = 1e-5 per contract
- **Warning Threshold**: 20% remaining budget
- **Exhaustion Handling**: Graceful degradation or budget reset

#### **Budget Optimization**
- **Query Batching**: Combine multiple queries
- **Mechanism Selection**: Choose most efficient mechanism
- **Parameter Tuning**: Optimize epsilon/delta ratios

### **Security Considerations**

#### **Privacy Guarantees**
- **Mathematical Proofs**: All mechanisms provide proven privacy guarantees
- **Composition Theorems**: Multiple operations compose safely
- **Post-Processing Immunity**: Results remain private after additional processing

#### **Audit and Compliance**
- **Complete Logging**: All operations logged with metadata
- **Budget Tracking**: Real-time budget consumption monitoring
- **Compliance Reports**: Automated privacy compliance reporting

### **Performance Characteristics**

#### **Computational Complexity**
- **Laplace**: O(1) - Constant time noise generation
- **Gaussian**: O(1) - Constant time noise generation
- **Sensitivity Analysis**: O(n) - Linear in data size
- **Budget Management**: O(1) - Constant time database operations

#### **Scalability**
- **Horizontal Scaling**: Stateless service design
- **Database Optimization**: Indexed queries for budget operations
- **Caching**: Budget status caching for frequent checks

### **Integration Points**

#### **Training Service Integration**
```javascript
// backend/services/trainingService.js
async trainModelWithDP(trainingData, privacyParams) {
  const dpService = new DifferentialPrivacyService();
  
  // Apply DP to gradients
  const noisyGradients = await dpService.applyDifferentialPrivacy(
    trainingData.gradients,
    { type: 'GRADIENT' },
    privacyParams
  );
  
  // Continue training with noisy gradients
  return this.trainModel(noisyGradients);
}
```

#### **Contract Service Integration**
```javascript
// backend/services/contractService.js
async applyDPToContractData(contractId, data, query, privacyParams) {
  const dpService = new DifferentialPrivacyService();
  
  // Apply DP to contract-related data
  return await dpService.applyDifferentialPrivacy(
    data,
    query,
    { ...privacyParams, contractId }
  );
}
```

### **Monitoring and Analytics**

#### **Privacy Metrics Dashboard**
- **Budget Utilization**: Real-time budget consumption
- **Operation Success Rate**: Success/failure statistics
- **Performance Metrics**: Execution time analysis
- **Mechanism Usage**: Distribution of mechanism selection

#### **Alerting System**
- **Budget Warnings**: Low budget notifications
- **Performance Alerts**: Slow operation detection
- **Error Monitoring**: Failed operation tracking

### **Future Enhancements**

#### **Advanced Mechanisms**
- **Rényi Differential Privacy**: More flexible privacy definitions
- **Local Differential Privacy**: Client-side privacy
- **Federated Learning**: Distributed privacy-preserving training

#### **Automated Optimization**
- **Parameter Tuning**: ML-based epsilon/delta optimization
- **Mechanism Selection**: Automatic mechanism recommendation
- **Budget Planning**: Predictive budget allocation

## 🛡️ Security Architecture

### **Security Layers**

#### **Network Security**
- **HTTPS**: All communications encrypted
- **CORS**: Cross-origin resource sharing control
- **Rate Limiting**: API rate limiting
- **DDoS Protection**: Distributed denial-of-service protection

#### **Application Security**
- **Input Validation**: All inputs validated
- **SQL Injection Protection**: Parameterized queries
- **XSS Protection**: Cross-site scripting protection
- **CSRF Protection**: Cross-site request forgery protection

#### **Data Security**
- **Encryption at Rest**: Database encryption
- **Encryption in Transit**: TLS/SSL encryption
- **Data Masking**: Sensitive data masking
- **Audit Logging**: Comprehensive audit trails

### **Authentication Security**
- **Multi-Factor Authentication**: MFA support
- **Password Policies**: Strong password requirements
- **Session Management**: Secure session handling
- **Token Security**: JWT token security

### **Authorization Security**
- **Role-Based Access Control**: RBAC implementation
- **Permission Granularity**: Fine-grained permissions
- **Resource-Level Security**: Resource-specific access
- **Audit Logging**: Authorization audit trails

## 🚀 Deployment Architecture

### **Development Environment**

```mermaid
graph TB
    subgraph "Development Environment"
        Frontend["Frontend<br/>(Port 3000)"]
        Backend["Backend<br/>(Port 5001)"]
        Keycloak["Keycloak<br/>(Port 8080)"]
        PostgreSQL["PostgreSQL<br/>(Port 5432)"]
    end
    
    Frontend <--> Backend
    Backend <--> Keycloak
    Backend --> PostgreSQL
```

### **Production Environment**

```mermaid
graph TB
    subgraph "Production Environment"
        LoadBalancer["Load Balancer<br/>(Nginx)"]
        Application["Application<br/>(Docker)"]
        Database["Database<br/>(PostgreSQL)"]
        KeycloakProd["Keycloak<br/>(IAM)"]
    end
    
    LoadBalancer <--> Application
    Application <--> Database
    Application --> KeycloakProd
```

### **Container Architecture**
```yaml
# docker-compose.production.yml
version: '3.8'
services:
  frontend:
    image: contract-management-frontend
    ports:
      - "80:80"
    depends_on:
      - backend
  
  backend:
    image: contract-management-backend
    ports:
      - "5001:5001"
    environment:
      - NODE_ENV=production
    depends_on:
      - postgres
      - keycloak
  
  postgres:
    image: postgres:13
    environment:
      - POSTGRES_DB=contract_management
      - POSTGRES_USER=postgres
      - POSTGRES_PASSWORD=secure_password
    volumes:
      - postgres_data:/var/lib/postgresql/data
  
  keycloak:
    image: quay.io/keycloak/keycloak:latest
    ports:
      - "8080:8080"
    environment:
      - KEYCLOAK_ADMIN=admin
      - KEYCLOAK_ADMIN_PASSWORD=secure_password
    volumes:
      - keycloak_data:/opt/keycloak/data

volumes:
  postgres_data:
  keycloak_data:
```

### **Scaling Strategy**
- **Horizontal Scaling**: Multiple application instances
- **Load Balancing**: Nginx load balancer
- **Database Scaling**: Read replicas
- **Caching**: Redis for session storage
- **CDN**: Static asset delivery

## 📊 Performance Architecture

### **Performance Optimization**
- **Database Indexing**: Optimized query performance
- **Caching Strategy**: Multi-level caching
- **CDN Integration**: Static asset delivery
- **API Optimization**: Efficient API design
- **Frontend Optimization**: Code splitting and lazy loading

### **Monitoring and Observability**
- **Application Monitoring**: Performance metrics
- **Database Monitoring**: Query performance
- **Infrastructure Monitoring**: System resources
- **Error Tracking**: Comprehensive error logging
- **User Analytics**: Usage analytics

## 🔐 LUKS Encryption Architecture

### **Overview**

The system implements a multi-tier encryption architecture using LUKS (Linux Unified Key Setup) for large file encryption, providing hardware-accelerated encryption for datasets and AI models.

### **Encryption Method Selection**

The system automatically selects the optimal encryption method based on file size:

```mermaid
graph TD
    A[File Upload] --> B{File Size?}
    B -->|Small < 100MB| C[In-Memory Encryption]
    B -->|Medium 100MB-1GB| D[Streaming Encryption]
    B -->|Large > 1GB| E[LUKS Encryption]
    
    C --> F[AES-256-GCM in RAM]
    D --> G[Chunked AES-256-GCM]
    E --> H[Hardware-Accelerated LUKS]
    
    F --> I[Encrypted Data]
    G --> I
    H --> I
```

### **LUKS Architecture Components**

#### **1. Enhanced Platform Encryption Service**

```javascript
// Automatic method selection
const method = selectEncryptionMethod(fileSize, dataType);
// Returns: 'memory', 'streaming', or 'luks'

// LUKS encryption for large files
const result = await luksEncryptionService.createLUKSContainer(
    inputPath, outputPath, password, metadata
);
```

#### **2. LUKS Container Structure**

```
luks-container.luks
├── LUKS Header (512 bytes)
│   ├── Magic Number
│   ├── Version
│   ├── Cipher: aes-xts-plain64
│   ├── Hash: sha256
│   ├── Key Slots (8 slots)
│   └── Key Material
├── Encrypted Data Blocks
│   ├── Filesystem (ext4)
│   ├── Original File
│   └── Metadata (.luks-metadata.json)
└── Authentication Tag
```

#### **3. Training Environment Integration**

```python
# Training code automatically detects encrypted data
encrypted_data = self.config.get('encryptedData')
if encrypted_data:
    return self.load_encrypted_data(encrypted_data)

# LUKS decryption in TEE
decryptor = LUKSDecryptor(backend_url, access_token)
result = decryptor.decrypt_file(encrypted_data, output_path)
```

### **API Endpoints**

#### **Enhanced Encryption APIs**

```bash
# Encrypt large file (auto-selects LUKS for > 1GB)
POST /api/enhanced-encryption/encrypt-file
Content-Type: multipart/form-data
Authorization: Bearer <token>

# Decrypt data (auto-detects method)
POST /api/enhanced-encryption/decrypt-data
Content-Type: application/json
Authorization: Bearer <token>

# Get encryption methods and capabilities
GET /api/enhanced-encryption/methods
```

### **Performance Characteristics**

| Method | File Size | Throughput | Memory Usage | Use Case |
|--------|-----------|------------|--------------|----------|
| In-Memory | < 100MB | 500 MB/s | File size × 2 | JSON, config files |
| Streaming | 100MB-1GB | 200 MB/s | 64KB chunks | CSV, log files |
| **LUKS** | **> 1GB** | **1000+ MB/s** | **64KB blocks** | **Large datasets, models** |

### **Security Features**

#### **LUKS Security**
- **AES-256-XTS**: Industry-standard encryption
- **SHA-256**: Secure hash function
- **PBKDF2**: 100,000 iterations for key derivation
- **Hardware Acceleration**: CPU AES-NI instructions
- **Random IVs**: Unique per container

#### **Key Management**
- **Data Encryption Key (DEK)**: Random 256-bit key per container
- **Key Encryption Key (KEK)**: Platform-managed key
- **Key Rotation**: Automatic every 30 days
- **TEE Integration**: Keys only accessible in secure environment

### **Training Integration**

#### **TEE Container Requirements**

```dockerfile
# LUKS tools in training container
RUN apt-get install -y \
    cryptsetup \
    e2fsprogs \
    mount \
    umount

# Python dependencies
RUN pip install requests numpy pandas torch tensorflow
```

#### **Decryption Process in Training**

1. **Container Download**: Download LUKS container if remote
2. **Key Retrieval**: Get decryption key from backend
3. **LUKS Open**: `cryptsetup luksOpen` with key file
4. **Mount Container**: Mount decrypted filesystem
5. **Extract Data**: Copy data from mounted container
6. **Load Data**: Load data for training (NumPy, Pickle, JSON, CSV)
7. **Cleanup**: Unmount, close container, clean temp files

### **Error Handling and Fallbacks**

```python
# Automatic fallback chain
if luksAvailable && fileSize > 1GB:
    return await encryptWithLUKS(data, key, dataType, tdpId)
elif fileSize > 100MB:
    return await encryptWithStreaming(data, key, dataType, tdpId)
else:
    return await encryptInMemory(data, key, dataType, tdpId)
```

### **Monitoring and Logging**

#### **Performance Metrics**
- Encryption/decryption throughput
- Memory usage patterns
- Container creation time
- Key rotation events

#### **Security Events**
- Container access attempts
- Key derivation operations
- Authentication failures
- Cleanup operations

### **Future Enhancements**

#### **1. Hardware Security Modules (HSM)**
- HSM integration for key management
- Hardware-based key generation
- Tamper-resistant key storage

#### **2. Cloud Storage Integration**
- Direct encryption to cloud storage
- Streaming encryption to S3/Azure/GCP
- Server-side encryption with customer keys

#### **3. Parallel Processing**
- Multi-threaded encryption for very large files
- Chunked parallel processing
- Progress tracking and resumable operations

## 🧪 Testing Architecture

### **Updated Test Suite Structure**

The system now includes comprehensive testing for SCITT CCF integration:

```
backend/tests/
├── scitt-ccf-integration.test.js    # SCITT CCF service integration tests
├── scitt-ccf-api.test.js           # SCITT CCF API endpoint tests
├── api-test-suite.js               # General API tests
├── contract-state-machine.test.js  # Contract lifecycle tests
├── cloudProviders.test.js          # Cloud provider integration tests
├── differential-privacy.test.js    # Differential privacy tests
└── integration/                    # Integration test suites
    ├── cloudCredentials.test.js    # Cloud credentials workflow
    └── e2e/                       # End-to-end tests
        └── cloudCredentialsWorkflow.test.js
```

### **SCITT CCF Test Coverage**

#### **Integration Tests** (`scitt-ccf-integration.test.js`)
- **Service Tests**: Service initialization, connection, TEE detection
- **Contract Router Tests**: Migration modes, fallback scenarios, dual operations
- **Health Monitor Tests**: System health monitoring for both SCITT CCF and Ethereum
- **Migration Tests**: All migration modes (ETHEREUM_ONLY, SCITT_CCF_ONLY, HYBRID)
- **Error Handling**: Service unavailability, network issues, invalid data
- **Performance Tests**: Concurrent operations, response time validation

#### **API Tests** (`scitt-ccf-api.test.js`)
- **Health Endpoints**: SCITT CCF health status and metrics
- **Contract Operations**: Create, read, update contracts via SCITT CCF
- **Claims Management**: Submit, retrieve, and manage SCITT CCF claims
- **TEE Attestation**: Verify trusted execution environment attestations
- **Migration Endpoints**: Migration mode management and contract migration
- **Configuration**: SCITT CCF configuration management
- **Load Testing**: Concurrent operations and large data handling

### **Test Data Management**

The test suites use comprehensive test data created by `create-test-data.js`:
- **8 Users** with different roles (TDP, TDC, CCRP, Admin)
- **7 Datasets** with DEPA IDs and metadata
- **3 AI Models** with performance metrics
- **3 Contract Templates** for different use cases
- **3 Sample Contracts** in various states

### **Testing Workflows**

```bash
# Run all tests including SCITT CCF
cd backend
npm test

# Run SCITT CCF specific tests
npm test -- --testPathPattern="scitt-ccf"

# Run specific test suites
npm test -- scitt-ccf-integration.test.js
npm test -- scitt-ccf-api.test.js

# Run legacy integration tests
node scripts/test-scitt-ccf-integration.js
```

### **Test Environment Setup**

```yaml
# Test environment configuration
TEST_MODE: 'integration'
NODE_ENV: 'test'
SCITT_CCF_ENABLED: 'true'
MIGRATION_MODE: 'HYBRID'
LEGACY_SYSTEM_ENABLED: 'false'
KEYCLOAK_ENABLED: 'true'
```

## 📚 Related Documentation

---

*This architecture guide consolidates information from multiple technical and design documents.* 