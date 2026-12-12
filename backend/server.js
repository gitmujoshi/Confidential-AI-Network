'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

// Load environment files before validating runtime configuration
if (process.env.NODE_ENV === 'test') {
  require('dotenv').config({ path: './config.test.env' });
} else {
  require('dotenv').config({ path: '../config.env' });
  require('dotenv').config({ path: '../secrets.env' });
}

const { validateEnv, getRedactedSummary } = require('./config/env');
const config = validateEnv(process.env);

const { logger } = require('./services/logger');
const { metricsRegistry, createMetricsMiddleware } = require('./services/metricsService');
const { createRequestContextMiddleware } = require('./middleware/requestContext');
const { createErrorSanitizerMiddleware } = require('./middleware/errorSanitizer');
const { createErrorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { buildOpenApiSpec } = require('./docs/openapi');
const { renderApiDocsHtml } = require('./docs/openapiDocsHtml');

const db = require('./models');
const BlockchainService = require('./services/blockchainService');
const blockchainService = new BlockchainService();
const { CANEscrowSweeper } = require('./services/canEscrowSweeper');
const { assertKeyReleaseProfile } = require('./services/keyReleaseClient');
const { runPendingMigrations } = require('./services/migrationRunner');

// Active API routers
const authRouter = require('./routes/auth');
const userRouter = require('./routes/users');
const contractsRouter = require('./routes/contracts');
const datasetsRouter = require('./routes/datasets');
const scittCcfRouter = require('./routes/scitt-ccf');
const didRouter = require('./routes/did');
const dpdpRouter = require('./routes/dpdp');
const contractSigningRouter = require('./routes/contractSigning');
const aiModelsRouter = require('./routes/ai-models');
const notificationsRouter = require('./routes/notifications');
const globalDeploymentRouter = require('./routes/globalDeployment');
const blockchainRouter = require('./routes/blockchain');
const platformEncryptionRouter = require('./routes/platform-encryption');
const enhancedEncryptionRouter = require('./routes/enhanced-encryption');
const constraintsRouter = require('./routes/constraints');
const depaRouter = require('./routes/depa');
const tdcTrainingRouter = require('../training/routes');
const tdcInferenceRouter = require('../inference/backend/routes');
const canJcsRouter = require('./routes/can-jcs');
const canCcrRouter = require('./routes/can-ccr');
const canProvenanceRouter = require('./routes/can-provenance');
const huggingfaceRouter = require('./routes/huggingface');
const contractTemplatesRouter = require('./routes/contract-templates');
const adminRouter = require('./routes/admin');
const auditorRouter = require('./routes/auditor');
const tdpRouter = require('./routes/tdp');
const tdcRouter = require('./routes/tdc');
const tspRouter = require('./routes/tsp');
const infrastructureRouter = require('./routes/infrastructure');
const differentialPrivacyRouter = require('./routes/differential-privacy-simple');

const app = express();
const PORT = config.port;

// Track runtime resources for clean graceful shutdown
const runtimeHandles = {
  server: null,
  sweeper: null,
  intervals: [],
  shuttingDown: false
};

// Security & observability middleware
app.disable('x-powered-by');
app.use(helmet());
app.use(createRequestContextMiddleware(logger));
app.use(createErrorSanitizerMiddleware());
app.use(createMetricsMiddleware(metricsRegistry));

// CORS configuration: explicit allow-list when configured, permissive in dev
const corsOptions = {
  origin:
    config.cors.allowedOrigins.length > 0
      ? (origin, callback) => {
          if (!origin || config.cors.allowedOrigins.includes(origin)) {
            return callback(null, true);
          }
          return callback(new Error(`Origin ${origin} not allowed by CORS`));
        }
      : true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept',
    'Origin',
    'X-CAN-Principal-Id',
    'X-Request-Id'
  ],
  optionsSuccessStatus: 200
};
app.use(cors(corsOptions));

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Liveness probes (/health preserved for backward compatibility; /healthz follows k8s conventions)
function livenessHandler(req, res) {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    version: '1.0.0',
    requestId: req.requestId
  });
}

app.get('/health', livenessHandler);
app.get('/healthz', livenessHandler);

// Readiness probe: verifies PostgreSQL and key-release configuration
app.get('/readyz', async (req, res) => {
  if (runtimeHandles.shuttingDown) {
    return res.status(503).json({
      status: 'draining',
      timestamp: new Date().toISOString(),
      requestId: req.requestId
    });
  }

  const checks = {};
  let ready = true;

  try {
    await db.sequelize.authenticate();
    checks.database = { status: 'ok' };
  } catch (err) {
    ready = false;
    checks.database = { status: 'error', message: err.message };
  }

  try {
    const keyRelease = assertKeyReleaseProfile();
    checks.keyRelease = {
      status: 'ok',
      backend: keyRelease.backend,
      profile: keyRelease.profile
    };
  } catch (err) {
    ready = false;
    checks.keyRelease = { status: 'error', message: err.message };
  }

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    timestamp: new Date().toISOString(),
    checks,
    requestId: req.requestId
  });
});

// Prometheus metrics exposition
app.get('/metrics', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.send(metricsRegistry.renderPrometheus());
});

// Live OpenAPI 3.1.0 specification & interactive Swagger UI
const openApiSpec = buildOpenApiSpec({ version: '1.0.0' });
const openApiDocsPage = renderApiDocsHtml({ specUrl: '/api/openapi.json' });
app.get('/api/openapi.json', (_req, res) => {
  res.json(openApiSpec);
});
app.get('/api/docs', (_req, res) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; img-src 'self' data:;"
  );
  res.type('text/html; charset=utf-8').send(openApiDocsPage);
});

// Core API routes
app.use('/api/auth', authRouter);
app.use('/api/users', userRouter);
app.use('/api/contracts', contractsRouter);
app.use('/api/datasets', datasetsRouter);
app.use('/api/did', didRouter);
app.use('/api/dpdp', dpdpRouter);
app.use('/api/signing', contractSigningRouter);
app.use('/api/ai-models', aiModelsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/global-deployment', globalDeploymentRouter);
app.use('/api/blockchain', blockchainRouter);
app.use('/api/constraints', constraintsRouter);
app.use('/api/depa', depaRouter);
app.use('/api/tdc/training', tdcTrainingRouter);
app.use('/api/tdc/inference', tdcInferenceRouter);

// Confidential AI Network (CAN) routes
app.use('/api/can/jcs', canJcsRouter);
app.use('/api/can/ccr', canCcrRouter);
app.use('/api/can/provenance', canProvenanceRouter);
app.use('/api/dev/huggingface', huggingfaceRouter);

// Platform & template routes
app.use('/api/contract-templates', contractTemplatesRouter);
app.use('/api/scitt-ccf', scittCcfRouter);
app.use('/api/platform-encryption', platformEncryptionRouter);
app.use('/api/enhanced-encryption', enhancedEncryptionRouter);

// Role-specific routes
app.use('/api/admin', adminRouter);
app.use('/api/auditor', auditorRouter);
app.use('/api/tdp', tdpRouter);
app.use('/api/tdc', tdcRouter);
app.use('/api/tsp', tspRouter);
app.use('/api/ccrp', tspRouter); // legacy alias

// Infrastructure & DP routes
app.use('/api/infrastructure', infrastructureRouter);
app.use('/api/dp', differentialPrivacyRouter);

// Debug routes (disabled in production unless explicitly enabled)
if (config.features.enableDebugRoutes) {
  const debugRouter = require('./routes/debug');
  app.use('/api/debug', debugRouter);
}

// 404 & centralized error handling
app.use('*', notFoundHandler);
app.use(createErrorHandler(logger));

function startBackgroundMonitors() {
  const memInterval = setInterval(() => {
    const used = process.memoryUsage();
    const heapUsedMB = Math.round(used.heapUsed / 1024 / 1024);
    const heapTotalMB = Math.round(used.heapTotal / 1024 / 1024);
    if (heapUsedMB > 400) {
      logger.warn('High heap memory usage', { heapUsedMB, heapTotalMB });
    } else {
      logger.debug('Memory heartbeat', { heapUsedMB, heapTotalMB });
    }
  }, 30000);
  memInterval.unref();
  runtimeHandles.intervals.push(memInterval);

  if (config.features.sweeperEnabled && !config.isTest) {
    try {
      const sweeper = new CANEscrowSweeper({
        intervalMs: config.features.sweeperIntervalMs
      });
      sweeper.start();
      runtimeHandles.sweeper = sweeper;
      logger.info('CAN escrow sweeper started', {
        intervalMs: config.features.sweeperIntervalMs
      });
    } catch (err) {
      logger.warn('CAN escrow sweeper failed to start', { error: err.message });
    }
  }
}

async function connectDatabaseWithRetry(maxAttempts = 3, delayMs = 2000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await db.sequelize.authenticate();
      logger.info('Database connection established', { attempt });
      return;
    } catch (err) {
      if (attempt === maxAttempts) {
        throw err;
      }
      logger.warn('Database connection failed; retrying', {
        attempt,
        maxAttempts,
        error: err.message
      });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function bootstrapCanSchema() {
  try {
    await db.sequelize.query(
      "ALTER TABLE can_jcs_jobs ADD COLUMN IF NOT EXISTS \"ccrProvider\" VARCHAR NOT NULL DEFAULT 'local';"
    );
    await db.sequelize.query(
      'ALTER TABLE can_jcs_jobs ADD COLUMN IF NOT EXISTS "trainingJobId" VARCHAR;'
    );
    await db.sequelize.query(
      'ALTER TABLE can_jcs_jobs ALTER COLUMN "contractId" TYPE TEXT USING "contractId"::text;'
    );
    await db.sequelize.query(
      'ALTER TABLE can_ccr_sessions ALTER COLUMN "contractId" TYPE TEXT USING "contractId"::text;'
    );
  } catch (err) {
    logger.warn('CAN schema bootstrap skipped', { error: err.message });
  }

  try {
    const { ensureContractLifecycleEnums } = require('./services/ensureContractLifecycleEnums');
    await ensureContractLifecycleEnums(db.sequelize);
  } catch (err) {
    logger.warn('Contract lifecycle enum bootstrap skipped', { error: err.message });
  }
}

async function initializeServices() {
  try {
    logger.info('Starting CAN backend', { config: getRedactedSummary(config) });

    const keyRelease = assertKeyReleaseProfile();
    logger.info('Key release profile verified', {
      backend: keyRelease.backend,
      namespace: keyRelease.namespace,
      profile: keyRelease.profile
    });

    // Initialize email service (self-initializes on require)
    require('./services/emailService');

    await connectDatabaseWithRetry(3, 2000);
    if (String(process.env.DB_USE_MIGRATIONS || '').toLowerCase() === 'true') {
      const migResult = await runPendingMigrations(db.sequelize, db.Sequelize, { logger });
      logger.info('Database migrations verified', {
        total: migResult.total,
        alreadyApplied: migResult.alreadyApplied,
        executed: migResult.executed.length
      });
    } else {
      await db.sequelize.sync({ force: false });
      await bootstrapCanSchema();
    }

    if (config.features.blockchainEnabled) {
      await blockchainService.initialize();
      logger.info('Blockchain service initialized');
    } else {
      logger.info('Blockchain service disabled by configuration');
    }

    startBackgroundMonitors();

    runtimeHandles.server = app.listen(PORT, () => {
      logger.info('HTTP server listening', {
        port: PORT,
        healthUrl: `http://localhost:${PORT}/healthz`,
        readinessUrl: `http://localhost:${PORT}/readyz`,
        metricsUrl: `http://localhost:${PORT}/metrics`
      });
    });

    return runtimeHandles.server;
  } catch (error) {
    logger.error('Failed to initialize backend services', {
      error: error.message,
      stack: error.stack
    });
    process.exit(1);
  }
}

async function gracefulShutdown(signal) {
  if (runtimeHandles.shuttingDown) return;
  runtimeHandles.shuttingDown = true;
  logger.info('Shutdown signal received; draining resources', { signal });

  const forceTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit', {
      timeoutMs: config.shutdownTimeoutMs
    });
    process.exit(1);
  }, config.shutdownTimeoutMs);
  forceTimer.unref();

  for (const timer of runtimeHandles.intervals) {
    clearInterval(timer);
  }
  runtimeHandles.intervals = [];

  if (runtimeHandles.sweeper) {
    runtimeHandles.sweeper.stop();
    runtimeHandles.sweeper = null;
  }

  if (runtimeHandles.server) {
    await new Promise((resolve) => runtimeHandles.server.close(() => resolve()));
    runtimeHandles.server = null;
  }

  try {
    await db.sequelize.close();
  } catch (err) {
    logger.warn('Error closing database pool during shutdown', { error: err.message });
  }

  clearTimeout(forceTimer);
  logger.info('Graceful shutdown complete', { signal });
  process.exit(0);
}

process.on('SIGTERM', () => {
  gracefulShutdown('SIGTERM');
});

process.on('SIGINT', () => {
  gracefulShutdown('SIGINT');
});

// Export app and helpers for testing / backwards compatibility
module.exports = app;
module.exports.logger = logger;
module.exports.config = config;
module.exports.gracefulShutdown = gracefulShutdown;

if (require.main === module) {
  initializeServices();
}
