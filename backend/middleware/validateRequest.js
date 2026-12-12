'use strict';

const { ValidationError } = require('./errorHandler');

/**
 * Lightweight, zero-dependency declarative schema validator middleware for Express routes.
 * Produces structured ValidationError envelopes (400 + requestId + per-field issues)
 * compatible with errorHandler.js.
 *
 * @typedef {{
 *   type?: 'string' | 'number' | 'boolean' | 'object' | 'array',
 *   required?: boolean,
 *   minLength?: number,
 *   maxLength?: number,
 *   min?: number,
 *   max?: number,
 *   enum?: ReadonlyArray<any>,
 *   pattern?: RegExp,
 *   custom?: (value: any) => string | null | undefined
 * }} FieldRule
 *
 * @typedef {{
 *   body?: Record<string, FieldRule>,
 *   query?: Record<string, FieldRule>,
 *   params?: Record<string, FieldRule>,
 *   allowUnknownBody?: boolean
 * }} RequestSchema
 */

/**
 * @param {string} location
 * @param {Record<string, any>} data
 * @param {Record<string, FieldRule>} rules
 * @param {boolean} allowUnknown
 * @returns {Array<{ location: string, field: string, message: string }>}
 */
function validateSection(location, data, rules, allowUnknown) {
  /** @type {Array<{ location: string, field: string, message: string }>} */
  const issues = [];
  const obj = data && typeof data === 'object' ? data : {};

  for (const [field, rule] of Object.entries(rules)) {
    const val = obj[field];
    const missing = val === undefined || val === null || val === '';

    if (rule.required && missing) {
      issues.push({ location, field, message: 'is required' });
      continue;
    }
    if (missing) continue;

    if (rule.type) {
      const actualType = Array.isArray(val) ? 'array' : typeof val;
      if (actualType !== rule.type) {
        issues.push({
          location,
          field,
          message: `must be of type ${rule.type} (got ${actualType})`
        });
        continue;
      }
    }

    if (typeof val === 'string') {
      if (typeof rule.minLength === 'number' && val.length < rule.minLength) {
        issues.push({ location, field, message: `must be at least ${rule.minLength} characters` });
      }
      if (typeof rule.maxLength === 'number' && val.length > rule.maxLength) {
        issues.push({ location, field, message: `must be at most ${rule.maxLength} characters` });
      }
      if (rule.pattern instanceof RegExp && !rule.pattern.test(val)) {
        issues.push({ location, field, message: 'does not match required format' });
      }
    }

    if (typeof val === 'number') {
      if (Number.isNaN(val)) {
        issues.push({ location, field, message: 'must be a valid number' });
      } else {
        if (typeof rule.min === 'number' && val < rule.min) {
          issues.push({ location, field, message: `must be >= ${rule.min}` });
        }
        if (typeof rule.max === 'number' && val > rule.max) {
          issues.push({ location, field, message: `must be <= ${rule.max}` });
        }
      }
    }

    if (Array.isArray(rule.enum) && !rule.enum.includes(val)) {
      issues.push({
        location,
        field,
        message: `must be one of: ${rule.enum.join(', ')}`
      });
    }

    if (typeof rule.custom === 'function') {
      const errMsg = rule.custom(val);
      if (typeof errMsg === 'string' && errMsg.length > 0) {
        issues.push({ location, field, message: errMsg });
      }
    }
  }

  if (!allowUnknown && data && typeof data === 'object') {
    const allowed = new Set(Object.keys(rules));
    for (const key of Object.keys(data)) {
      if (!allowed.has(key)) {
        issues.push({ location, field: key, message: 'unknown field is not allowed' });
      }
    }
  }

  return issues;
}

/**
 * Create an Express middleware that validates req.body, req.query, and/or req.params.
 * @param {RequestSchema} schema
 */
function validateRequest(schema) {
  return (req, _res, next) => {
    /** @type {Array<{ location: string, field: string, message: string }>} */
    const issues = [];

    if (schema.params) {
      issues.push(...validateSection('params', req.params || {}, schema.params, true));
    }
    if (schema.query) {
      issues.push(...validateSection('query', req.query || {}, schema.query, true));
    }
    if (schema.body) {
      issues.push(
        ...validateSection(
          'body',
          req.body && typeof req.body === 'object' ? req.body : {},
          schema.body,
          schema.allowUnknownBody !== false
        )
      );
    }

    if (issues.length > 0) {
      return next(new ValidationError('Request validation failed', { issues }));
    }
    return next();
  };
}

module.exports = {
  validateRequest,
  validateSection
};
