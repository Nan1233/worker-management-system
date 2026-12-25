# U08.09 — Service, utility and caller source closure (2026-12-24)

Repository: `Nan1233/worker-management-system`
Branch: `release/ktc-unified`
Reviewed source baseline: `b367dde5d715f37c1e9381d1943d231adafe507e` plus the U08.04–U08.08 closure record.

Scope: source graph review only. No tests, builds, SQL, migrations, deployments, merges, force pushes, or writes to MAIN/TEST/source branches. No runtime PASS is claimed.

## Source graph and decisions

| Path | Source contract / caller evidence | Decision |
| --- | --- | --- |
| `shared/productionOutput.cjs` | Canonical shared output primitive; total NG includes all supplied defect quantities including KQD, and actual output is OK + total NG. | SOURCE_PASS |
| `backend/utils/productionOutputCalculation.js` → `backend/services/productionOutputCalculationService.js` | Compatibility utility and service adapter both delegate to the shared output primitive; no second formula is implemented in the adapters. | SOURCE_PASS |
| `backend/services/productionTempReportPayloadService.js` → `backend/controllers/productionTempWorkerController.js` → `backend/services/productionTempSubmissionService.js` | Validated worker payload is assembled with authoritative defects and shared output calculation; submission service owns grouped creation, request/idempotency locks, and the parent transaction. | SOURCE_PASS |
| `backend/models/productionTempUpdateModel.js` | Pending edit recalculates output from normalized authoritative defect rows through the shared adapter; update is enclosed by the model's read-committed transaction, commit/rollback, and connection release. | SOURCE_PASS |
| `backend/services/approvedReportEditService.js` → `backend/services/approvedReportTransaction.js` | Approved edit uses the compatibility service adapter and a row-locked transaction wrapper; XLBV remains fail-closed when its saved mapping is absent, stale, or inconsistent. | SOURCE_PASS |
| `backend/services/approvedReportExcelCreateService.js` | Excel create uses the shared output primitive, master validation, machine-line validation, training snapshot resolution, duplicate locking, and explicit commit/rollback. XLBV and CVK direct Excel creation are rejected where their authoritative worker-selected context is required. | SOURCE_PASS |
| `backend/services/machineLineValidationService.js` | Machine-line validator uses shared output and K2 shortage validation; per-line machine accounting is not replaced by a parent aggregate. | SOURCE_PASS |
| `backend/services/machineProductionEventService.js` | Physical event output is calculated through the same shared output primitive; event transaction, uniqueness/identity guards, and physical-vs-worker separation are explicit. | SOURCE_PASS |
| `backend/domain/productionCalculationEngine.cjs` and `desktop/electron/productionCalculationEngine.cjs` | Backend and Desktop metric engines use shared primitives while retaining distinct database-snapshot and process-specific projections. Desktop monthly workbook consumes its engine through `monthlyWorkbookLocal.cjs`; formula settings are selected by process/date scope. | SOURCE_PASS |

## Closure

U08.09 is **SOURCE_CLOSED** for the identified production write/edit/approval/Excel-create, machine-line, physical-event, and Desktop workbook calculation paths. The compatibility service layers do not fork the canonical shared output formula.

This closure does not assert that every dynamic/external writer or every runtime caller has been exercised. It does not close the separate U08.10 Dashboard/full Excel template and importer parity gate, nor historical XLBV rows without owner-approved mappings.

## Remaining

- U08.10 Dashboard and Excel — **OPEN** (full Dashboard quantity identity and all template/importer parity remain).
- U08.11 Regression and preservation of U01–U07 — **OPEN** (U01–U07 remain inherited SOURCE_CLOSED; regression suites were not executed).
- U08.12 Audit and Closure — **OPEN** pending remaining slices.

U08 progress advances from 8/12 to **9/12 (75%)**.

`SOURCE_ONLY = TRUE`
`DO_NOT_RELEASE = TRUE`
