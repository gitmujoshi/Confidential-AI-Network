#!/usr/bin/env node
'use strict';

/**
 * Hermetic repository hygiene & Google-style doc gate
 * (run locally via `npm run verify:hygiene` and in CI).
 * Checks:
 *  1. Required root metadata files (LICENSE, .nvmrc)
 *  2. Zero forbidden tracked artifacts (contracts-backup.js, test-report.html)
 *  3. Zero hardcoded personal developer usernames/home paths in active source & docs
 *  4. Across ALL active Markdown files (excluding archive/ and vendor/build dirs):
 *     - Zero broken relative file links
 *     - Zero broken internal or cross-file `#anchor` links (exact GitHub slugger)
 *     - Zero unclosed triple-backtick code fences
 *     - Single-H1 discipline (missing or multiple `# ` titles outside blog posts)
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const failures = [];

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'build',
  'dist',
  'coverage',
  'archive',
  '_site',
  '.venv-mlx',
  '.venv-native',
  '__pycache__',
  'target'
]);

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
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/ /g, '-');
}

function collectMarkdownFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectMarkdownFiles(full, out);
    } else if (entry.name.endsWith('.md')) {
      out.push(full);
    }
  }
  return out;
}

function extractSlugs(content) {
  const slugCounts = new Map();
  const validSlugs = new Set();
  let inFence = false;

  for (const line of content.split(/\r?\n/)) {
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
  return { validSlugs, unclosedFence: inFence };
}

function verifyAllMarkdownDocs() {
  const mdFiles = collectMarkdownFiles(ROOT);
  const slugCache = new Map();

  for (const full of mdFiles) {
    const rel = path.relative(ROOT, full);
    const content = fs.readFileSync(full, 'utf8');
    const { validSlugs, unclosedFence } = extractSlugs(content);
    slugCache.set(full, validSlugs);
    if (unclosedFence) {
      failures.push(`${rel}: unclosed triple-backtick code fence`);
    }
  }

  for (const full of mdFiles) {
    const rel = path.relative(ROOT, full);
    const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
    let inFence = false;
    let inFrontmatter = lines[0] && lines[0].trim() === '---';
    let h1Count = 0;

    lines.forEach((line, idx) => {
      if (idx > 0 && inFrontmatter && line.trim() === '---') {
        inFrontmatter = false;
        return;
      }
      if (inFrontmatter) return;
      if (/^```/.test(line.trim())) {
        inFence = !inFence;
        return;
      }
      if (inFence) return;

      if (/^#\s+/.test(line)) h1Count += 1;

      const linkRe = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
      let m;
      while ((m = linkRe.exec(line)) !== null) {
        const target = m[1];
        if (/^(https?:|mailto:|tel:|data:|javascript:|{{)/i.test(target)) continue;

        if (target.startsWith('#')) {
          const anchor = target.slice(1);
          if (!slugCache.get(full).has(anchor)) {
            failures.push(`${rel}:${idx + 1} broken internal anchor #${anchor}`);
          }
          continue;
        }

        const [filePart, anchorPart] = target.split('#');
        if (!filePart || filePart.startsWith('/')) continue;
        const resolved = path.resolve(path.dirname(full), decodeURIComponent(filePart));
        if (!fs.existsSync(resolved)) {
          failures.push(`${rel}:${idx + 1} broken relative link ${target}`);
        } else if (anchorPart && resolved.endsWith('.md') && fs.statSync(resolved).isFile()) {
          const targetSlugs =
            slugCache.get(resolved) || extractSlugs(fs.readFileSync(resolved, 'utf8')).validSlugs;
          if (!targetSlugs.has(anchorPart)) {
            failures.push(`${rel}:${idx + 1} broken cross-file anchor ${target}`);
          }
        }
      }
    });

    if (!rel.startsWith('docs/blogs/')) {
      if (h1Count === 0) failures.push(`${rel}: missing top-level H1 (# Title)`);
      if (h1Count > 1) failures.push(`${rel}: multiple H1 headings (${h1Count}); use ## for sections`);
    }
  }

  return mdFiles.length;
}

function scanForHardcodedPaths(dirRel, patterns) {
  const start = path.join(ROOT, dirRel);
  if (!fs.existsSync(start)) return;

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
      if (SKIP_DIRS.has(entry.name)) continue;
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

// 3. Full active Markdown documentation verification
const docCount = verifyAllMarkdownDocs();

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
  console.error(`❌ Repository hygiene check failed (${failures.length} issue(s)):`);
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log(
  `✅ Repository hygiene check passed (LICENSE, .nvmrc, ${docCount} active Markdown docs verified for links/anchors/fences/H1, zero hardcoded paths)`
);
