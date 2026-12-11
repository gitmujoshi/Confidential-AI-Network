# `can-guest-agent` — Minimal-TCB Rust TEE Enclave Edge

Memory-safe, zeroizing Rust implementation of Confidential AI Network's in-enclave key-transport boundary, drop-in compatible with `backend/local-training/guest_key.py` and `backend/services/pqc.js`.

## Guarantees
- **NIST FIPS 203 ML-KEM-768 (`hybrid1.`) and ML-KEM-1024 (`hybrid2.`) + X25519** via audited RustCrypto crates.
- **Deterministic zeroization (`zeroize::Zeroizing`)** of ephemeral private keys, KEM/ECDH shared secrets, derived AES-256-GCM keys, and unwrapped DEKs on drop — no garbage collector lingering copies.
- **Single statically linkable binary** (`opt-level = "z"`, LTO) for confidential Linux VMs (AMD SEV-SNP / Intel TDX) without pulling Python into the key-unwrapping TCB.

## Commands
```bash
cargo test --manifest-path rust/can-guest-agent/Cargo.toml
cargo run --manifest-path rust/can-guest-agent/Cargo.toml -- selftest
cargo run --manifest-path rust/can-guest-agent/Cargo.toml -- keygen-hybrid2
```
