'use strict';

/**
 * Defense-in-depth Express middleware that wraps `res.json` to ensure:
 *  1. Every 5xx JSON response includes `requestId` for trace correlation.
 *  2. In `NODE_ENV=production`, legacy route handlers that accidentally return
 *     raw `err.message`, `stack`, or database internals in 5xx JSON responses
 *     are redacted automatically.
 */

const INTERNAL_LEAK_KEYS = ['stack', 'sql', 'original', 'parent'];

function createErrorSanitizerMiddleware() {
  return function errorSanitizerMiddleware(req, res, next) {
    const origJson = res.json.bind(res);

    res.json = function sanitizedJson(body) {
      if (
        res.statusCode >= 500 &&
        body &&
        typeof body === 'object' &&
        !Array.isArray(body)
      ) {
        const clone = { ...body };
        if (clone.requestId === undefined && req.requestId) {
          clone.requestId = req.requestId;
        }
        if (process.env.NODE_ENV === 'production') {
          for (const key of INTERNAL_LEAK_KEYS) {
            delete clone[key];
          }
          if (typeof clone.details === 'string' && clone.details.length > 0) {
            clone.details = 'Internal server error';
          }
          if (typeof clone.message === 'string' && /sequelize|postgres|enoent|econnrefused|syntax error/i.test(clone.message)) {
            clone.message = 'Internal server error';
          }
        }
        return origJson(clone);
      }
      return origJson(body);
    };

    return next();
  };
}

module.exports = { createErrorSanitizerMiddleware };
