#!/usr/bin/env node
'use strict';

/**
 * Hermetic repository hygiene gate (run locally via `npm run verify:hygiene` and in CI).
 * Checks:
 *  1. Required root metadata files (LICENSE, .nvmrc)
 *  2. Zero forbidden tracked artifacts (contracts-backup.js, test-report.html)
 *  3. Zero hardcoded personal developer usernames/home paths in active source & docs
 *  4. Valid internal Markdown anchor links in README.md and docs/DEVELOPER_GUIDE.md
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const failures = [];

function checkExists(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) {
    failures.push(`Missing required file: ${relPath}`);
  }
}

function checkAbsent(relPath) {
  const full = path.join(ROOT, relPath);
  if (fs.existsSync(full)) {
    failures.push(`Forbidden artifact present in active tree: ${relPath}`);
  }
}

function githubSlug(headingText) {
  return headingText
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

function verifyMarkdownAnchors(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return;
  const content = fs.readFileSync(full, 'utf8');
  const lines = content.split(/\r?\n/);

  const slugCounts = new Map();
  const validSlugs = new Set();
  let inFence = false;

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      const base = githubSlug(headingMatch[1]);
      const count = slugCounts.get(base) || 0;
      slugCounts.set(base, count + 1);
      validSlugs.add(count === 0 ? base : `${base}-${count}`);
    }
  }

  inFence = false;
  lines.forEach((line, idx) => {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const linkRe = /\[[^\]]+\]\(#([^)]+)\)/g;
    let m;
    while ((m = linkRe.exec(line)) !== null) {
      const target = m[1];
      if (!validSlugs.has(target)) {
        failures.push(`${relPath}:${idx + 1} broken internal anchor #${target}`);
      }
    }
  });
}

function scanForHardcodedPaths(dirRel, patterns) {
  const start = path.join(ROOT, dirRel);
  if (!fs.existsSync(start)) return;
  const skipDirs = new Set([
    'node_modules',
    '.git',
    'build',
    'dist',
    'coverage',
    'archive',
    '.venv-mlx',
    '.venv-native',
    '__pycache__',
    'target'
  ]);

  function checkFile(full) {
    const rel = path.relative(ROOT, full);
    if (rel === 'scripts/verify-repo-hygiene.js') return;
    const text = fs.readFileSync(full, 'utf8');
    for (const { regex, label } of patterns) {
      if (regex.test(text)) {
        failures.push(`Hardcoded ${label} found in ${rel}`);
      }
    }
  }

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skipDirs.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(js|jsx|ts|tsx|py|md|yml|yaml|sh|json|rs|toml)$/i.test(entry.name)) {
        checkFile(full);
      }
    }
  }

  if (fs.statSync(start).isDirectory()) {
    walk(start);
  } else {
    checkFile(start);
  }
}

// 1. Required root files
checkExists('LICENSE');
checkExists('.nvmrc');

// 2. Forbidden legacy artifacts
checkAbsent('backend/routes/contracts-backup.js');
checkAbsent('backend/test-report.html');

// 3. Markdown internal anchor verification
verifyMarkdownAnchors('README.md');
verifyMarkdownAnchors('docs/DEVELOPER_GUIDE.md');

// 4. Hardcoded personal paths / DB usernames in active trees
const forbiddenPatterns = [
  { regex: /\/Users\/mukeshjoshi\b/, label: 'local home path' },
  { regex: /-U\s+mukeshjoshi\b/, label: 'local Postgres username' }
];
scanForHardcodedPaths('backend/config', forbiddenPatterns);
scanForHardcodedPaths('backend/routes', forbiddenPatterns);
scanForHardcodedPaths('backend/services', forbiddenPatterns);
scanForHardcodedPaths('frontend/src', forbiddenPatterns);
scanForHardcodedPaths('docs/getting-started', forbiddenPatterns);
scanForHardcodedPaths('docs/DEVELOPER_GUIDE.md', forbiddenPatterns);

if (failures.length > 0) {
  console.error('❌ Repository hygiene check failed:');
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log('✅ Repository hygiene check passed (LICENSE, .nvmrc, anchors, zero hardcoded paths)');
