/**
 * Hybrid post-quantum key establishment & signatures for Confidential AI Network.
 *
 * Profiles (CAN_PQC_PROFILE):
 *  - level3 (default, NIST Category 3):
 *      KEM:       hybrid1.  (X25519 + ML-KEM-768 -> HKDF-SHA256 -> AES-256-GCM)
 *      Signature: Ed25519 + ML-DSA-65 (FIPS 204)
 *  - level5 / cnsa2 (optional high-assurance NIST Category 5 parameter profile):
 *      KEM:       hybrid2.  (X25519 + ML-KEM-1024 -> HKDF-SHA384 -> AES-256-GCM)
 *      Signature: ML-DSA-87 (FIPS 204)
 *      Note: parameter alignment with CNSA 2.0 does not by itself constitute
 *      FIPS 140-3 module certification.
 *
 * CAN_PQC_MODE=classical keeps X25519 HPKE only (refused in production unless
 * CAN_ALLOW_CLASSICAL_IN_PRODUCTION=true).
 */

const crypto = require('crypto');

const KEM768_PUB_LEN = 1184;
const KEM768_CT_LEN = 1088;
const KEM1024_PUB_LEN = 1568;
const KEM1024_CT_LEN = 1568;
const X_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
const INFO_V1 = Buffer.from('CAN-HYBRID-MLKEM768-X25519-v1');
const INFO_V2 = Buffer.from('CAN-HYBRID-MLKEM1024-X25519-v2');

let kemModule;
let dsaModule;

function pqcMode(env = process.env) {
  const value = String(env.CAN_PQC_MODE || 'hybrid').trim().toLowerCase();
  if (value === 'classical' || value === 'off') return 'classical';
  return 'hybrid';
}

function pqcProfile(env = process.env) {
  const value = String(env.CAN_PQC_PROFILE || 'level3').trim().toLowerCase();
  if (value === 'level5' || value === 'cnsa2' || value === 'cnsa-2.0' || value === 'cat5') {
    return 'level5';
  }
  return 'level3';
}

function assertProductionPqcPolicy(env = process.env) {
  const profile = String(env.CAN_KEY_RELEASE_PROFILE || '').trim().toLowerCase();
  const allowClassical = String(env.CAN_ALLOW_CLASSICAL_IN_PRODUCTION || '').trim().toLowerCase() === 'true';
  if (profile === 'production' && pqcMode(env) === 'classical' && !allowClassical) {
    /** @type {Error & { statusCode?: number, code?: string }} */
    const err = new Error(
      'PQC_CLASSICAL_FORBIDDEN_IN_PRODUCTION: CAN_PQC_MODE=classical is refused when CAN_KEY_RELEASE_PROFILE=production. Use hybrid (default) or set CAN_ALLOW_CLASSICAL_IN_PRODUCTION=true for audited break-glass.',
    );
    err.statusCode = 409;
    err.code = 'PQC_CLASSICAL_FORBIDDEN_IN_PRODUCTION';
    throw err;
  }
  return pqcMode(env);
}

function loadKem() {
  if (!kemModule) kemModule = require('./vendor/ml-kem.js');
  return kemModule;
}

function loadDsa() {
  if (!dsaModule) dsaModule = require('./vendor/ml-dsa.js');
  return dsaModule;
}

function wipe(buffer) {
  if (buffer && buffer.fill) buffer.fill(0);
}

function x25519Raw(privateKey) {
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' });
  const rawPrivate = Buffer.from(pkcs8.subarray(pkcs8.length - X_LEN));
  const jwk = crypto.createPublicKey(privateKey).export({ format: 'jwk' });
  if (!jwk.x) {
    throw new Error('Failed to export X25519 public key coordinate');
  }
  return {
    privateKey: rawPrivate,
    publicKey: Buffer.from(jwk.x, 'base64url'),
  };
}

function x25519Private(raw) {
  const secret = Buffer.from(raw);
  const pkcs8 = Buffer.concat([
    Buffer.from('302e020100300506032b656e04220420', 'hex'),
    secret,
  ]);
  return crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
}

function x25519Public(raw) {
  return crypto.createPublicKey({
    key: { kty: 'OKP', crv: 'X25519', x: Buffer.from(raw).toString('base64url') },
    format: 'jwk',
  });
}

function rawFromHpke(hpkePublic) {
  const text = String(hpkePublic || '');
  const raw = text.startsWith('hpke1.') ? text.slice('hpke1.'.length) : text;
  const bytes = Buffer.from(raw, 'base64url');
  if (bytes.length !== X_LEN) {
    throw new Error('The X25519 half of the hybrid key is not 32 bytes.');
  }
  return bytes;
}

async function generateMlKem768() {
  const { ml_kem768 } = loadKem();
  const generated = ml_kem768.keygen();
  return {
    publicKey: Buffer.from(generated.publicKey),
    secretKey: Buffer.from(generated.secretKey),
    algorithm: 'ML-KEM-768',
  };
}

async function generateMlKem1024() {
  const { ml_kem1024 } = loadKem();
  const generated = ml_kem1024.keygen();
  return {
    publicKey: Buffer.from(generated.publicKey),
    secretKey: Buffer.from(generated.secretKey),
    algorithm: 'ML-KEM-1024',
  };
}

async function generateMlKemForProfile(env = process.env) {
  return pqcProfile(env) === 'level5' ? generateMlKem1024() : generateMlKem768();
}

function hybridPublicKey(hpkePublic, mlkemPublic) {
  const x = rawFromHpke(hpkePublic);
  const kem = Buffer.from(mlkemPublic);
  if (kem.length !== KEM768_PUB_LEN) {
    throw new Error('ML-KEM-768 public key must be 1184 bytes.');
  }
  return `hybrid1.pk.${Buffer.concat([x, kem]).toString('base64url')}`;
}

function hybrid2PublicKey(hpkePublic, mlkem1024Public) {
  const x = rawFromHpke(hpkePublic);
  const kem = Buffer.from(mlkem1024Public);
  if (kem.length !== KEM1024_PUB_LEN) {
    throw new Error('ML-KEM-1024 public key must be 1568 bytes.');
  }
  return `hybrid2.pk.${Buffer.concat([x, kem]).toString('base64url')}`;
}

function parseHybridPublic(value, { version = 1 } = {}) {
  const prefix = version === 2 ? 'hybrid2.pk.' : 'hybrid1.pk.';
  const kemLen = version === 2 ? KEM1024_PUB_LEN : KEM768_PUB_LEN;
  const text = String(value || '');
  if (!text.startsWith(prefix)) {
    throw new Error(`The clean-room public key is not a ${prefix} key.`);
  }
  const raw = Buffer.from(text.slice(prefix.length), 'base64url');
  if (raw.length !== X_LEN + kemLen) {
    throw new Error('The hybrid public key has the wrong length.');
  }
  return {
    x25519: raw.subarray(0, X_LEN),
    mlkem: raw.subarray(X_LEN),
  };
}

function combine(ssX, ssKem, ephPublic, kemCiphertext, { hash = 'sha256', info = INFO_V1 } = {}) {
  const ikm = Buffer.concat([Buffer.from(ssX), Buffer.from(ssKem)]);
  const salt = Buffer.concat([Buffer.from(ephPublic), Buffer.from(kemCiphertext)]);
  return Buffer.from(crypto.hkdfSync(hash, ikm, salt, info, 32));
}

/**
 * @param {{ recipientPublicKey?: string, plaintext?: Buffer | Uint8Array | string, version?: number }} [params]
 */
async function sealHybridVersion({ recipientPublicKey, plaintext, version = 1 } = {}) {
  const body = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext || '');
  const { x25519, mlkem } = parseHybridPublic(recipientPublicKey, { version });
  const kemLib = loadKem();
  const kem = version === 2 ? kemLib.ml_kem1024 : kemLib.ml_kem768;
  const info = version === 2 ? INFO_V2 : INFO_V1;
  const hash = version === 2 ? 'sha384' : 'sha256';
  const prefix = version === 2 ? 'hybrid2.' : 'hybrid1.';

  const eph = crypto.generateKeyPairSync('x25519');
  const raw = x25519Raw(eph.privateKey);
  const ssX = crypto.diffieHellman({
    privateKey: eph.privateKey,
    publicKey: x25519Public(x25519),
  });
  const encapsulated = kem.encapsulate(mlkem);
  const key = combine(ssX, encapsulated.sharedSecret, raw.publicKey, encapsulated.cipherText, { hash, info });
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(info);
  const sealed = Buffer.concat([cipher.update(body), cipher.final(), cipher.getAuthTag()]);
  wipe(ssX);
  wipe(encapsulated.sharedSecret);
  wipe(key);
  wipe(raw.privateKey);
  const packed = Buffer.concat([
    raw.publicKey,
    Buffer.from(encapsulated.cipherText),
    iv,
    sealed,
  ]);
  return `${prefix}${packed.toString('base64url')}`;
}

/**
 * @param {{ recipientPrivateKey?: Buffer | Uint8Array, mlkemSecretKey?: Buffer | Uint8Array, encapsulated?: string, version?: number }} [params]
 */
async function openHybridVersion({ recipientPrivateKey, mlkemSecretKey, encapsulated, version = 1 } = {}) {
  const prefix = version === 2 ? 'hybrid2.' : 'hybrid1.';
  const pkPrefix = version === 2 ? 'hybrid2.pk.' : 'hybrid1.pk.';
  const ctLen = version === 2 ? KEM1024_CT_LEN : KEM768_CT_LEN;
  const info = version === 2 ? INFO_V2 : INFO_V1;
  const hash = version === 2 ? 'sha384' : 'sha256';
  const text = String(encapsulated || '');
  if (!text.startsWith(prefix) || text.startsWith(pkPrefix)) {
    throw new Error(`The wrapped key is not a ${prefix.slice(0, -1)} seal.`);
  }
  const packed = Buffer.from(text.slice(prefix.length), 'base64url');
  const minimum = X_LEN + ctLen + IV_LEN + TAG_LEN;
  if (packed.length < minimum) {
    throw new Error('The hybrid seal is truncated.');
  }
  const ephPublic = packed.subarray(0, X_LEN);
  const kemCiphertext = packed.subarray(X_LEN, X_LEN + ctLen);
  const iv = packed.subarray(X_LEN + ctLen, X_LEN + ctLen + IV_LEN);
  const sealed = packed.subarray(X_LEN + ctLen + IV_LEN);
  const kemLib = loadKem();
  const kem = version === 2 ? kemLib.ml_kem1024 : kemLib.ml_kem768;
  const ssX = crypto.diffieHellman({
    privateKey: x25519Private(recipientPrivateKey),
    publicKey: x25519Public(ephPublic),
  });
  const ssKem = kem.decapsulate(kemCiphertext, mlkemSecretKey);
  const key = combine(ssX, ssKem, ephPublic, kemCiphertext, { hash, info });
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(info);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_LEN));
    return Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - TAG_LEN)),
      decipher.final(),
    ]);
  } finally {
    wipe(ssX);
    wipe(ssKem);
    wipe(key);
  }
}

/** @param {{ recipientPublicKey?: string, plaintext?: Buffer | Uint8Array | string }} [params] */
async function hybridSeal({ recipientPublicKey, plaintext } = {}) {
  return sealHybridVersion({ recipientPublicKey, plaintext, version: 1 });
}

/** @param {{ recipientPrivateKey?: Buffer | Uint8Array, mlkemSecretKey?: Buffer | Uint8Array, encapsulated?: string }} [params] */
async function hybridOpen({ recipientPrivateKey, mlkemSecretKey, encapsulated } = {}) {
  return openHybridVersion({ recipientPrivateKey, mlkemSecretKey, encapsulated, version: 1 });
}

/** @param {{ recipientPublicKey?: string, plaintext?: Buffer | Uint8Array | string }} [params] */
async function hybrid2Seal({ recipientPublicKey, plaintext } = {}) {
  return sealHybridVersion({ recipientPublicKey, plaintext, version: 2 });
}

/** @param {{ recipientPrivateKey?: Buffer | Uint8Array, mlkemSecretKey?: Buffer | Uint8Array, encapsulated?: string }} [params] */
async function hybrid2Open({ recipientPrivateKey, mlkemSecretKey, encapsulated } = {}) {
  return openHybridVersion({ recipientPrivateKey, mlkemSecretKey, encapsulated, version: 2 });
}

/** @param {{ recipientPublicKey?: string, plaintext?: Buffer | Uint8Array | string }} [params] */
async function hybridSealAuto({ recipientPublicKey, plaintext } = {}) {
  const version = String(recipientPublicKey || '').startsWith('hybrid2.pk.') ? 2 : 1;
  return sealHybridVersion({ recipientPublicKey, plaintext, version });
}

/** @param {{ recipientPrivateKey?: Buffer | Uint8Array, mlkemSecretKey?: Buffer | Uint8Array, encapsulated?: string }} [params] */
async function hybridOpenAuto({ recipientPrivateKey, mlkemSecretKey, encapsulated } = {}) {
  const version = String(encapsulated || '').startsWith('hybrid2.') ? 2 : 1;
  return openHybridVersion({ recipientPrivateKey, mlkemSecretKey, encapsulated, version });
}

async function generateMlDsa65() {
  const { ml_dsa65 } = loadDsa();
  const generated = ml_dsa65.keygen();
  return {
    publicKey: Buffer.from(generated.publicKey),
    secretKey: Buffer.from(generated.secretKey),
    algorithm: 'ML-DSA-65',
    sign(message) {
      const bytes = Buffer.isBuffer(message) ? message : Buffer.from(message);
      return Buffer.from(ml_dsa65.sign(bytes, generated.secretKey));
    },
  };
}

/** @param {{ message?: Buffer | Uint8Array | string, signature?: Buffer | Uint8Array | string, publicKey?: Buffer | Uint8Array | string }} [params] */
async function verifyMlDsa65({ message, signature, publicKey } = {}) {
  const { ml_dsa65 } = loadDsa();
  const body = Buffer.isBuffer(message) ? message : Buffer.from(String(message));
  const sig = Buffer.isBuffer(signature) ? signature : Buffer.from(String(signature), 'base64url');
  const pub = Buffer.isBuffer(publicKey) ? publicKey : Buffer.from(String(publicKey), 'base64url');
  return ml_dsa65.verify(sig, body, pub);
}

async function generateMlDsa87() {
  const { ml_dsa87 } = loadDsa();
  const generated = ml_dsa87.keygen();
  return {
    publicKey: Buffer.from(generated.publicKey),
    secretKey: Buffer.from(generated.secretKey),
    algorithm: 'ML-DSA-87',
    sign(message) {
      const bytes = Buffer.isBuffer(message) ? message : Buffer.from(message);
      return Buffer.from(ml_dsa87.sign(bytes, generated.secretKey));
    },
  };
}

/** @param {{ message?: Buffer | Uint8Array | string, signature?: Buffer | Uint8Array | string, publicKey?: Buffer | Uint8Array | string }} [params] */
async function verifyMlDsa87({ message, signature, publicKey } = {}) {
  const { ml_dsa87 } = loadDsa();
  const body = Buffer.isBuffer(message) ? message : Buffer.from(String(message));
  const sig = Buffer.isBuffer(signature) ? signature : Buffer.from(String(signature), 'base64url');
  const pub = Buffer.isBuffer(publicKey) ? publicKey : Buffer.from(String(publicKey), 'base64url');
  return ml_dsa87.verify(sig, body, pub);
}

async function generateMlDsaForProfile(env = process.env) {
  return pqcProfile(env) === 'level5' ? generateMlDsa87() : generateMlDsa65();
}

/** @param {{ algorithm?: string, message?: Buffer | Uint8Array | string, secretKey?: Buffer | Uint8Array | string }} [params] */
async function signMlDsaRaw({ algorithm, message, secretKey } = {}) {
  const dsaLib = loadDsa();
  const dsa = algorithm === 'ML-DSA-87' ? dsaLib.ml_dsa87 : dsaLib.ml_dsa65;
  const bytes = Buffer.isBuffer(message) ? message : Buffer.from(String(message));
  const sk = Buffer.isBuffer(secretKey) ? secretKey : Buffer.from(String(secretKey), 'base64url');
  return Buffer.from(dsa.sign(bytes, sk));
}

/** @param {{ algorithm?: string, message?: Buffer | Uint8Array | string, signature?: Buffer | Uint8Array | string, publicKey?: Buffer | Uint8Array | string }} [params] */
async function verifyMlDsaAuto({ algorithm, message, signature, publicKey } = {}) {
  if (algorithm === 'ML-DSA-87') {
    return verifyMlDsa87({ message, signature, publicKey });
  }
  return verifyMlDsa65({ message, signature, publicKey });
}

module.exports = {
  pqcMode,
  pqcProfile,
  assertProductionPqcPolicy,
  generateMlKem768,
  generateMlKem1024,
  generateMlKemForProfile,
  hybridPublicKey,
  hybrid2PublicKey,
  hybridSeal,
  hybridOpen,
  hybrid2Seal,
  hybrid2Open,
  hybridSealAuto,
  hybridOpenAuto,
  generateMlDsa65,
  verifyMlDsa65,
  generateMlDsa87,
  verifyMlDsa87,
  generateMlDsaForProfile,
  signMlDsaRaw,
  verifyMlDsaAuto,
};
