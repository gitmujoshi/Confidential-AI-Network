const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const {
  verifyTdxQuote,
  TDX_SIGNED_LEN,
  TDX_TEE_TYPE,
  TDX_QUOTE_VERSION,
  TDX_ATT_KEY_ECDSA_P256,
} = require('../../services/tdxQuote');
const { verifySevSnpQuote, REPORT_SIZE, SIGNED_LEN } = require('../../services/sevSnpQuote');
const { verifyOwnerEvidence } = require('../../services/ownerVerifier');
const { computeReportDataBinding } = require('../../services/reportBinding');
const pqc = require('../../services/pqc');

function opensslP256Chain(dir) {
  const run = (args) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });
  run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'root.key']);
  run(['req', '-x509', '-new', '-key', 'root.key', '-subj', '/CN=Intel-TDX-Root', '-days', '1', '-out', 'root.pem']);
  run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'inter.key']);
  run(['req', '-new', '-key', 'inter.key', '-subj', '/CN=Intel-PCK-CA', '-out', 'inter.csr']);
  run(['x509', '-req', '-in', 'inter.csr', '-CA', 'root.pem', '-CAkey', 'root.key', '-CAcreateserial', '-days', '1', '-out', 'inter.pem']);
  run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'pck.key']);
  run(['req', '-new', '-key', 'pck.key', '-subj', '/CN=Intel-PCK-Leaf', '-out', 'pck.csr']);
  run(['x509', '-req', '-in', 'pck.csr', '-CA', 'inter.pem', '-CAkey', 'inter.key', '-CAcreateserial', '-days', '1', '-out', 'pck.pem']);
}

function derToRaw(der, size) {
  let off = 2;
  if (der[1] & 0x80) off = 2 + (der[1] & 0x7f);
  const readInt = () => {
    const len = der[off + 1];
    let val = der.subarray(off + 2, off + 2 + len);
    off += 2 + len;
    while (val.length > size && val[0] === 0) val = val.subarray(1);
    const out = Buffer.alloc(size);
    val.copy(out, size - val.length);
    return out;
  };
  return Buffer.concat([readInt(), readInt()]);
}

function buildSignedTdxQuote({ pckKey, mrtdHex, reportDataHex, debug = false }) {
  const buf = Buffer.alloc(TDX_SIGNED_LEN + 4 + 64);
  buf.writeUInt16LE(TDX_QUOTE_VERSION, 0);
  buf.writeUInt16LE(TDX_ATT_KEY_ECDSA_P256, 2);
  buf.writeUInt32LE(TDX_TEE_TYPE, 4);
  if (debug) {
    buf.writeUInt32LE(1, 160); // TD_ATTRIBUTES bit 0 = DEBUG
  }
  if (mrtdHex) {
    Buffer.from(mrtdHex, 'hex').copy(buf, 184);
  }
  if (reportDataHex) {
    Buffer.from(reportDataHex, 'hex').copy(buf, 568);
  }
  buf.writeUInt32LE(64, TDX_SIGNED_LEN);
  const der = crypto.sign('sha256', buf.subarray(0, TDX_SIGNED_LEN), pckKey);
  const rawSig = derToRaw(der, 32);
  rawSig.copy(buf, TDX_SIGNED_LEN + 4);
  return buf;
}

describe('Intel TDX v4 quote verifier & nonce-bound report_data', () => {
  const prevRoot = process.env.TDX_ROOT_CA_PEM;

  afterEach(() => {
    if (prevRoot === undefined) delete process.env.TDX_ROOT_CA_PEM;
    else process.env.TDX_ROOT_CA_PEM = prevRoot;
  });

  it('verifies a genuine Intel TDX v4 quote against a pinned root CA and rejects tampering or debug mode', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdx-quote-'));
    opensslP256Chain(dir);
    const rootCaPem = fs.readFileSync(path.join(dir, 'root.pem'), 'utf8');
    const intermediatePem = fs.readFileSync(path.join(dir, 'inter.pem'), 'utf8');
    const pckCertPem = fs.readFileSync(path.join(dir, 'pck.pem'), 'utf8');
    const pckKey = crypto.createPrivateKey(fs.readFileSync(path.join(dir, 'pck.key')));

    const mrtdHex = 'ab'.repeat(48);
    const reportDataHex = computeReportDataBinding({
      nonces: { tdp1: 'nonce-1', tdc1: 'nonce-2' },
      pkCcr: 'hybrid1.pk.sample',
    });

    const goodBuf = buildSignedTdxQuote({ pckKey, mrtdHex, reportDataHex, debug: false });
    const good = verifyTdxQuote(
      { quote: goodBuf.toString('base64'), pckCertPem, intermediatePem },
      { rootCaPem },
    );
    expect(good.ok).toBe(true);
    expect(good.quote.mode).toBe('intel-tdx');
    expect(good.quote.mrtd).toBe(mrtdHex);
    expect(good.quote.reportData).toBe(reportDataHex);
    expect(good.quote.debugEnabled).toBe(false);

    // Unpinned root fails closed
    delete process.env.TDX_ROOT_CA_PEM;
    const unpinned = verifyTdxQuote({ quote: goodBuf.toString('base64'), pckCertPem, intermediatePem });
    expect(unpinned.ok).toBe(false);
    expect(unpinned.code).toBe('TDX_ROOT_UNPINNED');

    // Tampered MRTD fails signature check
    const tampered = Buffer.from(goodBuf);
    tampered[184] ^= 0xff;
    const badSig = verifyTdxQuote(
      { quote: tampered.toString('base64'), pckCertPem, intermediatePem },
      { rootCaPem },
    );
    expect(badSig.ok).toBe(false);
    expect(badSig.code).toBe('TDX_QUOTE_SIGNATURE');

    // Debug-enabled TDX guest fails closed
    const debugBuf = buildSignedTdxQuote({ pckKey, mrtdHex, reportDataHex, debug: true });
    const debugRes = verifyTdxQuote(
      { quote: debugBuf.toString('base64'), pckCertPem, intermediatePem },
      { rootCaPem },
    );
    expect(debugRes.ok).toBe(false);
    expect(debugRes.code).toBe('DEBUG_REFUSED');
  });

  it('ownerVerifier validates Intel TDX quote with MRTD reference and nonce+pkCcr report_data binding', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdx-owner-'));
    opensslP256Chain(dir);
    process.env.TDX_ROOT_CA_PEM = fs.readFileSync(path.join(dir, 'root.pem'), 'utf8');
    const intermediatePem = fs.readFileSync(path.join(dir, 'inter.pem'), 'utf8');
    const pckCertPem = fs.readFileSync(path.join(dir, 'pck.pem'), 'utf8');
    const pckKey = crypto.createPrivateKey(fs.readFileSync(path.join(dir, 'pck.key')));

    const mrtdHex = 'cd'.repeat(48);
    const nonceBundle = { 'user:2': 'n-tdp', 'user:1': 'n-tdc' };
    const pkCcr = 'hybrid1.pk.test-guest';
    const reportDataHex = computeReportDataBinding({ nonces: nonceBundle, pkCcr });
    const quoteBuf = buildSignedTdxQuote({ pckKey, mrtdHex, reportDataHex, debug: false });

    const ok = await verifyOwnerEvidence({
      profile: 'production',
      evidence: {
        format: 'INTEL_TDX',
        quote: quoteBuf.toString('base64'),
        pckCertPem,
        intermediatePem,
        nonceBundle,
        pkCcr,
      },
      referenceValues: { measurement: mrtdHex },
    });
    expect(ok.verified).toBe(true);
    expect(ok.reportFormat).toBe('INTEL_TDX');
    expect(ok.teeType).toBe('tdx');

    // Swapped pkCcr breaks report_data binding
    await expect(
      verifyOwnerEvidence({
        profile: 'production',
        evidence: {
          format: 'INTEL_TDX',
          quote: quoteBuf.toString('base64'),
          pckCertPem,
          intermediatePem,
          nonceBundle,
          pkCcr: 'hybrid1.pk.attacker-key',
        },
        referenceValues: { measurement: mrtdHex },
      }),
    ).rejects.toMatchObject({ code: 'REPORT_UNBOUND' });
  });

  it('matches Python guest_key.py hybrid1. ML-KEM-768 + X25519 and azure_guest_quote.py report_data binding byte-for-byte', async () => {
    const repoRoot = path.resolve(__dirname, '../../..');
    const guestKeyPy = path.join(repoRoot, 'backend/local-training/guest_key.py');

    // Cross-language hybrid1: Python generates keypair -> Node seals -> Python opens
    const pyKp = JSON.parse(execFileSync('python3', [guestKeyPy, 'keygen-hybrid'], { encoding: 'utf8' }));
    const dek = crypto.randomBytes(32);
    const sealed = await pqc.hybridSeal({ recipientPublicKey: pyKp.hybridPublicKey, plaintext: dek });
    const openedB64 = execFileSync('python3', [guestKeyPy, 'open-stdin'], {
      input: JSON.stringify({
        privateKey: pyKp.privateKey,
        mlkemSecretKey: pyKp.mlkemSecretKey,
        wrappedKey: sealed,
      }),
      encoding: 'utf8',
    });
    expect(Buffer.from(openedB64, 'base64url').equals(dek)).toBe(true);

    // Cross-language report_data binding parity
    const nodeHex = computeReportDataBinding({
      nonces: { z: '2', a: '1' },
      pkCcr: pyKp.hybridPublicKey,
    });
    const pyHex = execFileSync(
      'python3',
      [
        '-c',
        `import sys; sys.path.insert(0, ${JSON.stringify(path.join(repoRoot, 'training'))}); ` +
          `import azure_guest_quote as q; ` +
          `print(q.compute_report_data_binding({"a":"1","z":"2"}, ${JSON.stringify(pyKp.hybridPublicKey)}).hex())`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(pyHex).toBe(nodeHex);
  });

  it('extracts SEV-SNP GUEST_POLICY debug bit (bit 19) and refuses debug-enabled guests in ownerVerifier', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sev-debug-'));
    const run = (args) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });
    run(['ecparam', '-name', 'secp384r1', '-genkey', '-noout', '-out', 'ark.key']);
    run(['req', '-x509', '-new', '-key', 'ark.key', '-subj', '/CN=ARK', '-days', '1', '-out', 'ark.pem']);
    run(['ecparam', '-name', 'secp384r1', '-genkey', '-noout', '-out', 'ask.key']);
    run(['req', '-new', '-key', 'ask.key', '-subj', '/CN=ASK', '-out', 'ask.csr']);
    run(['x509', '-req', '-in', 'ask.csr', '-CA', 'ark.pem', '-CAkey', 'ark.key', '-CAcreateserial', '-days', '1', '-out', 'ask.pem']);
    run(['ecparam', '-name', 'secp384r1', '-genkey', '-noout', '-out', 'vcek.key']);
    run(['req', '-new', '-key', 'vcek.key', '-subj', '/CN=VCEK', '-out', 'vcek.csr']);
    run(['x509', '-req', '-in', 'vcek.csr', '-CA', 'ask.pem', '-CAkey', 'ask.key', '-CAcreateserial', '-days', '1', '-out', 'vcek.pem']);

    const arkPem = fs.readFileSync(path.join(dir, 'ark.pem'), 'utf8');
    const askPem = fs.readFileSync(path.join(dir, 'ask.pem'), 'utf8');
    const vcekPem = fs.readFileSync(path.join(dir, 'vcek.pem'), 'utf8');
    const vcekKey = crypto.createPrivateKey(fs.readFileSync(path.join(dir, 'vcek.key')));

    const report = Buffer.alloc(REPORT_SIZE);
    report.writeUInt32LE(3, 0);
    report.writeUInt32LE(1 << 19, 0x08); // GUEST_POLICY DEBUG bit = 1
    report.writeUInt32LE(1, 0x34);
    const der = crypto.sign('sha384', report.subarray(0, SIGNED_LEN), vcekKey);
    const raw = derToRaw(der, 48);
    const le = (be) => {
      const out = Buffer.alloc(72);
      for (let i = 0; i < be.length; i += 1) out[i] = be[be.length - 1 - i];
      return out;
    };
    le(raw.subarray(0, 48)).copy(report, 0x2a0);
    le(raw.subarray(48)).copy(report, 0x2a0 + 72);

    const verified = verifySevSnpQuote({ report: report.toString('base64'), vcekPem, askPem }, { arkPem });
    expect(verified.ok).toBe(true);
    expect(verified.quote.debugEnabled).toBe(true);

    const prevArk = process.env.SEV_SNP_ARK_PEM;
    process.env.SEV_SNP_ARK_PEM = arkPem;
    try {
      await expect(
        verifyOwnerEvidence({
          profile: 'production',
          evidence: {
            format: 'SEV_SNP',
            report: report.toString('base64'),
            vcekPem,
            askPem,
          },
        }),
      ).rejects.toMatchObject({ code: 'DEBUG_REFUSED' });
    } finally {
      if (prevArk === undefined) delete process.env.SEV_SNP_ARK_PEM;
      else process.env.SEV_SNP_ARK_PEM = prevArk;
    }
  });
});
