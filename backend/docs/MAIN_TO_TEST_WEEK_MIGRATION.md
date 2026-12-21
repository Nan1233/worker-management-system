# KTC WMS — 7-day MAIN → TEST subset migration

**Window:** 2026-12-15 through 2026-12-21 (inclusive). **Source:** `worker_management` (MAIN, SELECT-only credential). **Destination:** `worker_management_test` (TEST). **Not a Cloudflare Worker endpoint.** Nothing runs automatically on deploy.

The script `backend/scripts/migrateMainWeekToTest.cjs` prepares and optionally imports:
- Processes, machines, product/defect/deduction standards and standard version IDs.
- Workers, their linked users, manager/lead accounts, manager and worker process assignments.
- Production reports dated within the window (all statuses), with machine lines, report defects/deductions, machine defects, snapshots, and connected machine production events and their defects.

**Excluded:** plaintext passwords and MAIN password hashes, sessions, notification history, unapproved temp report workflows, file exports, audit logs, unrelated dated reports. New migrated accounts are **inactive** and get unusable random TEST passwords, not usable MAIN credentials. Existing TEST users are preserved but conflicts on IDs and noncredential fields abort the run.

## Preconditions
1. TEST backup independently verified and available for restoration, with restore process tested. DB rollback is separate from Cloudflare rollback.
2. MAIN source account granted **SELECT only**; TEST writer account scoped only to `worker_management_test`. Verify grants outside ChatGPT; script does not manage grants.
3. MAIN and TEST schema compatible. Incompatible or absent tables/columns and ID collisions fail closed. TEST is not necessarily an empty clone; inspect dry-run first.
4. Set credential URLs through a secret manager or protected terminal, **never in GitHub, Cloudflare build variables, logs or chat**.

```bash
# Inject in the secure terminal (not displayed here):
# KTC_MIGRATE_SOURCE_URL=mysql://.../worker_management
# KTC_MIGRATE_TARGET_URL=mysql://.../worker_management_test

node backend/scripts/migrateMainWeekToTest.cjs --from=2026-12-15 --to=2026-12-21
```

Read all `plan` counts and detect collisions before proceeding. Do not bypass any schema mismatch.

**Apply ONLY following a verified TEST backup and authorization:**

```bash
KTC_MIGRATE_BACKUP_VERIFIED=YES \
KTC_MIGRATE_APPROVE=MAIN_READONLY_TO_TEST_ONLY \
node backend/scripts/migrateMainWeekToTest.cjs --from=2026-12-15 --to=2026-12-21 --apply
```

The script uses a transaction for TEST writes and does not execute INSERT/UPDATE/DELETE/DDL on MAIN. It only inserts into TEST; it neither overwrites nor deletes existing TEST rows. The transaction can roll back inserts on failure; after commit, use the verified TEST backup to revert if required.

**Acceptance:** check 7-day per-process/status report counts, all foreign-key equivalents, machines and linked physical machine events, defects/deductions/snapshots; then sign into Web TEST using separately provisioned TEST credentials, verify approved reports and Excel exports. A CLI dry run or CI passing is **not** proof that live DB migration succeeded.

**Operational status as of creation:** code prepared; live MAIN/TEST credentials and verified backup were not supplied to the current execution environment, therefore **DRY_RUN_NOT_CONNECTED / APPLY_NOT_RUN**. No MAIN or TEST data modified.
