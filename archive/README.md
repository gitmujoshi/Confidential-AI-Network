# Repository Code & Backup Archive

**Not active runtime code.** This folder preserves historical ad-hoc scripts, point-in-time `.backup` copies, and unreferenced legacy services moved out of active source trees during the December 2026 repository consistency audit.

| Folder | Contents |
|--------|----------|
| `legacy-backups/` | Historical `.backup` copies (`server.js.backup`, `keycloakService.js.backup`, `scittCcfService.js.backup`, `scripts/*.backup`, `config-backups-202509*`, `test-data-cache.json`) |
| `legacy-code/backend-root-scripts/` | Unreferenced one-off seed/check/test scripts previously in `backend/*.js` and `backend/scripts/organize-scripts.js` |
| `legacy-code/backend-services/` | Unreferenced `privacyAnalyticsService.js` (0 callers; active DP accounting lives in `backend/local-training/train.py`, `backend/services/differentialPrivacyConfig.js`, and `backend/services/differentialPrivacyService.js`) |
| `legacy-code/routes/` | Archived backup route copy `contracts-backup.js` (superseded by `backend/routes/contracts.js`) |

Superseded documentation and guides live in [`docs/archive/`](../docs/archive/README.md).
