//! CLI entrypoint for `can-guest-agent`, drop-in compatible with `guest_key.py`.
//!
//! Subcommands:
//!   selftest
//!   keygen-hybrid
//!   keygen-hybrid2
//!   open-stdin
//!   bind-report-data <nonce> <hybridPublicKey>

use std::env;
use std::io::{self, Read};
use std::process;

use can_guest_agent::{
    compute_report_data, decrypt_canseal, encode_b64url, generate_hybrid_keypair, hybrid_open,
    hybrid_seal, request_configfs_tsm_quote, seal_canseal, HybridProfile,
};
use rand_core::{OsRng, RngCore};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenStdinPayload {
    private_key: String,
    mlkem_secret_key: String,
    wrapped_key: String,
}

fn run_selftest() -> Result<(), String> {
    let mut dek = [0u8; 32];
    OsRng.fill_bytes(&mut dek);

    let kp1 = generate_hybrid_keypair(HybridProfile::Level3);
    let w1 = hybrid_seal(&kp1.hybrid_public_key, &dek)?;
    let u1 = hybrid_open(&kp1.private_key, &kp1.mlkem_secret_key, &w1)?;
    if u1.as_slice() != dek {
        return Err("hybrid1 round trip failed".into());
    }

    let kp2 = generate_hybrid_keypair(HybridProfile::Level5);
    let w2 = hybrid_seal(&kp2.hybrid_public_key, &dek)?;
    let u2 = hybrid_open(&kp2.private_key, &kp2.mlkem_secret_key, &w2)?;
    if u2.as_slice() != dek {
        return Err("hybrid2 round trip failed".into());
    }

    let blob = seal_canseal(&dek, b"training-bytes", "DEK", "did:can:tdp")?;
    let opened = decrypt_canseal(&dek, &blob)?;
    if opened.as_slice() != b"training-bytes" {
        return Err("CANSEAL1 round trip failed".into());
    }

    println!("ok (rust-mlkem768-zeroize, rust-mlkem1024-zeroize)");
    Ok(())
}

fn run_keygen(profile: HybridProfile) -> Result<(), String> {
    let kp = generate_hybrid_keypair(profile);
    let out = serde_json::to_string(&kp).map_err(|e| e.to_string())?;
    print!("{out}");
    Ok(())
}

fn run_open_stdin() -> Result<(), String> {
    let mut buf = String::new();
    io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| format!("stdin read failed: {e}"))?;
    let payload: OpenStdinPayload =
        serde_json::from_str(&buf).map_err(|e| format!("invalid JSON payload: {e}"))?;
    let plaintext = hybrid_open(
        &payload.private_key,
        &payload.mlkem_secret_key,
        &payload.wrapped_key,
    )?;
    print!("{}", encode_b64url(plaintext.as_slice()));
    Ok(())
}

fn run_bind_report_data(args: &[String]) -> Result<(), String> {
    if args.len() < 4 {
        return Err("usage: can-guest-agent bind-report-data <nonce> <hybridPublicKey>".into());
    }
    let digest = compute_report_data(&args[2], &args[3]);
    for b in digest {
        print!("{b:02x}");
    }
    println!();
    Ok(())
}

fn run_quote_tsm(args: &[String]) -> Result<(), String> {
    if args.len() < 4 {
        return Err("usage: can-guest-agent quote-tsm <nonce> <hybridPublicKey>".into());
    }
    let rd = compute_report_data(&args[2], &args[3]);
    let (provider, quote) = request_configfs_tsm_quote(&rd)?;
    println!(
        "{}",
        serde_json::json!({
            "provider": provider,
            "reportData": encode_b64url(&rd),
            "quote": encode_b64url(&quote),
            "quoteBytes": quote.len(),
        })
    );
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("");
    let res = match cmd {
        "selftest" => run_selftest(),
        "keygen-hybrid" => run_keygen(HybridProfile::Level3),
        "keygen-hybrid2" => run_keygen(HybridProfile::Level5),
        "open-stdin" => run_open_stdin(),
        "bind-report-data" => run_bind_report_data(&args),
        "quote-tsm" => run_quote_tsm(&args),
        _ => Err(
            "usage: can-guest-agent selftest|keygen-hybrid|keygen-hybrid2|open-stdin|bind-report-data|quote-tsm"
                .into(),
        ),
    };

    if let Err(err) = res {
        eprintln!("error: {err}");
        process::exit(1);
    }
}
