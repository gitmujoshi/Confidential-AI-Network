'use strict';

const { logger: defaultLogger } = require('../services/logger');

class AppError extends Error {
  /**
   * @param {string} message
   * @param {{ statusCode?: number, code?: string, details?: any }} [options]
   */
  constructor(message, { statusCode = 500, code = 'INTERNAL_ERROR', details = undefined } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace?.(this, this.constructor);
  }
}

class ValidationError extends AppError {
  constructor(message = 'Validation failed', details) {
    super(message, { statusCode: 400, code: 'VALIDATION_ERROR', details });
  }
}

class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required', details) {
    super(message, { statusCode: 401, code: 'UNAUTHORIZED', details });
  }
}

class ForbiddenError extends AppError {
  constructor(message = 'Access denied', details) {
    super(message, { statusCode: 403, code: 'FORBIDDEN', details });
  }
}

class NotFoundError extends AppError {
  constructor(message = 'Resource not found', details) {
    super(message, { statusCode: 404, code: 'NOT_FOUND', details });
  }
}

class ConflictError extends AppError {
  constructor(message = 'Resource conflict', details) {
    super(message, { statusCode: 409, code: 'CONFLICT', details });
  }
}

class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable', details) {
    super(message, { statusCode: 503, code: 'SERVICE_UNAVAILABLE', details });
  }
}

function asyncHandler(fn) {
  return function wrappedAsyncHandler(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function notFoundHandler(req, res) {
  res.status(404).json({
    error: 'Not found',
    code: 'NOT_FOUND',
    message: `Route ${req.originalUrl} not found`,
    requestId: req.requestId || null
  });
}

function createErrorHandler(logger = defaultLogger) {
  return function errorHandler(err, req, res, _next) {
    const isProduction = process.env.NODE_ENV === 'production';
    const isOperational = Boolean(err && err.isOperational);
    const statusCode =
      Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode <= 599
        ? err.statusCode
        : err?.type === 'entity.parse.failed'
          ? 400
          : 500;

    const code =
      err?.code ||
      (statusCode === 400
        ? 'BAD_REQUEST'
        : statusCode === 404
          ? 'NOT_FOUND'
          : 'INTERNAL_SERVER_ERROR');

    const log = req.log || logger;
    if (statusCode >= 500) {
      log.error('Unhandled request error', {
        requestId: req.requestId,
        code,
        statusCode,
        method: req.method,
        path: req.originalUrl,
        error: err?.message,
        stack: isProduction ? undefined : err?.stack
      });
    } else {
      log.warn('Operational request error', {
        requestId: req.requestId,
        code,
        statusCode,
        method: req.method,
        path: req.originalUrl,
        error: err?.message
      });
    }

    const publicMessage =
      isOperational || statusCode < 500 || !isProduction
        ? err?.message || 'Request failed'
        : 'Something went wrong';

    const body = {
      error: statusCode >= 500 ? 'Internal server error' : code,
      code,
      message: publicMessage,
      requestId: req.requestId || null
    };

    if (err?.details !== undefined && (isOperational || !isProduction)) {
      body.details = err.details;
    }

    res.status(statusCode).json(body);
  };
}

module.exports = {
  AppError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ServiceUnavailableError,
  asyncHandler,
  notFoundHandler,
  createErrorHandler
};
