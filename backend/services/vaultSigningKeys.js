/**
 * Enterprise Linux contract signing keys held in OpenBao / HashiCorp Vault Transit
 * (SIGNING_KEY_BACKEND=vault-transit) or a PKCS#11 HSM (SIGNING_KEY_BACKEND=pkcs11).
 *
 * The database stores only the key identifier and public key PEM. Private keys never
 * leave Vault/OpenBao or the HSM. Any unreachable/misconfigured backend fails closed
 * with code HSM_UNAVAILABLE (HTTP 503) and never falls back to database keys.
 */

const crypto = require('crypto');
const httpMod = require('http');
const httpsMod = require('https');

function hsmUnavailable(message) {
  const err = new Error(message);
  err.statusCode = 503;
  err.code = 'HSM_UNAVAILABLE';
  return err;
}

function assertLinuxSigningAlgorithm(algorithm) {
  const name = String(algorithm || '').toUpperCase().replace(/_/g, '-');
  if (name !== 'ECDSA-P256' && name !== 'ES256') {
    const err = new Error('Enterprise Linux Vault/HSM signing currently supports ECDSA-P256 only');
    err.statusCode = 400;
    err.code = 'SIGNING_ALGORITHM_UNSUPPORTED';
    throw err;
  }
}

function resolveVaultConfig(env = process.env) {
  const vaultAddr = String(env.VAULT_ADDR || env.OPENBAO_ADDR || '').trim().replace(/\/+$/, '');
  const token = String(env.VAULT_TOKEN || env.OPENBAO_TOKEN || '').trim();
  const mount = String(env.VAULT_TRANSIT_MOUNT || 'transit').trim().replace(/^\/+|\/+$/g, '');
  const namespace = String(env.VAULT_NAMESPACE || '').trim() || null;
  if (!vaultAddr || !token) {
    throw hsmUnavailable(
      'VAULT_ADDR (or OPENBAO_ADDR) and VAULT_TOKEN (or OPENBAO_TOKEN) are required for SIGNING_KEY_BACKEND=vault-transit.',
    );
  }
  return { vaultAddr, token, mount, namespace };
}

function defaultHttpRequest({ url, method = 'GET', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      reject(hsmUnavailable(`Invalid Vault/OpenBao URL: ${url}`));
      return;
    }
    const transport = parsed.protocol === 'http:' ? httpMod : httpsMod;
    const payload = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const reqHeaders = {
      Accept: 'application/json',
      ...headers,
    };
    if (payload != null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = transport.request(
      parsed,
      { method, headers: reqHeaders, timeout: 10000 },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch (_) {
            json = null;
          }
          resolve({ status: res.statusCode || 0, text, json });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', (error) => {
      reject(hsmUnavailable(`OpenBao/Vault Transit unreachable (${error.message})`));
    });
    if (payload != null) req.write(payload);
    req.end();
  });
}

function transitKeyName(userId) {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `can-user-sign-${userId}-${suffix}`.replace(/[^0-9a-zA-Z-]/g, '').slice(0, 127);
}

function buildVaultHeaders(cfg) {
  const headers = { 'X-Vault-Token': cfg.token };
  if (cfg.namespace) headers['X-Vault-Namespace'] = cfg.namespace;
  return headers;
}

async function createVaultTransitKey({ userId, algorithm = 'ECDSA_P256', env = process.env, http } = {}) {
  assertLinuxSigningAlgorithm(algorithm);
  const cfg = resolveVaultConfig(env);
  const request = http || defaultHttpRequest;
  const keyId = transitKeyName(userId);
  const headers = buildVaultHeaders(cfg);

  const createRes = await request({
    url: `${cfg.vaultAddr}/v1/${cfg.mount}/keys/${encodeURIComponent(keyId)}`,
    method: 'POST',
    headers,
    body: { type: 'ecdsa-p256', exportable: false },
  });
  if (createRes.status < 200 || createRes.status >= 300) {
    throw hsmUnavailable(
      `OpenBao/Vault Transit failed to create key (${createRes.status}): ${createRes.text || 'no body'}`,
    );
  }

  const readRes = await request({
    url: `${cfg.vaultAddr}/v1/${cfg.mount}/keys/${encodeURIComponent(keyId)}`,
    method: 'GET',
    headers,
  });
  if (readRes.status < 200 || readRes.status >= 300) {
    throw hsmUnavailable(`OpenBao/Vault Transit failed to read public key (${readRes.status})`);
  }
  const keysMap = readRes.json?.data?.keys || {};
  const latest = String(readRes.json?.data?.latest_version || '1');
  const publicKey = keysMap[latest]?.public_key;
  if (!publicKey) {
    throw hsmUnavailable('OpenBao/Vault Transit response did not include an ECDSA-P256 public_key PEM.');
  }

  return {
    keyId,
    algorithm,
    publicKey,
    privateKey: null,
    metadata: {
      backend: 'vault-transit',
      vaultAddr: cfg.vaultAddr,
      mount: cfg.mount,
      keyVersion: Number(latest) || 1,
      kty: 'EC',
      crv: 'P-256',
      privateKeyStored: false,
      generatedAt: new Date().toISOString(),
      algorithm,
    },
  };
}

function normalizeVaultSignature(sigField) {
  const raw = String(sigField || '').trim();
  // Vault Transit returns "vault:v1:<base64-asn1-der>"
  const parts = raw.split(':');
  const b64 = parts.length >= 3 && parts[0] === 'vault' ? parts.slice(2).join(':') : raw;
  if (!b64) {
    throw hsmUnavailable('OpenBao/Vault Transit sign response contained an empty signature.');
  }
  return b64;
}

async function signWithVaultTransitKey({ userKey, contractHash, env = process.env, http } = {}) {
  const cfg = resolveVaultConfig({
    ...env,
    VAULT_ADDR: userKey?.metadata?.vaultAddr || env.VAULT_ADDR || env.OPENBAO_ADDR,
    VAULT_TRANSIT_MOUNT: userKey?.metadata?.mount || env.VAULT_TRANSIT_MOUNT || 'transit',
  });
  const request = http || defaultHttpRequest;
  const headers = buildVaultHeaders(cfg);

  // contractHash is a hex SHA-256 digest of the canonical Ricardian payload.
  const digestBytes = Buffer.from(String(contractHash || ''), 'hex');
  if (digestBytes.length !== 32) {
    const err = new Error('contractHash must be a 64-character hex SHA-256 digest');
    err.statusCode = 400;
    throw err;
  }

  const res = await request({
    url: `${cfg.vaultAddr}/v1/${cfg.mount}/sign/${encodeURIComponent(userKey.keyId)}/sha2-256`,
    method: 'POST',
    headers,
    body: {
      input: digestBytes.toString('base64'),
      prehashed: true,
      marshaling_algorithm: 'asn1',
    },
  });
  if (res.status < 200 || res.status >= 300) {
    throw hsmUnavailable(
      `OpenBao/Vault Transit signing failed (${res.status}): ${res.text || 'no body'}`,
    );
  }
  const signature = normalizeVaultSignature(res.json?.data?.signature);
  return {
    signature,
    vaultAddr: cfg.vaultAddr,
    mount: cfg.mount,
    rawSignature: res.json?.data?.signature,
  };
}

function verifyVaultSignature(publicKey, contractHash, signature) {
  try {
    let pem = publicKey;
    if (pem && typeof pem === 'object') pem = pem.pem || pem.publicKey;
    if (typeof pem === 'string' && pem.trim().startsWith('{')) {
      const parsed = JSON.parse(pem);
      pem = parsed.pem || parsed.publicKey || pem;
    }
    const digest = Buffer.from(String(contractHash || ''), 'hex');
    const sigBuf = Buffer.from(normalizeVaultSignature(signature), 'base64');
    // Vault signs prehashed SHA-256 digest directly; verify using Node crypto with DER or IEEE-P1363.
    const keyObj = crypto.createPublicKey(pem);
    if (digest.length === 32) {
      // Standard ECDSA verification over the message when Vault signs prehashed SHA-256:
      // Note: Node's crypto.verify(null, ...) is only for Ed25519; for ECDSA over prehashed digest,
      // callers verifying raw contractHash bytes should pass the exact preimage or use createVerify.
      // When contractHash itself is signed with prehashed:true, verify against ASN.1 DER via raw ECDSA:
      return verifyPrehashedEcdsaP256(keyObj, digest, sigBuf);
    }
    return false;
  } catch (_) {
    return false;
  }
}

/**
 * Pure Node.js verification of an ECDSA-P256 signature over a 32-byte prehashed SHA-256 digest.
 * Supports ASN.1 DER (Vault Transit default) and 64-byte raw IEEE-P1363 (r || s).
 */
function verifyPrehashedEcdsaP256(keyObj, digest32, sigBuf) {
  const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  const P256_P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  const P256_A = P256_P - 3n;
  const GX = BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296');
  const GY = BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5');

  const mod = (a, m) => ((a % m) + m) % m;
  const modInv = (a, m) => {
    let [oldR, r] = [mod(a, m), m];
    let [oldS, s] = [1n, 0n];
    while (r !== 0n) {
      const q = oldR / r;
      [oldR, r] = [r, oldR - q * r];
      [oldS, s] = [s, oldS - q * s];
    }
    if (oldR !== 1n) throw new Error('non-invertible');
    return mod(oldS, m);
  };
  const pointAdd = (P, Q) => {
    if (!P) return Q;
    if (!Q) return P;
    const [x1, y1] = P;
    const [x2, y2] = Q;
    if (x1 === x2 && mod(y1 + y2, P256_P) === 0n) return null;
    const lam = x1 === x2 && y1 === y2
      ? mod((3n * x1 * x1 + P256_A) * modInv(2n * y1, P256_P), P256_P)
      : mod((y2 - y1) * modInv(x2 - x1, P256_P), P256_P);
    const x3 = mod(lam * lam - x1 - x2, P256_P);
    const y3 = mod(lam * (x1 - x3) - y1, P256_P);
    return [x3, y3];
  };
  const pointMul = (k, P) => {
    let R = null;
    let A = P;
    let n = k;
    while (n > 0n) {
      if (n & 1n) R = pointAdd(R, A);
      A = pointAdd(A, A);
      n >>= 1n;
    }
    return R;
  };

  let r;
  let s;
  if (sigBuf.length === 64) {
    r = BigInt('0x' + sigBuf.subarray(0, 32).toString('hex'));
    s = BigInt('0x' + sigBuf.subarray(32, 64).toString('hex'));
  } else {
    // Parse ASN.1 SEQUENCE { INTEGER r, INTEGER s }
    if (sigBuf[0] !== 0x30) return false;
    let idx = 2;
    if (sigBuf[1] & 0x80) idx = 2 + (sigBuf[1] & 0x7f);
    if (sigBuf[idx] !== 0x02) return false;
    const rLen = sigBuf[idx + 1];
    r = BigInt('0x' + sigBuf.subarray(idx + 2, idx + 2 + rLen).toString('hex'));
    idx = idx + 2 + rLen;
    if (sigBuf[idx] !== 0x02) return false;
    const sLen = sigBuf[idx + 1];
    s = BigInt('0x' + sigBuf.subarray(idx + 2, idx + 2 + sLen).toString('hex'));
  }

  if (r <= 0n || r >= P256_N || s <= 0n || s >= P256_N) return false;
  const jwk = keyObj.export({ format: 'jwk' });
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') return false;
  const qx = BigInt('0x' + Buffer.from(jwk.x, 'base64url').toString('hex'));
  const qy = BigInt('0x' + Buffer.from(jwk.y, 'base64url').toString('hex'));
  const z = BigInt('0x' + digest32.toString('hex'));
  const w = modInv(s, P256_N);
  const u1 = mod(z * w, P256_N);
  const u2 = mod(r * w, P256_N);
  const pt = pointAdd(pointMul(u1, [GX, GY]), pointMul(u2, [qx, qy]));
  if (!pt) return false;
  return mod(pt[0], P256_N) === r;
}

function resolvePkcs11Config(env = process.env) {
  const modulePath = String(env.PKCS11_MODULE_PATH || '').trim();
  const slot = env.PKCS11_SLOT != null && String(env.PKCS11_SLOT).trim() !== '' ? Number(env.PKCS11_SLOT) : 0;
  const pinFile = String(env.PKCS11_PIN_FILE || '').trim();
  const pinEnv = String(env.PKCS11_PIN || '').trim();
  if (!modulePath) {
    throw hsmUnavailable(
      'PKCS11_MODULE_PATH is required for SIGNING_KEY_BACKEND=pkcs11 (e.g. /usr/lib64/libCryptoki2_64.so or SoftHSMv2).',
    );
  }
  if (!pinFile && !pinEnv) {
    throw hsmUnavailable('PKCS11_PIN_FILE (or PKCS11_PIN) is required for SIGNING_KEY_BACKEND=pkcs11.');
  }
  return { modulePath, slot, pinFile, pinEnv };
}

async function createPkcs11SigningKey({ algorithm = 'ECDSA_P256', env = process.env, pkcs11Driver } = {}) {
  assertLinuxSigningAlgorithm(algorithm);
  const cfg = resolvePkcs11Config(env);
  if (pkcs11Driver && typeof pkcs11Driver.createEcP256Key === 'function') {
    return pkcs11Driver.createEcP256Key({ ...cfg, algorithm });
  }
  try {
    // Optional native module installed on enterprise Linux HSM hosts.
    // eslint-disable-next-line global-require, import/no-unresolved
    require('pkcs11js');
  } catch (_) {
    throw hsmUnavailable(
      `PKCS#11 native bridge (pkcs11js) is not installed on this host for module ${cfg.modulePath}. Signing failed closed.`,
    );
  }
  throw hsmUnavailable(
    `PKCS#11 HSM session for ${cfg.modulePath} (slot ${cfg.slot}) requires a configured driver adapter. Signing failed closed.`,
  );
}

async function signWithPkcs11Key({ userKey, contractHash, env = process.env, pkcs11Driver } = {}) {
  const cfg = resolvePkcs11Config(env);
  if (pkcs11Driver && typeof pkcs11Driver.signDigest === 'function') {
    return pkcs11Driver.signDigest({ ...cfg, keyId: userKey.keyId, contractHash });
  }
  throw hsmUnavailable(
    `PKCS#11 HSM driver for ${cfg.modulePath} is not initialized for key ${userKey.keyId}. Signing failed closed.`,
  );
}

module.exports = {
  hsmUnavailable,
  assertLinuxSigningAlgorithm,
  resolveVaultConfig,
  createVaultTransitKey,
  signWithVaultTransitKey,
  verifyVaultSignature,
  verifyPrehashedEcdsaP256,
  resolvePkcs11Config,
  createPkcs11SigningKey,
  signWithPkcs11Key,
};
