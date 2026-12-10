/**
 * Dual classical + post-quantum contract signature envelopes (Phase 4).
 *
 * Combines the classical signature (ECDSA-P256 / RSA via database, OpenBao/Vault
 * Transit, Azure Key Vault, or PKCS#11 HSM) with a NIST FIPS 204 ML-DSA-65 (Level 3)
 * or ML-DSA-87 (Level 5 / CNSA 2.0 parameter profile) signature into a canonical
 * envelope:
 *
 *   dual1.<base64url(JSON({ v: 1, classicalAlg, classicalSig, pqcAlg, pqcSig }))>
 *
 * Verification requires BOTH the classical signature AND the ML-DSA signature to pass.
 */

const pqc = require('./pqc');

const DUAL_PREFIX = 'dual1.';

function isDualSigningEnabled(env = process.env, algorithm = '') {
  const alg = String(algorithm || '').toUpperCase();
  if (alg.includes('ML-DSA')) return true;
  return String(env.CAN_DUAL_PQC_SIGNING || '').trim().toLowerCase() === 'true';
}

function pqcSignatureAlgorithmFor(env = process.env, algorithm = '') {
  const alg = String(algorithm || '').toUpperCase();
  if (alg.includes('ML-DSA-87')) return 'ML-DSA-87';
  if (alg.includes('ML-DSA-65')) return 'ML-DSA-65';
  return pqc.pqcProfile(env) === 'level5' ? 'ML-DSA-87' : 'ML-DSA-65';
}

function classicalBaseAlgorithm(algorithm = 'ECDSA_P256') {
  const alg = String(algorithm || 'ECDSA_P256');
  const idx = alg.indexOf('+');
  return idx > 0 ? alg.slice(0, idx) : alg;
}

async function generatePqcSigningMaterial(env = process.env, algorithm = '') {
  const pqcAlg = pqcSignatureAlgorithmFor(env, algorithm);
  const kp = pqcAlg === 'ML-DSA-87' ? await pqc.generateMlDsa87() : await pqc.generateMlDsa65();
  return {
    pqcAlg,
    pqcPublicKey: kp.publicKey.toString('base64url'),
    pqcSecretKey: kp.secretKey.toString('base64url'),
  };
}

function packDualSignature({ classicalAlg, classicalSig, pqcAlg, pqcSig }) {
  const body = JSON.stringify({
    v: 1,
    classicalAlg,
    classicalSig,
    pqcAlg,
    pqcSig,
  });
  return `${DUAL_PREFIX}${Buffer.from(body, 'utf8').toString('base64url')}`;
}

function unpackDualSignature(value) {
  const text = String(value || '');
  if (!text.startsWith(DUAL_PREFIX)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(text.slice(DUAL_PREFIX.length), 'base64url').toString('utf8'));
    if (!parsed || parsed.v !== 1 || !parsed.classicalSig || !parsed.pqcSig || !parsed.pqcAlg) {
      return null;
    }
    return parsed;
  } catch (_) {
    return null;
  }
}

async function signDualEnvelope({ classicalAlg, classicalSig, contractHash, pqcAlg, pqcSecretKey }) {
  const sigBuf = await pqc.signMlDsaRaw({
    algorithm: pqcAlg,
    message: Buffer.from(String(contractHash || ''), 'utf8'),
    secretKey: pqcSecretKey,
  });
  return packDualSignature({
    classicalAlg,
    classicalSig,
    pqcAlg,
    pqcSig: sigBuf.toString('base64url'),
  });
}

async function verifyPqcHalf({ contractHash, pqcAlg, pqcSig, pqcPublicKey }) {
  if (!pqcAlg || !pqcSig || !pqcPublicKey) return false;
  try {
    return await pqc.verifyMlDsaAuto({
      algorithm: pqcAlg,
      message: Buffer.from(String(contractHash || ''), 'utf8'),
      signature: pqcSig,
      publicKey: pqcPublicKey,
    });
  } catch (_) {
    return false;
  }
}

module.exports = {
  DUAL_PREFIX,
  isDualSigningEnabled,
  pqcSignatureAlgorithmFor,
  classicalBaseAlgorithm,
  generatePqcSigningMaterial,
  packDualSignature,
  unpackDualSignature,
  signDualEnvelope,
  verifyPqcHalf,
};
