# Scripts

Operational and verification scripts are grouped by purpose. **Root wrappers** (`./start-system.sh`, `./manage-scitt-ccf.sh`, `./dev-start.sh`, `./fix-auth.sh`) delegate here so docs and CI stay consistent.

## Canonical Verification & CI Commands

```bash
npm run ci:local               # Full local presubmit: hygiene + TS typecheck + Jest + pytest + ESLint + Vite build
npm run verify:hygiene         # scripts/verify-repo-hygiene.js (LICENSE, .nvmrc, doc anchors, zero hardcoded paths)
npm run demo:walkthrough       # scripts/demo-walkthrough.js (~250ms zero-Docker PQC + TDX + Merkle walkthrough)
npm --prefix backend run typecheck
npm --prefix backend run test:unit
npm --prefix frontend run lint
npm --prefix frontend run build
cargo test --manifest-path rust/can-guest-agent/Cargo.toml
```

## Layout

| Directory | Contents |
|-----------|----------|
| `startup/` | System start/stop, clean start, environment setup |
| `dev/` | Containerized dev environment (`dev-start.sh`, `dev-setup.sh`) |
| `deploy/` | Production and Ubuntu deployment helpers |
| `scitt/` | SCITT CCF management and test scripts |
| `tools/` | One-off utilities, Keycloak debug, test data helpers |
| `e2e/` | End-to-end test runner (`run-e2e-tests.js`) |
| `lib/` | Shared shell helpers (`common.sh` — repo root + Docker Compose) |

Unreferenced legacy one-off scripts are archived under `archive/legacy-code/scripts/`.

## Common Runtime Entry Points

```bash
./start-system.sh              # → scripts/startup/start-system.sh
./manage-scitt-ccf.sh status   # → scripts/scitt/manage-scitt-ccf.sh
./dev-start.sh                 # → scripts/dev/dev-start.sh
./fix-auth.sh                  # → scripts/fix-auth-unified.sh
npm run status                 # → scripts/status.js
npm run test:e2e               # → scripts/e2e/run-e2e-tests.js
```

## Configuration Examples

Copy from `config/examples/` into the repo root as needed:

- `config.env.example` → `config.env`
- `env.example` → `.env`
- `env.scitt-ccf.example` → `.env.scitt-ccf`

Runtime config stays at repo root: `config.env`, `secrets.env`.
