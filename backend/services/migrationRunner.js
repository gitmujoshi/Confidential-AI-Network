'use strict';

/**
 * Deterministic versioned database migration runner.
 *
 * Replaces ad-hoc `sequelize.sync()` in production when `DB_USE_MIGRATIONS=true`.
 * Only executes timestamped Sequelize migrations (`YYYYMMDD*-*.js`) in strict
 * lexicographical order and records every applied file in `can_schema_migrations`.
 */

const fs = require('fs');
const path = require('path');

const TIMESTAMPED_MIGRATION_RE = /^\d{8,14}-.+\.js$/;
const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, '../migrations');

function listTimestampedMigrations(migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  if (!fs.existsSync(migrationsDir)) return [];
  return fs
    .readdirSync(migrationsDir)
    .filter((name) => TIMESTAMPED_MIGRATION_RE.test(name))
    .sort((a, b) => a.localeCompare(b));
}

async function ensureMigrationsTable(sequelize) {
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS can_schema_migrations (
      name VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function getAppliedMigrationNames(sequelize) {
  await ensureMigrationsTable(sequelize);
  const [rows] = await sequelize.query('SELECT name FROM can_schema_migrations ORDER BY name ASC;');
  return new Set((rows || []).map((r) => r.name));
}

async function getMigrationStatus(sequelize, { migrationsDir = DEFAULT_MIGRATIONS_DIR } = {}) {
  const all = listTimestampedMigrations(migrationsDir);
  const appliedSet = await getAppliedMigrationNames(sequelize);
  const applied = all.filter((name) => appliedSet.has(name));
  const pending = all.filter((name) => !appliedSet.has(name));
  return { total: all.length, applied, pending };
}

async function runPendingMigrations(
  sequelize,
  Sequelize,
  { migrationsDir = DEFAULT_MIGRATIONS_DIR, logger = console } = {}
) {
  const status = await getMigrationStatus(sequelize, { migrationsDir });
  const executed = [];

  for (const filename of status.pending) {
    const fullPath = path.join(migrationsDir, filename);
    const migration = require(fullPath);
    if (typeof migration.up !== 'function') {
      throw new Error(`Migration ${filename} does not export an up(queryInterface, Sequelize) function`);
    }

    const queryInterface = sequelize.getQueryInterface();
    logger.info?.(`Applying migration ${filename}`);
    await migration.up(queryInterface, Sequelize);
    await sequelize.query(
      'INSERT INTO can_schema_migrations (name) VALUES (:name) ON CONFLICT (name) DO NOTHING;',
      { replacements: { name: filename } }
    );
    executed.push(filename);
  }

  return {
    total: status.total,
    alreadyApplied: status.applied.length,
    executed
  };
}

module.exports = {
  TIMESTAMPED_MIGRATION_RE,
  listTimestampedMigrations,
  ensureMigrationsTable,
  getAppliedMigrationNames,
  getMigrationStatus,
  runPendingMigrations
};
