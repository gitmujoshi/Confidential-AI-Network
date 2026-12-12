# Agentic Identity & Access Management Architecture (`AGENTIC_IAM_ARCHITECTURE.md`)

**Status:** Canonical Security Specification  
**Version:** 1.0  
**Scope:** Autonomous & Semi-Autonomous AI Agents, Accountable Human Sponsorship Binding, Cross-Agent Attribution, and Enterprise IAM Control-Plane Extensions  
**Related Specifications:**  
- [IAM Integration Design](IAM_INTEGRATION_DESIGN.md) · [IAM Specifications](IAM_SPECIFICATIONS.md)  
- [User Auth Architecture](USER_AUTH_ARCHITECTURE.md) · [Key Management Design](KEY_MANAGEMENT_DESIGN.md) · [Secrets Management](SECRETS_MANAGEMENT.md)  
- [Enhanced DID Signing Guide](ENHANCED_DID_SIGNING_GUIDE.md) · [ES256 Signing Validation Guide](ES256_SIGNING_VALIDATION_GUIDE.md)  
- [Merkle Tree Provenance Implementation](MERKLE_TREE_PROVENANCE_IMPLEMENTATION.md)  
- [Azure Security Architecture](../production/AZURE_SECURITY_ARCHITECTURE.md) · [Multi-Cloud Security Patterns](../production/MULTI_CLOUD_SECURITY_ARCHITECTURE_PATTERNS.md)  
- [NIST / CIS / OWASP Control Mapping](../compliance/SECURITY_CONTROLS_NIST_CIS_MAPPING.md)

---

## 1. Executive Summary & Architectural Problem Statement

Enterprise Identity and Access Management (IAM) architectures were designed around two primary identity archetypes: **human workforce/customer identities** (interactive, session-bound, governed by HR Joiner-Mover-Leaver workflows) and **traditional non-human identities (NHIs)** such as service principals, managed identities, and static API keys (deterministic, single-hop, infrastructure-bound).

Autonomous and semi-autonomous AI agents break the assumptions of both models. Agents reason dynamically over untrusted inputs, invoke tools across multi-hop delegation chains, and execute actions asynchronously hours or days after initial human delegation.

### 1.1 Failure Modes of Traditional Identities in Agentic Workflows

1. **Ambient Privilege Accumulation:** Assigning broad RBAC roles to a shared service principal allows any agent workflow using that principal to invoke high-impact tools outside the immediate task's intent.
2. **Orphaned Non-Human Identities:** When an engineer or business owner changes roles or leaves the enterprise, static service principals and agent registrations frequently remain active without an accountable human owner.
3. **Attribution Collapse Across Multi-Hop Chains:** In multi-agent orchestration (`Human -> Orchestrator Agent -> Specialist Worker Agent -> MCP / REST Tool`), standard OAuth token flows record only the immediate caller (`Worker Agent -> Tool`), severing the link to the upstream orchestrator and accountable human sponsor.
4. **Confused-Deputy & Prompt-Injection Escalation:** Without per-hop scope attenuation and proof-of-possession binding, indirect prompt injection in an untrusted data source can coerce an agent into invoking tools with its full ambient identity privileges.
5. **Control-Plane Governance Blind Spots:** Out-of-the-box Microsoft Entra ID, Okta, and SailPoint configurations govern directory objects, group memberships, and periodic access certifications, but lack native awareness of sub-session task intent, hop depth, dynamic tool manifests, and cryptographic delegation lineage.

### 1.2 Core Architectural Principles

- **Distinct Agent Identity Classes:** Separate identity issuance, credential lifetime, and authorization boundaries for interactive assistants, semi-autonomous agents, and fully autonomous agents.
- **Non-Repudiable Human Sponsorship:** Every agent blueprint and runtime instance MUST bind cryptographically and administratively to a verified, active human sponsor.
- **Monotonic Scope Attenuation:** Authority MUST strictly narrow—never expand—at each downstream agent-to-agent or agent-to-tool hop.
- **Cryptographic Cross-Agent Attribution:** Every cross-agent invocation MUST carry a tamper-evident delegation chain (`ES256` / DID-signed) anchored into high-integrity audit logs and Merkle provenance trees.
- **Control-Plane / Runtime-Plane Separation:** Leverage Entra ID, Okta, and SailPoint as the authoritative identity and governance control plane, extended by a runtime Policy Enforcement Point (PEP) and Token Exchange gateway at the agent/tool boundary.

---

## 2. Agent Identity Taxonomy & Trust Boundaries

### 2.1 Classification Matrix

| Dimension | Class A: Interactive Copilot / Assistant | Class B: Semi-Autonomous Agent | Class C: Fully Autonomous Agent |
| :--- | :--- | :--- | :--- |
| **Execution Trigger** | Synchronous human prompt within an active user session | Human-initiated task or event trigger with mandatory human-in-the-loop (HITL) step-up gates | Asynchronous schedule, event stream, or autonomous goal loop without active human presence |
| **Primary Identity Pattern** | Delegated user session (`On-Behalf-Of` / user-scoped OAuth token) | Dual-context identity (Agent Blueprint Identity + Delegated User / Approver assertion) | Dedicated Machine / Workload Agent Identity bound to an approved Agent Blueprint |
| **Credential & Proof Mechanism** | Short-lived OIDC/OAuth access token (5–15 min) + `DPoP` | Workload identity token + ephemeral step-up approval receipt (`ES256`) | Federated workload identity (Azure Managed Identity / OIDC federation) + ephemeral runtime `ES256` / DID keypair |
| **Privilege Ceiling** | Strictly bounded by the active human user's effective permissions | Low-privilege baseline; high-risk mutations require out-of-band HITL approval | Strict least-privilege capability manifest; zero runtime privilege self-escalation |
| **Session & Token TTL** | Bound to interactive user session lifetime | Task-scoped TTL (15–60 min) with per-checkpoint renewal | Short-lived per-run token (5–15 min) minted via Workload Identity Federation |
| **Revocation & Kill-Switch** | User session revocation / Conditional Access sign-out | Workflow pause, task token revocation, and immediate sponsor notification | Immediate blueprint/identity suspension in IdP + PEP deny-list propagation |

### 2.2 Agent Blueprints vs. Ephemeral Runtime Instances

To prevent credential sprawl while maintaining instance-level auditability, `Confidential-AI-Network` separates static governance definitions from runtime execution identities:

1. **Agent Blueprint (Control-Plane Object):**
   - Registered in the enterprise IdP/IGA catalog (e.g., Microsoft Entra Agent ID / Service Principal Blueprint, Okta OAuth Client / Workload Entity, SailPoint NHI Application Object).
   - Defines immutable governance metadata: `blueprint_id`, `agent_class` (`ClassA` | `ClassB` | `ClassC`), `primary_sponsor_id`, `backup_sponsor_id`, `approved_model_ids[]`, `allowed_tool_scopes[]`, `max_delegation_depth`, and `risk_tier`.
2. **Ephemeral Runtime Instance (Data-Plane Execution):**
   - Instantiated per workflow run or container replica using Workload Identity Federation (no long-lived client secrets or static API keys; see [Secrets Management](SECRETS_MANAGEMENT.md)).
   - Generates an in-memory `ES256` (P-256) keypair or DID verification method ([Enhanced DID Signing Guide](ENHANCED_DID_SIGNING_GUIDE.md)) bound to a short-lived runtime assertion (`instance_id`, `blueprint_id`, `trace_id`).

---

## 3. Accountable Human Sponsor Binding & Lifecycle Governance

### 3.1 Mandatory Sponsor-to-Agent Binding Model

No agent blueprint or runtime identity may obtain production credentials without an active, verified human sponsor recorded in the authoritative Identity Governance and Administration (IGA) layer.

```json
{
  "$schema": "[https://json-schema.org/draft/2020-12/schema](https://json-schema.org/draft/2020-12/schema)",
  "title": "AgentBlueprintGovernanceRecord",
  "type": "object",
  "required": [
    "blueprint_id",
    "agent_name",
    "agent_class",
    "risk_tier",
    "primary_sponsor",
    "backup_sponsor",
    "capability_ceiling",
    "lifecycle_policy"
  ],
  "properties": {
    "blueprint_id": { "type": "string", "pattern": "^agbp-[a-z0-9-]{8,64}$" },
    "agent_name": { "type": "string" },
    "agent_class": { "type": "string", "enum": ["interactive", "semi_autonomous", "autonomous"] },
    "risk_tier": { "type": "string", "enum": ["low", "moderate", "high", "critical"] },
    "primary_sponsor": {
      "type": "object",
      "required": ["principal_id", "upn", "department", "verified_at"],
      "properties": {
        "principal_id": { "type": "string" },
        "upn": { "type": "string", "format": "email" },
        "department": { "type": "string" },
        "verified_at": { "type": "string", "format": "date-time" }
      }
    },
    "backup_sponsor": {
      "type": "object",
      "required": ["principal_id", "upn"],
      "properties": {
        "principal_id": { "type": "string" },
        "upn": { "type": "string", "format": "email" }
      }
    },
    "capability_ceiling": {
      "type": "object",
      "required": ["allowed_tools", "max_delegation_depth", "requires_hitl_scopes"],
      "properties": {
        "allowed_tools": { "type": "array", "items": { "type": "string" } },
        "max_delegation_depth": { "type": "integer", "minimum": 0, "maximum": 5 },
        "requires_hitl_scopes": { "type": "array", "items": { "type": "string" } }
      }
    },
    "lifecycle_policy": {
      "type": "object",
      "required": ["review_interval_days", "max_inactivity_days", "orphan_action"],
      "properties": {
        "review_interval_days": { "type": "integer", "enum": [30, 60, 90] },
        "max_inactivity_days": { "type": "integer", "minimum": 7, "maximum": 90 },
        "orphan_action": { "type": "string", "enum": ["immediate_suspend", "transfer_to_backup_with_approval"] }
      }
    }
  }
}
```

3.2 Joiner-Mover-Leaver (JML) & Orphan Prevention Controls
| Lifecycle Event | Trigger Source | Automated Enforcement Action | SLA |
|---|---|---|---|
| Provisioning (Joiner / New Agent) | Entra ID Governance Access Package or SailPoint Request | Validate sponsor eligibility, enforce dual-approval for high/critical risk tiers, register blueprint, and bind federation policy. | Synchronous at creation |
| Role Change (Mover) | HRIS / Entra ID department or job-code change event | Flag all sponsored agent blueprints for out-of-cycle access review; suspend scopes no longer aligned with sponsor's business unit. | < 1 hour |
| Offboarding (Leaver) | HR termination or IdP account disable event | Immediately quarantine all agent blueprints where the departing user is primary_sponsor; revoke active runtime tokens; notify backup_sponsor and IAM operations to complete formal ownership transfer before reactivation. | < 15 minutes |
| Inactivity / Expiration | Zero runtime token issuances over max_inactivity_days | Automatically disable federated credential trust and require sponsor re-attestation to restore execution. | Daily automated sweep |
3.3 Human-in-the-Loop (HITL) Step-Up Receipts
For semi_autonomous agents (and guarded checkpoints in autonomous pipelines), actions matching requires_hitl_scopes (e.g., payments:execute, iam:role:assign, data:export:external) MUST pause execution and request out-of-band approval from the active user or designated sponsor.
 * Upon approval, the authorization service issues a single-use, short-lived HITL Approval Receipt (JWT signed with ES256) bound to:
   * task_id and tool_call_hash (SHA-256 digest of the exact tool name and canonicalized arguments)
   * approver_id (authenticated human principal who completed MFA step-up)
   * exp (maximum 5 minutes)
 * The runtime PEP rejects any privileged tool invocation where tool_call_hash does not match the signed HITL receipt, preventing argument tampering after approval.
4. Cross-Agent Attribution & Cryptographic Delegation Chains
4.1 Multi-Hop Attribution Architecture
When an orchestrator agent delegates sub-tasks to specialist worker agents or external Model Context Protocol (MCP) servers, every hop MUST preserve end-to-end lineage from the accountable human sponsor and initiating trigger down to the leaf tool call.
+------------------+       (1) User / Trigger + Sponsor Context       +-----------------------+
| Human User /     | -----------------------------------------------> | Orchestrator Agent    |
| Event Trigger    |                                                  | (agbp-orch-01)        |
+------------------+                                                  +-----------------------+
                                                                                  |
                                                        (2) RFC 8693 Token Exchange + ES256 Hop Sign
                                                            Scope Attenuated: [crm:read, ticket:draft]
                                                                                  v
+------------------+       (4) Verify Chain + Attenuated Scope        +-----------------------+
| Downstream Tool  | <----------------------------------------------- | Worker Agent          |
| / MCP Server     |       (3) Signed Attribution Envelope + PoP      | (agbp-worker-crm-02)  |
+------------------+                                                  +-----------------------+
        |
        +----------------> (5) Emit Structured Audit Event -> SIEM + Merkle Provenance Tree

4.2 Delegation & Attribution Token Claims
Cross-agent requests propagate a signed Attribution Assertion alongside an audience-bound OAuth access token obtained via Token Exchange (RFC 8693). Each hop appends an immutable entry to agent_chain and signs the updated chain using its ephemeral ES256 runtime key (ES256 Signing Validation Guide).
{
  "iss": "[https://sts.confidential-ai.internal](https://sts.confidential-ai.internal)",
  "sub": "spn:agbp-worker-crm-02:inst-9f8e7d",
  "aud": "mcp://crm-connector.internal",
  "iat": 1796404200,
  "exp": 1796404500,
  "jti": "tok-c4a1b9e0-7712-4d3a-9c11-8f2a104e99b1",
  "trace_id": "trc-8829104a-51c2-49e0-b812-001928374655",
  "task_id": "tsk-4410293b-12a4-48f1-9012-776655443322",
  "attribution": {
    "root_sponsor_id": "usr-mukesh-joshi-001",
    "initiating_principal": {
      "type": "human_user",
      "id": "usr-analyst-409",
      "auth_time": 1796403900
    },
    "delegation_depth": 2,
    "max_delegation_depth": 3,
    "agent_chain": [
      {
        "hop": 1,
        "blueprint_id": "agbp-orch-01",
        "instance_id": "inst-1a2b3c",
        "granted_scopes": ["crm:read", "crm:write", "ticket:draft"],
        "timestamp": "2026-12-04T17:09:55Z",
        "hop_sig_kid": "did:web:agents.confidential-ai.internal:agbp-orch-01#key-1"
      },
      {
        "hop": 2,
        "blueprint_id": "agbp-worker-crm-02",
        "instance_id": "inst-9f8e7d",
        "granted_scopes": ["crm:read"],
        "timestamp": "2026-12-04T17:10:00Z",
        "hop_sig_kid": "did:web:agents.confidential-ai.internal:agbp-worker-crm-02#key-1"
      }
    ]
  },
  "cnf": {
    "jkt": "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I"
  }
}

4.3 Scope Attenuation & Confused-Deputy Prevention Rules
The Token Exchange Gateway and runtime Policy Enforcement Point (PEP) MUST enforce four invariants at every hop:
 * Monotonic Scope Attenuation:
   
   
   If \text{EffectiveScope}_{n} \not\subseteq \text{EffectiveScope}_{n-1}, the exchange request is denied and logged as a potential privilege-escalation attempt.
 * Hop-Depth Enforcement: If delegation_depth > max_delegation_depth (defined by the originating blueprint or global policy ceiling), the gateway blocks further sub-agent delegation to prevent infinite agent recursion loops.
 * Proof-of-Possession (cnf.jkt / DPoP): Tokens are cryptographically bound to the calling worker agent's ephemeral public key thumbprint (jkt). A stolen or leaked bearer token cannot be replayed by another agent or external host.
 * Strict Audience Binding (aud): A token minted for mcp://crm-connector.internal is rejected by mcp://finance-ledger.internal, neutralizing cross-tool confused-deputy attacks.
5. Extending Entra ID, Okta, and SailPoint Beyond Out-of-the-Box Limits
Enterprise identity platforms provide robust directory, federation, and governance primitives, but out-of-the-box configurations hit structural limits in dynamic multi-agent topologies. Confidential-AI-Network implements a hybrid architecture pairing native IdP/IGA capabilities with custom runtime enforcement extensions.
5.1 Control-Plane vs. Runtime-Plane Responsibility Split
| Governance & Security Domain | Native IdP / IGA Capabilities (Entra ID, Okta, SailPoint) | Custom Architectural Extensions (Confidential-AI-Network) |
|---|---|---|
| Directory & Identity Lifecycle | Entra Agent ID / Service Principal objects, Workload Identity Federation, Okta OAuth workload clients, SailPoint NHI object aggregation. | Agent Blueprint Registry: Stores agent class, approved LLM model versions, allowed tool manifests, and max hop depth not natively modeled in standard directory schemas. |
| Human Ownership & JML | Sponsor extension attributes, Entra ID Governance Access Packages, SailPoint periodic certification campaigns. | Real-Time Orphan Quarantine Worker: Subscribes to IdP/HRIS change streams to revoke tokens and suspend agent blueprints within 15 minutes of sponsor offboarding. |
| Authentication & Token Minting | OIDC/OAuth token issuance, Conditional Access policies for workload identities. | Attribution Token Exchange Gateway: Implements RFC 8693 token exchange with cryptographic agent_chain construction, hop signing (ES256), and monotonic scope attenuation. |
| Authorization & Tool Execution | Coarse directory roles, app roles, and group claims. | Agentic Policy Enforcement Point (PEP/PDP): Evaluates fine-grained tool arguments, hop depth, sponsor active status, and HITL step-up receipts at the MCP/API boundary. |
| Auditability & Threat Containment | Sign-in logs, directory audit logs, basic workload anomaly alerts. | Merkle-Anchored Provenance Pipeline & Kill-Switch: Emits multi-hop attribution logs, anchors batches into Merkle trees, and triggers automated IdP credential revocation on behavioral anomalies. |
5.2 Azure & Multi-Cloud Reference Enforcement Pattern
In Azure deployments (see Azure Security Architecture):
 * Identity Plane: Microsoft Entra ID issues workload identities using Federated Identity Credentials (FIC) bound to Azure Kubernetes Service (AKS) / Azure Container Apps workload identities, eliminating stored secrets.
 * Governance Plane: Entra ID Governance enforces sponsor assignment via Access Packages and 30/60/90-day access reviews, synchronized with SailPoint for cross-cloud enterprise certification.
 * Runtime Gateway Plane: An Envoy / API Management + custom OPA/Cedar Policy Decision Point (PDP) sits in front of internal MCP servers and enterprise APIs, validating ES256 attribution chains and HITL receipts before forwarding requests.
 * Automated Kill-Switch Loop: Microsoft Sentinel / SIEM correlation rules detect anomalous agent behavior (e.g., rapid tool enumeration, repeated scope-attenuation denials, or sudden data egress spikes) and invoke a Logic App / Azure Function that disables the Entra Agent Identity and pushes the blueprint_id / instance_id to the PEP real-time revocation cache.
6. Enterprise Auditability, Merkle Provenance & Compliance Mapping
6.1 Canonical Agent Audit Event Schema
Every policy decision and tool execution emits a structured JSON audit record to the enterprise SIEM and the provenance accumulator:
{
  "event_version": "1.0",
  "event_id": "evt-90128374-65ab-4cde-8123-456789abcdef",
  "timestamp": "2026-12-04T17:10:01.240Z",
  "trace_id": "trc-8829104a-51c2-49e0-b812-001928374655",
  "task_id": "tsk-4410293b-12a4-48f1-9012-776655443322",
  "actor": {
    "executing_blueprint_id": "agbp-worker-crm-02",
    "executing_instance_id": "inst-9f8e7d",
    "agent_class": "semi_autonomous",
    "root_sponsor_id": "usr-mukesh-joshi-001",
    "initiating_principal_id": "usr-analyst-409",
    "delegation_chain_ids": ["agbp-orch-01", "agbp-worker-crm-02"],
    "delegation_depth": 2
  },
  "action": {
    "tool_name": "crm.contacts.search",
    "effective_scopes": ["crm:read"],
    "arguments_sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "hitl_receipt_jti": null
  },
  "decision": {
    "outcome": "ALLOW",
    "policy_bundle_version": "2026.12.04-rev3",
    "latency_ms": 4.2
  },
  "integrity": {
    "hop_signature_verified": true,
    "pop_thumbprint_verified": true,
    "merkle_batch_id": "mb-20261204-1710"
  }
}

6.2 Tamper-Evident Provenance with Merkle Trees
High-frequency agentic workflows generate orders of magnitude more tool events than human sessions. To guarantee non-repudiable forensic integrity without prohibitive storage overhead, audit events are streamed into time-windowed Merkle trees (see Merkle Tree Provenance Implementation):
 * Each canonicalized audit event is hashed (SHA-256) as a leaf node.
 * Every 60 seconds (or 1,000 events), the batch root hash is signed by an HSM-backed key (Key Management Design) and written to immutable WORM storage (e.g., Azure Blob Storage with immutable time-based retention policy).
 * Auditors and incident responders can verify any individual agent tool action against the signed Merkle root via an O(\log n) inclusion proof.
6.3 Regulatory & Framework Control Mapping
Aligned with NIST / CIS / OWASP Control Mapping:
| Framework | Control ID | Control Title | Agentic IAM Implementation |
|---|---|---|---|
| NIST SP 800-53 Rev. 5 | IA-2 / IA-4 | Identification and Authentication (Non-Organizational Users / Identifiers) | Distinct machine identities per agent class; unique blueprint_id and instance_id bound to verified human root_sponsor_id. |
| NIST SP 800-53 Rev. 5 | IA-5 | Authenticator Management | Zero static secrets; Workload Identity Federation with short-lived ES256 ephemeral keys and DPoP proof-of-possession. |
| NIST SP 800-53 Rev. 5 | AC-2 / AC-6 | Account Management & Least Privilege | Automated JML orphan quarantine (< 15 min), periodic sponsor certifications, and monotonic scope attenuation across agent hops. |
| NIST SP 800-53 Rev. 5 | AU-2 / AU-3 / AU-9 | Event Logging, Content of Audit Records, & Protection of Audit Info | Canonical multi-hop attribution logs (agent_chain, root_sponsor_id) anchored in HSM-signed Merkle trees on WORM storage. |
| OWASP Top 10 for LLM / Agentic Apps | LLM06 | Excessive Agency | Blueprint capability ceilings, strict tool allowlists, hop-depth limits, and mandatory HITL step-up receipts for high-impact scopes. |
| OWASP Top 10 for LLM / Agentic Apps | LLM01 | Prompt Injection (Indirect Tool Misuse) | Audience-bound tokens (aud), DPoP sender constraints, and argument-hash binding on HITL approval receipts prevent confused-deputy execution. |
7. End-to-End Reference Execution Flow
 * Blueprint Registration & Governance Approval:
   A platform engineer submits an AgentBlueprintGovernanceRecord for agbp-worker-crm-02 (semi_autonomous, moderate risk). Entra ID Governance / SailPoint validates that primary_sponsor (usr-mukesh-joshi-001) is an active employee in an eligible department and records the 60-day certification schedule.
 * Workload Federation Authentication:
   At runtime, the orchestrator (agbp-orch-01) and worker (agbp-worker-crm-02) authenticate to Entra ID using Workload Identity Federation and generate ephemeral in-memory ES256 keypairs registered to their runtime instance_id.
 * Human Initiation & First-Hop Delegation:
   An authenticated analyst (usr-analyst-409) triggers a customer research workflow. agbp-orch-01 receives a task-scoped token (crm:read, crm:write, ticket:draft) with hop: 1 signed by its runtime key.
 * Token Exchange & Scope Attenuation:
   To query customer records, agbp-orch-01 calls the Attribution Token Exchange Gateway requesting a downstream token for agbp-worker-crm-02 scoped strictly to crm:read. The gateway verifies agbp-orch-01's signature, confirms crm:read is a subset of both agbp-orch-01's active grant and agbp-worker-crm-02's blueprint ceiling, and mints a DPoP-bound token containing hop: 1 -> hop: 2.
 * Runtime PEP Verification & Tool Execution:
   agbp-worker-crm-02 invokes crm.contacts.search on the CRM MCP server. The runtime PEP validates token expiration, aud, DPoP key proof, both signatures in agent_chain, and sponsor active status, then permits the call.
 * Provenance Anchoring & Lifecycle Enforcement:
   The PEP emits the canonical audit event to Sentinel/SIEM and the Merkle Provenance service. If usr-mukesh-joshi-001 later leaves the company or triggers a role transfer, the JML listener immediately suspends agbp-worker-crm-02 and invalidates active tokens until a replacement sponsor completes recertification.

---

<ElicitationsGroup message="Would you like to prepare the supporting repository artifacts next?">
  <Elicitation label="Generate the JSON schemas and docs/security/README.md update" query="Create the standalone JSON schema files under docs/security/schemas/ and the updated docs/security/README.md table entry to integrate AGENTIC_IAM_ARCHITECTURE.md into my repo."/>
  <Elicitation label="Write a companion GitHub Pages blog post for recruiters" query="Write a sharp, technical GitHub Pages blog post summarizing this Agentic IAM architecture for docs/blogs/ so hiring managers can quickly grasp my expertise."/>
  <Elicitation label="Run a mock interview defending this architecture" query="Act as a principal IAM architect at HRUCKUS and grill me on this AGENTIC_IAM_ARCHITECTURE.md design one question at a time."/>
</ElicitationsGroup>

