'use strict';

/**
 * Live OpenAPI 3.1.0 specification served at GET /api/openapi.json.
 * Documents the canonical PRR probes, authentication, Ricardian contracts,
 * dual PQC signing, hardware-attested key release, and DP training endpoints.
 */
function buildOpenApiSpec({ version = '1.0.0' } = {}) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Confidential AI Network (CAN) Control Plane API',
      version,
      description:
        'Enterprise confidential AI training & inference control plane with Ricardian contracts, dual classical+ML-DSA PQC signing, AMD SEV-SNP / Intel TDX hardware-attested key release, hybrid ML-KEM-1024 key transport, and differential privacy.',
      license: { name: 'MIT' }
    },
    servers: [{ url: '/api', description: 'Control plane API prefix' }],
    tags: [
      { name: 'Observability', description: 'Liveness, readiness, and Prometheus metrics probes' },
      { name: 'Auth', description: 'Keycloak OIDC, JWT, DID, and wallet authentication' },
      { name: 'Contracts', description: 'Ricardian contract lifecycle & dual PQC signing' },
      { name: 'CAN Key Release', description: 'Attested JCS/CCR key release & Merkle provenance' },
      { name: 'Training & DP', description: 'Confidential training dispatch & DP accounting' }
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT'
        }
      },
      schemas: {
        ErrorEnvelope: {
          type: 'object',
          required: ['error', 'code', 'message'],
          properties: {
            error: { type: 'string' },
            code: { type: 'string', example: 'VALIDATION_ERROR' },
            message: { type: 'string' },
            requestId: { type: ['string', 'null'], format: 'uuid' },
            details: { type: 'object' }
          }
        },
        HealthResponse: {
          type: 'object',
          required: ['status', 'timestamp', 'uptime', 'version'],
          properties: {
            status: { type: 'string', enum: ['healthy'] },
            timestamp: { type: 'string', format: 'date-time' },
            uptime: { type: 'number' },
            version: { type: 'string' },
            requestId: { type: ['string', 'null'] }
          }
        },
        ReadinessResponse: {
          type: 'object',
          required: ['status', 'timestamp', 'checks'],
          properties: {
            status: { type: 'string', enum: ['ready', 'not_ready', 'draining'] },
            timestamp: { type: 'string', format: 'date-time' },
            checks: { type: 'object' },
            requestId: { type: ['string', 'null'] }
          }
        }
      }
    },
    paths: {
      '/healthz': {
        get: {
          tags: ['Observability'],
          summary: 'Liveness probe',
          responses: {
            200: {
              description: 'Process is alive',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/HealthResponse' } }
              }
            }
          }
        }
      },
      '/readyz': {
        get: {
          tags: ['Observability'],
          summary: 'Readiness probe (PostgreSQL + key release profile)',
          responses: {
            200: {
              description: 'Dependencies are ready',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/ReadinessResponse' } }
              }
            },
            503: { description: 'Service is draining or a dependency is unavailable' }
          }
        }
      },
      '/metrics': {
        get: {
          tags: ['Observability'],
          summary: 'Prometheus exposition metrics',
          responses: {
            200: { description: 'Prometheus text format metrics' }
          }
        }
      },
      '/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Authenticate user via IAM / Keycloak',
          responses: {
            200: { description: 'JWT session issued' },
            401: { description: 'Invalid credentials' }
          }
        }
      },
      '/contracts': {
        get: {
          tags: ['Contracts'],
          summary: 'List Ricardian contracts scoped to caller role',
          security: [{ BearerAuth: [] }],
          responses: { 200: { description: 'Contract list' } }
        },
        post: {
          tags: ['Contracts'],
          summary: 'Create a Ricardian AI training contract',
          security: [{ BearerAuth: [] }],
          responses: { 201: { description: 'Contract created' } }
        }
      },
      '/signing/sign': {
        post: {
          tags: ['Contracts'],
          summary: 'Sign contract hash (supports dual1. ECDSA-P256 + ML-DSA-65/87)',
          security: [{ BearerAuth: [] }],
          responses: { 200: { description: 'Signed envelope returned' } }
        }
      },
      '/can/jcs/jobs': {
        post: {
          tags: ['CAN Key Release'],
          summary: 'Create confidential training job & initiate attested owner key release',
          security: [{ BearerAuth: [] }],
          responses: { 201: { description: 'CAN job created' } }
        }
      },
      '/can/provenance/{contractId}': {
        get: {
          tags: ['CAN Key Release'],
          summary: 'Fetch tamper-evident Merkle provenance chain for a contract',
          security: [{ BearerAuth: [] }],
          parameters: [
            { name: 'contractId', in: 'path', required: true, schema: { type: 'string' } }
          ],
          responses: { 200: { description: 'Provenance Merkle tree & receipts' } }
        }
      },
      '/tdc/training/start': {
        post: {
          tags: ['Training & DP'],
          summary: 'Launch confidential / local DP-SGD training job',
          security: [{ BearerAuth: [] }],
          responses: { 200: { description: 'Training execution started' } }
        }
      }
    }
  };
}

module.exports = {
  buildOpenApiSpec
};
