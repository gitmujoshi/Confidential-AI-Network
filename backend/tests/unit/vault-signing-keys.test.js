const crypto = require('crypto');
const {
  createVaultTransitKey,
  signWithVaultTransitKey,
  verifyVaultSignature,
  createPkcs11SigningKey,
} = require('../../services/vaultSigningKeys');
const signingKeyService = require('../../services/signingKeyService');
const { assertProductionPqcPolicy } = require('../../services/pqc');

describe('Enterprise Linux OpenBao / Vault Transit & PKCS#11 signing keys', () => {
  it('creates an ECDSA-P256 Transit key, signs a SHA-256 contract digest, and verifies locally', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const publicPem = publicKey.export({ format: 'pem', type: 'spki' });

    const mockHttp = jest.fn(async ({ url, method, body }) => {
      if (method === 'POST' && url.includes('/v1/transit/keys/')) {
        return { status: 204, text: '', json: null };
      }
      if (method === 'GET' && url.includes('/v1/transit/keys/')) {
        return {
          status: 200,
          text: '',
          json: { data: { latest_version: 1, keys: { '1': { public_key: publicPem } } } },
        };
      }
      if (method === 'POST' && url.includes('/v1/transit/sign/')) {
        // Produce a genuine ECDSA-P256 ASN.1 DER signature over the prehashed digest
        const digest = Buffer.from(body.input, 'base64');
        const signer = crypto.createSign('SHA256');
        // We simulate Vault signing the prehashed digest by signing a message whose SHA-256 equals digest.
        // Instead, compute signature directly using Node's sign over original message passed in test below.
        return { status: 200, text: '', json: { data: { signature: `vault:v1:${mockHttp.nextSig}` } } };
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const env = {
      SIGNING_KEY_BACKEND: 'vault-transit',
      VAULT_ADDR: 'https://openbao.corp.local:8200',
      VAULT_TOKEN: 'hvs.test-token',
    };

    const created = await signingKeyService.createSigningKey({
      userId: 42,
      algorithm: 'ECDSA_P256',
      env,
      http: mockHttp,
    });
    expect(created.privateKey).toBeNull();
    expect(created.publicKey).toContain('BEGIN PUBLIC KEY');
    expect(created.metadata.backend).toBe('vault-transit');
    expect(created.metadata.privateKeyStored).toBe(false);

    const payload = Buffer.from('ricardian-contract-canonical-payload-v1');
    const contractHash = crypto.createHash('sha256').update(payload).digest('hex');
    const realSigDer = crypto.sign('sha256', payload, privateKey);
    mockHttp.nextSig = realSigDer.toString('base64');

    const signed = await signingKeyService.signContractDigest({
      userKey: {
        keyId: created.keyId,
        keyType: 'ECDSA_P256',
        publicKey: created.publicKey,
        metadata: created.metadata,
      },
      contractHash,
      env,
      http: mockHttp,
    });
    expect(signed.metadata.provider).toBe('vault-transit');

    const valid = await signingKeyService.verifyContractSignature({
      userKey: {
        keyId: created.keyId,
        keyType: 'ECDSA_P256',
        publicKey: created.publicKey,
        metadata: created.metadata,
      },
      contractHash,
      signature: signed.signature,
      env,
    });
    expect(valid).toBe(true);

    const wrongHash = crypto.createHash('sha256').update('tampered').digest('hex');
    expect(verifyVaultSignature(created.publicKey, wrongHash, signed.signature)).toBe(false);
  });

  it('fails closed with HSM_UNAVAILABLE (503) when Vault config is missing or Vault returns 500', async () => {
    await expect(
      createVaultTransitKey({ userId: 1, algorithm: 'ECDSA_P256', env: {} }),
    ).rejects.toMatchObject({ code: 'HSM_UNAVAILABLE', statusCode: 503 });

    const failingHttp = jest.fn(async () => ({ status: 503, text: 'sealed', json: null }));
    await expect(
      signWithVaultTransitKey({
        userKey: { keyId: 'k1', metadata: { backend: 'vault-transit' } },
        contractHash: 'a'.repeat(64),
        env: { VAULT_ADDR: 'https://openbao.corp.local:8200', VAULT_TOKEN: 'tok' },
        http: failingHttp,
      }),
    ).rejects.toMatchObject({ code: 'HSM_UNAVAILABLE', statusCode: 503 });
  });

  it('fails closed with HSM_UNAVAILABLE (503) when PKCS#11 module or PIN is missing', async () => {
    await expect(
      createPkcs11SigningKey({ userId: 1, algorithm: 'ECDSA_P256', env: {} }),
    ).rejects.toMatchObject({ code: 'HSM_UNAVAILABLE', statusCode: 503 });

    await expect(
      createPkcs11SigningKey({
        userId: 1,
        algorithm: 'ECDSA_P256',
        env: { PKCS11_MODULE_PATH: '/usr/lib64/libsofthsm2.so', PKCS11_PIN: '1234' },
      }),
    ).rejects.toMatchObject({ code: 'HSM_UNAVAILABLE', statusCode: 503 });
  });

  it('rejects unknown SIGNING_KEY_BACKEND values instead of falling back silently', () => {
    expect(() =>
      signingKeyService.resolveSigningBackend({ SIGNING_KEY_BACKEND: 'unknown-kms' }),
    ).toThrow(/Unsupported SIGNING_KEY_BACKEND/);
  });
});

describe('Production PQC fallback policy guard', () => {
  it('refuses CAN_PQC_MODE=classical in production unless break-glass is explicitly set', () => {
    expect(assertProductionPqcPolicy({ CAN_KEY_RELEASE_PROFILE: 'production' })).toBe('hybrid');
    expect(
      assertProductionPqcPolicy({ CAN_KEY_RELEASE_PROFILE: 'local', CAN_PQC_MODE: 'classical' }),
    ).toBe('classical');

    expect(() =>
      assertProductionPqcPolicy({ CAN_KEY_RELEASE_PROFILE: 'production', CAN_PQC_MODE: 'classical' }),
    ).toThrow(/PQC_CLASSICAL_FORBIDDEN_IN_PRODUCTION/);

    expect(
      assertProductionPqcPolicy({
        CAN_KEY_RELEASE_PROFILE: 'production',
        CAN_PQC_MODE: 'classical',
        CAN_ALLOW_CLASSICAL_IN_PRODUCTION: 'true',
      }),
    ).toBe('classical');
  });
});
