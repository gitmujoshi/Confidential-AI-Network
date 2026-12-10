/**
 * Cryptographic report_data binding for hardware attestation quotes (AMD SEV-SNP & Intel TDX).
 *
 * Binds both fresh single-use owner broker nonces and the guest's ephemeral clean-room
 * public key (hybrid1.pk. or hpke1.) into the 64-byte hardware report_data field:
 *
 *   report_data = SHA-512( canonicalJson(nonces) || "|" || pkCcr )
 *
 * Canonical JSON sorts object keys lexicographically with no whitespace so Node and
 * Python (json.dumps(..., sort_keys=True, separators=(",", ":"))) produce identical bytes.
 */

const crypto = require('crypto');

function canonicalize(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
}

function computeReportDataBinding({ nonces, pkCcr } = {}) {
  if (!nonces || typeof nonces !== 'object' || Object.keys(nonces).length === 0) {
    const err = new Error('REPORT_BINDING_INVALID: nonces object is required to compute report_data binding.');
    err.statusCode = 400;
    err.code = 'REPORT_BINDING_INVALID';
    throw err;
  }
  const pk = String(pkCcr || '').trim();
  if (!pk) {
    const err = new Error('REPORT_BINDING_INVALID: pkCcr is required to compute report_data binding.');
    err.statusCode = 400;
    err.code = 'REPORT_BINDING_INVALID';
    throw err;
  }
  const preimage = `${canonicalize(nonces)}|${pk}`;
  return crypto.createHash('sha512').update(preimage, 'utf8').digest('hex');
}

function resolveExpectedReportData(body = {}) {
  if (body.nonceBundle && body.pkCcr) {
    return computeReportDataBinding({ nonces: body.nonceBundle, pkCcr: body.pkCcr });
  }
  return body.expectedReportData || null;
}

module.exports = {
  canonicalize,
  computeReportDataBinding,
  resolveExpectedReportData,
};
