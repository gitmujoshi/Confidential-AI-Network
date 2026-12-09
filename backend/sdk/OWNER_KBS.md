# Owner Key Broker SDK

The CCR Key Orchestrator calls this SDK once per owner. The broker decides whether to release. The orchestrator does not. Who runs which process is [What each party sets up](../../docs/security/KEY_MANAGEMENT_DESIGN.md#what-each-party-sets-up). The release calls and the contract fields the orchestrator reads are [How a principal configures the broker](../../docs/security/KEY_MANAGEMENT_DESIGN.md#how-a-principal-configures-the-broker-and-how-a-key-is-released). The Training Data Provider uses `keyType: "DEK"`. The Training Data Consumer uses `keyType: "MEK"`. The CCRP runs the CAN API and does not install a second orchestrator.

Module: `backend/sdk/owner-kbs.js`.

## Local broker

`MockOwnerKbs` is the local and dev broker. `holdKey` keeps the owner key in that process. `issueNonce` returns a single-use nonce. `release` checks the nonce, the contract, the bound report data, and the release budget, then seals the key. A `hybrid1.pk` public key uses ML-KEM-768 and X25519. An `hpke1.` public key uses HPKE. An older RSA public key still uses RSA-OAEP. The response includes an Ed25519 receipt, an ML-DSA-65 signature, and a one-minute lease. `renewLease` extends that lease only while it is still valid. `keyStored` is `false`. A production profile refuses this broker. `CAN_PQC_MODE=classical` skips the ML-DSA signature and the hybrid seal.

`ProductionOwnerKbs` is the owner process. It refuses a mock quote. After `verifyOwnerEvidence` accepts the quote, its provider returns the key and the broker seals it with HPKE. A provider may instead return an already encrypted cloud blob. That blob is not decrypted.

## Owner HTTP service

`ownerKbsHandlers(kbs)` returns `nonce`, `release`, and `lease` Express handlers.

```js
const express = require('express');
const { MockOwnerKbs, ownerKbsHandlers } = require('./owner-kbs');

const kbs = new MockOwnerKbs({ ownerId: 'did:can:tdp', keyType: 'DEK' });
const handlers = ownerKbsHandlers(kbs);
const app = express();
app.use(express.json());
app.post('/kbs/nonce', handlers.nonce);
app.post('/kbs/release', handlers.release);
app.post('/kbs/lease', handlers.lease);
```

With these mounts the broker URL registered on the dataset or model is `https://<owner-host>/kbs`. The client appends `/nonce`, `/release`, and `/lease` to the registered URL, so the URL must end at the mount prefix.

An owner can replace `MockOwnerKbs` with their own object that implements `issueNonce()` and `release({ nonce, pkCcr, contract, evidence, budget })`.

## Orchestrator

`HttpOwnerKbsClient` posts to `{endpoint}/nonce`, `{endpoint}/release`, and `{endpoint}/lease`. A connection failure is `KBS_UNAVAILABLE` and does not release a key. `orchestrateRenew` blocks output when one owner refuses to renew.

`orchestrateRelease({ owners, pkCcr, contract })` calls every owner in parallel. `owners[]` entries are `{ ownerId, keyType, endpoint }` or `{ ownerId, keyType, client }`. One refusal drops the wrapped keys from that round.

`POST /api/can/jcs/jobs/{jobId}/orchestrate` runs that against the job's clean-room public key. The response does not include key bytes.

## Datasets, models, and the clean room

The caller builds `owners` from the contract. The SDK does not read the dataset or model rows.

* Each dataset owner is `{ ownerId, keyType: "DEK", endpoint }`. `ownerId` is the dataset's `ownerId`. Two datasets from one provider are one entry. Two providers are two entries.
* The model publisher is `{ ownerId, keyType: "MEK", endpoint }`.
* The clean-room session is not an owner. `pkCcr` is that session's public key, the key each broker wraps to.

`encryption_key_id`, `attestation_policy`, and contract `kmsConfigs` are stored references. They are not `endpoint`. `endpoint` is `mock` for this local broker, or the owner process that serves `/nonce`, `/release`, and `/lease`. The job records one DEK time and one MEK time, and only after every owner in the request has returned a wrapped key.

`CANJcsService.releaseToGuest` passes the public key generated inside the training container as `pkCcr`. The API does not open that wrap. `MockOwnerKbs.holdKey` is how a local file becomes the sealed key. With no held key, `wrappedKey` is null and the guest job fails closed. The container that opens the seal is documented in the [user guide](../../docs/security/KEY_MANAGEMENT_DESIGN.md#local-guest-in-the-training-container). It is not a hardware TEE.
