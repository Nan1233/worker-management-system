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

## Follow-up disposition — source-only, commits 221–223

The following additional paths were read against the current Unified branch:
`backend/models/productionModel.js`, `backend/services/approvedReportExcelCreateService.js`,
`backend/services/approvedReportEditService.js`, `backend/services/approvedReportRestoreService.js`,
`backend/services/productionTempApprovalSnapshotService.js`,
`backend/services/productionTempSubmissionService.js`,
`backend/services/commonProcessExcelRowValues.js`,
`backend/controllers/dashboardController.js`, and
`backend/controllers/productionController.js`.

- Approved edit now protects saved standard-version and machine-standard references as well as mapped hours, quantities, date and shift.
- Approved restore rejects process identity drift and requires a target mapping consistent with the target approved snapshot.
- Legacy approved writes now reject rows carrying `xlbv_mapping_v1` even when the joined process code is no longer XLBV, and reject missing process identity.
- Common-process Excel no longer assumes process ID 6 is XLBV; it treats an explicit saved mapping as XLBV-sensitive, and invalid saved mappings remain unresolved rather than becoming ordinary numeric output.
- Direct Excel approved creation of XLBV is rejected; new XLBV must enter through the classified temp submission and approval path.
- The approved historical-data policy implemented in source is **fail closed, not backfill**: missing or inconsistent mappings are excluded from numeric XLBV saved summaries and rejected for mutation; they are not assigned a guessed DIRECT/INDIRECT/OUTSIDE class. A recovery or backfill requires separately approved historical source evidence and an explicit migration decision. This is a description of current safety behavior, **not** evidence that a business owner authorized any backfill.

### Remaining evidence boundaries

The earlier complete literal-SQL inspection covered backend runtime JS and SQL/script inventory, but not a formally complete dynamic-SQL call graph for every repo directory or external DB writers. Source-only review cannot establish live database state, historical row counts, or deployed runtime behavior. The U08 B04 source checkpoint records shared V6 renderer parity as SOURCE_PASS, not rendered-byte/template parity; U08 as a whole is not SOURCE_CLOSED. Do not equate this static inventory with full U01–U16 acceptance.

## U08 Batch A — legacy approval DML follow-up (commits 225–226)

Additional direct writer discovered during the approval-caller review:
- `backend/models/productionTempReviewModel.js::repairMachineLineReferences`: joined bulk `UPDATE production_temp_machine_lines` used by `productionTempReviewService::repairMachineLineReferences` before approval. Previously it did not exclude XLBV. Now excludes XLBV/CVK/SX3 by authoritative process code, requires a resolved process join, and refuses rows containing `xlbv_mapping_v1` in serialized `extra_data`.
- `findLegacyReports` / `ensureLegacyMachineLines`: auto-generates missing machine lines for legacy MACHINE reports. Now also excludes saved XLBV mappings even when process identity has drifted. Removed historical numeric process-ID exclusion, relying on authoritative process codes instead.
- `linkMachineEvents`: bulk machine-line update was inspected; its service caller only constructs links for GC process rows.
- `productionTempApprovalModel`: identified approved parent insert and temp status updates; parent creation flows through the approval snapshot guard, and status-only updates do not rewrite XLBV metrics.
- Other inspected writers: `productionModel` legacy create/update/delete, `approvedReportExcelCreateService`, `approvedReportEditService`, `approvedReportRestoreService`, `productionTempUpdateModel`, and `productionTempSubmissionService`.

**Scope limit:** This is a static, targeted writer/caller audit, not a claim of an exhaustive scan of all repository files or dynamic SQL expressions. The GitHub API batch scan did not complete the full 267-file backend runtime set. Do not mark Batch A or U08 `SOURCE_CLOSED` until remaining runtime writers and script/migration entrypoints are dispositioned. No SQL, tests, builds, migrations or deployment were executed.
