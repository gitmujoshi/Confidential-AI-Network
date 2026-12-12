# Contract Management System — User Guide

Last updated: 2026-12-11

This guide is the order of work for a Training Data Provider (TDP), a Training Data Consumer (TDC), and a Confidential Clean Room Provider (CCRP, also called the TSP).

There are two flows. Do the portal flow first. Portal **Start training** now creates the CAN job and asks the brokers. On the local profile a missing broker URL uses the in-process mock and the job records a simulated report. The clean-room seal is hybrid X25519 and ML-KEM-768 unless `CAN_PQC_MODE=classical`. `CAN_KEY_RELEASE_PROFILE=production` leaves the job pending until a verified SEV-SNP quote is posted and every owner has a broker URL. The algorithm inventory is [PQC readiness](security/PQC_READINESS.md).

1. **Configure.** Bring up the stack, create the signing key, save the TSP cluster, and, when a principal holds the key, run that principal's broker.
2. **Portal flow.** Publish a dataset, write the contract, sign, start training on the saved cluster, then deploy.
3. **Clean-room key release.** The caller posts each owner's broker. The steps are in [Key management design](security/KEY_MANAGEMENT_DESIGN.md#principal-owned-dek-and-mek).

## On this page

1. [Sign in, console navigation, and roles](#1-sign-in-and-choose-a-role)
2. [Configure before anyone trains](#2-configure-before-anyone-trains)
   - [Before a new TSP or TDC starts](#before-a-new-tsp-or-tdc-starts)
   - [Digital signing](#digital-signing)
   - [Dataset and model encryption](#dataset-and-model-encryption)
3. [Publish, contract, sign, train, and deploy](#3-publish-contract-sign-train-and-deploy)
   - [The order each party follows](#the-order-each-party-follows)
   - [Clean-room provider and training](#clean-room-provider-and-training)
   - [Dataset management](#dataset-management)
4. [Release principal-owned keys into the clean room](#4-release-principal-owned-keys-into-the-clean-room) — details in [Key management design](security/KEY_MANAGEMENT_DESIGN.md#principal-owned-dek-and-mek)
5. [Review, security, and support](#5-review-security-and-support)

## 1. Sign in and choose a role

### Landing page & sign-in

1. Navigate to the portal URL (`/`). The landing page displays live **Deployment Posture** (Deployment ID, region, jurisdiction, regulatory frameworks, and DEPA schema) along with **Create organization account**, **Sign in to console**, and **Product tour** links.
2. Click **Sign in** (`/login`) to open the split-screen authentication console. Enter your email address and password (or click SSO when OIDC redirect mode is configured).
3. Change the password if prompted on the first login (`/first-login`).
4. You land on the role-specific dashboard inside the **Confidential AI Network Console**.

### Console navigation & layout

The portal uses a persistent **Midnight Slate navigation rail** grouped by workflow area, paired with a frosted top bar showing the active page title, **Notifications** bell with unread counter, your **Role badge**, monospace **DEPA ID** chip, and **Account profile** menu:

| Navigation Group | Pages | Visible Roles |
|---|---|---|
| **Workspace** | **Dashboard**, **Datasets**, **Contracts** | All authenticated roles |
| **Confidential Compute** | **Training**, **Inference**, **CAN Jobs** | TDC |
| **Clean Room Infra** | **Environments**, **Infrastructure**, **Cloud Credentials** | TSP / CCRP |
| **Governance** | **Users** (`AppAdmin`), **Auditor** (`Auditor` / `AppAdmin`), **Notifications**, **Enterprise DID** | Role-scoped + all roles |
| **Quick actions** (rail footer) | **Create contract** (`TDC`), **Browse datasets** / **My datasets**, **Sign out** | All authenticated roles |

Each role dashboard opens with a **Midnight Slate hero banner** (quick-action buttons + signed-in role badge) above KPI metric cards, a DEPA ID compliance panel, and live activity tables.

### User roles

- **TDC**: Access and request training data. Create the contract. Start training after both required signatures.
- **TDP**: Provide and manage training datasets. Sign the contract first.
- **CCRP**: Provide the computing environment. In the product this party is the TSP. Sign after the TDP. Training uses the cluster already saved on the Cloud Provider card.
- **AppAdmin**: System administration and management.
- **Auditor**: Read-only review of contracts and the sealed Merkle audit tree. The public registration form does not list this role. An operator creates it with `partyType` `Auditor`. The screen walk is the [Auditor user guide](guides/role-user-guides/AUDITOR_USER_GUIDE.md).

### Dashboards

**TDC.** Available datasets, my contracts, data requests, notifications.

**TDP.** My datasets, contract requests, data usage, revenue tracking.

**CCRP.** Environment management, contract monitoring, infrastructure status, resource usage. The **Cloud Provider** card on this dashboard is where the kubeconfig path is saved.

**AppAdmin.** User management, system health, contract overview, audit logs.

**Auditor.** Every contract, with search by contract id, status, TDC, or DEPA ID. **Audit tree** shows the sealed Merkle root and its leaves. **Contract** shows the Ricardian record, without sign or train controls.

### Where to go next

- **Documentation home**: [README.md](README.md)
- **Per-role UI guides (with screenshots)**: [guides/role-user-guides/README.md](guides/role-user-guides/README.md)
- **Screenshot E2E lifecycle (onboard → sign → train → inference)**: [guides/lifecycle-user-guide/LIFECYCLE_USER_GUIDE.md](guides/lifecycle-user-guide/LIFECYCLE_USER_GUIDE.md)
- **Screenshot multi-model contracts (tabular / NLP+DP / vision)**: [guides/multi-model-user-guide/MULTI_MODEL_USER_GUIDE.md](guides/multi-model-user-guide/MULTI_MODEL_USER_GUIDE.md)
- **Full onboarding + E2E lifecycle (canonical text)**: [guides/PARTICIPANT_ONBOARDING_AND_E2E_LIFECYCLE.md](guides/PARTICIPANT_ONBOARDING_AND_E2E_LIFECYCLE.md)
- **Training workflows**: [training/USER_TRAINING_GUIDE.md](training/USER_TRAINING_GUIDE.md)
- **Contract signing**: [features/contract-signing/CONTRACT_SIGNING_USER_GUIDE.md](features/contract-signing/CONTRACT_SIGNING_USER_GUIDE.md)
- **Admin operations**: [ADMIN_GUIDE.md](ADMIN_GUIDE.md)
- **CAN MVP APIs**: [features/can/CAN_QUICKSTART.md](features/can/CAN_QUICKSTART.md)

## 2. Configure before anyone trains

Complete this section before the first contract. A missing kubeconfig, signing key, or policy engine stops the later steps.

### Before a new TSP or TDC starts

The screenshot tours follow a **Local** demo. Confidential training and a privacy-preserving run need the cluster and the contract fields below. CAN does not create a cloud subscription, project, or cluster.

#### Operator stack the app expects

1. Keycloak, the API, and the console are up (`./start-system.sh`). Users sign in with the party signing key created at enterprise registration.
2. For a real run, `TRAINING_SIMULATION_MODE` is `false`. A Local TSP also sets `TRAINING_EXECUTION_MODE` to `local-docker`, `local-native`, or `local-mlx`.
3. Build the trainer image so local training and local scoring share it. The inference scorer is a named build context:

```bash
docker build -t contractmanagement/local-trainer:latest \
  -f backend/local-training/Dockerfile \
  --build-context inference=inference/backend \
  backend/local-training
```

4. When the training or inference policy gate is on, Open-GMASE must answer before the job or prediction starts. A refused or unreachable gate stops the side effect.

#### TSP: prepare the confidential pool

1. On an existing AKS or GKE cluster, label the pool `can.azure/pool=confidential` or `can.gcp/pool=confidential`, and allow the toleration `can.azure/confidential` or `can.gcp/confidential`.
2. Create service account `training-job` in the namespace you will save. The default namespace is `contract-management`. OCI uses `training-job-sa` when the contract does not name one.
3. Put the kubeconfig file on the API host. Save that path on the dashboard **Cloud Provider** card. `AZURE_CCR_KUBECONFIG` or `GCP_CCR_KUBECONFIG` is the fallback when the card path is blank.
4. A missing path fails the job. No cluster is created. Attestation stays **simulated** until a guest report is accepted. Set `SEV_SNP_ARK_PEM` on the API host, then post the report, VCEK, and ASK to `POST /api/tdc/training/jobs/{jobId}/sev-snp-quote`.
5. AWS training is not started.

#### TDC: turn on differential privacy

On the contract, set the privacy technique to **Differential Privacy**, or set `trainingParams.differentialPrivacy.enabled` to true. The text trainer (AG News and DistilBERT) then runs Opacus DP-SGD.

| Field | Meaning | If you leave it blank |
|---|---|---|
| `epsilon` | Privacy budget | `1.0` |
| `delta` | Failure probability | `1e-5` |
| `maxGradNorm` | Per-sample clip | `1.0` |

A completed job shows `results.privacyMetrics`. The lifecycle screenshot tour leaves differential privacy off on the quality DistilBERT profile so the topic labels stay meaningful. The fast NLP path keeps it on (`ε=0.5`).

#### TDC: deploy inference on your own cluster

1. Open **Inference** and save Azure, GCP, or AWS: cluster name, account identifiers, namespace, and kubeconfig path. Azure needs a subscription, resource group, and AKS name. GCP needs a project, location, and GKE name. AWS needs a region and EKS name. Env fallbacks are `AZURE_CCR_KUBECONFIG`, `GCP_CCR_KUBECONFIG`, and `AWS_CCR_KUBECONFIG`.
2. The pool label is `can.azure/pool=confidential`, `can.gcp/pool=confidential`, or `can.aws/pool=confidential`, with the matching toleration. The Job uses service account `training-job`. The image is `INFERENCE_CCR_IMAGE`, or the local trainer image when that is unset.
3. **Local** scores in the Inference app. A cloud deploy does not mount `model.bin`, does not copy the score back, and records attestation as **simulated**. **Run prediction** on that deployment returns **409**.

The variable list is in [TDC training runtime](training/TDC_TRAINING_RUNTIME.md).

### Digital signing

Registration creates the key. There is no separate unlock password. Create this key before anyone signs.

1. On `/register`, choose **User Type = Enterprise**, your role, and **Signing algorithm**: `ECDSA-P256` (default), `RSA-2048`, or `RSA-4096`.
2. `POST /api/auth/register` stores an active `UserKey` for TDP, TDC, and TSP in the same transaction. The response field `signingKeyCreated` is `true`. The private key stays on that row and is not returned.
3. Create or sign a contract only after that key exists. Otherwise the API returns `SIGNING_KEY_REQUIRED`.
4. If the account was created before this step, sign in and call `POST /api/signing/keys/generate` with `{ "keyType": "ECDSA-P256" }`. The same call is what **Profile → Key Management → Generate** uses. Import uses `POST /api/signing/keys/import` with PEM `publicKey` and `privateKey`. Neither response includes the private key.
5. On the contract, the TDP signs first, then the TSP. Each request is `POST /api/contracts/{contractId}/sign` with the party type. Status moves `PENDING_TDP_APPROVAL` → `PENDING_TSP_APPROVAL` → `SIGNED`.

Profile actions for a later key:

- The registration algorithm is the key you sign with.
- Generate a replacement with `POST /api/signing/keys/generate` or Profile → Key Management.
- Import a PEM key pair with `POST /api/signing/keys/import`.
- There is no unlock password and the private key is not returned by the API.

Signing stays in the database until `SIGNING_KEY_BACKEND` is `azure-keyvault` or `azure-mhsm`.

### Dataset and model encryption

Set this when the dataset is published. It is separate from the signing key and from the broker in [Key management design](security/KEY_MANAGEMENT_DESIGN.md#principal-owned-dek-and-mek).

| What you do in the portal | What is stored | Who can decrypt |
|---|---|---|
| Publish a dataset with the default flags | `encryption_at_rest` and `encryption_in_transit` default on. Algorithm defaults to AES-256-GCM. `encryption_key_id` is optional. | Catalog only, until a key is attached |
| Upload through platform encryption | The platform generates and holds the data key | The platform, for demo uploads. This is not a principal-held clean-room key |
| Contract KMS fields | Provider, key id, algorithm, and rotation recorded on the contract | A reference. Filling the form does not release key material into the trainer |

A TDP-held data key (DEK) and a TDC-held model key (MEK) that exist only inside an attested job are the clean-room target. The portal does not accept those key bytes. Local training reads the artifact on this host, or the https URL stored on the dataset.

## 3. Publish, contract, sign, train, and deploy

Follow this order. Training starts only after the contract is **SIGNED**. The TDP signs, then the TSP signs.

### The order each party follows

**TDP**

1. Publish the dataset: Datasets → Upload → metadata, classification, and access controls. See [Dataset management](#dataset-management).
2. When a contract arrives, review it and sign first. See [Digital signing](#digital-signing).

**TSP**

1. Save the cluster on the dashboard **Cloud Provider** card before the TDC writes the contract. See [TSP: save the cluster on your dashboard](#tsp-save-the-cluster-on-your-dashboard).
2. Review the contract, then sign after the TDP. Training uses the cluster recorded on the contract and on that card. It does not create a new subscription or project.

**TDC**

1. Create the contract: template, one to three datasets, the TSP, environment size, and the KMS reference. See [TDC: what the contract asks for](#tdc-what-the-contract-asks-for).
2. After status is **SIGNED**, open Training and click **Start training**. A Local TSP runs on this machine. An Azure or GCP TSP submits to that TSP's existing cluster. See [Start training](#start-training).
3. Register the trained model and choose a deploy target. See [Deploy the trained model](#deploy-the-trained-model).

**AppAdmin**

- Manage users and roles: Admin → Users → create, update, or disable, then assign the role.
- Monitor health: Admin → System Health.
- Audit and compliance: Admin → Audit Logs.
- Operational scripts are in [ADMIN_GUIDE.md](ADMIN_GUIDE.md).

**Auditor**

- Open `/auditor/dashboard`. The list is every contract.
- **Audit tree**. A **Published root** was written once, when a model was registered or when a completed training job was first reviewed. Leaves are the contract, each training job, each SCITT claim, and each registered model.
- **Verify** checks that leaf under the saved root and reports the leaf hash, both roots, the check time, and whether the current database row still matches the sealed leaf.
- **Contract** opens the Ricardian record. This role does not sign, train, or deploy.
- `POST /api/auditor/provenance/{id}/tombstone` keeps the Merkle leaf and records the reason in this database. The same id returns the first record. The workspace has no button for this call.

The screenshot walk and the leaf contents are in the [Auditor user guide](guides/role-user-guides/AUDITOR_USER_GUIDE.md). The API table is [Auditor role](features/AUDITOR_ROLE.md).

### Creating contracts

1. Navigate to Contracts → Create New Contract.
2. Select a template and fill in the details.
3. Add the parties (TDC, TDP, CCRP).
4. Define the terms.
5. Submit for signing.

The environment step records which TSP hosts the job. Cluster fields appear only for the provider that TSP offers. The field list is the next section.

### Clean-room provider and training

The TSP selected on the contract decides where training runs.

| TSP provider | Where the job runs |
|---|---|
| Local | This machine. `TRAINING_EXECUTION_MODE` chooses `local-docker`, `local-native`, or `local-mlx`. |
| Azure | That TSP's existing AKS cluster |
| GCP | That TSP's existing GKE cluster |
| OCI | That TSP's existing OKE cluster |
| AWS | Training is not started |

#### TSP: save the cluster on your dashboard

1. Sign in as the TSP and open the dashboard.
2. On the **Cloud Provider** card, click edit and choose one provider.
3. For **Azure**, enter Subscription ID, Resource group, AKS cluster name, Namespace, Region, Storage account, Key Vault URI, and Kubeconfig path.
4. For **GCP**, enter Project ID, Location, GKE cluster name, Namespace, GCS bucket, and Kubeconfig path.
5. Save. Local and OCI keep the provider selection. Those two do not ask for an AKS or GKE cluster on this card.

The kubeconfig path is a file on the TSP host. The contract stores the cluster name and account identifiers. Azure needs a subscription, resource group, and AKS name. GCP needs a project, location, and GKE name. A blank contract field is filled from this saved account.

#### TDC: what the contract asks for

1. Choose a template, then set price, duration, terms, and privacy (epsilon, minimum accuracy, and technique when you use differential privacy or federated learning).
2. Select **1–3 datasets**. An AI model is optional on the form. Starting training still requires a model on the contract.
3. On **Configure Environment & TSP**, filter **Cloud Provider** and select the TSP. That choice sets the provider for the job.
4. Enter environment size: Environment Type, Instance Type, CPU, Memory, Storage, GPU, and notes.
5. Enter KMS: provider, key id, algorithm, and rotation. An OCI TSP also asks for the vault OCID and region. These fields are a vault reference. They do not select a Key Broker. The broker address is passed later, on the orchestrate call, in [Key management design](security/KEY_MANAGEMENT_DESIGN.md#how-a-principal-configures-the-broker-and-how-a-key-is-released).
6. When the TSP is **Azure**, fill **Azure cluster**: Subscription ID, Resource group, AKS cluster name, Namespace, Region, Storage account, and Key Vault URI.
7. When the TSP is **GCP**, fill **GCP cluster**: Project ID, Location, GKE cluster name, Namespace, and GCS bucket.
8. A **Local** TSP hides both cluster sections.

#### Start training

1. The dataset owner (TDP) signs, then the TSP signs. The contract status becomes **SIGNED**.
2. Open **Training** and click **Start training** on that contract.
3. A Local TSP runs here. Azure and GCP submit a job to the named cluster. The job detail shows `azure-ccr` or `gcp-ccr`. The same screen shows the key-release state and the report format. A simulated report is the local profile. A production profile stays at **WAITING_FOR_QUOTE** until a verified SEV-SNP quote is posted.
4. If the kubeconfig path is missing, the start fails and the job is **FAILED**. No cluster is created.
5. Cloud job attestation is marked **simulated** until a verified SEV-SNP quote is stored. A TDC, TSP, or AppAdmin submits the guest report, VCEK, and ASK to `POST /api/tdc/training/jobs/{jobId}/sev-snp-quote`. The API host must have `SEV_SNP_ARK_PEM` set. The gateway path is `POST /v1/ccr/{jobId}/attestation`.
6. With the training policy gate enabled, the start is refused when the policy engine is unreachable. That refusal happens before any cluster submit.

Portal **Start training** creates a CAN job and calls the owner brokers. It reads artifacts on this host unless the dataset stores an https owner object URL. The recorded report stays simulated until a verified SEV-SNP quote is posted.

#### Deploy the trained model

The TSP on the contract is where training ran. Deploy is a separate choice on the completed job.

1. Register the model, then set **Deploy target** to **Local**, **Azure**, **GCP**, or **AWS**.
2. **Local** scores on this host. Open the Inference app and run a prediction.
3. For Azure, GCP, or AWS, open **Inference** first and save that cluster: name, the account identifiers above, namespace, and kubeconfig path. Save, then deploy.
4. A missing kubeconfig leaves the model undeployed. No cluster is created. The score stays in the cluster and is not copied back to the Inference app.
5. Cloud job attestation is marked **simulated**. The local `model.bin` is not mounted into the Job.

### Contract status

- **Draft**: Being prepared
- **Pending Signatures**: Waiting for signatures
- **Fully Signed**: All signatures received
- **Active**: Legally binding
- **Completed**: Contract ended

The signing calls use `PENDING_TDP_APPROVAL`, then `PENDING_TSP_APPROVAL`, then `SIGNED`. Training accepts **SIGNED**.

### Dataset management

**TDP: publish a dataset**

1. Navigate to Datasets → Upload Dataset.
2. Select files and add metadata.
3. Set permissions and access controls.
4. Submit and publish the dataset.

Files are saved at `backend/uploads/datasets/<datasetId>/`. When `DATASET_STORAGE_BACKEND` is `azure-blob`, `aws-s3`, `gcp-gcs`, or `oci-object`, the same upload copies each file to that one deployment store. A missing CLI, account, or bucket fails the upload. How a later job copies those files is [Contract fields, the broker address, and the file copy](security/KEY_MANAGEMENT_DESIGN.md#contract-fields-the-broker-address-and-the-file-copy).

**TDC: choose a dataset**

1. Browse the dataset catalog.
2. Search and filter.
3. Select one to three datasets on the contract. The contract is the access request. There is no separate approval step on the training path.

**Categories recorded on a dataset.** Healthcare, Financial, Education, Technology, and Other. The training format is a separate field: Computer Vision, Natural Language Processing, Audio, Tabular, or Multimodal.

## 4. Release principal-owned keys into the clean room

Principal-owned data keys (DEK), model keys (MEK), the Key Orchestrator, and the owner Key Broker are documented in [Key management design](security/KEY_MANAGEMENT_DESIGN.md#principal-owned-dek-and-mek).

Read that part after the contract is signed, when each owner holds their own key. Portal **Start training** runs those calls. The order there is:

1. [Key release policy](security/KEY_MANAGEMENT_DESIGN.md#key-release-policy) — the escrow states.
2. [Key Orchestrator](security/KEY_MANAGEMENT_DESIGN.md#key-orchestrator) — who decides trust, and what runs today.
3. [What each party sets up](security/KEY_MANAGEMENT_DESIGN.md#what-each-party-sets-up) and [How a principal configures the broker](security/KEY_MANAGEMENT_DESIGN.md#how-a-principal-configures-the-broker-and-how-a-key-is-released).
4. [Contract fields, the broker address, and the file copy](security/KEY_MANAGEMENT_DESIGN.md#contract-fields-the-broker-address-and-the-file-copy).
5. [Local guest in the training container](security/KEY_MANAGEMENT_DESIGN.md#local-guest-in-the-training-container). That guest key stays X25519.
6. [Post-quantum readiness](security/KEY_MANAGEMENT_DESIGN.md#post-quantum-readiness) — the hybrid seal, and the algorithms that stay classical.

## 5. Review, security, and support

### Security practices

**Account.** Use a unique password. Access the console from a trusted device. Sign out when finished.

**Data.** Dataset rows default to encryption-at-rest and in-transit flags (AES-256-GCM). Platform encryption on upload holds the key on the platform. A principal-held DEK or MEK is the CAN target and is not uploaded. Key release is the CAN escrow signal in [Key management design](security/KEY_MANAGEMENT_DESIGN.md#key-release-policy). It does not deliver key bytes. Role checks and the audit log record who acted.

### Troubleshooting

- **Login.** Use password reset or contact an administrator.
- **Contract will not sign.** The account needs the signing key from [Digital signing](#digital-signing). The TDP signs before the TSP.
- **Training will not start.** The contract must be **SIGNED**. A missing kubeconfig fails the job and does not create a cluster. With the policy gate on, an unreachable policy engine refuses the start.
- **Key release stays open.** One owner refusal leaves escrow unchanged. The broker URL is `owners[].endpoint` on the orchestrate call, not `kmsConfigs`.
- **Dataset files missing in the job.** The host directory or the deployment-store object must exist. A missing CLI or bucket fails the copy.

### Reporting

Contract status, dataset use, user activity, and the auditor's sealed tree are the reports this product keeps. The auditor path is in [The order each party follows](#the-order-each-party-follows).

### Profile

Update personal details, change the password, and manage the signing key from the profile. The signing actions are in [Digital signing](#digital-signing).

### Support

Questions about the product go to hello@dpi-apps.space. Contribute through the GitHub repository.

### Related documents

- **System overview**: `docs/SYSTEM_OVERVIEW.md`
- **Technical reference**: `docs/TECHNICAL_REFERENCE.md`
- **API reference**: `docs/API_REFERENCE.md`
