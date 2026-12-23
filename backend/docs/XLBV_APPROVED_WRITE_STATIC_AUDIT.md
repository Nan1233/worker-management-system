# XLBV approved-write static audit (source only)

Scope: `release/ktc-unified`, cumulative commits 200–203. This is a static inspection record, **not** runtime/DB/test acceptance.

## Inspection coverage

- Read all 240 non-test JavaScript/CJS files under `backend/{controllers,models,services,utils}` at the inspected HEAD, searching for literal `INSERT INTO production_reports`, `UPDATE production_reports`, `DELETE FROM production_reports`, and `REPLACE INTO production_reports`. Files were read in bounded batches.
- Also inspected `backend/routes/productionRoutes.js` and `backend/routes/productionTempRoutes.js`, and callers for Excel sync, edit proposals, approved edits and restores.
- Search is limited to literal SQL statement forms and these directories. Dynamic SQL, scripts, migrations, external database clients and files outside this scope are **not certified** by this record.

## Direct approved parent writers

| Source | Operation | XLBV protection |
| --- | --- | --- |
| `models/productionTempApprovalModel.js` | INSERT | `productionTempApprovalSnapshotService` validates saved mapping; requires mapping for process code XLBV |
| `services/approvedReportExcelCreateService.js` | INSERT | Rejects direct Excel creation of XLBV before insert |
| `services/approvedReportEditService.js` | UPDATE | Resolves process code from DB; requires valid mapping and prevents changing mapped fields, defects, deductions and extra_data |
| `services/approvedReportRestoreService.js` | UPDATE | Resolves process code from DB; validates target and post-restore XLBV mapping |
| `models/productionModel.js` | INSERT/UPDATE/DELETE | Legacy writes reject XLBV (including process transitions to XLBV) |
| `controllers/productionController.js` | UPDATE status | Soft delete only; preserves saved mapping and creates approved versions |

## Caller review

- Excel existing-row sync calls `updateApprovedReport`; new-row sync calls `createApprovedReportFromExcel`.
- Web approved edit calls `updateApprovedReport`; approved version restore calls `restoreApprovedReportVersion`.
- Edit proposal updates the temp report then invokes the same approval model; temp update resolves process code and regenerates mapping.
- Dashboard and common-process Excel read `xlbvSavedSummary`; Desktop workbook uses shared XLBV metrics.

## Deliberate limitations / remaining gates

- This is **runtime source-path closure within the inspected scope**, not a claim that every repository file or DB writer has been scanned.
- Scripts, migration SQL, administrative external SQL, dynamic SQL not matching the literal patterns, and direct DB access outside this repository remain outside the guarantee.
- No tests, builds, SQL, migrations or deployments were executed. Static review does not establish runtime correctness.
- Historical approved XLBV records lacking mapping remain unresolved and cannot be silently repaired through edit or restore.

## Additional scripts inventory — 2026-12-23

- Inspected **103** non-test JS/CJS files under `backend/scripts` and `scripts` on the recorded source branch.
- The source scan found **no same-line statement** combining `production_reports` with `INSERT`, `UPDATE`, `DELETE`, `REPLACE`, or `TRUNCATE`. This is a narrow negative finding, **not** proof that scripts contain no writes: multiline SQL, aliases, indirect calls and generated queries can evade it.
- In particular, the known legacy split script contains an update of `production_reports_temp` (not approved parent), while `scripts/productionSmokeE2E.cjs` reads approved report counts. Do not confuse these with approved-parent mutation.
- Remaining static gate: inspect SQL blocks spanning multiple lines, all migration/SQL artifacts, and dynamically generated table names. Do not mark repository-wide SOURCE_CLOSED from this narrow scan.

## Multiline SQL / migration static inventory — 2026-12-23

- Inspected all **18** `.sql` files present in the source tree (including 2 test fixtures), with whitespace-tolerant DML matching against the exact approved-parent table `production_reports` (not `production_reports_temp`).
- `backend/database/KTC_FULL_DATABASE_CANONICAL_20260817.sql` contains one `UPDATE production_reports SET entry_date = COALESCE(DATE(created_at), work_date) WHERE entry_date IS NULL`. It changes only `entry_date`; no XLBV mapping/quantity fields.
- `backend/tests/fixtures/local-sql-synthetic-schema.sql` contains fixture `INSERT INTO production_reports`; it is synthetic test data, not a runtime application writer.
- `backend/tests/fixtures/prepare-group-migration.sql` mentions an approved update in a SQL comment, not executable DML.
- No other direct approved-parent DML was identified in the inspected SQL files by the multiline pattern.
- Re-inspected **103** non-test `backend/scripts` / `scripts` JS/CJS files with whitespace-tolerant multiline DML matching; no exact-table direct DML identified. This does not exclude dynamic table-name construction, aliases, imported execution helpers or external SQL.
- No SQL or migration was executed. Historical unmapped XLBV rows remain explicitly unresolved. Do not classify repository-wide runtime correctness as proven by source-only review.
