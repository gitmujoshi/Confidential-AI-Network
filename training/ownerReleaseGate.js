/**
 * Connect a training start to the owner key brokers.
 * Local profile orchestrates now and records a simulated report.
 * Production profile does not launch until a verified SEV-SNP quote is stored
 * and every owner has registered a broker URL.
 */

const fs = require('fs');
const path = require('path');
const { keyReleaseProfile } = require('../backend/services/keyReleaseClient');
const { assertProductionPqcPolicy } = require('../backend/services/pqc');
const { orchestrateRenew } = require('../backend/sdk/owner-kbs');

function gateError(message, code, statusCode = 409) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function ownerKey(userId) {
  return `user:${userId == null ? 'unknown' : userId}`;
}

function endpointOf(row) {
  const value = row && row.metadata && row.metadata.kbsEndpoint;
  const text = String(value || '').trim();
  return text || null;
}

function buildTrainingOwners(inputs, contract) {
  const datasets = (inputs && inputs.datasets) || [];
  const byOwner = new Map();
  for (const dataset of datasets) {
    const id = ownerKey(dataset.ownerId);
    if (!byOwner.has(id)) {
      byOwner.set(id, {
        ownerId: id,
        keyType: 'DEK',
        endpoint: endpointOf(dataset),
      });
    }
  }
  if (byOwner.size === 0) {
    byOwner.set(ownerKey('dataset'), { ownerId: ownerKey('dataset'), keyType: 'DEK', endpoint: null });
  }
  const model = ((inputs && inputs.models) || [])[0];
  const tdcId = contract && (contract.tdcId || (contract.tdc && contract.tdc.id));
  byOwner.set(`mek:${ownerKey(tdcId)}`, {
    ownerId: ownerKey(tdcId),
    keyType: 'MEK',
    endpoint: endpointOf(model),
  });
  return [...byOwner.values()];
}

function assertOwnerObjects(inputs, env = process.env) {
  if (String(env.CAN_REQUIRE_OWNER_STORAGE || '').trim() !== 'true') return;
  const datasets = (inputs && inputs.datasets) || [];
  for (const dataset of datasets) {
    const url = dataset.metadata && dataset.metadata.ownerObjectUrl;
    if (!String(url || '').trim()) {
      throw gateError(
        `Dataset ${dataset.datasetId || ''} has no owner object URL. Training was not started.`,
        'OWNER_STORAGE_REQUIRED'
      );
    }
  }
  const model = ((inputs && inputs.models) || [])[0];
  const output = model && model.metadata && model.metadata.outputObjectUrl;
  if (!String(output || '').trim()) {
    throw gateError(
      'The model has no output object URL. Training was not started.',
      'OWNER_STORAGE_REQUIRED'
    );
  }
}

function publicOwner(owner, leaseId) {
  return {
    ownerId: owner.ownerId,
    keyType: owner.keyType,
    endpoint: owner.endpoint || null,
    leaseId: leaseId || null,
  };
}

function summaryFrom(owners, extra) {
  const httpOwners = owners
    .filter((owner) => owner.endpoint && owner.leaseId)
    .map((owner) => ({
      ownerId: owner.ownerId,
      keyType: owner.keyType,
      endpoint: owner.endpoint,
      leaseId: owner.leaseId,
    }));
  return {
    keyStored: false,
    httpOwners,
    ...extra,
  };
}

async function orchestrateTrainingRelease({
  contract,
  inputs,
  evidence,
  jcs,
  env = process.env,
} = {}) {
  assertProductionPqcPolicy(env);
  const profile = keyReleaseProfile(env);
  const owners = buildTrainingOwners(inputs, contract);
  const ownerHosted = ((inputs && inputs.datasets) || []).some(
    (dataset) => dataset.metadata && String(dataset.metadata.ownerObjectUrl || '').trim()
  );
  const hardware =
    evidence &&
    (evidence.format === 'SEV_SNP' || evidence.format === 'INTEL_TDX') &&
    evidence.verified === true;
  if (profile === 'production' && (!hardware || owners.some((owner) => !owner.endpoint))) {
    return {
      deferred: true,
      summary: summaryFrom(owners, {
        state: 'WAITING_FOR_QUOTE',
        reportFormat: 'SIMULATED',
        ownerHosted,
        owners: owners.map((owner) => publicOwner(owner)),
      }),
    };
  }

  const { CANJcsService } = require('../backend/services/canJcsService');
  const service = jcs || new CANJcsService();
  const created = await service.createJob({
    contractId: contract.contractId,
    ccrProvider: contract.tspCloudProvider || 'local',
  });
  const outcome = await service.orchestrateOwners(created.job.jobId, {
    owners: owners.map((owner) => ({
      ownerId: owner.ownerId,
      keyType: owner.keyType,
      endpoint: owner.endpoint || undefined,
    })),
    contract: {
      status: contract.status,
      hash: contract.contractId,
      contractHash: contract.contractId,
    },
    evidence: evidence || { format: 'SIMULATED', tee_type: 'mock' },
  });
  const released = new Map(
    (outcome.releases || []).map((item) => [`${item.ownerId}:${item.keyType}`, item])
  );
  const withLease = owners.map((owner) => {
    const item = released.get(`${owner.ownerId}:${owner.keyType}`);
    return publicOwner(owner, item && item.lease && item.lease.leaseId);
  });
  return {
    deferred: false,
    summary: summaryFrom(withLease, {
      state: 'RELEASED',
      reportFormat: hardware ? evidence.format : 'SIMULATED',
      canJobId: created.job.jobId,
      ownerHosted,
      owners: withLease,
    }),
  };
}

async function renewTrainingLeases(httpOwners) {
  if (!Array.isArray(httpOwners) || httpOwners.length === 0) return { ok: true, keyStored: false };
  return orchestrateRenew({ owners: httpOwners });
}

function reportDataMatches(quote, expectedReportData) {
  if (!expectedReportData) return true;
  const got = String((quote && quote.reportData) || '').toLowerCase();
  const want = String(expectedReportData).replace(/^0x/, '').toLowerCase();
  if (!want) return true;
  return got === want || got.startsWith(want);
}

async function deliverOwnerOutput(outputObjectUrl, filePath) {
  const url = String(outputObjectUrl || '').trim();
  if (!url) return { delivered: false };
  if (!/^https:\/\//i.test(url)) {
    throw gateError('The model output URL must be https. The trained model was not uploaded.', 'OWNER_URL_UNSUPPORTED');
  }
  if (!filePath || !fs.existsSync(filePath)) {
    throw gateError('The trained model file is missing. It was not uploaded to the owner URL.', 'OWNER_OUTPUT_MISSING');
  }
  const body = fs.readFileSync(filePath);
  const response = await fetch(url, { method: 'PUT', body, signal: AbortSignal.timeout(20000) });
  if (!response.ok) {
    throw gateError(
      `The owner output URL rejected the trained model (${response.status}).`,
      'OWNER_OUTPUT_REJECTED'
    );
  }
  return { delivered: true, keyStored: false, bytes: body.length };
}

function ownerOutputUrl(inputs) {
  const model = ((inputs && inputs.models) || [])[0];
  return model && model.metadata && String(model.metadata.outputObjectUrl || '').trim();
}

function stagedDatasetDir(jobId) {
  return path.join(__dirname, '..', 'backend', 'local-training', 'runs', jobId, 'inputs', 'datasets');
}

module.exports = {
  buildTrainingOwners,
  assertOwnerObjects,
  orchestrateTrainingRelease,
  renewTrainingLeases,
  reportDataMatches,
  deliverOwnerOutput,
  ownerOutputUrl,
  stagedDatasetDir,
};
