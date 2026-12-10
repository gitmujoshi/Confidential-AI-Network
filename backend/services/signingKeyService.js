/**
 * Unified contract signing key custody router.
 *
 * Supported SIGNING_KEY_BACKEND values:
 *  - database       (default: PostgreSQL-backed keys for local/dev)
 *  - azure-keyvault / azure-mhsm (Azure Key Vault / Managed HSM)
 *  - vault-transit  (Enterprise Linux self-hosted OpenBao / HashiCorp Vault Transit)
 *  - pkcs11         (Enterprise Linux PKCS#11 HSM)
 *
 * Dual classical + post-quantum contract signing (CAN_DUAL_PQC_SIGNING=true or
 * algorithm containing "+ML-DSA-65" / "+ML-DSA-87") co-signs every contract digest
 * with both the configured classical backend AND FIPS 204 ML-DSA-65 / ML-DSA-87,
 * requiring BOTH halves to verify.
 */

const keyManagementService = require('./keyManagementService');
const azureSigningKeys = require('./azureSigningKeys');
const vaultSigningKeys = require('./vaultSigningKeys');
const dualSigning = require('./dualContractSigning');

const SUPPORTED_BACKENDS = new Set([
  'database',
  'azure-keyvault',
  'azure-mhsm',
  'vault-transit',
  'pkcs11',
]);

function resolveSigningBackend(env = process.env) {
  const backend = String(env.SIGNING_KEY_BACKEND || 'database').trim().toLowerCase();
  if (!SUPPORTED_BACKENDS.has(backend)) {
    const err = new Error(
      `Unsupported SIGNING_KEY_BACKEND "${backend}". Supported: ${[...SUPPORTED_BACKENDS].join(', ')}`,
    );
    err.statusCode = 500;
    err.code = 'SIGNING_BACKEND_INVALID';
    throw err;
  }
  return backend;
}

function backendForUserKey(userKey, env = process.env) {
  const stored = String(userKey?.metadata?.backend || '').trim().toLowerCase();
  if (stored && SUPPORTED_BACKENDS.has(stored)) return stored;
  return resolveSigningBackend(env);
}

async function createSigningKey({ userId, algorithm, env = process.env, http, pkcs11Driver } = {}) {
  const backend = resolveSigningBackend(env);
  const dual = dualSigning.isDualSigningEnabled(env, algorithm);
  const baseAlg = dualSigning.classicalBaseAlgorithm(algorithm);

  let created;
  if (backend === 'azure-keyvault' || backend === 'azure-mhsm') {
    created = await azureSigningKeys.createAzureSigningKey({ userId, algorithm: baseAlg, http });
  } else if (backend === 'vault-transit') {
    created = await vaultSigningKeys.createVaultTransitKey({ userId, algorithm: baseAlg, env, http });
  } else if (backend === 'pkcs11') {
    created = await vaultSigningKeys.createPkcs11SigningKey({ userId, algorithm: baseAlg, env, pkcs11Driver });
  } else {
    created = await keyManagementService.generateKeyPair({ algorithm: baseAlg, userId });
  }

  if (!dual) return created;

  const pqcMat = await dualSigning.generatePqcSigningMaterial(env, algorithm);
  return {
    ...created,
    algorithm: `${baseAlg}+${pqcMat.pqcAlg}`,
    metadata: {
      ...(created.metadata || { backend }),
      dualPqc: true,
      classicalAlgorithm: baseAlg,
      pqcAlgorithm: pqcMat.pqcAlg,
      pqcPublicKey: pqcMat.pqcPublicKey,
      pqcSecretKey: pqcMat.pqcSecretKey,
    },
  };
}

async function signClassical({ userKey, contractHash, backend, env, http, pkcs11Driver }) {
  if (backend === 'azure-keyvault' || backend === 'azure-mhsm') {
    const signed = await azureSigningKeys.signWithAzureKey({ userKey, contractHash, http });
    return {
      signature: signed.signature,
      metadata: { provider: backend, vaultUrl: signed.vaultUrl, verified: true },
    };
  }
  if (backend === 'vault-transit') {
    const signed = await vaultSigningKeys.signWithVaultTransitKey({ userKey, contractHash, env, http });
    return {
      signature: signed.signature,
      metadata: {
        provider: 'vault-transit',
        vaultAddr: signed.vaultAddr,
        mount: signed.mount,
        verified: true,
      },
    };
  }
  if (backend === 'pkcs11') {
    const signed = await vaultSigningKeys.signWithPkcs11Key({ userKey, contractHash, env, pkcs11Driver });
    return {
      signature: signed.signature,
      metadata: { provider: 'pkcs11', verified: true },
    };
  }
  const baseAlg = dualSigning.classicalBaseAlgorithm(userKey.keyType);
  const signature = await keyManagementService.generateSignature(
    contractHash,
    userKey.privateKey,
    baseAlg,
  );
  return { signature, metadata: { provider: 'database' } };
}

async function signContractDigest({ userKey, contractHash, env = process.env, http, pkcs11Driver } = {}) {
  const backend = backendForUserKey(userKey, env);
  const classical = await signClassical({ userKey, contractHash, backend, env, http, pkcs11Driver });
  const meta = userKey?.metadata || {};

  if (!meta.dualPqc || !meta.pqcSecretKey || !meta.pqcAlgorithm) {
    return classical;
  }

  const envelope = await dualSigning.signDualEnvelope({
    classicalAlg: meta.classicalAlgorithm || dualSigning.classicalBaseAlgorithm(userKey.keyType),
    classicalSig: classical.signature,
    contractHash,
    pqcAlg: meta.pqcAlgorithm,
    pqcSecretKey: meta.pqcSecretKey,
  });

  return {
    signature: envelope,
    metadata: {
      ...classical.metadata,
      dualPqc: true,
      pqcAlgorithm: meta.pqcAlgorithm,
    },
  };
}

async function verifyClassical({ userKey, contractHash, signature, backend }) {
  if (backend === 'azure-keyvault' || backend === 'azure-mhsm') {
    return azureSigningKeys.verifyStoredSignature(userKey.publicKey, contractHash, signature);
  }
  if (backend === 'vault-transit' || backend === 'pkcs11') {
    return vaultSigningKeys.verifyVaultSignature(userKey.publicKey, contractHash, signature);
  }
  const publicKey = typeof userKey.publicKey === 'string' && userKey.publicKey.trim().startsWith('{')
    ? JSON.parse(userKey.publicKey)
    : userKey.publicKey;
  const baseAlg = dualSigning.classicalBaseAlgorithm(userKey.algorithm || userKey.keyType);
  return keyManagementService.verifySignature(
    contractHash,
    signature,
    publicKey,
    baseAlg,
  );
}

async function verifyContractSignature({ userKey, contractHash, signature, env = process.env } = {}) {
  const backend = backendForUserKey(userKey, env);
  const unpacked = dualSigning.unpackDualSignature(signature);
  if (unpacked) {
    const meta = userKey?.metadata || {};
    if (!meta.pqcPublicKey) return false;
    const classicalOk = await verifyClassical({
      userKey,
      contractHash,
      signature: unpacked.classicalSig,
      backend,
    });
    if (!classicalOk) return false;
    return dualSigning.verifyPqcHalf({
      contractHash,
      pqcAlg: unpacked.pqcAlg,
      pqcSig: unpacked.pqcSig,
      pqcPublicKey: meta.pqcPublicKey,
    });
  }
  if (userKey?.metadata?.dualPqc) {
    // A dual-PQC key refuses downgraded single-algorithm signatures.
    return false;
  }
  return verifyClassical({ userKey, contractHash, signature, backend });
}

module.exports = {
  SUPPORTED_BACKENDS,
  resolveSigningBackend,
  backendForUserKey,
  createSigningKey,
  signContractDigest,
  verifyContractSignature,
};
