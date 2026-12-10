#!/usr/bin/env python3
"""Read a SEV-SNP guest report from the Linux TSM interface and submit it.

Works in both cloud (Azure AKS) and air-gapped enterprise Linux environments:
- Reads the 1184-byte report from /sys/kernel/config/tsm/report (fails closed
  with TSM_UNAVAILABLE when missing).
- Resolves VCEK and ASK either from pre-mounted PEM files
  (AMD_VCEK_PEM_PATH + AMD_ASK_PEM_PATH), from an enterprise local KDS cache
  (AMD_KDS_BASE_URL), or from AMD's public KDS when no override is set.
"""

import base64
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request

REPORT_SIZE = 0x4A0
CHIP_OFF = 0x1A0
CHIP_LEN = 64
TCB_OFF = 0x180
REPORT_DATA_LEN = 64
DEFAULT_AMD_KDS_BASE_URL = "https://kdsintf.amd.com/vcek/v1"


class QuoteUnavailable(Exception):
    def __init__(self, message, code="QUOTE_UNAVAILABLE"):
        super().__init__(message)
        self.code = code


def read_tsm_report(report_data, root="/sys/kernel/config/tsm/report"):
    if not os.path.isdir(root):
        raise QuoteUnavailable(
            "TSM_UNAVAILABLE: SEV-SNP guest report interface is not available. No quote was created.",
            code="TSM_UNAVAILABLE",
        )
    slot = os.path.join(root, "can-quote")
    os.makedirs(slot, exist_ok=True)
    blob = bytes(report_data[:REPORT_DATA_LEN]).ljust(REPORT_DATA_LEN, b"\x00")
    with open(os.path.join(slot, "inblob"), "wb") as handle:
        handle.write(blob)
    with open(os.path.join(slot, "outblob"), "rb") as handle:
        report = handle.read()
    if len(report) != REPORT_SIZE:
        raise QuoteUnavailable(
            f"TSM_UNAVAILABLE: Guest report was {len(report)} bytes. A SEV-SNP report is {REPORT_SIZE} bytes. No quote was submitted.",
            code="TSM_UNAVAILABLE",
        )
    return report


def tcb_of(report):
    tcb = report[TCB_OFF:TCB_OFF + 8]
    return {
        "blSPL": tcb[0],
        "teeSPL": tcb[1],
        "snpSPL": tcb[6],
        "ucodeSPL": tcb[7],
    }


def chip_id_of(report):
    return report[CHIP_OFF:CHIP_OFF + CHIP_LEN].hex()


def kds_urls(report, product, base_url=None):
    chip = chip_id_of(report)
    tcb = tcb_of(report)
    query = "&".join(f"{name}={value}" for name, value in tcb.items())
    root = (base_url or DEFAULT_AMD_KDS_BASE_URL).rstrip("/")
    base = f"{root}/{product}/{chip}"
    return {
        "vcek": f"{base}?{query}",
        "chain": f"{root}/{product}/cert_chain",
    }


def der_to_pem(data):
    if data.startswith(b"-----BEGIN"):
        return data.decode("utf-8")
    body = base64.b64encode(data).decode("ascii")
    lines = [body[index:index + 64] for index in range(0, len(body), 64)]
    return "-----BEGIN CERTIFICATE-----\n" + "\n".join(lines) + "\n-----END CERTIFICATE-----\n"


def ask_from_chain(chain_pem):
    parts = []
    current = []
    for line in chain_pem.splitlines():
        current.append(line)
        if line.strip() == "-----END CERTIFICATE-----":
            parts.append("\n".join(current) + "\n")
            current = []
    if not parts:
        raise QuoteUnavailable(
            "KDS_CACHE_MISS: AMD certificate chain did not contain an ASK certificate.",
            code="KDS_CACHE_MISS",
        )
    return parts[0]


def fetch(url):
    try:
        with urllib.request.urlopen(url, timeout=20) as response:
            return response.read()
    except urllib.error.URLError as error:
        raise QuoteUnavailable(
            f"KDS_CACHE_MISS: AMD KDS request failed for {url}: {error}",
            code="KDS_CACHE_MISS",
        ) from error


def load_vcek_and_ask(report, product, env):
    vcek_path = env.get("AMD_VCEK_PEM_PATH", "").strip()
    ask_path = env.get("AMD_ASK_PEM_PATH", "").strip()
    if vcek_path or ask_path:
        if not (vcek_path and ask_path):
            raise QuoteUnavailable(
                "KDS_CACHE_MISS: Both AMD_VCEK_PEM_PATH and AMD_ASK_PEM_PATH must be set together.",
                code="KDS_CACHE_MISS",
            )
        try:
            with open(vcek_path, "rb") as vh:
                vcek = der_to_pem(vh.read())
            with open(ask_path, "r", encoding="utf-8") as ah:
                ask = ask_from_chain(ah.read())
            return vcek, ask
        except OSError as error:
            raise QuoteUnavailable(
                f"KDS_CACHE_MISS: Unable to read mounted VCEK/ASK PEM files: {error}",
                code="KDS_CACHE_MISS",
            ) from error

    kds_base = env.get("AMD_KDS_BASE_URL", "").strip() or None
    urls = kds_urls(report, product, base_url=kds_base)
    vcek = der_to_pem(fetch(urls["vcek"]))
    ask = ask_from_chain(fetch(urls["chain"]).decode("utf-8"))
    return vcek, ask


def submit_quote(api_url, job_id, token, body):
    target = api_url.rstrip("/") + f"/api/tdc/training/jobs/{job_id}/sev-snp-quote"
    request = urllib.request.Request(
        target,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        raise QuoteUnavailable(f"Quote submission was rejected ({error.code}): {detail}") from error


def compute_report_data_binding(nonces, pk_ccr):
    """Canonical SHA-512 binding identical to backend/services/reportBinding.js."""
    if not isinstance(nonces, dict) or not nonces:
        raise QuoteUnavailable("REPORT_BINDING_INVALID: nonces dict is required.", code="REPORT_BINDING_INVALID")
    pk = str(pk_ccr or "").strip()
    if not pk:
        raise QuoteUnavailable("REPORT_BINDING_INVALID: pk_ccr is required.", code="REPORT_BINDING_INVALID")
    canonical = json.dumps(nonces, sort_keys=True, separators=(",", ":"))
    preimage = f"{canonical}|{pk}".encode("utf-8")
    return hashlib.sha512(preimage).digest()


def collect(env=None):
    env = os.environ if env is None else env
    job_id = env.get("TRAINING_JOB_ID", "")
    api_url = env.get("CAN_API_URL", "")
    token = env.get("CAN_GUEST_QUOTE_TOKEN", "")
    product = env.get("SNP_PRODUCT") or env.get("AZURE_SNP_PRODUCT") or "Milan"
    if not job_id or not api_url or not token:
        raise QuoteUnavailable(
            "TRAINING_JOB_ID, CAN_API_URL, and CAN_GUEST_QUOTE_TOKEN are required. No quote was submitted."
        )
    nonce_json = env.get("CAN_NONCE_BUNDLE_JSON", "").strip()
    pk_ccr = env.get("CAN_PK_CCR", "").strip()
    nonce_bundle = json.loads(nonce_json) if nonce_json else None
    if nonce_bundle and pk_ccr:
        report_data_bytes = compute_report_data_binding(nonce_bundle, pk_ccr)
    else:
        report_data_bytes = job_id.encode("utf-8")
    report = read_tsm_report(report_data_bytes)
    vcek, ask = load_vcek_and_ask(report, product, env)
    payload = {
        "report": base64.b64encode(report).decode("ascii"),
        "vcekPem": vcek,
        "askPem": ask,
    }
    if nonce_bundle and pk_ccr:
        payload["nonceBundle"] = nonce_bundle
        payload["pkCcr"] = pk_ccr
    status = submit_quote(api_url, job_id, token, payload)
    if status != 200:
        raise QuoteUnavailable(f"Quote submission returned HTTP {status}.")
    return status


def self_test():
    import tempfile

    missing = "/tmp/can-tsm-missing"
    try:
        read_tsm_report(b"job", root=missing)
    except QuoteUnavailable as error:
        if "No quote was created" not in str(error) or error.code != "TSM_UNAVAILABLE":
            raise
    else:
        raise AssertionError("a missing TSM path created a quote")

    report = bytearray(REPORT_SIZE)
    report[0:4] = (2).to_bytes(4, "little")
    report[TCB_OFF] = 3
    report[TCB_OFF + 1] = 0
    report[TCB_OFF + 6] = 7
    report[TCB_OFF + 7] = 72
    report[CHIP_OFF:CHIP_OFF + 4] = b"\x01\x02\x03\x04"

    urls = kds_urls(bytes(report), "Milan")
    if "blSPL=3" not in urls["vcek"] or not urls["vcek"].startswith("https://kdsintf.amd.com/vcek/v1/Milan/"):
        raise AssertionError(urls["vcek"])
    if urls["chain"] != "https://kdsintf.amd.com/vcek/v1/Milan/cert_chain":
        raise AssertionError(urls["chain"])

    local_urls = kds_urls(bytes(report), "Genoa", base_url="https://kds-cache.corp.local/vcek/v1/")
    if not local_urls["vcek"].startswith("https://kds-cache.corp.local/vcek/v1/Genoa/"):
        raise AssertionError(local_urls["vcek"])
    if local_urls["chain"] != "https://kds-cache.corp.local/vcek/v1/Genoa/cert_chain":
        raise AssertionError(local_urls["chain"])

    chain = (
        "-----BEGIN CERTIFICATE-----\nASK\n-----END CERTIFICATE-----\n"
        "-----BEGIN CERTIFICATE-----\nARK\n-----END CERTIFICATE-----\n"
    )
    if "ASK" not in ask_from_chain(chain) or "ARK" in ask_from_chain(chain):
        raise AssertionError("ASK was not the first certificate")

    with tempfile.TemporaryDirectory() as td:
        vp = os.path.join(td, "vcek.pem")
        ap = os.path.join(td, "ask.pem")
        with open(vp, "w", encoding="utf-8") as fh:
            fh.write("-----BEGIN CERTIFICATE-----\nVCEK\n-----END CERTIFICATE-----\n")
        with open(ap, "w", encoding="utf-8") as fh:
            fh.write(chain)
        vcek, ask = load_vcek_and_ask(bytes(report), "Genoa", {
            "AMD_VCEK_PEM_PATH": vp,
            "AMD_ASK_PEM_PATH": ap,
        })
        if "VCEK" not in vcek or "ASK" not in ask or "ARK" in ask:
            raise AssertionError("mounted PEM loading failed")

    print("guest quote self-test passed (public KDS + local KDS cache + mounted PEMs)")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test()
        sys.exit(0)
    try:
        collect()
    except QuoteUnavailable as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
