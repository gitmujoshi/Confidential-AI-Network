'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const pqc = require('../../services/pqc');

const RUST_BIN = path.resolve(__dirname, '../../../rust/can-guest-agent/target/debug/can-guest-agent');
const PYTHON_SCRIPT = path.resolve(__dirname, '../../local-training/guest_key.py');

const hasRustBin = fs.existsSync(RUST_BIN);
const describeIfRust = hasRustBin ? describe : describe.skip;

describeIfRust('3-way Cross-Language PQC Parity (Node <-> Rust can-guest-agent <-> Python)', () => {
  test('hybrid1. (ML-KEM-768 + X25519): Rust keygen -> Node seal -> Rust & Python open', async () => {
    const kp = JSON.parse(execFileSync(RUST_BIN, ['keygen-hybrid'], { encoding: 'utf8' }));
    expect(kp.hybridPublicKey.startsWith('hybrid1.pk.')).toBe(true);
    expect(kp.profile).toBe('level3');

    const dek = crypto.randomBytes(32);
    const wrapped = await pqc.hybridSeal({
      recipientPublicKey: kp.hybridPublicKey,
      plaintext: dek
    });
    expect(wrapped.startsWith('hybrid1.')).toBe(true);

    const openPayload = JSON.stringify({
      privateKey: kp.privateKey,
      mlkemSecretKey: kp.mlkemSecretKey,
      wrappedKey: wrapped
    });

    const rustOpened = Buffer.from(
      execFileSync(RUST_BIN, ['open-stdin'], { encoding: 'utf8', input: openPayload }).trim(),
      'base64url'
    );
    expect(rustOpened.equals(dek)).toBe(true);

    const pyOpened = Buffer.from(
      execFileSync('python3', [PYTHON_SCRIPT, 'open-stdin'], {
        encoding: 'utf8',
        input: openPayload
      }).trim(),
      'base64url'
    );
    expect(pyOpened.equals(dek)).toBe(true);
  });

  test('hybrid2. (ML-KEM-1024 + X25519): Rust keygen -> Node seal -> Rust & Python open', async () => {
    const kp = JSON.parse(execFileSync(RUST_BIN, ['keygen-hybrid2'], { encoding: 'utf8' }));
    expect(kp.hybridPublicKey.startsWith('hybrid2.pk.')).toBe(true);
    expect(kp.profile).toBe('level5');

    const dek = crypto.randomBytes(32);
    const wrapped = await pqc.hybrid2Seal({
      recipientPublicKey: kp.hybridPublicKey,
      plaintext: dek
    });
    expect(wrapped.startsWith('hybrid2.')).toBe(true);

    const openPayload = JSON.stringify({
      privateKey: kp.privateKey,
      mlkemSecretKey: kp.mlkemSecretKey,
      wrappedKey: wrapped
    });

    const rustOpened = Buffer.from(
      execFileSync(RUST_BIN, ['open-stdin'], { encoding: 'utf8', input: openPayload }).trim(),
      'base64url'
    );
    expect(rustOpened.equals(dek)).toBe(true);

    const pyOpened = Buffer.from(
      execFileSync('python3', [PYTHON_SCRIPT, 'open-stdin'], {
        encoding: 'utf8',
        input: openPayload
      }).trim(),
      'base64url'
    );
    expect(pyOpened.equals(dek)).toBe(true);
  });

  test('bind-report-data produces deterministic 64-byte SHA-512 hex digest', () => {
    const hex = execFileSync(RUST_BIN, ['bind-report-data', 'nonce-xyz', 'hybrid2.pk.test'], {
      encoding: 'utf8'
    }).trim();
    const expected = crypto
      .createHash('sha512')
      .update('CAN-REPORT-DATA-v1|nonce-xyz|hybrid2.pk.test')
      .digest('hex');
    expect(hex).toBe(expected);
    expect(hex).toHaveLength(128);
  });
});
