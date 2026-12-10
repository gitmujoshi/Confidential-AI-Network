/**
 * Verify an Intel TDX Quote v4 offline against a pinned Intel Root CA (or local DCAP PCCS chain).
 *
 * Intel TDX DCAP Quote v4 layout:
 *  - Header:         48 bytes  (version=4 u16LE @ 0, att_key_type=2 u16LE @ 2, tee_type=0x00000081 u32LE @ 4)
 *  - TD Report Body: 584 bytes (@ 48..632):
 *      tee_tcb_svn   16 bytes @ 48
 *      mrseam        48 bytes @ 64
 *      td_attributes  8 bytes @ 160 (bit 0 = DEBUG)
 *      mrtd          48 bytes @ 184
 *      rtmr0..3      48*4     @ 376..568
 *      reportdata    64 bytes @ 568..632
 *  - Sig data len:   4 bytes u32LE @ 632
 *  - Sig data:       starts with 64-byte raw ECDSA-P256 signature (r[32] || s[32]) over bytes [0..632]
 *
 * A quote is hardware-verified only when:
 *  1. Header matches Quote v4 + ECDSA-P256 + Intel TDX (0x00000081).
 *  2. PCK leaf certificate chains through the intermediate CA to pinned TDX_ROOT_CA_PEM.
 *  3. The ECDSA-P256 SHA-256 signature over header || td_report_body verifies against the signing key.
 *  4. td_attributes DEBUG bit is 0 (unless explicitly inspected by caller).
 */

const crypto = require('crypto');

const TDX_HEADER_LEN = 48;
const TDX_BODY_LEN = 584;
const TDX_SIGNED_LEN = TDX_HEADER_LEN + TDX_BODY_LEN; // 632 bytes
const TDX_TEE_TYPE = 0x00000081;
const TDX_QUOTE_VERSION = 4;
const TDX_ATT_KEY_ECDSA_P256 = 2;

function p256RawToDer(sig64) {
  const toDerInt = (buf) => {
    let i = 0;
    while (i < buf.length - 1 && buf[i] === 0) i += 1;
    let slice = Buffer.from(buf.subarray(i));
    if (slice[0] & 0x80) slice = Buffer.concat([Buffer.from([0x00]), slice]);
    return Buffer.concat([Buffer.from([0x02, slice.length]), slice]);
  };
  const r = toDerInt(sig64.subarray(0, 32));
  const s = toDerInt(sig64.subarray(32, 64));
  const body = Buffer.concat([r, s]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

function hex(buf) {
  return Buffer.from(buf).toString('hex');
}

function verifyTdxQuote(input = {}, options = {}) {
  const quoteB64 = input.quote || input.attestationReport || input.report;
  const pckPem = input.pckCertPem || input.pckPem;
  const intermediatePem = input.intermediatePem || input.pckCaPem;
  if (!quoteB64 || !pckPem || !intermediatePem) {
    return {
      ok: false,
      code: 'TDX_QUOTE_INCOMPLETE',
      error: 'An Intel TDX quote needs quote, pckCertPem, and intermediatePem.',
    };
  }

  let raw;
  try {
    raw = Buffer.from(quoteB64, 'base64');
  } catch {
    return { ok: false, code: 'TDX_QUOTE_MALFORMED', error: 'The TDX quote is not valid base64.' };
  }

  if (raw.length < TDX_SIGNED_LEN + 4 + 64) {
    return {
      ok: false,
      code: 'TDX_QUOTE_MALFORMED',
      error: `Intel TDX v4 quote must be at least ${TDX_SIGNED_LEN + 68} bytes.`,
    };
  }

  const version = raw.readUInt16LE(0);
  const attKeyType = raw.readUInt16LE(2);
  const teeType = raw.readUInt32LE(4);
  if (version !== TDX_QUOTE_VERSION || attKeyType !== TDX_ATT_KEY_ECDSA_P256 || teeType !== TDX_TEE_TYPE) {
    return {
      ok: false,
      code: 'TDX_QUOTE_MALFORMED',
      error: 'Quote header is not Intel TDX v4 with ECDSA-P256 attestation key.',
    };
  }

  const sigDataLen = raw.readUInt32LE(TDX_SIGNED_LEN);
  if (sigDataLen < 64 || raw.length < TDX_SIGNED_LEN + 4 + sigDataLen) {
    return {
      ok: false,
      code: 'TDX_QUOTE_MALFORMED',
      error: 'Intel TDX quote signature data length is invalid or truncated.',
    };
  }

  const pinnedRootPem = options.rootCaPem || process.env.TDX_ROOT_CA_PEM || '';
  if (!pinnedRootPem) {
    return {
      ok: false,
      code: 'TDX_ROOT_UNPINNED',
      error: 'Set TDX_ROOT_CA_PEM to the pinned Intel SGX/TDX Root CA before accepting a TDX quote.',
    };
  }

  let pck;
  let intermediate;
  let root;
  try {
    pck = new crypto.X509Certificate(pckPem);
    intermediate = new crypto.X509Certificate(intermediatePem);
    root = new crypto.X509Certificate(pinnedRootPem);
  } catch {
    return {
      ok: false,
      code: 'TDX_QUOTE_CHAIN',
      error: 'TDX PCK, intermediate, or Root CA certificate could not be parsed.',
    };
  }

  let interOk = false;
  let pckOk = false;
  try {
    interOk = intermediate.verify(root.publicKey);
    pckOk = pck.verify(intermediate.publicKey);
  } catch {
    interOk = false;
    pckOk = false;
  }
  if (!interOk) {
    return {
      ok: false,
      code: 'TDX_QUOTE_CHAIN',
      error: 'Intel PCK intermediate CA is not signed by the pinned TDX Root CA.',
    };
  }
  if (!pckOk) {
    return {
      ok: false,
      code: 'TDX_QUOTE_CHAIN',
      error: 'Intel PCK certificate is not signed by the intermediate CA.',
    };
  }

  const sig64 = raw.subarray(TDX_SIGNED_LEN + 4, TDX_SIGNED_LEN + 4 + 64);
  const derSig = p256RawToDer(sig64);
  const signedBytes = raw.subarray(0, TDX_SIGNED_LEN);
  const verified = crypto.verify('sha256', signedBytes, pck.publicKey, derSig);
  if (!verified) {
    return {
      ok: false,
      code: 'TDX_QUOTE_SIGNATURE',
      error: 'Intel TDX quote ECDSA-P256 signature does not match the PCK certificate.',
    };
  }

  const tdAttributesLow = raw.readUInt32LE(160);
  const debugEnabled = Boolean(tdAttributesLow & 1);
  if (debugEnabled && !options.allowDebug) {
    return {
      ok: false,
      code: 'DEBUG_REFUSED',
      error: 'Intel TDX quote has TD_ATTRIBUTES.DEBUG enabled.',
    };
  }

  const mrtd = hex(raw.subarray(184, 184 + 48));
  const rtmr0 = hex(raw.subarray(376, 376 + 48));
  const rtmr1 = hex(raw.subarray(424, 424 + 48));
  const rtmr2 = hex(raw.subarray(472, 472 + 48));
  const rtmr3 = hex(raw.subarray(520, 520 + 48));
  const reportData = hex(raw.subarray(568, 568 + 64));

  return {
    ok: true,
    quote: {
      verified: true,
      mode: 'intel-tdx',
      algorithm: 'ECDSA-P256-SHA256',
      version,
      teeType: 'tdx',
      measurement: mrtd,
      mrtd,
      rtmrs: [rtmr0, rtmr1, rtmr2, rtmr3],
      teeTcbSvn: hex(raw.subarray(48, 64)),
      mrseam: hex(raw.subarray(64, 112)),
      debugEnabled,
      reportData,
      verifiedAt: new Date().toISOString(),
      rootPinned: true,
    },
  };
}

module.exports = {
  verifyTdxQuote,
  p256RawToDer,
  TDX_HEADER_LEN,
  TDX_BODY_LEN,
  TDX_SIGNED_LEN,
  TDX_TEE_TYPE,
  TDX_QUOTE_VERSION,
  TDX_ATT_KEY_ECDSA_P256,
};
