# Release Readiness Register — 2026-12-16

Independent of locked task acceptance (20/20). Release readiness 0/10; TEST not deployed or verified; MAIN not approved. No live mutations, publishing or deployment authorized by this register.

Baseline: acceptance 7d4afc3595636f7d335beb95e3b2b119f87140d8; integrated source 8aa572d8024cdf124ed04111dc7a89df3925056f; historical candidate 1256c7bf0abe7de9d8a5080e7034a37521d55f26. Integration branch starts at acceptance HEAD; no historical candidate replacement.

| Gate | Status | Requirement / acceptance | Evidence | Blocker / remediation / approval |
|---|---|---|---|---|
| R01 | IN_PROGRESS | Reconcile all branch changes, freeze aligned release candidate | MAIN 505ee58141600f07bb2d55e4baea09b0f94a0ea4; TEST 21b6608f9a1da9ff873c1420388ca7c14b5e7352; RC 38c53c74451d25563077dd68bb559cf7e68667de; PR396 open draft. Acceptance ahead/behind respectively MAIN 2976/74, TEST 1245/0, RC 621/4, historical candidate 621/15. | Compare API capped at 300 files; reconcile divergent trees and approve new candidate, rerun affected gates. No merge MAIN. |
| R02 | IN_PROGRESS | Verify schema and ordered migration on disposable DB, preservation and recovery | backend/migrations/manifest.json latestVersion 44/latestMigration 066; 067 manual index SQL present separately; RC 49784577137 disposable lifecycle | Historical manifest lists files absent from current migration directory; do not run manifest blindly. Establish canonical baseline and actual schema metadata, validate 067 prerequisites and idempotency, backup/restore drill, owner migration approval. |
| R03 | BLOCKED | Six actual TiDB identity/grant/denial checks | docs/evidence/task19/live-verification-blocked.json | Both runtime credentials need authorized metadata-only execution; no grants/secrets changes. |
| R04 | IN_PROGRESS | Backend build, security, performance and safe dry-run on aligned source | RC 49784577137 backend and HTTP jobs; Task19 equivalent evidence | Revalidate integrated candidate, dry-run and actual binding readiness; no MAIN deploy. |
| R05 | IN_PROGRESS | Frontend production build, environment mapping, role/E2E regression | RC 49784577137 frontend build; Task17 historical E2E | Candidate-specific regression and TEST runtime pending. |
| R06 | IN_PROGRESS | Exact Setup/Portable, version/channel/feed/checksum and installed update lifecycle | desktop/electron/autoUpdate.cjs, updateChannel.cjs, SETUP_AUTO_UPDATE_TEST.md; historical Task18 synthetic evidence | No new aligned package or installed update proof. Source explicitly disables auto-install on quit and requires user confirmation; production beta override exists, review intended policy. Verify release metadata, assets, signatures and installed eligibility; owner distribution approval. |
| R07 | BLOCKED | Native Office2016, NAS ACL/disconnect, chooser and installed export/recovery | Task18 equivalent closure; historical LibreOffice metadata visibility failure retained | Native operational evidence pending; no equivalent release waiver. |
| R08 | BLOCKED | Authorized TEST deployment and isolated E2E | Historical disposable RC and Task17 E2E | R01/R02/R03/CI and TEST deployment/data cleanup authorization required. |
| R09 | IN_PROGRESS | Backup/restore, rollback, monitoring and incident drill | BACKUP_AND_RECOVERY_PLAN.md; historical Task18 synthetic rollback | Verify exact release recovery, operational alerts and owner operational approval. |
| R10 | BLOCKED | All mandatory gates, signing, artifact retention, distribution and release approvals | Locked task acceptance only | All release blockers remain; no MAIN deployment/publication. |

Retain SX3 score NULL, CAN/EP activation OFF, business mapping D7/F/G/H, cross-day occupancy and gc_work_type historical release blockers until independently reconciled; do not infer activation approval from task acceptance. Historical Task18 candidate binary evidence cannot certify a new candidate. No new CI run in this checkpoint; inherited RC evidence scoped to accepted source.

## Migration execution plan (not authorized for live execution)
Inventory canonical schema and actual TEST/MAIN metadata read-only; reconcile historical manifest with current manual migration files 028, 060–067; establish prerequisites and exact ordered delta separately per environment. Run on disposable clone first, including second application, row-count/NULL/zero and historical approved/pending checks. For 067 validate generated-column expressions and index definitions before skipping DDL. Stop on mismatch. Require verified backup and restore drill before operator-approved live migration; DDL may auto-commit, so do not promise transaction rollback. Record schema fingerprints and restore procedure. No live SQL executed.

## Update investigation
Current updater checks after 8 seconds and every six hours, only packaged non-portable/non-store apps. Download and installation require confirmation; closing the app does not install. TEST beta feed and higher semver required. These are source observations, not a diagnosis of the user's installed binary. Next inspect release metadata and exact installed identity, then isolated package lifecycle.
