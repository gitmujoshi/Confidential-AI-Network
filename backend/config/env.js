'use strict';

const ALLOWED_NODE_ENVS = new Set(['development', 'test', 'production', 'staging']);
const ALLOWED_LOG_LEVELS = new Set(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly']);
const ALLOWED_LOG_FORMATS = new Set(['json', 'pretty']);

function parsePort(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`Invalid port value: "${raw}" (expected integer 1..65535)`);
  }
  return num;
}

function parsePositiveInt(raw, fallback, name) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`Invalid ${name}: "${raw}" (expected positive integer)`);
  }
  return num;
}

function parseBoolean(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  const normalized = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  throw new Error(`Invalid boolean value: "${raw}"`);
}

function parseCsvList(raw) {
  if (!raw || !String(raw).trim()) return [];
  return String(raw)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Validate and normalize runtime configuration from environment variables.
 * Fails fast with actionable error messages before the HTTP server binds.
 */
function validateEnv(env = process.env) {
  const errors = [];

  const nodeEnv = String(env.NODE_ENV || 'development').trim().toLowerCase();
  if (!ALLOWED_NODE_ENVS.has(nodeEnv)) {
    errors.push(`NODE_ENV must be one of ${[...ALLOWED_NODE_ENVS].join(', ')} (got "${env.NODE_ENV}")`);
  }

  let port = 5001;
  try {
    port = parsePort(env.PORT, 5001);
  } catch (err) {
    errors.push(`PORT: ${err.message}`);
  }

  let dbPort = 5432;
  try {
    dbPort = parsePort(env.DB_PORT, 5432);
  } catch (err) {
    errors.push(`DB_PORT: ${err.message}`);
  }

  const logLevel = String(env.LOG_LEVEL || (nodeEnv === 'test' ? 'warn' : 'info')).trim().toLowerCase();
  if (!ALLOWED_LOG_LEVELS.has(logLevel)) {
    errors.push(`LOG_LEVEL must be one of ${[...ALLOWED_LOG_LEVELS].join(', ')} (got "${env.LOG_LEVEL}")`);
  }

  const defaultLogFormat = nodeEnv === 'production' ? 'json' : 'pretty';
  const logFormat = String(env.LOG_FORMAT || defaultLogFormat).trim().toLowerCase();
  if (!ALLOWED_LOG_FORMATS.has(logFormat)) {
    errors.push(`LOG_FORMAT must be one of ${[...ALLOWED_LOG_FORMATS].join(', ')} (got "${env.LOG_FORMAT}")`);
  }

  let sweeperEnabled = nodeEnv !== 'test';
  try {
    if (env.CAN_ESCROW_SWEEPER_ENABLED !== undefined) {
      sweeperEnabled = parseBoolean(env.CAN_ESCROW_SWEEPER_ENABLED, sweeperEnabled);
    }
  } catch (err) {
    errors.push(`CAN_ESCROW_SWEEPER_ENABLED: ${err.message}`);
  }

  let sweeperIntervalMs = 5000;
  try {
    sweeperIntervalMs = parsePositiveInt(
      env.CAN_ESCROW_SWEEPER_INTERVAL_MS,
      5000,
      'CAN_ESCROW_SWEEPER_INTERVAL_MS'
    );
  } catch (err) {
    errors.push(err.message);
  }

  let blockchainEnabled = true;
  try {
    blockchainEnabled = parseBoolean(env.BLOCKCHAIN_ENABLED, true);
  } catch (err) {
    errors.push(`BLOCKCHAIN_ENABLED: ${err.message}`);
  }

  let shutdownTimeoutMs = 10000;
  try {
    shutdownTimeoutMs = parsePositiveInt(env.SHUTDOWN_TIMEOUT_MS, 10000, 'SHUTDOWN_TIMEOUT_MS');
  } catch (err) {
    errors.push(err.message);
  }

  const corsAllowedOrigins = parseCsvList(env.CORS_ALLOWED_ORIGINS);

  // Strict production safety invariants (fail-closed)
  if (nodeEnv === 'production') {
    if (!env.DATABASE_URL && (!env.DB_HOST || !env.DB_NAME)) {
      errors.push('Production requires DATABASE_URL or both DB_HOST and DB_NAME');
    }
    if (env.JWT_SECRET && String(env.JWT_SECRET).length < 32) {
      errors.push('Production JWT_SECRET must be at least 32 characters');
    }
    if (env.JWT_SECRET && /change-me|example|default|test-jwt/i.test(String(env.JWT_SECRET))) {
      errors.push('Production JWT_SECRET must not use a placeholder or test value');
    }
  }

  if (errors.length > 0) {
    /** @type {Error & { code?: string, validationErrors?: string[] }} */
    const error = new Error(`Invalid environment configuration:\n  - ${errors.join('\n  - ')}`);
    error.code = 'ENV_VALIDATION_FAILED';
    error.validationErrors = errors;
    throw error;
  }

  return Object.freeze({
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isTest: nodeEnv === 'test',
    port,
    logLevel,
    logFormat,
    db: Object.freeze({
      host: env.DB_HOST || 'localhost',
      port: dbPort,
      name: env.DB_NAME || 'contract_management',
      hasDatabaseUrl: Boolean(env.DATABASE_URL)
    }),
    cors: Object.freeze({
      allowedOrigins: corsAllowedOrigins
    }),
    features: Object.freeze({
      blockchainEnabled,
      sweeperEnabled,
      sweeperIntervalMs,
      enableDebugRoutes:
        nodeEnv !== 'production' ||
        String(env.ENABLE_DEBUG_ROUTES || '').toLowerCase() === 'true'
    }),
    shutdownTimeoutMs
  });
}

function getRedactedSummary(config) {
  return {
    nodeEnv: config.nodeEnv,
    port: config.port,
    logLevel: config.logLevel,
    logFormat: config.logFormat,
    dbHost: config.db.host,
    dbPort: config.db.port,
    dbName: config.db.name,
    blockchainEnabled: config.features.blockchainEnabled,
    sweeperEnabled: config.features.sweeperEnabled,
    enableDebugRoutes: config.features.enableDebugRoutes
  };
}

module.exports = {
  validateEnv,
  getRedactedSummary
};
