const { execFileSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');

const pqc = require('../../services/pqc');
const dual = require('../../services/dualContractSigning');
const signingKeyService = require('../../services/signingKeyService');
const { generateHpkeKeyPair } = require('../../services/hpke');

const GUEST_KEY_PY = path.resolve(__dirname, '../../local-training/guest_key.py');

describe('Phase 4: CNSA 2.0 / Level 5 PQC (ML-KEM-1024 + ML-DSA-87) & Dual Contract Signing', () => {
  test('pqcProfile defaults to level3 and honors level5 / cnsa2 aliases', () => {
    expect(pqc.pqcProfile({})).toBe('level3');
    expect(pqc.pqcProfile({ CAN_PQC_PROFILE: 'level5' })).toBe('level5');
    expect(pqc.pqcProfile({ CAN_PQC_PROFILE: 'cnsa2' })).toBe('level5');
    expect(pqc.pqcProfile({ CAN_PQC_PROFILE: 'CNSA-2.0' })).toBe('level5');
  });

  test('hybrid2 (X25519 + ML-KEM-1024 + HKDF-SHA384) round-trip and auto dispatch', async () => {
    const x = generateHpkeKeyPair();
    const kem = await pqc.generateMlKem1024();
    const pub = pqc.hybrid2PublicKey(x.publicKey, kem.publicKey);
    expect(pub.startsWith('hybrid2.pk.')).toBe(true);

    const dek = crypto.randomBytes(32);
    const wrapped = await pqc.hybridSealAuto({ recipientPublicKey: pub, plaintext: dek });
    expect(wrapped.startsWith('hybrid2.')).toBe(true);

    const unwrapped = await pqc.hybridOpenAuto({
      recipientPrivateKey: x.privateKey,
      mlkemSecretKey: kem.secretKey,
      encapsulated: wrapped,
    });
    expect(unwrapped.equals(dek)).toBe(true);
  });

  test('hybrid2 cross-language parity: Node seals with @noble ml_kem1024, Python guest_key.py opens', async () => {
    const pyKeygen = JSON.parse(
      execFileSync('python3', [GUEST_KEY_PY, 'keygen-hybrid2'], { encoding: 'utf8' }),
    );
    expect(pyKeygen.hybridPublicKey.startsWith('hybrid2.pk.')).toBe(true);
    expect(pyKeygen.profile).toBe('level5');

    const dek = crypto.randomBytes(32);
    const wrappedByNode = await pqc.hybrid2Seal({
      recipientPublicKey: pyKeygen.hybridPublicKey,
      plaintext: dek,
    });
    expect(wrappedByNode.startsWith('hybrid2.')).toBe(true);

    const openedB64 = execFileSync('python3', [GUEST_KEY_PY, 'open-stdin'], {
      input: JSON.stringify({
        privateKey: pyKeygen.privateKey,
        mlkemSecretKey: pyKeygen.mlkemSecretKey,
        wrappedKey: wrappedByNode,
      }),
      encoding: 'utf8',
    }).trim();

    expect(Buffer.from(openedB64, 'base64url').equals(dek)).toBe(true);
  });

  test('ML-DSA-87 raw sign/verify and auto dispatch alongside ML-DSA-65', async () => {
    const kp65 = await pqc.generateMlDsaForProfile({ CAN_PQC_PROFILE: 'level3' });
    const kp87 = await pqc.generateMlDsaForProfile({ CAN_PQC_PROFILE: 'level5' });
    expect(kp65.algorithm).toBe('ML-DSA-65');
    expect(kp87.algorithm).toBe('ML-DSA-87');

    const msg = Buffer.from('canonical-ricardian-contract-payload');
    const sig65 = await pqc.signMlDsaRaw({
      algorithm: kp65.algorithm,
      message: msg,
      secretKey: kp65.secretKey,
    });
    const sig87 = await pqc.signMlDsaRaw({
      algorithm: kp87.algorithm,
      message: msg,
      secretKey: kp87.secretKey,
    });

    expect(
      await pqc.verifyMlDsaAuto({
        algorithm: 'ML-DSA-65',
        message: msg,
        signature: sig65,
        publicKey: kp65.publicKey,
      }),
    ).toBe(true);
    expect(
      await pqc.verifyMlDsaAuto({
        algorithm: 'ML-DSA-87',
        message: msg,
        signature: sig87,
        publicKey: kp87.publicKey,
      }),
    ).toBe(true);
    expect(
      await pqc.verifyMlDsaAuto({
        algorithm: 'ML-DSA-87',
        message: Buffer.from('tampered'),
        signature: sig87,
        publicKey: kp87.publicKey,
      }),
    ).toBe(false);
  });

  test('dualContractSigning envelope packs/unpacks and verifies ML-DSA-87 half', async () => {
    const pqMat = await dual.generatePqcSigningMaterial({ CAN_PQC_PROFILE: 'level5' });
    expect(pqMat.pqcAlg).toBe('ML-DSA-87');

    const contractHash = crypto.createHash('sha256').update('contract-body-v1').digest('hex');
    const envelope = await dual.signDualEnvelope({
      classicalAlg: 'ECDSA_P256',
      classicalSig: 'dummy-classical-sig',
      contractHash,
      pqcAlg: pqMat.pqcAlg,
      pqcSecretKey: pqMat.pqcSecretKey,
    });
    expect(envelope.startsWith('dual1.')).toBe(true);

    const parsed = dual.unpackDualSignature(envelope);
    expect(parsed.pqcAlg).toBe('ML-DSA-87');
    expect(
      await dual.verifyPqcHalf({
        contractHash,
        pqcAlg: parsed.pqcAlg,
        pqcSig: parsed.pqcSig,
        pqcPublicKey: pqMat.pqcPublicKey,
      }),
    ).toBe(true);
    expect(
      await dual.verifyPqcHalf({
        contractHash: 'tampered-hash',
        pqcAlg: parsed.pqcAlg,
        pqcSig: parsed.pqcSig,
        pqcPublicKey: pqMat.pqcPublicKey,
      }),
    ).toBe(false);
  });

  test('signingKeyService end-to-end dual PQC signing on vault-transit rejects tamper and single-algo downgrade', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
    let createdKeyName = null;

    const contractBody = 'dual-signed-ricardian-contract';
    const contractHash = crypto.createHash('sha256').update(contractBody).digest('hex');
    const precomputedClassicSig = crypto
      .createSign('SHA256')
      .update(contractBody, 'utf8')
      .sign(privateKey)
      .toString('base64');

    const mockHttp = async ({ url, method }) => {
      if (method === 'POST' && url.includes('/v1/transit/keys/')) {
        createdKeyName = url.split('/v1/transit/keys/')[1];
        return { status: 204, text: '', json: null };
      }
      if ((!method || method === 'GET') && url.includes('/v1/transit/keys/')) {
        return {
          status: 200,
          text: '',
          json: { data: { latest_version: 1, keys: { '1': { public_key: pubPem } } } },
        };
      }
      if (method === 'POST' && url.includes('/v1/transit/sign/')) {
        return {
          status: 200,
          text: '',
          json: { data: { signature: `vault:v1:${precomputedClassicSig}` } },
        };
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    };

    const env = {
      SIGNING_KEY_BACKEND: 'vault-transit',
      VAULT_ADDR: 'https://openbao.internal:8200',
      VAULT_TOKEN: 'test-token',
      CAN_DUAL_PQC_SIGNING: 'true',
      CAN_PQC_PROFILE: 'level5',
    };

    const created = await signingKeyService.createSigningKey({
      userId: 99,
      algorithm: 'ECDSA_P256',
      env,
      http: mockHttp,
    });
    expect(createdKeyName).toBeTruthy();
    expect(created.algorithm).toBe('ECDSA_P256+ML-DSA-87');
    expect(created.metadata.backend).toBe('vault-transit');
    expect(created.metadata.dualPqc).toBe(true);
    expect(created.metadata.pqcAlgorithm).toBe('ML-DSA-87');

    const userKey = {
      ...created,
      keyType: created.algorithm,
    };

    const signed = await signingKeyService.signContractDigest({
      userKey,
      contractHash,
      env,
      http: mockHttp,
    });
    expect(signed.signature.startsWith('dual1.')).toBe(true);
    expect(signed.metadata.dualPqc).toBe(true);
    expect(signed.metadata.pqcAlgorithm).toBe('ML-DSA-87');

    // Valid dual signature verifies
    expect(
      await signingKeyService.verifyContractSignature({
        userKey,
        contractHash,
        signature: signed.signature,
        env,
      }),
    ).toBe(true);

    // Tampered PQC half fails even though classical half is valid
    const unpacked = dual.unpackDualSignature(signed.signature);
    const badPqBytes = Buffer.from(unpacked.pqcSig, 'base64url');
    badPqBytes[0] ^= 0xff;
    const tamperedPq = dual.packDualSignature({
      ...unpacked,
      pqcSig: badPqBytes.toString('base64url'),
    });
    expect(
      await signingKeyService.verifyContractSignature({
        userKey,
        contractHash,
        signature: tamperedPq,
        env,
      }),
    ).toBe(false);

    // Tampered classical half fails even though PQC half is valid
    const badClassic = Buffer.from(unpacked.classicalSig, 'base64');
    badClassic[2] ^= 0xff;
    const tamperedClassic = dual.packDualSignature({
      ...unpacked,
      classicalSig: badClassic.toString('base64'),
    });
    expect(
      await signingKeyService.verifyContractSignature({
        userKey,
        contractHash,
        signature: tamperedClassic,
        env,
      }),
    ).toBe(false);

    // Downgrade attack: presenting only classical signature against dual-PQC key MUST fail
    expect(
      await signingKeyService.verifyContractSignature({
        userKey,
        contractHash,
        signature: unpacked.classicalSig,
        env,
      }),
    ).toBe(false);
  });
});
