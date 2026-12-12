'use strict';

/**
 * Centralized, fail-closed secret accessors for the CAN backend.
 *
 * - In production (`NODE_ENV=production`), missing or short secrets throw
 *   immediately instead of silently falling back to static development strings.
 * - In development/test, a single consistent fallback is used across all
 *   signers and verifiers (eliminating mismatched secret bugs).
 */

const MIN_PRODUCTION_SECRET_LEN = 32;

/**
 * @param {string} envKey
 * @param {string} devFallback
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
function readSecret(envKey, devFallback, env = process.env) {
  const raw = env[envKey];
  const value = typeof raw === 'string' ? raw.trim() : '';
  const isProduction = String(env.NODE_ENV || '').toLowerCase() === 'production';

  if (value.length > 0) {
    if (isProduction && value.length < MIN_PRODUCTION_SECRET_LEN) {
      throw new Error(
        `SECURITY_CONFIG_ERROR: ${envKey} must be at least ${MIN_PRODUCTION_SECRET_LEN} characters in production`
      );
    }
    return value;
  }

  if (isProduction) {
    throw new Error(
      `SECURITY_CONFIG_ERROR: ${envKey} is required in production (fallback secrets are forbidden)`
    );
  }

  return devFallback;
}

/** @param {NodeJS.ProcessEnv} [env] */
function getJwtSecret(env = process.env) {
  return readSecret('JWT_SECRET', 'dev-secret-key', env);
}

/** @param {NodeJS.ProcessEnv} [env] */
function getPlatformSigningSecret(env = process.env) {
  return readSecret('CAN_PLATFORM_SIGNING_SECRET', 'dev-can-signing-secret', env);
}

/** @param {NodeJS.ProcessEnv} [env] */
function getWebhookSecret(env = process.env) {
  return readSecret('CAN_WEBHOOK_SECRET', 'dev-can-webhook-secret', env);
}

module.exports = {
  readSecret,
  getJwtSecret,
  getPlatformSigningSecret,
  getWebhookSecret
};
