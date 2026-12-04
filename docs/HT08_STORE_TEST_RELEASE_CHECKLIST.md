# HT08 — Store TEST release readiness

Status: SOURCE PREPARATION ONLY / NO-GO for Store submission.
Scope: test branch; no production DB, NAS, main merge, or publication.

## Prepared source
- desktop/electron-builder.store.cjs: separate AppX x64 target, release-store output, TEST backend and bundled FE metadata.
- .github/workflows/build-desktop-store-test.yml: manual test-branch-only workflow, source and Excel checks, package artifact and SHA256, no release or Store upload.
- Store-distributed desktop disables GitHub installer updates.
- Separate local application state and default Excel directory; launcher and shared export-root resolver force the Store TEST default. Other direct filesystem paths and NAS mirroring still require verification.

## Required before manual packaging
- Retrieve actual Partner Center identity values: KTC_STORE_IDENTITY_NAME, KTC_STORE_PUBLISHER, KTC_STORE_PUBLISHER_DISPLAY_NAME, KTC_STORE_APPLICATION_ID.
- Verify Electron Builder 26.18.0 supports all configured AppX properties; verify package manifest identity, publisher, architecture, capabilities, logos, version, and signing requirements against the actual Partner Center submission.
- Obtain the previous rejection report and address each item with evidence. Do not assume the reason.
- Confirm the workflow can be dispatched (GitHub may require the workflow file on the default branch; do not merge main without approval).
- Confirm isolated TEST backend/database and synthetic accounts; never expose TiDB credentials in package or logs.
- Confirm no real production NAS access during test acceptance. Use an isolated Windows account and deny production NAS write permissions independently of application code.

## Acceptance checklist (not yet executed)
- [ ] Manual workflow completed on an approved test commit; source checks and Excel smoke tests passed.
- [ ] Verify AppX artifact SHA256, manifest, signing/trust and installability on clean supported Windows.
- [ ] Install, launch, login/logout, expired session, offline/reconnect, close/reopen, upgrade and uninstall.
- [ ] Confirm bundled frontend actually loads and all API traffic targets TEST.
- [ ] Confirm Store update path; no GitHub NSIS updater dialog/download/install.
- [ ] Verify no collision with existing Setup/Portable application data, credentials, cache and Excel output.
- [ ] Audit all direct Excel/NAS write paths, mirror jobs and IPC handlers; use denied production-share ACLs. Verify fallback, atomic save, locked workbook, concurrent export and recovery.
- [ ] Use only synthetic Excel files. Verify no production workbook is changed.
- [ ] Validate Windows permissions and package runtime behavior on a clean PC.
- [ ] Review privacy policy, listing, support contact, requested capabilities, reviewer login instructions and previous rejection evidence.
- [ ] Run applicable Windows certification checks; retain logs.
- [ ] Obtain explicit release approval before any Partner Center submission.

## Blockers
No Partner Center identity/rejection report verified, no package built, no installed-package tests, no certification result. AppX is the current packaging candidate, not a verified MSIX artifact. No Store publication claim. Test-only local path restrictions are not an OS-level security boundary. Do not change production release settings until separate approval.

## Rollback
Remove the Store TEST package and its isolated test data after retaining test evidence. Existing Setup/Portable configuration and production data must be preserved.
