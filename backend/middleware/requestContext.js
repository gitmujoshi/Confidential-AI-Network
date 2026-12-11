'use strict';

const crypto = require('crypto');
const { logger: defaultLogger } = require('../services/logger');

const VALID_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

function resolveRequestId(req) {
  const incoming = req.headers['x-request-id'] || req.headers['x-correlation-id'];
  if (typeof incoming === 'string' && VALID_REQUEST_ID.test(incoming.trim())) {
    return incoming.trim();
  }
  return crypto.randomUUID();
}

function createRequestContextMiddleware(logger = defaultLogger) {
  return function requestContextMiddleware(req, res, next) {
    const requestId = resolveRequestId(req);
    const startNs = process.hrtime.bigint();

    req.requestId = requestId;
    req.log = typeof logger.child === 'function' ? logger.child({ requestId }) : logger;
    res.setHeader('X-Request-Id', requestId);

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      const pathOnly = (req.originalUrl || req.url || '/').split('?')[0];
      // Avoid noisy logs for health/metrics probes unless failing
      if (
        (pathOnly === '/health' || pathOnly === '/healthz' || pathOnly === '/metrics') &&
        res.statusCode < 400
      ) {
        return;
      }

      const logPayload = {
        event: 'http_request',
        requestId,
        method: req.method,
        path: pathOnly,
        statusCode: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
        userId: req.user?.id || undefined
      };

      if (res.statusCode >= 500) {
        req.log.error('HTTP request failed', logPayload);
      } else if (res.statusCode >= 400) {
        req.log.warn('HTTP request rejected', logPayload);
      } else {
        req.log.info('HTTP request completed', logPayload);
      }
    });

    next();
  };
}

module.exports = {
  createRequestContextMiddleware,
  resolveRequestId
};
