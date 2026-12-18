# P0 preparation — PARTIAL / DO NOT APPLY
Baseline 4cee455fc87810268be1cabda2f547c29ad77ac0. No production changes. The patch only rejects the production beta override and updates its assertion. It does not isolate feeds or identities and must not be applied alone. Ruleset is disabled and has no verified required contexts; never submit as-is.

## Impact matrix
- updateChannel.cjs / setup-auto-update.test.cjs: channel policy; partial patch supplied.
- autoUpdate.cjs: guard initialization and verified feed/artifact before download/install; pending.
- package.json, electron-builder.production.json, production-beta.json, test-beta.cjs: identity, feed, signing, remove legacy beta route; pending.
- electron-builder.store.cjs, task18.json: preserve existing Store and acceptance identities; regression pending.
- launcher.cjs, platformPaths.cjs, main.cjs, excelPaths.cjs: separate profile paths, preserve explicit Excel config; pending.
- publish-desktop-test-beta.yml, build-desktop-exe.yml: both publish to source repository; separate credentials and destinations; pending.
- resolveTestBetaVersion.cjs, ensureBetaUpdateManifest.cjs, verifyWindowsRelease.cjs, checkWindowsSigning.cjs: destination/version/embedded metadata/signature validation; pending.
- Task18 publisher workflows/scripts: audit remaining; no changes authorized.

## Evidence and approval checklist
Full recursive Git tree returned untruncated. Source reads establish shared repo and production beta override, shared desktop root except Store/acceptance. FAST workflow push branches do not include MAIN; exact required check contexts and integration IDs not verified. Ruleset remains DRAFT_NOT_APPLICABLE. Before implementation: complete source audit; pin distinct distribution destinations and trusted signing identity; verify signed environment metadata binds hash/version/feed; verify all publication paths; test no cross-environment update, no downgrade, Later, Store, acceptance, legacy data ownership and rollback; confirm MAIN PR checks actually run and effective admin rules. No approval requested while preparation incomplete.

## Migration / rollback runbook (preparation only)
1. Inventory authorized devices, owner, installed version, executable hash, Authenticode, app ID, endpoint and feed; collect redacted updater and installer logs. Classify confirmed wrong environment, potentially exposed, verified unaffected, unknown. Unknown is not unaffected.
2. Freeze migration until inventory and approved isolated installer exist. Close app and Excel; record open/inflight operations. Back up profile and workbooks to access-controlled encrypted storage; record SHA256 manifest and restore-test copies. Never copy tokens, cookies, session, cache or inflight markers to another environment.
3. Establish legacy ownership from installed metadata, logs and operator confirmation; quarantine ambiguous data. Map only approved Excel folder preferences and workbook copies to the same verified environment. Never infer ownership from folder name alone. Preserve original data read-only.
4. Prepare separately signed TEST and MAIN installers with distinct app IDs, paths, feed and artifact identity. Verify signature chain, signed environment metadata, exact version/hash and embedded app-update.yml before offline delivery. Do not use old shared beta feed.
5. Pilot on spare Windows device with synthetic data; verify fresh login to correct environment, isolated UserData/cache/session/logs, Store and Task18 unaffected. Office 2016: open/recalculate/save/reopen, compare 53 columns, formulas, _KTC_SYNC visibility and dates. NAS scratch: ACL, disconnect, locked file, retry and atomic write. Verify updater rejects wrong environment and downgrade, Later does not install on exit.
6. Stop on wrong endpoint, missing config, signature/hash mismatch, unexpected auth reuse, workbook discrepancy, NAS corruption, or inability to restore. No rollout without signed pilot evidence and Owner approval.
7. Rollback: stop app, preserve failed state and logs, uninstall only new identity without deleting data, install verified prior same-environment package offline; restore same-environment config/workbook backup after checksum verification, reauthenticate. Never restore shared tokens or use beta cross-migration. If no trusted prior package, stop and escalate.
8. Evidence: device inventory, before/after identity and hashes, redacted logs, native Office/NAS results, update/rollback proof, backup/restore manifest, operator and independent reviewer signoff. All operational steps NOT_RUN.


## Current B05 / G01 preparation (2026-12-18)

The initial partial patch above is historical; use [integrated patch](B03-B04-integrated-trust.patch), not the individual patches. Latest integrated candidate has six static corrections UNVALIDATED; [validation evidence](B03-B04-validation-evidence.md) records audit and outstanding native gates. G01 [disabled ruleset draft](main-ruleset.DRAFT_NOT_APPLICABLE.json) contains historical MAIN PR check names and provisional standalone FAST names with GitHub Actions App ID; do not apply before exact candidate MAIN PR contexts, effective rules and Owner approval are verified. B05/G01 remain OPEN/BLOCKED. No release permission. DO_NOT_RELEASE = TRUE.
