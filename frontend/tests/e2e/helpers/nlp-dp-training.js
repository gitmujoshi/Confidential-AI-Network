const axios = require('axios');
const { getBackendURL } = require('../../../load-config');
const { ensureActiveSigningKey } = require('./party-signing-e2e');
const { localCompute, localContainerSpec, LOCAL_GPU_PARAMS } = require('./local-compute');

const BACKEND_URL = getBackendURL();
const PASSWORD = 'TestNewPassword123!';

const USERS = {
  tdc: { email: 'tdc.healthcare.2025-09-05t20-39-55@test.com' },
  tdp: { email: 'tdp.e2e@test.com' },
  ccrp: { email: 'ccrp.e2e@test.com' },
};

const NLP_DATASET_ID = 'e2e-nlp-ag-news';
const NLP_MODEL_ID = 'e2e-model-nlp-distilbert';
/** Quality demo catalog model — real DistilBERT (not tiny) for meaningful AG News labels. */
const NLP_QUALITY_MODEL_ID = 'e2e-model-nlp-distilbert-quality';

/** Lifecycle / showcase demos default to quality; set LIFECYCLE_DEMO_QUALITY=false for fast path. */
function useNlpQualityDemo() {
  const v = process.env.LIFECYCLE_DEMO_QUALITY;
  if (v === 'false' || v === '0') return false;
  return true;
}

async function login(email) {
  const res = await axios.post(`${BACKEND_URL}/api/auth/login`, { email, password: PASSWORD });
  if (res.status !== 200 || !res.data?.accessToken || !res.data?.user) {
    throw new Error(`Login failed for ${email}`);
  }
  return { token: res.data.accessToken, user: res.data.user };
}

async function seedAuth(page, { token, user }) {
  await page.addInitScript(({ t, u }) => {
    localStorage.setItem('authToken', t);
    localStorage.setItem('user', JSON.stringify(u));
    localStorage.setItem('currentUser', JSON.stringify(u));
  }, { t: token, u: user });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchTrainingEnv() {
  const res = await axios.get(`${BACKEND_URL}/api/debug/env`);
  return res.data?.training || {};
}

async function getNlpDpSkipReason() {
  const wait =
    process.env.E2E_WAIT_FOR_LOCAL_TRAINING === 'true' ||
    process.env.E2E_WAIT_FOR_LOCAL_TRAINING === '1';
  if (!wait) {
    return 'Set E2E_WAIT_FOR_LOCAL_TRAINING=true to run NLP DP training E2E';
  }
  try {
    const training = await fetchTrainingEnv();
    const mode = training.trainingExecutionMode;
    const okMode = mode === 'local-docker' || mode === 'local-native';
    if (!okMode) {
      return `TRAINING_EXECUTION_MODE must be local-docker or local-native (current: ${mode})`;
    }
    if (training.trainingSimulationMode === 'true' || training.trainingSimulationMode === true) {
      return 'TRAINING_SIMULATION_MODE must be false for Opacus DP-SGD E2E';
    }
  } catch (e) {
    return `Could not read /api/debug/env: ${e.message}`;
  }
  return null;
}

async function assertLocalDockerMode(test) {
  const reason = await getNlpDpSkipReason();
  if (reason) {
    test.skip(true, reason);
    return false;
  }
  return true;
}

async function resolveNumericModelId(token, modelId = NLP_MODEL_ID) {
  try {
    const res = await axios.get(`${BACKEND_URL}/api/ai-models/${encodeURIComponent(modelId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const id = res.data?.id ?? res.data?.model?.id;
    if (id) return id;
  } catch (_) {
    // fall through to list
  }
  const list = await axios.get(`${BACKEND_URL}/api/ai-models`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const models = list.data?.models || list.data?.data || list.data || [];
  const row = Array.isArray(models)
    ? models.find((m) => m.modelId === modelId || m.model_id === modelId)
    : null;
  return row?.id ?? null;
}

function buildNlpDpContractPayload({ aiModelIds, ccrpUserId }) {
  return {
    datasetSelections: [{ datasetId: NLP_DATASET_ID, individualPrice: 100 }],
    aiModelIds,
    duration: 30,
    termsAndConditions: `E2E NLP DP training ${Date.now()}`,
    contractType: 'AI_TRAINING',
    privacyRequirements: { maxPrivacyLoss: 0.5, minAccuracy: 0.7, differentialPrivacy: true },
    trainingParams: {
      ...LOCAL_GPU_PARAMS,
      taskType: 'text',
      privacyTechnique: 'differential-privacy',
      differentialPrivacy: {
        enabled: true,
        epsilon: 0.5,
        delta: 1e-5,
        budgetCap: 1,
        maxGradNorm: 1.0,
        mechanism: 'dp-sgd',
      },
      framework: 'PyTorch',
      architecture: 'sshleifer/tiny-distilbert-base-cased',
      demoProfile: 'fast',
      maxEpochs: 1,
      fastDevRun: true,
      batchSize: 16,
      learningRate: 0.0002,
      validationMetrics: ['accuracy', 'loss'],
    },
    environmentSpecs: {
      compute: localCompute(),
      security: {
        confidentialComputing: false,
        attestationRequired: false,
        encryptionAtRest: true,
        encryptionInTransit: true,
        networkIsolation: true,
      },
      kms: {
        provider: 'hashicorp-vault',
        keyId: 'e2e-nlp-dp-key',
        algorithm: 'AES-256-GCM',
        rotationPeriod: 90,
      },
      runtime: {
        containerSpec: localContainerSpec(),
      },
    },
    kmsConfigs: {
      provider: 'hashicorp-vault',
      keyId: 'e2e-nlp-dp-key',
      vaultUrl: 'http://localhost:8200',
      metadata: { seededBy: 'playwright-nlp-dp' },
    },
    containerImage: 'contractmanagement/local-trainer:latest',
    serviceAccount: 'local/e2e-nlp-dp',
    logDestination: 'local:file',
    ccrpId: ccrpUserId,
    ccrpCloudProvider: 'Local',
  };
}

/**
 * Quality demo profile: real DistilBERT + larger AG News slice for stakeholder-facing labels.
 * DP-SGD stays on the fast E2E path (`buildNlpDpContractPayload`); quality prioritizes
 * prediction fidelity (Wall Street → Business) while still exercising the same train→infer pipeline.
 */
function buildNlpQualityContractPayload({ aiModelIds, ccrpUserId }) {
  return {
    datasetSelections: [{ datasetId: NLP_DATASET_ID, individualPrice: 100 }],
    aiModelIds,
    duration: 30,
    termsAndConditions: `Quality NLP demo ${Date.now()}`,
    contractType: 'AI_TRAINING',
    privacyRequirements: { maxPrivacyLoss: 1.0, minAccuracy: 0.7, differentialPrivacy: false },
    trainingParams: {
      ...LOCAL_GPU_PARAMS,
      taskType: 'text',
      privacyTechnique: 'none',
      differentialPrivacy: {
        enabled: false,
      },
      framework: 'PyTorch',
      architecture: 'distilbert-base-uncased',
      demoProfile: 'quality',
      maxEpochs: 2,
      fastDevRun: false,
      trainSubsetSize: 2000,
      testSubsetSize: 500,
      batchSize: 16,
      learningRate: 0.00005,
      validationMetrics: ['accuracy', 'loss'],
    },
    environmentSpecs: {
      compute: localCompute({ cpuCores: 4, memoryGB: 8 }),
      security: {
        confidentialComputing: false,
        attestationRequired: false,
        encryptionAtRest: true,
        encryptionInTransit: true,
        networkIsolation: true,
      },
      kms: {
        provider: 'hashicorp-vault',
        keyId: 'e2e-nlp-quality-key',
        algorithm: 'AES-256-GCM',
        rotationPeriod: 90,
      },
      runtime: {
        containerSpec: localContainerSpec({ cpuCores: 4, memoryGB: 8 }),
      },
    },
    kmsConfigs: {
      provider: 'hashicorp-vault',
      keyId: 'e2e-nlp-quality-key',
      vaultUrl: 'http://localhost:8200',
      metadata: { seededBy: 'playwright-nlp-quality' },
    },
    containerImage: 'contractmanagement/local-trainer:latest',
    serviceAccount: 'local/e2e-nlp-quality',
    logDestination: 'local:file',
    ccrpId: ccrpUserId,
    ccrpCloudProvider: 'Local',
  };
}

async function signContractAsParties({ contractId, tdpToken, ccrpToken, tdcToken }) {
  const signingDataUrl = `${BACKEND_URL}/api/contracts/${encodeURIComponent(contractId)}/signing-data`;
  const signUrl = `${BACKEND_URL}/api/contracts/${encodeURIComponent(contractId)}/sign`;

  await ensureActiveSigningKey(tdpToken);
  await ensureActiveSigningKey(ccrpToken);
  if (tdcToken) await ensureActiveSigningKey(tdcToken);

  const { data: signingData } = await axios.get(signingDataUrl, {
    headers: { Authorization: `Bearer ${tdcToken}` },
  });

  // TDP must sign first (PENDING_TDP_APPROVAL → PENDING_TSP_APPROVAL), then TSP.
  // Seeded CCRP E2E user is partyType TSP; both CCRP and TSP party labels are accepted.
  const tdpSign = await axios.post(
    signUrl,
    { signature: 'e2e-nlp-dp-placeholder', partyType: 'TDP', signingData },
    { headers: { Authorization: `Bearer ${tdpToken}` } }
  );
  if (!tdpSign.data?.success) {
    throw new Error(`TDP sign failed: ${JSON.stringify(tdpSign.data)}`);
  }

  const tspSign = await axios.post(
    signUrl,
    { signature: 'e2e-nlp-dp-placeholder', partyType: 'TSP', signingData },
    { headers: { Authorization: `Bearer ${ccrpToken}` } }
  );
  if (!tspSign.data?.success) {
    throw new Error(`TSP sign failed: ${JSON.stringify(tspSign.data)}`);
  }
}

async function waitForJobToFinish({ contractId, jobId, token, timeoutMs = 300000 }) {
  const started = Date.now();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timed out waiting for job ${jobId}`);
    }
    const jobsRes = await axios.get(
      `${BACKEND_URL}/api/tdc/training/contracts/${encodeURIComponent(contractId)}/jobs`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const jobs = jobsRes.data?.jobs || [];
    const j = jobs.find((x) => x?.jobId === jobId);
    if (!j) {
      await sleep(2000);
      continue;
    }
    if (['COMPLETED', 'FAILED', 'CANCELLED', 'STALLED'].includes(j.status)) {
      return j;
    }
    await sleep(2500);
  }
}

async function createSignedNlpDpContractAndTrain() {
  const [{ token: tdcToken, user: tdcUser }, { token: tdpToken }, { token: ccrpToken, user: ccrpUser }] =
    await Promise.all([login(USERS.tdc.email), login(USERS.tdp.email), login(USERS.ccrp.email)]);

  const modelNumericId = await resolveNumericModelId(tdcToken, NLP_MODEL_ID);
  if (!modelNumericId) {
    throw new Error(
      `NLP model ${NLP_MODEL_ID} not found — run Playwright global-setup (seeds E2E NLP fixtures)`
    );
  }

  const create = await axios.post(
    `${BACKEND_URL}/api/contracts/ricardian`,
    buildNlpDpContractPayload({ aiModelIds: [modelNumericId], ccrpUserId: ccrpUser.id }),
    { headers: { Authorization: `Bearer ${tdcToken}` } }
  );
  const contractId = create.data?.contract?.contractId;
  if (!contractId) throw new Error('Contract creation did not return contractId');

  await signContractAsParties({ contractId, tdpToken, ccrpToken, tdcToken });

  const contractRes = await axios.get(`${BACKEND_URL}/api/contracts/${encodeURIComponent(contractId)}`, {
    headers: { Authorization: `Bearer ${tdcToken}` },
  });
  const status = contractRes.data?.status || contractRes.data?.contract?.status;
  if (status !== 'SIGNED') {
    throw new Error(`Contract not SIGNED after CCRP sign (status: ${status ?? 'unknown'})`);
  }

  const start = await axios.post(
    `${BACKEND_URL}/api/tdc/training/contracts/${encodeURIComponent(contractId)}/start`,
    {},
    { headers: { Authorization: `Bearer ${tdcToken}` } }
  );
  const jobId = start.data?.job?.jobId;
  if (!jobId) throw new Error('Training start did not return jobId');

  const done = await waitForJobToFinish({ contractId, jobId, token: tdcToken });
  return { tdcToken, tdcUser, contractId, jobId, job: done };
}

/** Quality DistilBERT + DP train for stakeholder demos (longer than fast E2E). */
async function createSignedNlpQualityContractAndTrain({ timeoutMs = 45 * 60 * 1000 } = {}) {
  const [{ token: tdcToken, user: tdcUser }, { token: tdpToken }, { token: ccrpToken, user: ccrpUser }] =
    await Promise.all([login(USERS.tdc.email), login(USERS.tdp.email), login(USERS.ccrp.email)]);

  const modelNumericId = await resolveNumericModelId(tdcToken, NLP_QUALITY_MODEL_ID);
  if (!modelNumericId) {
    throw new Error(
      `NLP quality model ${NLP_QUALITY_MODEL_ID} not found — run Playwright global-setup (seeds E2E NLP fixtures)`
    );
  }

  const create = await axios.post(
    `${BACKEND_URL}/api/contracts/ricardian`,
    buildNlpQualityContractPayload({ aiModelIds: [modelNumericId], ccrpUserId: ccrpUser.id }),
    { headers: { Authorization: `Bearer ${tdcToken}` } }
  );
  const contractId = create.data?.contract?.contractId;
  if (!contractId) throw new Error('Quality contract creation did not return contractId');

  await signContractAsParties({ contractId, tdpToken, ccrpToken, tdcToken });

  const contractRes = await axios.get(`${BACKEND_URL}/api/contracts/${encodeURIComponent(contractId)}`, {
    headers: { Authorization: `Bearer ${tdcToken}` },
  });
  const status = contractRes.data?.status || contractRes.data?.contract?.status;
  if (status !== 'SIGNED') {
    throw new Error(`Quality contract not SIGNED after CCRP sign (status: ${status ?? 'unknown'})`);
  }

  const start = await axios.post(
    `${BACKEND_URL}/api/tdc/training/contracts/${encodeURIComponent(contractId)}/start`,
    {},
    { headers: { Authorization: `Bearer ${tdcToken}` } }
  );
  const jobId = start.data?.job?.jobId;
  if (!jobId) throw new Error('Quality training start did not return jobId');

  const done = await waitForJobToFinish({ contractId, jobId, token: tdcToken, timeoutMs });
  return { tdcToken, tdcUser, contractId, jobId, job: done };
}

function assertPrivacyMetrics(metrics) {
  if (!metrics || typeof metrics !== 'object') {
    throw new Error('Expected privacyMetrics on completed job results');
  }
  if (metrics.technique !== 'differential-privacy') {
    throw new Error(`Expected technique differential-privacy, got ${metrics.technique}`);
  }
  if (metrics.mechanism !== 'dp-sgd') {
    throw new Error(`Expected mechanism dp-sgd, got ${metrics.mechanism}`);
  }
  const eps = Number(metrics.epsilon);
  if (!Number.isFinite(eps) || eps <= 0) {
    throw new Error(`Expected positive spent epsilon, got ${metrics.epsilon}`);
  }
  const delta = Number(metrics.delta);
  if (!Number.isFinite(delta) || delta <= 0) {
    throw new Error(`Expected positive delta, got ${metrics.delta}`);
  }
  if (metrics.epsilonSource !== 'opacus-rdp-accountant') {
    throw new Error(`Expected epsilon from the Opacus accountant, got ${metrics.epsilonSource}`);
  }
  if (metrics.withinCap !== true || metrics.withinTarget !== true) {
    throw new Error(
      `Expected spent epsilon within target and cap, got ${JSON.stringify({
        withinTarget: metrics.withinTarget,
        withinCap: metrics.withinCap,
      })}`
    );
  }
  if (metrics.scope !== 'classifier-head-only') {
    throw new Error(`Expected scope classifier-head-only, got ${metrics.scope}`);
  }
}

/** Accuracy with sample size and Wilson interval, and a manifest bound to the artifact. */
function assertEvaluation(results) {
  const ev = results?.evaluation;
  if (!ev || typeof ev !== 'object') throw new Error('Expected results.evaluation on a completed job');
  if (!(Number.isInteger(ev.n) && ev.n > 0)) throw new Error(`Expected evaluation.n > 0, got ${ev.n}`);
  const { lower, upper, method } = ev.ci95 || {};
  if (method !== 'wilson') throw new Error(`Expected a Wilson interval, got ${method}`);
  if (!(lower <= ev.value && ev.value <= upper)) {
    throw new Error(`Expected value inside the 95% interval, got ${lower} <= ${ev.value} <= ${upper}`);
  }
  const m = results.runManifest;
  if (!m || !/^[0-9a-f]{64}$/.test(m.sha256 || '') || !/^[0-9a-f]{64}$/.test(m.modelSha256 || '')) {
    throw new Error('Expected results.runManifest with sha256 and modelSha256');
  }
  if (results.simulated) throw new Error('A real local run must not be marked simulated');
}

module.exports = {
  BACKEND_URL,
  PASSWORD,
  USERS,
  NLP_DATASET_ID,
  NLP_MODEL_ID,
  NLP_QUALITY_MODEL_ID,
  useNlpQualityDemo,
  login,
  seedAuth,
  fetchTrainingEnv,
  getNlpDpSkipReason,
  assertLocalDockerMode,
  buildNlpDpContractPayload,
  buildNlpQualityContractPayload,
  signContractAsParties,
  createSignedNlpDpContractAndTrain,
  createSignedNlpQualityContractAndTrain,
  waitForJobToFinish,
  assertPrivacyMetrics,
  assertEvaluation,
  resolveNumericModelId,
};
