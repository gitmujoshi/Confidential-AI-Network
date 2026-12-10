/**
 * TDC Training Execution — contract-scoped training jobs for Training Data Consumers.
 *
 * - Validates the contract (signed, TDC ownership, env + training params, datasets/models).
 * - Persists a TrainingJob with an explicit containerSpec snapshot (image, CPU/RAM, GPU, command, refs).
 * - Default: TRAINING_SIMULATION_MODE=false uses TrainingService.triggerTrainingRun (requires cloud + DB shape expected by that service).
 * - Set TRAINING_SIMULATION_MODE=true to run an async simulated pipeline (no cloud calls).
 */

const { Op } = require('sequelize');
const db = require('../backend/models');
const DEPAIdService = require('../backend/services/depaIdService');
const depaIdService = new DEPAIdService();
const {
  slugModelId,
  mapFramework,
  mapModelType,
  mapPrivacyTechnique,
  isSimulationMode,
  buildContainerSpec,
  buildTrainingModelProvenance,
} = require('./tdcTrainingHelpers');
const {
  loadContractForTraining,
  hydrateContractDatasetsForTraining,
  expandContractTrainingInputs,
  shapeInputsForLocalTrainerContainer,
} = require('./contractTrainingInputsService');
const { stageDatasetsForLocalJob } = require('../backend/services/datasetArtifactStaging');
const { authorizeCanSideEffect, isTrainingGateEnabled } = require('../shared/services/gmaseSideEffectGate');
const { abortTrainingJob, isActiveTrainingStatus } = require('./trainingAbortService');
const { resolveTrainingExecution } = require('./trainingExecutionRouter');
const { resolveTspCloudAccount } = require('../shared/services/tspCloudAccount');
const { provisionAzureCcr } = require('./azureCcrRunner');
const { provisionGcpCcr } = require('./gcpCcrRunner');
const { provisionLinuxCcr } = require('./linuxCcrRunner');
const {
  assertOwnerObjects,
  orchestrateTrainingRelease,
} = require('./ownerReleaseGate');

function assertTdcOwnsContract(contract, userId) {
  if (!contract) {
    const err = new Error('Contract not found');
    err.statusCode = 404;
    throw err;
  }
  if (contract.tdcId !== userId) {
    const err = new Error('Only the TDC (contract owner) can access training for this contract');
    err.statusCode = 403;
    throw err;
  }
}

function validateTdcCanTrain(contract, userId) {
  assertTdcOwnsContract(contract, userId);
  if (contract.status !== 'SIGNED') {
    const err = new Error(
      `Contract must be SIGNED before training (current: ${contract.status})`
    );
    err.statusCode = 400;
    throw err;
  }
  if (!contract.environmentSpecs || typeof contract.environmentSpecs !== 'object') {
    const err = new Error('Contract is missing environment specifications');
    err.statusCode = 400;
    throw err;
  }
  if (!contract.trainingParams || typeof contract.trainingParams !== 'object') {
    const err = new Error('Contract is missing training parameters');
    err.statusCode = 400;
    throw err;
  }

  // Differential Privacy enforcement (contract-level orchestration)
  // If DP is enabled in trainingParams, require epsilon/delta so the runtime can enforce it.
  // (The training container consumes these values via env vars, even if it is a placeholder trainer.)
  const dp = contract.trainingParams?.differentialPrivacy;
  const { normalizeDifferentialPrivacy } = require('../backend/services/differentialPrivacyConfig');
  normalizeDifferentialPrivacy(dp);
  if (!contract.tspCloudProvider) {
    const err = new Error('Contract is missing cloud provider (tspCloudProvider)');
    err.statusCode = 400;
    throw err;
  }
  const datasets = contract.contractDatasets;
  if (!Array.isArray(datasets) || datasets.length === 0) {
    const err = new Error('Contract must include at least one dataset in contractDatasets');
    err.statusCode = 400;
    throw err;
  }
  const models = contract.aiModelIds;
  if (!Array.isArray(models) || models.length === 0) {
    const err = new Error('Contract must include at least one AI model id in aiModelIds');
    err.statusCode = 400;
    throw err;
  }
}

async function assertNoConcurrentJob(contractId) {
  const active = await db.TrainingJob.findOne({
    where: {
      contractId,
      status: { [Op.in]: ['PENDING', 'PROVISIONING', 'RUNNING'] },
    },
  });
  if (active) {
    const err = new Error(
      `A training job is already active for this contract (${active.jobId})`
    );
    err.statusCode = 409;
    throw err;
  }
}

function scheduleSimulation(jobId, contract) {
  const containerSpec = buildContainerSpec(contract);
  const run = async () => {
    const job = await db.TrainingJob.findOne({ where: { jobId } });
    if (!job) return;

    const meta = (job.metadata && typeof job.metadata === 'object') ? { ...job.metadata } : {};
    meta.phases = meta.phases || [];
    meta.containerSpec = containerSpec;

    const pushPhase = (name) => {
      meta.phases.push({ name, at: new Date().toISOString() });
    };

    const stillActive = async () => {
      const latest = await db.TrainingJob.findOne({ where: { jobId } });
      return latest && isActiveTrainingStatus(latest.status);
    };

    try {
      if (!(await stillActive())) return;
      pushPhase('PROVISIONING');
      await job.update({
        status: 'PROVISIONING',
        metadata: { ...meta, progress: 15 },
      });

      await new Promise((r) => setTimeout(r, 1200));
      if (!(await stillActive())) return;

      pushPhase('RUNNING');
      await job.update({
        status: 'RUNNING',
        startedAt: new Date(),
        metadata: { ...meta, progress: 45 },
      });

      await new Promise((r) => setTimeout(r, 1800));
      if (!(await stillActive())) return;

      const epochs = contract.trainingParams?.maxEpochs || 10;
      const trainingResults = {
        // Simulation mode: no model is trained. accuracy and loss are random placeholders and the
        // privacy epsilon is the configured target, not an accountant reading. Consumers must
        // check this flag before treating any number below as a measurement.
        simulated: true,
        accuracy: 0.92 + Math.random() * 0.06,
        loss: 0.02 + Math.random() * 0.05,
        epochsCompleted: epochs,
        privacyMetrics: (() => {
          const saved = contract.trainingParams?.differentialPrivacy;
          const savedEpsilon = saved && typeof saved === 'object' ? Number(saved.epsilon) : NaN;
          return {
            epsilonSource: 'configured-target',
            epsilon: Number.isFinite(savedEpsilon)
              ? savedEpsilon
              : saved
                ? 1.2 + Math.random() * 0.3
                : null,
            delta: saved && typeof saved === 'object' ? Number(saved.delta) : null,
            budgetCap: saved && typeof saved === 'object' && saved.budgetCap != null
              ? Number(saved.budgetCap)
              : null,
          };
        })(),
        artifactUri: `simulated://training-artifacts/${jobId}/model.bin`,
        hyperparameters: {
          maxEpochs: contract.trainingParams?.maxEpochs,
          batchSize: contract.trainingParams?.batchSize,
          learningRate: contract.trainingParams?.learningRate,
        },
      };
      const provSim = buildTrainingModelProvenance(
        meta.inputs || null,
        trainingResults
      );
      trainingResults.modelProvenance =
        provSim && typeof provSim === 'object'
          ? { ...provSim, trainingJobDepaId: meta.depaId || null }
          : meta.depaId
            ? { trainingJobDepaId: meta.depaId }
            : provSim;

      pushPhase('COMPLETED');
      meta.results = trainingResults;
      meta.progress = 100;
      meta.inference = {
        note:
          'Simulated run: register this artifact with your inference service or upload as a new model version when inference API is enabled.',
      };

      await job.update({
        status: 'COMPLETED',
        completedAt: new Date(),
        metadata: meta,
      });
    } catch (e) {
      console.error('Simulation training failed:', e);
      await db.TrainingJob.update(
        {
          status: 'FAILED',
          failedAt: new Date(),
          errorMessage: e.message,
          metadata: { ...meta, progress: meta.progress || 0, error: e.message },
        },
        { where: { jobId } }
      );
    }
  };

  setImmediate(() => {
    run().catch((err) => console.error('scheduleSimulation error:', err));
  });
}

class TdcTrainingExecutionService {
  async startCloudTraining({ contract, userId, decision, governance, withGovernance }) {
    // Reject a provider with no confidential runner before anything is written. A job row or a
    // key-release job created first would be left behind for a run that cannot start.
    if (!['Azure', 'GCP', 'OCI', 'OnPrem'].includes(decision.provider)) {
      const err = new Error(`${decision.provider} CCR is not available. Training was not started.`);
      err.statusCode = 501;
      throw err;
    }
    const account = await resolveTspCloudAccount(db, contract, decision.provider);
    if (!account) {
      const err = new Error(
        `${decision.provider} TSP has no cloud account. Set environmentSpecs.cloudAccounts.${decision.provider} or the TSP user's cloudAccount. Training was not started.`
      );
      err.statusCode = 400;
      throw err;
    }

    const jobId = `job-${contract.contractId}-${Date.now()}`;
    const containerSpec = buildContainerSpec(contract);
    const inputs = shapeInputsForLocalTrainerContainer(await expandContractTrainingInputs(contract));
    assertOwnerObjects(inputs);
    const release = await orchestrateTrainingRelease({ contract, inputs });
    const jobDepaId = depaIdService.generateTrainingJobDEPAId();
    await db.TrainingJob.create({
      jobId,
      contractId: contract.contractId,
      status: 'PENDING',
      trainingConfig: contract.trainingParams,
      environmentConfig: {
        environmentSpecs: contract.environmentSpecs,
        kmsConfigs: contract.kmsConfigs,
        cloudProvider: decision.provider,
        containerSpec,
      },
      datasets: contract.contractDatasets,
      aiModels: contract.aiModelIds,
      metadata: {
        depaId: jobDepaId,
        simulation: false,
        progress: 0,
        containerSpec,
        phases: [{ name: 'PENDING', at: new Date().toISOString() }],
        executionMode: decision.executionMode,
        inputs,
        governance,
        ownerRelease: release.summary,
      },
      createdBy: userId,
    });

    if (release.deferred) {
      return withGovernance(jobId);
    }

    if (decision.provider === 'Azure' || decision.provider === 'GCP' || decision.provider === 'OnPrem') {
      const result = decision.provider === 'Azure'
        ? await provisionAzureCcr({ jobId, contract, account, containerSpec })
        : decision.provider === 'GCP'
          ? await provisionGcpCcr({ jobId, contract, account, containerSpec })
          : await provisionLinuxCcr({ jobId, contract, account, containerSpec });
      const metaKey = decision.provider === 'Azure'
        ? 'azure'
        : decision.provider === 'GCP'
          ? 'gcp'
          : 'linux';
      const job = await db.TrainingJob.findOne({ where: { jobId } });
      await job.update({
        status: result.submitted ? 'PROVISIONING' : 'FAILED',
        failedAt: result.submitted ? null : new Date(),
        errorMessage: result.error,
        metadata: {
          ...(job.metadata || {}),
          executionMode: decision.executionMode,
          [metaKey]: {
            submitted: result.submitted,
            mode: result.mode || null,
            spec: result.spec,
            cluster: result.cluster,
            attestation: result.attestation,
            account: {
              subscriptionId: account.subscriptionId || null,
              resourceGroup: account.resourceGroup || null,
              projectId: account.projectId || null,
              location: account.location || null,
              clusterName: account.clusterName || null,
              namespace: account.namespace || null,
              storageAccount: account.storageAccount || null,
              keyVaultUri: account.keyVaultUri || null,
              bucket: account.bucket || null,
              kubeconfigPath: account.kubeconfigPath || null,
              executionMode: account.executionMode || null,
              runtimeClassName: account.runtimeClassName || null,
              teeType: account.teeType || null,
              kdsBaseUrl: account.kdsBaseUrl || null,
              libvirtUri: account.libvirtUri || null,
            },
          },
          phases: [
            ...((job.metadata && job.metadata.phases) || []),
            {
              name: result.submitted ? 'PROVISIONING' : 'FAILED',
              at: new Date().toISOString(),
              error: result.error,
            },
          ],
        },
      });
      if (!result.submitted) {
        const err = new Error(result.error);
        err.statusCode = 502;
        err.jobId = jobId;
        throw err;
      }
      return withGovernance(jobId);
    }

    if (decision.provider === 'OCI') {
      const { runOkeJobTraining } = require('./okeJobTrainingRunner');
      setImmediate(() => {
        runOkeJobTraining({
          jobId,
          contractId: contract.contractId,
          containerSpec,
          trainingParams: contract.trainingParams,
          inputs,
        }).catch((err) => {
          console.error(`[oci-ccr] ${jobId}:`, err.message);
        });
      });
      return withGovernance(jobId);
    }

    const err = new Error(`${decision.provider} CCR is not available. Training was not started.`);
    err.statusCode = 501;
    throw err;
  }

  async startTrainingForContract(contractId, userId) {
    const contract = await loadContractForTraining(contractId);
    validateTdcCanTrain(contract, userId);
    await hydrateContractDatasetsForTraining(contract);
    await assertNoConcurrentJob(contractId);

    const decision = resolveTrainingExecution(contract);
    if (!decision.ok) {
      const err = new Error(decision.error);
      err.statusCode = decision.statusCode || 400;
      throw err;
    }

    const governance = await authorizeCanSideEffect({
      toolName: 'start_training',
      userId,
      contract,
      enabled: isTrainingGateEnabled(),
      slice: 'can-training-gate',
      parameters: {
        contract_id: contract.contractId,
        execution_mode: decision.executionMode,
      },
      metadata: {
        contract_status: contract.status,
        dataset_classification:
          contract.contractDatasets?.[0]?.classification ||
          contract.metadata?.datasetClassification ||
          null,
        training_region: contract.environmentSpecs?.region || contract.tspCloudProvider || null,
      },
    });

    const withGovernance = async (jobId) => {
      const job = await this.getJobPublic(jobId);
      return { ...job, governance };
    };

    if (decision.provider !== 'Local') {
      return this.startCloudTraining({ contract, userId, decision, governance, withGovernance });
    }

    if (isSimulationMode()) {
      const jobId = `job-${contract.contractId}-${Date.now()}`;
      const containerSpec = buildContainerSpec(contract);
      const inputs = shapeInputsForLocalTrainerContainer(await expandContractTrainingInputs(contract));

      const jobDepaId = depaIdService.generateTrainingJobDEPAId();
      await db.TrainingJob.create({
        jobId,
        contractId: contract.contractId,
        status: 'PENDING',
        trainingConfig: contract.trainingParams,
        environmentConfig: {
          environmentSpecs: contract.environmentSpecs,
          cloudProvider: contract.tspCloudProvider,
          containerSpec,
        },
        datasets: contract.contractDatasets,
        aiModels: contract.aiModelIds,
        metadata: {
          depaId: jobDepaId,
          simulation: true,
          progress: 0,
          containerSpec,
          phases: [{ name: 'PENDING', at: new Date().toISOString() }],
          inputs,
          governance,
        },
        createdBy: userId,
      });

      scheduleSimulation(jobId, contract);
      return withGovernance(jobId);
    }

    const executionMode = decision.executionMode;

    // Native PyTorch on Apple Silicon (host venv — same train.py as Docker, MPS + Opacus DP on CPU).
    if (executionMode === 'local-native') {
      const { isAppleSiliconMac, runLocalNativeTraining } = require('./localNativeTrainingRunner');
      if (!isAppleSiliconMac()) {
        throw new Error(
          'TRAINING_EXECUTION_MODE=local-native requires Apple Silicon macOS (arm64). Use local-docker on Linux/CI.'
        );
      }
      const jobId = `job-${contract.contractId}-${Date.now()}`;
      const containerSpec = buildContainerSpec(contract);
      let inputs = shapeInputsForLocalTrainerContainer(await expandContractTrainingInputs(contract));
      assertOwnerObjects(inputs);
      inputs = await stageDatasetsForLocalJob(jobId, inputs);
      const release = await orchestrateTrainingRelease({ contract, inputs });

      const jobDepaId = depaIdService.generateTrainingJobDEPAId();
      await db.TrainingJob.create({
        jobId,
        contractId: contract.contractId,
        status: 'PENDING',
        trainingConfig: contract.trainingParams,
        environmentConfig: {
          environmentSpecs: contract.environmentSpecs,
          cloudProvider: contract.tspCloudProvider,
          containerSpec,
        },
        datasets: contract.contractDatasets,
        aiModels: contract.aiModelIds,
        metadata: {
          depaId: jobDepaId,
          simulation: false,
          progress: 0,
          containerSpec,
          phases: [{ name: 'PENDING', at: new Date().toISOString() }],
          executionMode: 'local-native',
          inputs,
          ownerRelease: release.summary,
        },
        createdBy: userId,
      });

      if (release.deferred) {
        return withGovernance(jobId);
      }

      setImmediate(() => {
        runLocalNativeTraining({
          jobId,
          contractId: contract.contractId,
          containerSpec,
          trainingParams: contract.trainingParams,
        });
      });

      return withGovernance(jobId);
    }

    // Native MLX on Apple Silicon (host venv — uses GPU; no Docker).
    if (executionMode === 'local-mlx') {
      const { isAppleSiliconMac, runLocalMlxTraining } = require('./localMlxTrainingRunner');
      if (!isAppleSiliconMac()) {
        throw new Error(
          'TRAINING_EXECUTION_MODE=local-mlx requires Apple Silicon macOS (arm64). Use local-docker on Linux/CI.'
        );
      }
      const dpEnabled =
        contract.trainingParams?.differentialPrivacy?.enabled === true ||
        String(contract.trainingParams?.privacyTechnique || '')
          .toLowerCase()
          .includes('differential');
      if (dpEnabled) {
        throw new Error(
          'Differential privacy (Opacus) requires TRAINING_EXECUTION_MODE=local-docker. MLX path does not support DP-SGD yet.'
        );
      }

      const jobId = `job-${contract.contractId}-${Date.now()}`;
      const containerSpec = buildContainerSpec(contract);
      let inputs = shapeInputsForLocalTrainerContainer(await expandContractTrainingInputs(contract));
      assertOwnerObjects(inputs);
      inputs = await stageDatasetsForLocalJob(jobId, inputs);
      const release = await orchestrateTrainingRelease({ contract, inputs });

      const jobDepaId = depaIdService.generateTrainingJobDEPAId();
      await db.TrainingJob.create({
        jobId,
        contractId: contract.contractId,
        status: 'PENDING',
        trainingConfig: contract.trainingParams,
        environmentConfig: {
          environmentSpecs: contract.environmentSpecs,
          cloudProvider: contract.tspCloudProvider,
          containerSpec,
        },
        datasets: contract.contractDatasets,
        aiModels: contract.aiModelIds,
        metadata: {
          depaId: jobDepaId,
          simulation: false,
          progress: 0,
          containerSpec,
          phases: [{ name: 'PENDING', at: new Date().toISOString() }],
          executionMode: 'local-mlx',
          inputs,
          ownerRelease: release.summary,
        },
        createdBy: userId,
      });

      if (release.deferred) {
        return withGovernance(jobId);
      }

      setImmediate(() => {
        runLocalMlxTraining({
          jobId,
          contractId: contract.contractId,
          containerSpec,
          trainingParams: contract.trainingParams,
        });
      });

      return withGovernance(jobId);
    }

    // Local Docker execution mode (runs training in a separate container on the backend host).
    if (executionMode === 'local-docker') {
      const jobId = `job-${contract.contractId}-${Date.now()}`;
      const containerSpec = buildContainerSpec(contract);
      let inputs = shapeInputsForLocalTrainerContainer(await expandContractTrainingInputs(contract));
      assertOwnerObjects(inputs);
      inputs = await stageDatasetsForLocalJob(jobId, inputs);
      const release = await orchestrateTrainingRelease({ contract, inputs });

      const jobDepaId = depaIdService.generateTrainingJobDEPAId();
      await db.TrainingJob.create({
        jobId,
        contractId: contract.contractId,
        status: 'PENDING',
        trainingConfig: contract.trainingParams,
        environmentConfig: {
          environmentSpecs: contract.environmentSpecs,
          cloudProvider: contract.tspCloudProvider,
          containerSpec,
        },
        datasets: contract.contractDatasets,
        aiModels: contract.aiModelIds,
        metadata: {
          depaId: jobDepaId,
          simulation: false,
          progress: 0,
          containerSpec,
          phases: [{ name: 'PENDING', at: new Date().toISOString() }],
          executionMode: 'local-docker',
          inputs,
          ownerRelease: release.summary,
        },
        createdBy: userId,
      });

      if (release.deferred) {
        return withGovernance(jobId);
      }

      const { runLocalDockerTraining } = require('./localDockerTrainingRunner');
      setImmediate(() => {
        runLocalDockerTraining({
          jobId,
          contractId: contract.contractId,
          containerSpec,
          trainingParams: contract.trainingParams,
        });
      });

      // Intentionally no local `training_started` SCITT row: TrainingJob + API are the source of truth
      // and a separate claim duplicated training_completed payloads.

      return withGovernance(jobId);
    }

    const TrainingService = require('../backend/services/trainingService');
    const trainingService = new TrainingService();
    const run = await trainingService.triggerTrainingRun(contractId);
    return await this.serializeJob(run);
  }

  async listJobsForContract(contractId, userId) {
    const contract = await loadContractForTraining(contractId);
    assertTdcOwnsContract(contract, userId);

    const jobs = await db.TrainingJob.findAll({
      where: { contractId },
      order: [['createdAt', 'DESC']],
    });
    const { reconcileLocalDockerJobIfNeeded } = require('./localDockerTrainingRunner');
    const out = [];
    for (const j of jobs) {
      try {
        const changed = await reconcileLocalDockerJobIfNeeded(j);
        if (changed) {
          await j.reload();
        }
      } catch (_) {
        // best-effort reconcile
      }
      out.push(await this.serializeJob(j));
    }
    return out;
  }

  async getJobForUser(jobId, userId) {
    const job = await db.TrainingJob.findOne({ where: { jobId } });
    if (!job) {
      const err = new Error('Training job not found');
      err.statusCode = 404;
      throw err;
    }
    const contract = await loadContractForTraining(job.contractId);
    if (!contract || contract.tdcId !== userId) {
      const err = new Error('Access denied');
      err.statusCode = 403;
      throw err;
    }
    try {
      const { reconcileLocalDockerJobIfNeeded } = require('./localDockerTrainingRunner');
      if (await reconcileLocalDockerJobIfNeeded(job)) {
        await job.reload();
      }
    } catch (_) {
      // best-effort
    }
    return await this.serializeJob(job);
  }

  async abortJobForUser(jobId, userId, reason = 'Aborted by TDC') {
    const job = await db.TrainingJob.findOne({ where: { jobId } });
    if (!job) {
      const err = new Error('Training job not found');
      err.statusCode = 404;
      throw err;
    }
    const contract = await loadContractForTraining(job.contractId);
    assertTdcOwnsContract(contract, userId);
    if (!isActiveTrainingStatus(job.status)) {
      const err = new Error(`Job is already ${job.status}`);
      err.statusCode = 409;
      throw err;
    }
    await abortTrainingJob(job, reason);
    return this.getJobPublic(jobId);
  }

  async getJobPublic(jobId) {
    const j = await db.TrainingJob.findOne({ where: { jobId } });
    if (!j) {
      const err = new Error('Training job not found');
      err.statusCode = 404;
      throw err;
    }
    try {
      const { reconcileLocalDockerJobIfNeeded } = require('./localDockerTrainingRunner');
      if (await reconcileLocalDockerJobIfNeeded(j)) {
        await j.reload();
      }
    } catch (_) {
      // best-effort
    }
    return await this.serializeJob(j);
  }

  /**
   * UI helper: whether each catalog dataset has uploaded artifacts for physical local-docker training.
   */
  async getTrainingReadiness(contractId, userId) {
    const contract = await loadContractForTraining(contractId);
    if (!contract || contract.tdcId !== userId) {
      const err = new Error('Contract not found');
      err.statusCode = 404;
      throw err;
    }

    await hydrateContractDatasetsForTraining(contract);
    const bundle = await expandContractTrainingInputs(contract);
    const datasets = bundle.datasets || [];

    const details = datasets.map((d) => ({
      datasetId: d.datasetId,
      name: d.name,
      hasArtifacts: Number(d.artifactFileCount || 0) > 0,
      artifactFileCount: Number(d.artifactFileCount || 0),
      contentFormat: d.contentFormat || null,
    }));

    const physicalTrainingReady =
      details.length > 0 && details.every((x) => x.hasArtifacts);
    const missingArtifactDatasetIds = details
      .filter((x) => !x.hasArtifacts)
      .map((x) => x.datasetId);

    const localDocker = process.env.TRAINING_EXECUTION_MODE === 'local-docker';
    const simulation = process.env.TRAINING_SIMULATION_MODE === 'true';

    return {
      contractId,
      signed: contract.status === 'SIGNED',
      physicalTrainingReady,
      missingArtifactDatasetIds,
      datasets: details,
      localDockerMode: localDocker,
      simulationMode: simulation,
      warning:
        localDocker && contract.status === 'SIGNED' && !physicalTrainingReady
          ? 'Upload training files for every dataset (TDP → dataset detail) or local-docker will fall back to built-in demo data.'
          : null,
    };
  }

  async launchAfterVerifiedQuote(jobId, quote) {
    const job = await db.TrainingJob.findOne({ where: { jobId } });
    if (!job) {
      const err = new Error('Training job not found');
      err.statusCode = 404;
      throw err;
    }
    const quoteFormat = quote.format === 'INTEL_TDX' || quote.mode === 'intel-tdx' ? 'INTEL_TDX' : 'SEV_SNP';
    const meta = {
      ...(job.metadata || {}),
      sevSnp: quoteFormat === 'SEV_SNP' ? {
        reportData: quote.reportData || null,
        measurement: quote.measurement || null,
        verified: true,
      } : (job.metadata && job.metadata.sevSnp) || undefined,
      tdx: quoteFormat === 'INTEL_TDX' ? {
        reportData: quote.reportData || null,
        measurement: quote.measurement || null,
        verified: true,
      } : (job.metadata && job.metadata.tdx) || undefined,
    };
    const waiting = meta.ownerRelease && meta.ownerRelease.state === 'WAITING_FOR_QUOTE';
    if (!waiting) {
      await job.update({ metadata: meta });
      return this.serializeJob(job);
    }
    const contract = await loadContractForTraining(job.contractId);
    await hydrateContractDatasetsForTraining(contract);
    const inputs = shapeInputsForLocalTrainerContainer(await expandContractTrainingInputs(contract));
    const release = await orchestrateTrainingRelease({
      contract,
      inputs,
      evidence: quoteFormat === 'INTEL_TDX'
        ? {
            format: 'INTEL_TDX',
            verified: true,
            quote: quote.quote,
            pckCertPem: quote.pckCertPem,
            intermediatePem: quote.intermediatePem,
            reportData: quote.reportData,
            measurement: quote.measurement,
            nonceBundle: quote.nonceBundle || null,
            pkCcr: quote.pkCcr || null,
          }
        : {
            format: 'SEV_SNP',
            verified: true,
            report: quote.report,
            vcekPem: quote.vcekPem,
            askPem: quote.askPem,
            reportData: quote.reportData,
            measurement: quote.measurement,
            nonceBundle: quote.nonceBundle || null,
            pkCcr: quote.pkCcr || null,
          },
    });
    if (release.deferred) {
      const err = new Error('An owner broker URL is missing. Training was not started.');
      err.statusCode = 409;
      err.code = 'OWNER_KBS_REQUIRED';
      throw err;
    }
    meta.ownerRelease = release.summary;
    await job.update({ metadata: meta, status: 'PENDING', errorMessage: null });
    await this.launchPreparedJob(await job.reload(), contract);
    return this.serializeJob(await job.reload());
  }

  async launchPreparedJob(job, contract) {
    const plain = job.get ? job.get({ plain: true }) : job;
    const meta = plain.metadata || {};
    const mode = meta.executionMode;
    const containerSpec = meta.containerSpec;
    const trainingParams = plain.trainingConfig;
    const jobId = plain.jobId;
    if (mode === 'local-native') {
      const { runLocalNativeTraining } = require('./localNativeTrainingRunner');
      setImmediate(() => {
        runLocalNativeTraining({ jobId, contractId: contract.contractId, containerSpec, trainingParams });
      });
      return;
    }
    if (mode === 'local-mlx') {
      const { runLocalMlxTraining } = require('./localMlxTrainingRunner');
      setImmediate(() => {
        runLocalMlxTraining({ jobId, contractId: contract.contractId, containerSpec, trainingParams });
      });
      return;
    }
    if (mode === 'local-docker') {
      const { runLocalDockerTraining } = require('./localDockerTrainingRunner');
      setImmediate(() => {
        runLocalDockerTraining({ jobId, contractId: contract.contractId, containerSpec, trainingParams });
      });
      return;
    }
    if (mode === 'oci-oke-job') {
      const { runOkeJobTraining } = require('./okeJobTrainingRunner');
      setImmediate(() => {
        runOkeJobTraining({
          jobId,
          contractId: contract.contractId,
          containerSpec,
          trainingParams,
          inputs: meta.inputs,
        }).catch((err) => {
          console.error(`[oci-ccr] ${jobId}:`, err.message);
        });
      });
      return;
    }
    if (mode === 'azure-ccr' || mode === 'gcp-ccr' || mode === 'linux-ccr') {
      const decision = resolveTrainingExecution(contract);
      const account = await resolveTspCloudAccount(db, contract, decision.provider);
      if (!account) {
        const err = new Error(`${decision.provider} TSP has no cloud account. Training was not started.`);
        err.statusCode = 400;
        throw err;
      }
      const result = mode === 'azure-ccr'
        ? await provisionAzureCcr({ jobId, contract, account, containerSpec })
        : mode === 'gcp-ccr'
          ? await provisionGcpCcr({ jobId, contract, account, containerSpec })
          : await provisionLinuxCcr({ jobId, contract, account, containerSpec });
      if (!result.submitted) {
        const err = new Error(result.error || 'The cluster did not accept the job.');
        err.statusCode = 502;
        throw err;
      }
    }
  }

  async serializeJob(job) {
    const plain = job.get ? job.get({ plain: true }) : job;
    const meta = plain.metadata || {};
    const envCfg = plain.environmentConfig || {};
    const containerSpec = meta.containerSpec || envCfg.containerSpec || null;
    const trainingCfg = plain.trainingConfig || plain.trainingParams || null;
    const results = meta.results || plain.results || null;
    const modelProvenanceBase = buildTrainingModelProvenance(meta.inputs || null, results);
    const modelProvenance =
      modelProvenanceBase && typeof modelProvenanceBase === 'object'
        ? {
            ...modelProvenanceBase,
            trainingJobDepaId: meta.depaId || null,
          }
        : meta.depaId
          ? { trainingJobDepaId: meta.depaId }
          : null;
    const artifactDownloadUrl =
      meta?.executionMode === 'local-docker' && meta?.local?.outDir
        ? `/api/tdc/training/jobs/${encodeURIComponent(String(plain.jobId))}/artifact`
        : null;
    const provenanceReportUrl = `/api/tdc/training/jobs/${encodeURIComponent(String(plain.jobId))}/provenance-report`;
    let inferenceDeployment = null;
    if (meta.registeredModelId) {
      try {
        const registered = await db.AIModel.findOne({ where: { modelId: meta.registeredModelId } });
        inferenceDeployment = registered?.metadata?.inference || null;
      } catch (_) {
        inferenceDeployment = null;
      }
    }
    return {
      jobId: plain.jobId,
      depaId: meta.depaId || null,
      contractId: plain.contractId,
      status: plain.status,
      createdAt: plain.createdAt,
      startedAt: plain.startedAt,
      completedAt: plain.completedAt,
      failedAt: plain.failedAt,
      errorMessage: plain.errorMessage || plain.errorDetails,
      progress: meta.progress ?? plain.progress ?? null,
      containerSpec,
      trainingConfig: trainingCfg,
      environmentSummary: {
        cloudProvider: envCfg.cloudProvider || plain.cloudProvider || null,
        region:
          envCfg.environmentSpecs?.infrastructure?.region ||
          envCfg.environmentSpecs?.kms?.region ||
          envCfg.region ||
          null,
        computeType: envCfg.environmentSpecs?.infrastructure?.computeType || null,
        platform: envCfg.environmentSpecs?.infrastructure?.platform || null,
        okeCluster: envCfg.environmentSpecs?.infrastructure?.okeCluster || meta.oke?.cluster || null,
        trainingNamespace:
          envCfg.environmentSpecs?.infrastructure?.trainingNamespace || meta.oke?.namespace || null,
        serviceAccount: envCfg.environmentSpecs?.infrastructure?.serviceAccount || null,
        spiffeId: envCfg.environmentSpecs?.infrastructure?.spiffeId || results?.spiffeId || null,
        attestationProvider: envCfg.environmentSpecs?.security?.attestationProvider || null,
        secretManager:
          envCfg.kmsConfigs?.secretManager ||
          envCfg.kmsConfigs?.provider ||
          envCfg.environmentSpecs?.kms?.provider ||
          null,
        kms: envCfg.kmsConfigs || envCfg.environmentSpecs?.kms || null,
        objectStorage:
          results?.objectStorage ||
          envCfg.environmentSpecs?.infrastructure?.objectStorage ||
          null,
      },
      executionMode: meta.executionMode || null,
      oke: meta.oke || null,
      results,
      modelProvenance,
      artifactDownloadUrl,
      provenanceReportUrl,
      phases: meta.phases || [],
      simulation: meta.simulation === true,
      ownerRelease: meta.ownerRelease || null,
      inference: meta.inference || null,
      registeredModelId: meta.registeredModelId || null,
      inferenceDeployment,
    };
  }

  /**
   * Register a completed training job as an AIModel row for contracts / inference flows.
   */
  async registerModelFromJob(jobId, userId, body = {}) {
    const job = await db.TrainingJob.findOne({ where: { jobId } });
    if (!job) {
      const err = new Error('Training job not found');
      err.statusCode = 404;
      throw err;
    }
    const contract = await loadContractForTraining(job.contractId);
    if (!contract || contract.tdcId !== userId) {
      const err = new Error('Access denied');
      err.statusCode = 403;
      throw err;
    }
    await hydrateContractDatasetsForTraining(contract);
    if (job.status !== 'COMPLETED') {
      const err = new Error('Training job must be COMPLETED before registering a model');
      err.statusCode = 400;
      throw err;
    }

    const plain = job.get({ plain: true });
    const meta = plain.metadata || {};
    if (meta.registeredModelId) {
      const err = new Error(`Model already registered: ${meta.registeredModelId}`);
      err.statusCode = 409;
      throw err;
    }

    const results = meta.results || plain.results || {};
    const trainingCfg = plain.trainingConfig || plain.trainingParams || contract.trainingParams || {};
    const shapedFallback = shapeInputsForLocalTrainerContainer(
      await expandContractTrainingInputs(contract)
    );
    const modelProvenance =
      buildTrainingModelProvenance(meta.inputs || null, results) ||
      buildTrainingModelProvenance(shapedFallback, results);
    const modelId = body.modelId || slugModelId(jobId);

    const existing = await db.AIModel.findOne({ where: { modelId } });
    if (existing) {
      const err = new Error(`AIModel with modelId already exists: ${modelId}`);
      err.statusCode = 409;
      throw err;
    }

    const modelDepaId = depaIdService.generateAIModelDEPAId();

    const name =
      body.name ||
      `Trained model (${contract.contractId.slice(0, 8)}…)`;
    const description =
      body.description ||
      `Output from training job ${jobId} on contract ${contract.contractId}.`;

    const framework = mapFramework(body.framework || trainingCfg.framework);
    const type = body.type || mapModelType(trainingCfg.architecture);
    const architecture =
      trainingCfg.architecture || body.architecture || 'unknown';
    const parameters =
      body.parameters ||
      (results && results.artifactUri
        ? `artifact: ${results.artifactUri}`
        : 'see metadata');
    const provSummary =
      modelProvenance && modelProvenance.datasetCount != null
        ? `datasets=${modelProvenance.datasetCount}`
        : '';

    const maxEpochs = parseInt(
      results?.epochsCompleted ?? trainingCfg.maxEpochs ?? 10,
      10
    );
    const batchSize = parseInt(trainingCfg.batchSize ?? 32, 10);
    const learningRate = parseFloat(trainingCfg.learningRate ?? 0.001);

    const validationMetrics = [
      {
        name: 'accuracy',
        value: results.accuracy,
        source: 'training_job',
        jobId,
      },
      {
        name: 'loss',
        value: results.loss,
        source: 'training_job',
        jobId,
      },
    ].filter((m) => m.value !== undefined && m.value !== null);

    const model = await db.AIModel.create({
      modelId,
      name,
      description,
      type,
      architecture: String(architecture).slice(0, 255),
      parameters: String(
        [parameters, provSummary].filter(Boolean).join(' | ')
      ).slice(0, 255),
      framework,
      privacyTechnique: mapPrivacyTechnique(trainingCfg),
      validationMetrics:
        validationMetrics.length > 0
          ? validationMetrics
          : [{ name: 'status', value: 'completed', jobId }],
      maxEpochs: Number.isFinite(maxEpochs) ? maxEpochs : 10,
      batchSize: Number.isFinite(batchSize) ? batchSize : 32,
      learningRate: Number.isFinite(learningRate) ? learningRate : 0.001,
      isActive: true,
      depaId: modelDepaId,
      metadata: {
        ...(body.metadata && typeof body.metadata === 'object' ? body.metadata : {}),
        depaId: modelDepaId,
        source: 'tdc_training_job',
        trainingJobId: jobId,
        trainingJobDepaId: meta.depaId || null,
        contractId: contract.contractId,
        contractDepaId: contract.depaId || null,
        trainingResults: results,
        modelProvenance,
        containerSpec: meta.containerSpec || plain.environmentConfig?.containerSpec,
        registeredAt: new Date().toISOString(),
      },
    });

    const nextMeta = {
      ...meta,
      registeredModelId: model.modelId,
      registeredAt: new Date().toISOString(),
    };
    await job.update({ metadata: nextMeta });

    // Provenance claim (best-effort).
    try {
      const { writeLocalScittClaim } = require('../backend/services/provenanceClaimWriter');
      await writeLocalScittClaim({
        contractId: contract.contractId,
        claimType: 'model_registered',
        claimData: {
          contractId: contract.contractId,
          contractDepaId: contract.depaId || null,
          jobId,
          trainingJobDepaId: meta.depaId || null,
          registeredModelId: model.modelId,
          modelDepaId,
          timestamp: new Date().toISOString(),
          source: 'tdcTrainingExecutionService.registerModelFromJob',
          note: 'Lineage + metrics are on AIModel.metadata.modelProvenance; this claim is an index only.',
        },
        status: 'SUBMITTED',
        stableDedupeKey: jobId,
      });
    } catch (e) {
      console.warn('⚠️ Failed to write model_registered SCITT claim:', e.message);
    }

    try {
      const { publishContractAuditRoot } = require('../backend/services/auditorAuditTreeService');
      await publishContractAuditRoot(contract.contractId, { internal: true });
    } catch (e) {
      console.warn('⚠️ Failed to publish contract audit root:', e.message);
    }

    return {
      modelId: model.modelId,
      depaId: modelDepaId,
      id: model.id,
      name: model.name,
      framework: model.framework,
      metadata: model.metadata,
    };
  }
}

module.exports = TdcTrainingExecutionService;
