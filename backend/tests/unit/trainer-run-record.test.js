const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  trainerFailureCode,
  pickTrainingRunMetrics,
} = require('../../../training/tdcTrainingHelpers');

describe('trainer run record', () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'can-run-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('trainerFailureCode returns the last stable code in the log tail', () => {
    const log = path.join(dir, 'runner.log');
    fs.writeFileSync(
      log,
      '[trainer] starting\nRuntimeError: DP_TARGET_UNACHIEVABLE: bad\n[trainer] failed: DP_SPENT_EXCEEDS_CAP: spent 1.2\n'
    );
    expect(trainerFailureCode(log)).toBe(' (DP_SPENT_EXCEEDS_CAP)');
  });

  test('trainerFailureCode is empty for a clean log or a missing file', () => {
    const log = path.join(dir, 'runner.log');
    fs.writeFileSync(log, '[trainer] completed\n');
    expect(trainerFailureCode(log)).toBe('');
    expect(trainerFailureCode(path.join(dir, 'missing.log'))).toBe('');
  });

  test('trainerFailureCode only reads the tail of a large log', () => {
    const log = path.join(dir, 'runner.log');
    fs.writeFileSync(log, `DP_OLD_CODE\n${'x'.repeat(64 * 1024)}\n`);
    expect(trainerFailureCode(log)).toBe('');
  });

  test('provenance keeps evaluation, manifest reference, and the simulated flag', () => {
    const picked = pickTrainingRunMetrics({
      accuracy: 0.9,
      evaluation: { n: 38, ci95: { method: 'wilson', lower: 0.8, upper: 0.97 } },
      runManifest: { file: 'run_manifest.json', sha256: 'ab', modelSha256: 'cd' },
      simulated: true,
      somethingElse: 1,
    });
    expect(picked).toEqual({
      accuracy: 0.9,
      evaluation: { n: 38, ci95: { method: 'wilson', lower: 0.8, upper: 0.97 } },
      runManifest: { file: 'run_manifest.json', sha256: 'ab', modelSha256: 'cd' },
      simulated: true,
    });
  });
});
