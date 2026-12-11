'use strict';

const DURATION_BUCKETS_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

function escapeLabelValue(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/"/g, '\\"');
}

function normalizeRouteLabel(req) {
  if (req.route && req.route.path) {
    const base = req.baseUrl || '';
    return `${base}${req.route.path}`;
  }
  const raw = (req.originalUrl || req.url || '/').split('?')[0];
  // Collapse UUIDs and numeric IDs to prevent high-cardinality label explosion
  return raw
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
    .replace(/\/\d+(?=\/|$)/g, '/:id');
}

class MetricsRegistry {
  constructor() {
    /** @type {Map<string, number>} */
    this.httpRequests = new Map();
    /** @type {Map<string, number>} */
    this.keyReleaseDecisions = new Map();
    /** @type {{ buckets: number[], count: number, sum: number }} */
    this.httpDuration = {
      buckets: new Array(DURATION_BUCKETS_SECONDS.length).fill(0),
      count: 0,
      sum: 0
    };
  }

  reset() {
    this.httpRequests = new Map();
    this.keyReleaseDecisions = new Map();
    this.httpDuration = {
      buckets: new Array(DURATION_BUCKETS_SECONDS.length).fill(0),
      count: 0,
      sum: 0
    };
  }

  recordHttpRequest({ method, route, statusCode, durationSeconds }) {
    const statusClass = `${Math.floor(Number(statusCode || 500) / 100)}xx`;
    const key = `${String(method || 'GET').toUpperCase()}|${route}|${statusClass}`;
    this.httpRequests.set(key, (this.httpRequests.get(key) || 0) + 1);

    const d = Number(durationSeconds);
    if (Number.isFinite(d) && d >= 0) {
      this.httpDuration.count += 1;
      this.httpDuration.sum += d;
      for (let i = 0; i < DURATION_BUCKETS_SECONDS.length; i += 1) {
        if (d <= DURATION_BUCKETS_SECONDS[i]) {
          this.httpDuration.buckets[i] += 1;
        }
      }
    }
  }

  recordKeyReleaseDecision(outcome, reason = 'OK') {
    const key = `${String(outcome || 'unknown')}|${String(reason || 'NONE')}`;
    this.keyReleaseDecisions.set(key, (this.keyReleaseDecisions.get(key) || 0) + 1);
  }

  renderPrometheus() {
    const lines = [];
    const mem = process.memoryUsage();

    lines.push('# HELP can_process_uptime_seconds Process uptime in seconds.');
    lines.push('# TYPE can_process_uptime_seconds gauge');
    lines.push(`can_process_uptime_seconds ${process.uptime().toFixed(3)}`);

    lines.push('# HELP can_process_resident_memory_bytes Resident set size in bytes.');
    lines.push('# TYPE can_process_resident_memory_bytes gauge');
    lines.push(`can_process_resident_memory_bytes ${mem.rss}`);

    lines.push('# HELP can_process_heap_used_bytes V8 heap used in bytes.');
    lines.push('# TYPE can_process_heap_used_bytes gauge');
    lines.push(`can_process_heap_used_bytes ${mem.heapUsed}`);

    lines.push('# HELP can_http_requests_total Total HTTP requests handled.');
    lines.push('# TYPE can_http_requests_total counter');
    for (const [key, count] of this.httpRequests.entries()) {
      const [method, route, statusClass] = key.split('|');
      lines.push(
        `can_http_requests_total{method="${escapeLabelValue(method)}",route="${escapeLabelValue(
          route
        )}",status_class="${escapeLabelValue(statusClass)}"} ${count}`
      );
    }

    lines.push('# HELP can_http_request_duration_seconds HTTP request latency histogram.');
    lines.push('# TYPE can_http_request_duration_seconds histogram');
    for (let i = 0; i < DURATION_BUCKETS_SECONDS.length; i += 1) {
      lines.push(
        `can_http_request_duration_seconds_bucket{le="${DURATION_BUCKETS_SECONDS[i]}"} ${this.httpDuration.buckets[i]}`
      );
    }
    lines.push(`can_http_request_duration_seconds_bucket{le="+Inf"} ${this.httpDuration.count}`);
    lines.push(`can_http_request_duration_seconds_sum ${this.httpDuration.sum.toFixed(6)}`);
    lines.push(`can_http_request_duration_seconds_count ${this.httpDuration.count}`);

    lines.push('# HELP can_key_release_decisions_total Key release policy outcomes.');
    lines.push('# TYPE can_key_release_decisions_total counter');
    for (const [key, count] of this.keyReleaseDecisions.entries()) {
      const [outcome, reason] = key.split('|');
      lines.push(
        `can_key_release_decisions_total{outcome="${escapeLabelValue(
          outcome
        )}",reason="${escapeLabelValue(reason)}"} ${count}`
      );
    }

    return `${lines.join('\n')}\n`;
  }
}

const metricsRegistry = new MetricsRegistry();

function createMetricsMiddleware(registry = metricsRegistry) {
  return function metricsMiddleware(req, res, next) {
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const elapsedSec = Number(process.hrtime.bigint() - startNs) / 1e9;
      registry.recordHttpRequest({
        method: req.method,
        route: normalizeRouteLabel(req),
        statusCode: res.statusCode,
        durationSeconds: elapsedSec
      });
    });
    next();
  };
}

module.exports = {
  MetricsRegistry,
  metricsRegistry,
  createMetricsMiddleware,
  normalizeRouteLabel
};
