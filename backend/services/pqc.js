/**
 * Hybrid key establishment for the clean-room session.
 * ML-KEM-768 (FIPS 203) is combined with X25519. Opening the wrap needs both
 * private keys. Ed25519 receipts can carry an ML-DSA-65 (FIPS 204) signature
 * beside the classical signature.
 *
 * CAN_PQC_MODE=classical keeps the X25519 HPKE wrap only.
 * The default is hybrid. This is not an IETF X-Wing encoding.
 */

const crypto = require('crypto');

const KEM_PUB_LEN = 1184;
const KEM_CT_LEN = 1088;
const X_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
const INFO = Buffer.from('CAN-HYBRID-MLKEM768-X25519-v1');

let kemModule;
let dsaModule;

function pqcMode(env = process.env) {
  const value = String(env.CAN_PQC_MODE || 'hybrid').trim().toLowerCase();
  if (value === 'classical' || value === 'off') return 'classical';
  return 'hybrid';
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

function hybridPublicKey(hpkePublic, mlkemPublic) {
  const x = rawFromHpke(hpkePublic);
  const kem = Buffer.from(mlkemPublic);
  if (kem.length !== KEM_PUB_LEN) {
    throw new Error('ML-KEM-768 public key must be 1184 bytes.');
  }
  return `hybrid1.pk.${Buffer.concat([x, kem]).toString('base64url')}`;
}

function parseHybridPublic(value) {
  const text = String(value || '');
  if (!text.startsWith('hybrid1.pk.')) {
    throw new Error('The clean-room public key is not a hybrid1.pk key.');
  }
  const raw = Buffer.from(text.slice('hybrid1.pk.'.length), 'base64url');
  if (raw.length !== X_LEN + KEM_PUB_LEN) {
    throw new Error('The hybrid public key has the wrong length.');
  }
  return {
    x25519: raw.subarray(0, X_LEN),
    mlkem: raw.subarray(X_LEN),
  };
}

function combine(ssX, ssKem, ephPublic, kemCiphertext) {
  const ikm = Buffer.concat([Buffer.from(ssX), Buffer.from(ssKem)]);
  const salt = Buffer.concat([Buffer.from(ephPublic), Buffer.from(kemCiphertext)]);
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, INFO, 32));
}

async function hybridSeal({ recipientPublicKey, plaintext } = {}) {
  const body = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext);
  const { x25519, mlkem } = parseHybridPublic(recipientPublicKey);
  const { ml_kem768 } = loadKem();
  const eph = crypto.generateKeyPairSync('x25519');
  const raw = x25519Raw(eph.privateKey);
  const ssX = crypto.diffieHellman({
    privateKey: eph.privateKey,
    publicKey: x25519Public(x25519),
  });
  const encapsulated = ml_kem768.encapsulate(mlkem);
  const key = combine(ssX, encapsulated.sharedSecret, raw.publicKey, encapsulated.cipherText);
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(INFO);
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
  return `hybrid1.${packed.toString('base64url')}`;
}

async function hybridOpen({ recipientPrivateKey, mlkemSecretKey, encapsulated } = {}) {
  const text = String(encapsulated || '');
  if (!text.startsWith('hybrid1.') || text.startsWith('hybrid1.pk.')) {
    throw new Error('The wrapped key is not a hybrid1 seal.');
  }
  const packed = Buffer.from(text.slice('hybrid1.'.length), 'base64url');
  const minimum = X_LEN + KEM_CT_LEN + IV_LEN + TAG_LEN;
  if (packed.length < minimum) {
    throw new Error('The hybrid seal is truncated.');
  }
  const ephPublic = packed.subarray(0, X_LEN);
  const kemCiphertext = packed.subarray(X_LEN, X_LEN + KEM_CT_LEN);
  const iv = packed.subarray(X_LEN + KEM_CT_LEN, X_LEN + KEM_CT_LEN + IV_LEN);
  const sealed = packed.subarray(X_LEN + KEM_CT_LEN + IV_LEN);
  const { ml_kem768 } = loadKem();
  const ssX = crypto.diffieHellman({
    privateKey: x25519Private(recipientPrivateKey),
    publicKey: x25519Public(ephPublic),
  });
  const ssKem = ml_kem768.decapsulate(kemCiphertext, mlkemSecretKey);
  const key = combine(ssX, ssKem, ephPublic, kemCiphertext);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(INFO);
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

async function verifyMlDsa65({ message, signature, publicKey } = {}) {
  const { ml_dsa65 } = loadDsa();
  const body = Buffer.isBuffer(message) ? message : Buffer.from(String(message));
  const sig = Buffer.isBuffer(signature) ? signature : Buffer.from(String(signature), 'base64url');
  const pub = Buffer.isBuffer(publicKey) ? publicKey : Buffer.from(String(publicKey), 'base64url');
  return ml_dsa65.verify(sig, body, pub);
}

module.exports = {
  pqcMode,
  generateMlKem768,
  hybridPublicKey,
  hybridSeal,
  hybridOpen,
  generateMlDsa65,
  verifyMlDsa65,
};
