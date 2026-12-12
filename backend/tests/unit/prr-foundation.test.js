'use strict';

const express = require('express');
const request = require('supertest');
const { validateEnv, getRedactedSummary } = require('../../config/env');
const { getJwtSecret, getPlatformSigningSecret, getWebhookSecret } = require('../../config/secrets');
const { redactValue } = require('../../services/logger');
const { MetricsRegistry, createMetricsMiddleware, normalizeRouteLabel } = require('../../services/metricsService');
const { createRequestContextMiddleware } = require('../../middleware/requestContext');
const { createErrorSanitizerMiddleware } = require('../../middleware/errorSanitizer');
const {
  ValidationError,
  NotFoundError,
  asyncHandler,
  notFoundHandler,
  createErrorHandler
} = require('../../middleware/errorHandler');
const { buildOpenApiSpec } = require('../../docs/openapi');
const { renderApiDocsHtml } = require('../../docs/openapiDocsHtml');
const { validateRequest } = require('../../middleware/validateRequest');

describe('Google PRR Foundation (Config, Logging, Metrics, Error Handling)', () => {
  describe('config/env.js', () => {
    test('parses valid defaults cleanly', () => {
      const cfg = validateEnv({ NODE_ENV: 'test' });
      expect(cfg.nodeEnv).toBe('test');
      expect(cfg.port).toBe(5001);
      expect(cfg.isTest).toBe(true);
      expect(cfg.features.sweeperEnabled).toBe(false);
    });

    test('fails fast on invalid PORT or NODE_ENV', () => {
      expect(() => validateEnv({ NODE_ENV: 'invalid-env', PORT: '99999' })).toThrow(
        /Invalid environment configuration/
      );
    });

    test('enforces production invariants (DB + strong JWT_SECRET)', () => {
      expect(() =>
        validateEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'short'
        })
      ).toThrow(/Production requires DATABASE_URL/);

      const ok = validateEnv({
        NODE_ENV: 'production',
        PORT: '8080',
        DB_HOST: 'pg.internal',
        DB_NAME: 'can_prod',
        JWT_SECRET: 'a-very-strong-random-production-secret-key-64-chars-long-0000'
      });
      expect(ok.isProduction).toBe(true);
      expect(ok.features.enableDebugRoutes).toBe(false);
      expect(ok.logFormat).toBe('json');

      const summary = getRedactedSummary(ok);
      expect(JSON.stringify(summary)).not.toContain('JWT_SECRET');
      expect(summary.port).toBe(8080);
    });
  });

  describe('services/logger.js redaction', () => {
    test('redacts sensitive fields recursively without mutating safe metadata', () => {
      const redacted = redactValue({
        requestId: 'req-123',
        password: 'super-secret-password',
        headers: {
          authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
          'x-request-id': 'req-123'
        },
        nested: {
          privateKey: '-----BEGIN PRIVATE KEY-----',
          dek: 'deadbeef',
          contractId: 'CTR-001'
        }
      });

      expect(redacted.requestId).toBe('req-123');
      expect(redacted.password).toBe('[REDACTED]');
      expect(redacted.headers.authorization).toBe('[REDACTED]');
      expect(redacted.headers['x-request-id']).toBe('req-123');
      expect(redacted.nested.privateKey).toBe('[REDACTED]');
      expect(redacted.nested.dek).toBe('[REDACTED]');
      expect(redacted.nested.contractId).toBe('CTR-001');
    });
  });

  describe('services/metricsService.js', () => {
    test('normalizes UUIDs and numeric IDs to prevent label cardinality explosion', () => {
      expect(
        normalizeRouteLabel({
          originalUrl: '/api/contracts/550e8400-e29b-41d4-a716-446655440000?foo=1'
        })
      ).toBe('/api/contracts/:uuid');
      expect(normalizeRouteLabel({ originalUrl: '/api/users/42/profile' })).toBe(
        '/api/users/:id/profile'
      );
    });

    test('renders valid Prometheus exposition text', () => {
      const registry = new MetricsRegistry();
      registry.recordHttpRequest({
        method: 'GET',
        route: '/api/contracts',
        statusCode: 200,
        durationSeconds: 0.042
      });
      registry.recordKeyReleaseDecision('denied', 'DEBUG_REFUSED');

      const output = registry.renderPrometheus();
      expect(output).toContain('can_http_requests_total{method="GET",route="/api/contracts",status_class="2xx"} 1');
      expect(output).toContain('can_key_release_decisions_total{outcome="denied",reason="DEBUG_REFUSED"} 1');
      expect(output).toContain('can_http_request_duration_seconds_count 1');
    });
  });

  describe('middleware/requestContext.js & errorHandler.js', () => {
    function buildApp() {
      const noopLogger = {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        child() {
          return this;
        }
      };
      const registry = new MetricsRegistry();
      const app = express();
      app.use(createRequestContextMiddleware(noopLogger));
      app.use(createMetricsMiddleware(registry));

      app.get('/ok', (req, res) => {
        res.json({ ok: true, requestId: req.requestId });
      });

      app.get(
        '/bad-input',
        asyncHandler(async () => {
          throw new ValidationError('Invalid contract payload', { field: 'contractId' });
        })
      );

      app.get(
        '/missing',
        asyncHandler(async () => {
          throw new NotFoundError('Contract not found');
        })
      );

      app.get(
        '/boom',
        asyncHandler(async () => {
          throw new Error('Unexpected internal database details');
        })
      );

      app.get('/metrics', (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        res.send(registry.renderPrometheus());
      });

      app.use('*', notFoundHandler);
      app.use(createErrorHandler(noopLogger));
      return { app, noopLogger };
    }

    test('propagates valid X-Request-Id and mints UUID when absent', async () => {
      const { app } = buildApp();
      const withHeader = await request(app).get('/ok').set('X-Request-Id', 'trace-abc-123');
      expect(withHeader.status).toBe(200);
      expect(withHeader.headers['x-request-id']).toBe('trace-abc-123');
      expect(withHeader.body.requestId).toBe('trace-abc-123');

      const generated = await request(app).get('/ok');
      expect(generated.status).toBe(200);
      expect(generated.headers['x-request-id']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );
    });

    test('formats operational and unexpected errors consistently with requestId', async () => {
      const { app } = buildApp();

      const bad = await request(app).get('/bad-input').set('X-Request-Id', 'req-val-1');
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: 'Invalid contract payload',
        requestId: 'req-val-1',
        details: { field: 'contractId' }
      });

      const missing = await request(app).get('/missing').set('X-Request-Id', 'req-404');
      expect(missing.status).toBe(404);
      expect(missing.body.code).toBe('NOT_FOUND');

      const route404 = await request(app).get('/does-not-exist').set('X-Request-Id', 'req-nf');
      expect(route404.status).toBe(404);
      expect(route404.body).toMatchObject({
        error: 'Not found',
        code: 'NOT_FOUND',
        requestId: 'req-nf'
      });

      const prevEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'production';
        const boom = await request(app).get('/boom').set('X-Request-Id', 'req-500');
        expect(boom.status).toBe(500);
        expect(boom.body.message).toBe('Something went wrong');
        expect(boom.body.requestId).toBe('req-500');
      } finally {
        process.env.NODE_ENV = prevEnv;
      }

      const metrics = await request(app).get('/metrics');
      expect(metrics.status).toBe(200);
      expect(metrics.text).toContain('can_http_requests_total');
    });
  });

  describe('docs/openapi.js', () => {
    test('generates a valid OpenAPI 3.1.0 specification covering PRR and core API paths', () => {
      const spec = buildOpenApiSpec({ version: '1.0.0' });
      expect(spec.openapi).toBe('3.1.0');
      expect(spec.info.title).toContain('Confidential AI Network');
      expect(spec.paths['/healthz']).toBeDefined();
      expect(spec.paths['/readyz']).toBeDefined();
      expect(spec.paths['/metrics']).toBeDefined();
      expect(spec.paths['/signing/sign']).toBeDefined();
      expect(spec.paths['/can/jcs/jobs']).toBeDefined();
      expect(spec.components.schemas.ErrorEnvelope).toBeDefined();
    });

    test('renders interactive Swagger UI HTML pointing to /api/openapi.json', () => {
      const html = renderApiDocsHtml({ specUrl: '/api/openapi.json' });
      expect(html).toContain('SwaggerUIBundle');
      expect(html).toContain('/api/openapi.json');
      expect(html).toContain('Confidential AI Network');
    });
  });

  describe('middleware/validateRequest.js', () => {
    test('rejects invalid payloads with structured per-field issues and allows valid ones', async () => {
      const noopLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), child() { return this; } };
      const app = express();
      app.use(express.json());
      app.use(createRequestContextMiddleware(noopLogger));
      app.post(
        '/jobs',
        validateRequest({
          allowUnknownBody: false,
          body: {
            contractId: { type: 'string', required: true, minLength: 3 },
            epochs: { type: 'number', min: 1, max: 50 },
            profile: { type: 'string', enum: ['level3', 'level5'] }
          }
        }),
        (req, res) => res.status(201).json({ accepted: req.body })
      );
      app.use(createErrorHandler(noopLogger));

      const invalid = await request(app)
        .post('/jobs')
        .set('X-Request-Id', 'req-schema-1')
        .send({ contractId: 'x', epochs: 99, profile: 'level1', sneaky: true });
      expect(invalid.status).toBe(400);
      expect(invalid.body.code).toBe('VALIDATION_ERROR');
      expect(invalid.body.requestId).toBe('req-schema-1');
      expect(invalid.body.details.issues.map((i) => i.field)).toEqual(
        expect.arrayContaining(['contractId', 'epochs', 'profile', 'sneaky'])
      );

      const valid = await request(app)
        .post('/jobs')
        .send({ contractId: 'CTR-100', epochs: 5, profile: 'level5' });
      expect(valid.status).toBe(201);
      expect(valid.body.accepted.profile).toBe('level5');
    });
  });

  describe('config/secrets.js & middleware/errorSanitizer.js', () => {
    test('fails closed on missing or weak secrets in production and unifies dev defaults', () => {
      expect(getJwtSecret({ NODE_ENV: 'development' })).toBe('dev-secret-key');
      expect(getPlatformSigningSecret({ NODE_ENV: 'test' })).toBe('dev-can-signing-secret');
      expect(getWebhookSecret({ NODE_ENV: 'test' })).toBe('dev-can-webhook-secret');

      expect(() => getJwtSecret({ NODE_ENV: 'production' })).toThrow(/SECURITY_CONFIG_ERROR/);
      expect(() =>
        getJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'too-short' })
      ).toThrow(/at least 32 characters/);

      const strong = 's'.repeat(48);
      expect(getJwtSecret({ NODE_ENV: 'production', JWT_SECRET: strong })).toBe(strong);
    });

    test('redacts internal DB/stack leaks on legacy 5xx JSON responses in production', async () => {
      const noopLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), child() { return this; } };
      const app = express();
      app.use(createRequestContextMiddleware(noopLogger));
      app.use(createErrorSanitizerMiddleware());
      app.get('/legacy-500', (_req, res) => {
        res.status(500).json({
          error: 'Failed',
          message: 'SequelizeDatabaseError: relation "users" does not exist',
          details: 'at /app/backend/routes/foo.js:42',
          stack: 'Error: boom\n    at ...'
        });
      });

      const prev = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'production';
        const res = await request(app).get('/legacy-500').set('X-Request-Id', 'req-san-1');
        expect(res.status).toBe(500);
        expect(res.body.requestId).toBe('req-san-1');
        expect(res.body.stack).toBeUndefined();
        expect(res.body.details).toBe('Internal server error');
        expect(res.body.message).toBe('Internal server error');
      } finally {
        process.env.NODE_ENV = prev;
      }
    });
  });
});
