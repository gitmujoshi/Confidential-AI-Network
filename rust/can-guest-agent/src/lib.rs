//! Minimal-TCB cryptographic enclave core for Confidential AI Network.
//!
//! Wire-compatible byte-for-byte with:
//! - Node.js control plane (`backend/services/pqc.js`)
//! - Python guest fallback (`backend/local-training/guest_key.py`)
//!
//! Protocols implemented:
//! - `hybrid1.` : X25519 + NIST FIPS 203 ML-KEM-768  -> HKDF-SHA256 -> AES-256-GCM
//! - `hybrid2.` : X25519 + NIST FIPS 203 ML-KEM-1024 -> HKDF-SHA384 -> AES-256-GCM
//! - `CANSEAL1` : AES-256-GCM dataset/artifact envelope
//! - `report_data` : 64-byte SHA-512 cryptographic binding of `(nonce || hybridPublicKey)`
//!   for AMD SEV-SNP / Intel TDX `configfs-tsm` hardware quotes.

use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use hkdf::Hkdf;
use ml_kem::{
    kem::{Decapsulate, Encapsulate},
    EncodedSizeUser, KemCore, MlKem1024, MlKem1024Params, MlKem768, MlKem768Params,
};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256, Sha384, Sha512};
use x25519_dalek::{PublicKey as X25519PublicKey, StaticSecret as X25519Secret};
use zeroize::Zeroizing;

pub const X25519_LEN: usize = 32;
pub const KEM768_EK_LEN: usize = 1184;
pub const KEM768_CT_LEN: usize = 1088;
pub const KEM1024_EK_LEN: usize = 1568;
pub const KEM1024_CT_LEN: usize = 1568;
pub const IV_LEN: usize = 12;
pub const TAG_LEN: usize = 16;

pub const INFO_V1: &[u8] = b"CAN-HYBRID-MLKEM768-X25519-v1";
pub const INFO_V2: &[u8] = b"CAN-HYBRID-MLKEM1024-X25519-v2";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HybridProfile {
    Level3, // hybrid1. (ML-KEM-768 + X25519 + HKDF-SHA256)
    Level5, // hybrid2. (ML-KEM-1024 + X25519 + HKDF-SHA384)
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeygenOutput {
    pub hybrid_public_key: String,
    pub hpke_public_key: String,
    pub private_key: String,
    pub mlkem_secret_key: String,
    pub profile: String,
    pub backend: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CanSealHeader {
    v: u32,
    alg: String,
    nonce: String,
    key_type: String,
    owner_id: String,
}

fn b64url_encode(data: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(data)
}

fn b64url_decode(s: &str) -> Result<Vec<u8>, String> {
    URL_SAFE_NO_PAD
        .decode(s.trim_end_matches('='))
        .map_err(|e| format!("base64url decode error: {e}"))
}

fn derive_aes_key(
    ss_x: &[u8],
    ss_kem: &[u8],
    eph_pub: &[u8],
    kem_ct: &[u8],
    profile: HybridProfile,
) -> Result<Zeroizing<[u8; 32]>, String> {
    let mut ikm = Zeroizing::new(Vec::with_capacity(ss_x.len() + ss_kem.len()));
    ikm.extend_from_slice(ss_x);
    ikm.extend_from_slice(ss_kem);

    let mut salt = Vec::with_capacity(eph_pub.len() + kem_ct.len());
    salt.extend_from_slice(eph_pub);
    salt.extend_from_slice(kem_ct);

    let mut okm = Zeroizing::new([0u8; 32]);
    match profile {
        HybridProfile::Level3 => {
            let hk = Hkdf::<Sha256>::new(Some(&salt), &ikm);
            hk.expand(INFO_V1, okm.as_mut())
                .map_err(|_| "HKDF-SHA256 expand failed".to_string())?;
        }
        HybridProfile::Level5 => {
            let hk = Hkdf::<Sha384>::new(Some(&salt), &ikm);
            hk.expand(INFO_V2, okm.as_mut())
                .map_err(|_| "HKDF-SHA384 expand failed".to_string())?;
        }
    }
    Ok(okm)
}

/// Generate an ephemeral X25519 + ML-KEM keypair for confidential key release.
pub fn generate_hybrid_keypair(profile: HybridProfile) -> KeygenOutput {
    let mut rng = OsRng;
    let x_secret = X25519Secret::random_from_rng(&mut rng);
    let x_public = X25519PublicKey::from(&x_secret);
    let x_priv_bytes = Zeroizing::new(x_secret.to_bytes());
    let x_pub_bytes = x_public.as_bytes();

    match profile {
        HybridProfile::Level3 => {
            let (dk, ek) = MlKem768::generate(&mut rng);
            let ek_bytes = ek.as_bytes();
            let dk_bytes = Zeroizing::new(dk.as_bytes().to_vec());

            let mut combined_pk = Vec::with_capacity(X25519_LEN + KEM768_EK_LEN);
            combined_pk.extend_from_slice(x_pub_bytes);
            combined_pk.extend_from_slice(ek_bytes.as_slice());

            KeygenOutput {
                hybrid_public_key: format!("hybrid1.pk.{}", b64url_encode(&combined_pk)),
                hpke_public_key: format!("hpke1.{}", b64url_encode(x_pub_bytes)),
                private_key: b64url_encode(x_priv_bytes.as_ref()),
                mlkem_secret_key: b64url_encode(dk_bytes.as_ref()),
                profile: "level3".to_string(),
                backend: "rust-mlkem768-zeroize".to_string(),
            }
        }
        HybridProfile::Level5 => {
            let (dk, ek) = MlKem1024::generate(&mut rng);
            let ek_bytes = ek.as_bytes();
            let dk_bytes = Zeroizing::new(dk.as_bytes().to_vec());

            let mut combined_pk = Vec::with_capacity(X25519_LEN + KEM1024_EK_LEN);
            combined_pk.extend_from_slice(x_pub_bytes);
            combined_pk.extend_from_slice(ek_bytes.as_slice());

            KeygenOutput {
                hybrid_public_key: format!("hybrid2.pk.{}", b64url_encode(&combined_pk)),
                hpke_public_key: format!("hpke1.{}", b64url_encode(x_pub_bytes)),
                private_key: b64url_encode(x_priv_bytes.as_ref()),
                mlkem_secret_key: b64url_encode(dk_bytes.as_ref()),
                profile: "level5".to_string(),
                backend: "rust-mlkem1024-zeroize".to_string(),
            }
        }
    }
}

/// Seal plaintext to a `hybrid1.pk.` or `hybrid2.pk.` public key.
pub fn hybrid_seal(hybrid_public_key: &str, plaintext: &[u8]) -> Result<String, String> {
    let (profile, pk_prefix, ct_prefix, kem_ek_len, info) =
        if hybrid_public_key.starts_with("hybrid2.pk.") {
            (
                HybridProfile::Level5,
                "hybrid2.pk.",
                "hybrid2.",
                KEM1024_EK_LEN,
                INFO_V2,
            )
        } else if hybrid_public_key.starts_with("hybrid1.pk.") {
            (
                HybridProfile::Level3,
                "hybrid1.pk.",
                "hybrid1.",
                KEM768_EK_LEN,
                INFO_V1,
            )
        } else {
            return Err("Recipient public key must start with hybrid1.pk. or hybrid2.pk.".into());
        };

    let raw = b64url_decode(&hybrid_public_key[pk_prefix.len()..])?;
    if raw.len() != X25519_LEN + kem_ek_len {
        return Err(format!(
            "Hybrid public key length mismatch: got {}, expected {}",
            raw.len(),
            X25519_LEN + kem_ek_len
        ));
    }

    let mut x_pub_arr = [0u8; X25519_LEN];
    x_pub_arr.copy_from_slice(&raw[..X25519_LEN]);
    let recipient_x_pub = X25519PublicKey::from(x_pub_arr);

    let mut rng = OsRng;
    let eph_secret = X25519Secret::random_from_rng(&mut rng);
    let eph_public = X25519PublicKey::from(&eph_secret);
    let ss_x = Zeroizing::new(eph_secret.diffie_hellman(&recipient_x_pub).to_bytes());

    let (kem_ct_vec, ss_kem): (Vec<u8>, Zeroizing<Vec<u8>>) = match profile {
        HybridProfile::Level3 => {
            let ek_encoded = ml_kem::Encoded::<ml_kem::kem::EncapsulationKey<MlKem768Params>>::try_from(
                &raw[X25519_LEN..],
            )
            .map_err(|_| "Invalid ML-KEM-768 encapsulation key".to_string())?;
            let ek = ml_kem::kem::EncapsulationKey::<MlKem768Params>::from_bytes(&ek_encoded);
            let (ct, ss) = ek
                .encapsulate(&mut rng)
                .map_err(|_| "ML-KEM-768 encapsulate failed".to_string())?;
            (ct.as_slice().to_vec(), Zeroizing::new(ss.as_slice().to_vec()))
        }
        HybridProfile::Level5 => {
            let ek_encoded = ml_kem::Encoded::<ml_kem::kem::EncapsulationKey<MlKem1024Params>>::try_from(
                &raw[X25519_LEN..],
            )
            .map_err(|_| "Invalid ML-KEM-1024 encapsulation key".to_string())?;
            let ek = ml_kem::kem::EncapsulationKey::<MlKem1024Params>::from_bytes(&ek_encoded);
            let (ct, ss) = ek
                .encapsulate(&mut rng)
                .map_err(|_| "ML-KEM-1024 encapsulate failed".to_string())?;
            (ct.as_slice().to_vec(), Zeroizing::new(ss.as_slice().to_vec()))
        }
    };

    let aes_key = derive_aes_key(
        ss_x.as_ref(),
        ss_kem.as_ref(),
        eph_public.as_bytes(),
        &kem_ct_vec,
        profile,
    )?;

    let mut iv = [0u8; IV_LEN];
    rng.fill_bytes(&mut iv);
    let cipher = Aes256Gcm::new_from_slice(aes_key.as_ref())
        .map_err(|_| "AES-256-GCM init failed".to_string())?;
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&iv),
            Payload {
                msg: plaintext,
                aad: info,
            },
        )
        .map_err(|_| "AES-256-GCM encrypt failed".to_string())?;

    let mut packed = Vec::with_capacity(X25519_LEN + kem_ct_vec.len() + IV_LEN + ciphertext.len());
    packed.extend_from_slice(eph_public.as_bytes());
    packed.extend_from_slice(&kem_ct_vec);
    packed.extend_from_slice(&iv);
    packed.extend_from_slice(&ciphertext);

    Ok(format!("{ct_prefix}{}", b64url_encode(&packed)))
}

/// Unwrap a `hybrid1.` or `hybrid2.` ciphertext using the enclave's private keys.
/// All intermediate secrets are zeroized deterministically on drop.
pub fn hybrid_open(
    x25519_private_b64url: &str,
    mlkem_secret_b64url: &str,
    wrapped: &str,
) -> Result<Zeroizing<Vec<u8>>, String> {
    let (profile, ct_prefix, kem_ct_len, info) =
        if wrapped.starts_with("hybrid2.") && !wrapped.starts_with("hybrid2.pk.") {
            (HybridProfile::Level5, "hybrid2.", KEM1024_CT_LEN, INFO_V2)
        } else if wrapped.starts_with("hybrid1.") && !wrapped.starts_with("hybrid1.pk.") {
            (HybridProfile::Level3, "hybrid1.", KEM768_CT_LEN, INFO_V1)
        } else {
            return Err("Wrapped key must start with hybrid1. or hybrid2.".into());
        };

    let packed = b64url_decode(&wrapped[ct_prefix.len()..])?;
    let min_len = X25519_LEN + kem_ct_len + IV_LEN + TAG_LEN;
    if packed.len() < min_len {
        return Err("Hybrid seal is truncated".into());
    }

    let eph_pub_slice = &packed[..X25519_LEN];
    let kem_ct_slice = &packed[X25519_LEN..X25519_LEN + kem_ct_len];
    let iv_slice = &packed[X25519_LEN + kem_ct_len..X25519_LEN + kem_ct_len + IV_LEN];
    let sealed_slice = &packed[X25519_LEN + kem_ct_len + IV_LEN..];

    let x_priv_vec = Zeroizing::new(b64url_decode(x25519_private_b64url)?);
    if x_priv_vec.len() != X25519_LEN {
        return Err("X25519 private key must be 32 bytes".into());
    }
    let mut x_priv_arr = Zeroizing::new([0u8; X25519_LEN]);
    x_priv_arr.copy_from_slice(&x_priv_vec);
    let x_secret = X25519Secret::from(*x_priv_arr);

    let mut eph_pub_arr = [0u8; X25519_LEN];
    eph_pub_arr.copy_from_slice(eph_pub_slice);
    let eph_pub = X25519PublicKey::from(eph_pub_arr);

    let ss_x = Zeroizing::new(x_secret.diffie_hellman(&eph_pub).to_bytes());

    let dk_raw = Zeroizing::new(b64url_decode(mlkem_secret_b64url)?);
    let ss_kem: Zeroizing<Vec<u8>> = match profile {
        HybridProfile::Level3 => {
            let dk_encoded =
                ml_kem::Encoded::<ml_kem::kem::DecapsulationKey<MlKem768Params>>::try_from(
                    dk_raw.as_slice(),
                )
                .map_err(|_| "Invalid ML-KEM-768 secret key length".to_string())?;
            let dk = ml_kem::kem::DecapsulationKey::<MlKem768Params>::from_bytes(&dk_encoded);
            let ct = ml_kem::Ciphertext::<MlKem768>::try_from(kem_ct_slice)
                .map_err(|_| "Invalid ML-KEM-768 ciphertext length".to_string())?;
            let ss = dk
                .decapsulate(&ct)
                .map_err(|_| "ML-KEM-768 decapsulate failed".to_string())?;
            Zeroizing::new(ss.as_slice().to_vec())
        }
        HybridProfile::Level5 => {
            let dk_encoded =
                ml_kem::Encoded::<ml_kem::kem::DecapsulationKey<MlKem1024Params>>::try_from(
                    dk_raw.as_slice(),
                )
                .map_err(|_| "Invalid ML-KEM-1024 secret key length".to_string())?;
            let dk = ml_kem::kem::DecapsulationKey::<MlKem1024Params>::from_bytes(&dk_encoded);
            let ct = ml_kem::Ciphertext::<MlKem1024>::try_from(kem_ct_slice)
                .map_err(|_| "Invalid ML-KEM-1024 ciphertext length".to_string())?;
            let ss = dk
                .decapsulate(&ct)
                .map_err(|_| "ML-KEM-1024 decapsulate failed".to_string())?;
            Zeroizing::new(ss.as_slice().to_vec())
        }
    };

    let aes_key = derive_aes_key(
        ss_x.as_ref(),
        ss_kem.as_ref(),
        eph_pub_slice,
        kem_ct_slice,
        profile,
    )?;

    let cipher = Aes256Gcm::new_from_slice(aes_key.as_ref())
        .map_err(|_| "AES-256-GCM init failed".to_string())?;
    let plaintext = cipher
        .decrypt(
            Nonce::from_slice(iv_slice),
            Payload {
                msg: sealed_slice,
                aad: info,
            },
        )
        .map_err(|_| "AES-256-GCM authentication failed".to_string())?;

    Ok(Zeroizing::new(plaintext))
}

/// Seal a dataset/model blob into the canonical `CANSEAL1` AES-256-GCM envelope.
pub fn seal_canseal(
    key: &[u8],
    plaintext: &[u8],
    key_type: &str,
    owner_id: &str,
) -> Result<Vec<u8>, String> {
    let mut nonce_bytes = [0u8; IV_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);

    let header = CanSealHeader {
        v: 1,
        alg: "AES-256-GCM".to_string(),
        nonce: b64url_encode(&nonce_bytes),
        key_type: key_type.to_string(),
        owner_id: owner_id.to_string(),
    };
    let header_json =
        serde_json::to_vec(&header).map_err(|e| format!("header serialize error: {e}"))?;

    let cipher =
        Aes256Gcm::new_from_slice(key).map_err(|_| "CANSEAL1 key must be 32 bytes".to_string())?;
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plaintext)
        .map_err(|_| "CANSEAL1 encrypt failed".to_string())?;

    let mut out = Vec::with_capacity(9 + header_json.len() + 1 + ciphertext.len());
    out.extend_from_slice(b"CANSEAL1\n");
    out.extend_from_slice(&header_json);
    out.push(b'\n');
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

/// Decrypt a `CANSEAL1` envelope into a zeroizing buffer.
pub fn decrypt_canseal(key: &[u8], blob: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    const PREFIX: &[u8] = b"CANSEAL1\n";
    if !blob.starts_with(PREFIX) {
        return Err("Blob is not a CANSEAL1 envelope".into());
    }
    let rest = &blob[PREFIX.len()..];
    let nl = rest
        .iter()
        .position(|&b| b == b'\n')
        .ok_or_else(|| "Malformed CANSEAL1 envelope (missing header newline)".to_string())?;
    let header: CanSealHeader = serde_json::from_slice(&rest[..nl])
        .map_err(|e| format!("Invalid CANSEAL1 header JSON: {e}"))?;
    if header.alg != "AES-256-GCM" {
        return Err("CANSEAL1 envelope is not AES-256-GCM".into());
    }
    let nonce_bytes = b64url_decode(&header.nonce)?;
    if nonce_bytes.len() != IV_LEN {
        return Err("Invalid CANSEAL1 nonce length".into());
    }
    let cipher =
        Aes256Gcm::new_from_slice(key).map_err(|_| "CANSEAL1 key must be 32 bytes".to_string())?;
    let plaintext = cipher
        .decrypt(Nonce::from_slice(&nonce_bytes), &rest[nl + 1..])
        .map_err(|_| "CANSEAL1 decryption authentication failed".to_string())?;
    Ok(Zeroizing::new(plaintext))
}

/// Compute 64-byte hardware attestation `report_data` cryptographically binding
/// a release nonce and the enclave's ephemeral hybrid public key:
/// `SHA-512("CAN-REPORT-DATA-v1|" || nonce || "|" || hybrid_public_key)`.
pub fn compute_report_data(nonce: &str, hybrid_public_key: &str) -> [u8; 64] {
    let mut hasher = Sha512::new();
    hasher.update(b"CAN-REPORT-DATA-v1|");
    hasher.update(nonce.as_bytes());
    hasher.update(b"|");
    hasher.update(hybrid_public_key.as_bytes());
    let digest = hasher.finalize();
    let mut out = [0u8; 64];
    out.copy_from_slice(&digest);
    out
}

pub fn encode_b64url(data: &[u8]) -> String {
    b64url_encode(data)
}

/// Request a hardware-signed attestation quote from the Linux kernel's
/// `configfs-tsm` subsystem (`/sys/kernel/config/tsm/report/`), supported on
/// AMD SEV-SNP and Intel TDX Linux >= 6.7 confidential guests.
/// Fails closed with `CONFIGFS_TSM_UNAVAILABLE` on non-TEE hosts.
pub fn request_configfs_tsm_quote(report_data: &[u8; 64]) -> Result<(String, Vec<u8>), String> {
    let base = std::path::Path::new("/sys/kernel/config/tsm/report");
    if !base.is_dir() {
        return Err(
            "CONFIGFS_TSM_UNAVAILABLE: /sys/kernel/config/tsm/report is not mounted on this host"
                .into(),
        );
    }
    let mut rand_suffix = [0u8; 8];
    OsRng.fill_bytes(&mut rand_suffix);
    let dir = base.join(format!("can-{}", b64url_encode(&rand_suffix)));
    std::fs::create_dir(&dir).map_err(|e| format!("failed to allocate tsm report slot: {e}"))?;

    let result = (|| -> Result<(String, Vec<u8>), String> {
        std::fs::write(dir.join("inblob"), report_data)
            .map_err(|e| format!("failed to write tsm inblob: {e}"))?;
        let provider = std::fs::read_to_string(dir.join("provider"))
            .unwrap_or_else(|_| "unknown".to_string())
            .trim()
            .to_string();
        let outblob = std::fs::read(dir.join("outblob"))
            .map_err(|e| format!("failed to read tsm outblob: {e}"))?;
        if outblob.is_empty() {
            return Err("CONFIGFS_TSM_EMPTY_QUOTE: hardware returned empty outblob".into());
        }
        Ok((provider, outblob))
    })();

    let _ = std::fs::remove_dir(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hybrid1_roundtrip_and_tamper_rejection() {
        let kp = generate_hybrid_keypair(HybridProfile::Level3);
        assert!(kp.hybrid_public_key.starts_with("hybrid1.pk."));
        let dek = [0x42u8; 32];
        let sealed = hybrid_seal(&kp.hybrid_public_key, &dek).expect("seal");
        assert!(sealed.starts_with("hybrid1."));
        let opened = hybrid_open(&kp.private_key, &kp.mlkem_secret_key, &sealed).expect("open");
        assert_eq!(opened.as_slice(), &dek);

        // Wrong recipient key must fail AEAD verification
        let other = generate_hybrid_keypair(HybridProfile::Level3);
        assert!(hybrid_open(&other.private_key, &other.mlkem_secret_key, &sealed).is_err());
    }

    #[test]
    fn hybrid2_level5_roundtrip_and_tamper_rejection() {
        let kp = generate_hybrid_keypair(HybridProfile::Level5);
        assert!(kp.hybrid_public_key.starts_with("hybrid2.pk."));
        let dek = [0xA5u8; 32];
        let sealed = hybrid_seal(&kp.hybrid_public_key, &dek).expect("seal");
        assert!(sealed.starts_with("hybrid2."));
        let opened = hybrid_open(&kp.private_key, &kp.mlkem_secret_key, &sealed).expect("open");
        assert_eq!(opened.as_slice(), &dek);

        let mut tampered = sealed.clone();
        tampered.pop();
        tampered.push(if sealed.ends_with('A') { 'B' } else { 'A' });
        assert!(hybrid_open(&kp.private_key, &kp.mlkem_secret_key, &tampered).is_err());
    }

    #[test]
    fn canseal1_roundtrip() {
        let dek = [0x11u8; 32];
        let msg = b"confidential-training-shard-bytes";
        let blob = seal_canseal(&dek, msg, "DEK", "did:can:tdp").expect("seal");
        let opened = decrypt_canseal(&dek, &blob).expect("decrypt");
        assert_eq!(opened.as_slice(), msg);
    }

    #[test]
    fn report_data_is_deterministic_64_bytes() {
        let a = compute_report_data("nonce-1", "hybrid2.pk.abc");
        let b = compute_report_data("nonce-1", "hybrid2.pk.abc");
        let c = compute_report_data("nonce-2", "hybrid2.pk.abc");
        assert_eq!(a, b);
        assert_ne!(a, c);
    }

    #[test]
    fn configfs_tsm_fails_closed_without_hardware() {
        let rd = compute_report_data("nonce-hw", "hybrid2.pk.hw");
        if !std::path::Path::new("/sys/kernel/config/tsm/report").is_dir() {
            let err = request_configfs_tsm_quote(&rd).expect_err("must fail closed");
            assert!(err.contains("CONFIGFS_TSM_UNAVAILABLE"));
        }
    }
}
