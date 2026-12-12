'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  listTimestampedMigrations,
  getMigrationStatus,
  runPendingMigrations
} = require('../../services/migrationRunner');

function makeFakeSequelize() {
  const applied = new Set();
  const calls = [];
  return {
    applied,
    calls,
    getQueryInterface() {
      return {
        mark(name) {
          calls.push(name);
        }
      };
    },
    async query(sql, options = {}) {
      if (/CREATE TABLE IF NOT EXISTS can_schema_migrations/i.test(sql)) {
        return [[], null];
      }
      if (/SELECT name FROM can_schema_migrations/i.test(sql)) {
        return [[...applied].sort().map((name) => ({ name })), null];
      }
      if (/INSERT INTO can_schema_migrations/i.test(sql)) {
        applied.add(options.replacements.name);
        return [[], null];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    }
  };
}

describe('Strict Versioned DB Migration Runner', () => {
  test('lists only timestamped repo migrations in deterministic order', () => {
    const list = listTimestampedMigrations();
    expect(list.length).toBeGreaterThanOrEqual(10);
    const sorted = [...list].sort((a, b) => a.localeCompare(b));
    expect(list).toEqual(sorted);
    expect(list.every((n) => /^\d{8,14}-.+\.js$/.test(n))).toBe(true);
  });

  test('executes pending migrations once in order and is idempotent on re-run', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'can-mig-'));
    try {
      fs.writeFileSync(
        path.join(tmpDir, '20260101000001-first.js'),
        'module.exports = { async up(qi) { qi.mark("first"); } };'
      );
      fs.writeFileSync(
        path.join(tmpDir, '20260102000002-second.js'),
        'module.exports = { async up(qi) { qi.mark("second"); } };'
      );
      fs.writeFileSync(
        path.join(tmpDir, 'non-timestamped-helper.js'),
        'module.exports = {};'
      );

      const seq = makeFakeSequelize();
      const firstRun = await runPendingMigrations(seq, {}, { migrationsDir: tmpDir, logger: { info() {} } });
      expect(firstRun.executed).toEqual(['20260101000001-first.js', '20260102000002-second.js']);
      expect(seq.calls).toEqual(['first', 'second']);

      const status = await getMigrationStatus(seq, { migrationsDir: tmpDir });
      expect(status.pending).toEqual([]);
      expect(status.applied).toEqual(['20260101000001-first.js', '20260102000002-second.js']);

      const secondRun = await runPendingMigrations(seq, {}, { migrationsDir: tmpDir, logger: { info() {} } });
      expect(secondRun.executed).toEqual([]);
      expect(seq.calls).toEqual(['first', 'second']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('fails closed and halts on a malformed migration without recording it as applied', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'can-mig-fail-'));
    try {
      fs.writeFileSync(
        path.join(tmpDir, '20260101000001-bad.js'),
        'module.exports = { async up() { throw new Error("boom"); } };'
      );
      const seq = makeFakeSequelize();
      await expect(
        runPendingMigrations(seq, {}, { migrationsDir: tmpDir, logger: { info() {} } })
      ).rejects.toThrow('boom');
      expect(seq.applied.size).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
