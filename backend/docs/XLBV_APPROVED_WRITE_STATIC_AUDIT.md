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
