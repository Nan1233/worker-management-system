# U06 — GC independent worker-hours source closure

**Repository:** Nan1233/worker-management-system  
**Branch:** release/ktc-unified  
**Review date:** 2026-12-23  
**Source integration:** COMPLETE (code + source regression contracts authored)  
**Runtime/DB acceptance:** NOT PERFORMED  
**SOURCE_ONLY=TRUE · DO_NOT_RELEASE=TRUE · NO-GO**

## Source dependency trace

1. **Entry and frontend validation:** `frontend/src/pages/worker/ProcessPage.tsx`, `validateProcessForm.ts`, `gcWorkerHours.ts`, `processReportSubmission.ts` require independent total/deduction hours for GC MACHINE, including a single machine; physical machine time stays in machine lines. `frontend/src/pages/worker/components/GcGroupEditPanel.tsx` edits one group with a version and reason.
2. **Persistence and concurrency:** `backend/services/productionTempSubmissionService.js` resolves process identity, creates a worker-scoped GC group under the same transaction and preserves group identity across split machine children. `backend/models/gcAccountingModel.js` validates scope, decimal hours, and optimistic version. `backend/services/gcGroupEditService.js` locks the group and affected reports and writes a single audit entry.
3. **Permissions and routes:** pending `backend/routes/productionTempRoutes.js` and approved `backend/routes/productionRoutes.js` expose corresponding group GET/PUT routes; they are matched by `frontend/src/services/productionService.ts`. Route permissions are only preflight; `gcGroupEditService.js` additionally enforces process scope and relevant pending/approved permissions.
4. **Daily hours:** `backend/utils/dailyCountedHours.js` counts a GC group once, across approved and pending copies, using worker/date/shift and request identity; missing/invalid group hours remain unknown. `backend/services/productionDailyHoursReadService.js` exposes known subtotal and completeness. `backend/services/gcGroupHoursValidator.js` respects the existing daily-cap feature toggle while continuing to validate individual group input.
5. **Dashboard:** `backend/controllers/dashboardController.js` counts one official approved GC group and returns nullable worker hours if any referenced group is incomplete; it does not infer worker credit from machine hours.
6. **Excel sources:** `backend/services/monthlyExcelService.js`, `processExcelExportService.js`, `bulkCompanyExcelDataService.js` join independent GC worker-group hours by worker, process, date, shift and exact group identity. The monthly GC machine-accounting wrapper forwards its parameters in canonical order. `gcCommonProcessExcelRows.js`, `commonProcessExportTimes.js`, `commonProcessExcelRowValues.js`, `gcWorkerReportRows.js`, `gcWorkerReportExcel.js` preserve separate machine/worker metrics and leave unknown legacy hours blank rather than manufacturing zero.
7. **History/edit invariants:** `backend/services/gcAccountingSnapshotService.js` and approved-report restore guards prevent individual child snapshots from silently overwriting a shared attendance group.

## Authored regression coverage (not executed)

- `backend/tests/daily-counted-hours.test.js`; `production-daily-hours-calculation.test.js`; `gc-group-hours-validator.test.js`.
- `backend/tests/gc-accounting-persistence.test.js`; `gc-group-edit-contract.test.js`; `gc-group-route-permissions.contract.test.js`.
- `backend/tests/gc-dashboard-worker-hours.contract.test.js`; `gc-authoritative-performance-hours.test.js`.
- `backend/tests/gc-bulk-worker-hours-parity.contract.test.js`; `gc-group-excel-source-scope.contract.test.js`; `common-process-export-times.test.js`; `common-process-excel-row-values.test.js`; `gc-common-process-excel-rows.test.js`; `gc-worker-report-excel.test.js`.

## Explicit boundaries / pending release gates

- `backend/migrations/065_gc_independent_accounting.sql` and `066_gc_worker_group_version.sql` remain **manual, not executed**. Do not assume either schema migration is present in MAIN or TEST.
- No application execution, integration/regression tests, build, SQL query, runtime observation, database writes, Cloudflare deployment, merge, or release was performed for this closure.
- The global 12-hour daily enforcement flag remains OFF in `backend/utils/dailyHoursLimit.js`. Turning it ON requires separate acceptance and runtime tests.
- U07 physical machine hours and deductions, U08 quantity/performance, and other groups are separate workstreams; U06 does not certify those workflows.
- Source closure means every identified U06 code dependency was traced and the identified source defects addressed; it **does not** mean runtime behavior has been verified or migrations may safely be run.

**Gate:** U06_SOURCE_CLOSED / RUNTIME_NOT_VERIFIED / DO_NOT_RELEASE.
