# KTC database baseline setup

This procedure is for a **new, empty TEST database only**. It does not run migrations and does not modify an existing KTC database.

## Files

1. `KTC_DATABASE_BASELINE_PREFLIGHT.sql` — confirms the selected database and that it has zero tables.
2. `KTC_DATABASE_BASELINE_FINAL.sql` — creates the 50 canonical tables and loads the baseline process, machine, product-standard and formula data.
3. `KTC_DATABASE_BASELINE_VERIFY.sql` — read-only checks.
4. `../scripts/syncKtcTemplateMasterData.js` — required application-master synchronization for active defect/deduction catalogues.

## Required order

1. Create a separate, empty database in TiDB Cloud. Do not select the current production or existing TEST database.
2. Select that new database in the TiDB SQL editor.
3. Run `KTC_DATABASE_BASELINE_PREFLIGHT.sql` separately. Continue only if `target_database` is the new TEST database and `existing_base_table_count = 0`. This is a manual check; it does not lock or stop execution automatically.
4. Run `KTC_DATABASE_BASELINE_FINAL.sql` only after the preflight passes.
5. Run `KTC_DATABASE_BASELINE_VERIFY.sql` once before creating the first administrator. At this point the expected user, worker and report seed counts are zero.
6. In the backend directory, review the template sync plan first:

   ```powershell
   npm run db:sync-template-master -- --dry-run
   ```

7. Only after confirming the environment points to the new TEST database, apply the catalogue sync:

   ```powershell
   $env:KTC_DB_ENV = "TEST"
   $env:KTC_ALLOW_TEMPLATE_MASTER_SYNC = "1"
   npm run db:sync-template-master -- --apply
   Remove-Item Env:KTC_DB_ENV
   Remove-Item Env:KTC_ALLOW_TEMPLATE_MASTER_SYNC
   ```

   The script resolves process IDs by `process_code`, runs in a transaction, verifies active row counts and rolls back on failure. It updates the active defect/deduction catalogue for GC, MAI, DO, K1, K2, CAN, EP and XLBV. It does not deactivate or rewrite SX3.

8. Run `KTC_DATABASE_BASELINE_VERIFY.sql` again. Confirm the process-level active catalogue counts and that K2/MAI code-prefix mismatch counts are zero.
9. Create the first administrator separately:

   ```powershell
   node scripts/createSuperAdmin.js --apply
   ```

   The bootstrap script obtains a password from a protected environment variable or hidden prompt; do not add a default password to SQL.
10. Add/import workers and manager-process assignments through the approved admin workflow. This baseline intentionally does not seed user accounts, worker accounts, assignments or production reports.

## Expected active catalogue counts after step 7

| Process | Defects | Deductions |
|---|---:|---:|
| GC | 9 | 16 |
| MAI | 7 | 11 |
| K1 | 43 | 3 |
| K2 | 53 | 15 |
| DO | 5 | 17 |
| CAN | 4 | 6 |
| EP | 7 | 8 |
| XLBV | 14 | 0 |

SX3 is kept separate from this template sync and remains as seeded by the canonical baseline.

## Safety

- Do not run this SQL on a populated database. The plain `CREATE TABLE` statements intentionally fail if tables already exist.
- TiDB DDL is not one atomic transaction. If the baseline fails after creating some tables, do not rerun it on that partially initialized database; discard that isolated TEST database, create a fresh empty one, and start again.
- Do not run the template sync with `--apply` unless `KTC_DB_ENV=TEST`, `KTC_ALLOW_TEMPLATE_MASTER_SYNC=1`, and `DB_NAME` clearly identifies a TEST/staging/dev database.
- Do not run historical migration files to prepare this baseline.
- No TiDB execution is claimed until the SQL and verification queries have actually been run against the isolated TEST database.
