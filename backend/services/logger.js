'use strict';

const fs = require('fs');
const path = require('path');
const winston = require('winston');

const SENSITIVE_KEY_PATTERN =
  /pass(word|phrase)?|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|dek|master[-_]?key|credential|bearer/i;

function redactValue(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (/^Bearer\s+\S+/i.test(value)) return 'Bearer [REDACTED]';
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (value instanceof Error) {
      /** @type {Error & { code?: string }} */
      const errVal = value;
      return {
        name: errVal.name,
        message: errVal.message,
        code: errVal.code
      };
    }
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = redactValue(v, depth + 1);
      }
    }
    return clean;
  }
  return value;
}

const redactFormat = winston.format((info) => {
  const cleaned = redactValue(info);
  return Object.assign(info, cleaned);
});

function createAppLogger(options = {}) {
  const nodeEnv = options.nodeEnv || process.env.NODE_ENV || 'development';
  const level = options.level || process.env.LOG_LEVEL || (nodeEnv === 'test' ? 'warn' : 'info');
  const formatMode =
    options.format || process.env.LOG_FORMAT || (nodeEnv === 'production' ? 'json' : 'pretty');
  const logDir = options.logDir || path.join(__dirname, '../../logs');

  const formats = [
    winston.format.timestamp(),
    winston.format.errors({ stack: nodeEnv !== 'production' }),
    redactFormat()
  ];

  if (formatMode === 'json') {
    formats.push(winston.format.json());
  } else {
    formats.push(
      winston.format.printf(({ timestamp, level: lvl, message, requestId, ...meta }) => {
        const reqTag = requestId ? ` [req:${requestId}]` : '';
        const metaKeys = Object.keys(meta).filter((k) => !['service'].includes(k));
        const metaSuffix = metaKeys.length > 0 ? ` ${JSON.stringify(meta)}` : '';
        return `${timestamp} [${String(lvl).toUpperCase()}]${reqTag}: ${message}${metaSuffix}`;
      })
    );
  }

  /** @type {winston.transport[]} */
  const transports = [new winston.transports.Console({ silent: options.silent === true })];

  if (nodeEnv !== 'test' && options.enableFileTransport !== false) {
    try {
      fs.mkdirSync(logDir, { recursive: true });
      transports.push(new winston.transports.File({ filename: path.join(logDir, 'backend.log') }));
    } catch (_err) {
      // Keep console transport if log directory is not writable (e.g. read-only container rootfs)
    }
  }

  return winston.createLogger({
    level,
    defaultMeta: { service: 'can-backend' },
    format: winston.format.combine(...formats),
    transports
  });
}

const logger = createAppLogger();

module.exports = {
  logger,
  createAppLogger,
  redactValue
};
