# U07 — GC physical-machine deductions and event deduplication

**Review date:** 2026-12-23  
**Repository:** Nan1233/worker-management-system  
**Branch:** release/ktc-unified  
**Source-level integration:** CLOSED — identified source dependencies aligned and regression contracts authored  
**Runtime/database acceptance:** NOT VERIFIED  
**SOURCE_ONLY=TRUE · DO_NOT_RELEASE=TRUE · NO-GO**

## Verified source trace

1. **Event write authority:** `backend/services/machineProductionEventService.js` creates, versions and approves a unique authorized physical event; `backend/models/gcAccountingModel.js` owns the physical deduction update and validates deduction not exceeding machine duration. Worker report-level `deduction_time` is not a physical-event replacement. Event update and deduction update remain in one transaction.
2. **Canonical GC accounting:** `backend/services/giaCongMachineAccounting.js`, `giaCongMachineDeductionHours.js`, `giaCongMachineDeductionDetails.js`, `giaCongPhysicalMachineHours.js`, `giaCongMachineSource.js` keep legacy machine-line deductions distinct from worker deductions and use linked event physical deductions when an event exists. Independent run-level deduction overruns invalidate net machine hours even if another machine compensates in the aggregate. `seenEvents` and `seenDeductionKeys` deduplicate shared physical events over the intended aggregation scope.
3. **Missing/corrupt data:** Linked physical events missing a duration or deduction, or containing invalid negative/NaN values, retain unknown (NULL). A machine duration over 12 hours is not automatically invalid; the 12-hour attendance limit applies to individual worker group input, not physical machine runtime.
4. **Dashboard and performance:** `backend/controllers/dashboardController.js` now uses NULL-propagating GC physical deduction arithmetic in machine total/hour/plan queries instead of clamping an overrun to zero. `backend/services/machinePerformanceService.js` retains unknown/invalid machine durations and deductions independently of worker hours.
5. **Excel:** `backend/services/monthlyExcelService.js`, `processExcelExportService.js`, `bulkCompanyExcelDataService.js` hydrate physical-event machine duration without turning an invalid linked event into zero, and reuse canonical GC accounting with aggregation-scoped event identities. Worker credit is not copied from physical machine-event totals.
6. **Independent audit sources:** `scripts/gcMachineTimeRemoteSmoke.cjs` and `backend/tests/gc-machine-time-integration.test.js` use the same physical-event deduction contract, preserving NULL and cross-report deduplication. Source only; neither audit script was executed.

## Authored source regression coverage — NOT EXECUTED

- `backend/tests/gc-machine-time-accounting.test.js`: shared events, invalid deductions, overrun masked by another event, legacy per-line overrun and monthly caller.
- `backend/tests/gc-machine-deduction-hours.test.js`, `gc-machine-deduction-details.test.js`, `gc-physical-machine-hours.test.js`: physical deduction precedence, no worker leakage, invalid linked duration.
- `backend/tests/gc-authoritative-performance-hours.test.js`, `gc-dashboard-worker-hours.contract.test.js`: physical NULL semantics in KPI and Dashboard SQL.
- `backend/tests/gc-machine-remote-oracle.test.js` and `gc-machine-time-integration.test.js`: read-only oracle, dedup, event snapshots, optional scratch SQL integration.

## Runtime / release blockers

- Manual migration `backend/migrations/065_gc_independent_accounting.sql` was **not** run; no assertion is made that the physical deduction column or group accounting tables exist in MAIN/TEST DB.
- No backend test, frontend test, SQL integration, build, remote smoke, runtime log, CI workflow, deploy, or merge executed in this source-only stage.
- Real-event approval, concurrent event writes, cross-page Excel reconciliation and historical DB deduction parity require later isolated acceptance. Do not infer that live production data are repaired.
- U08 KPI/standard/output business correctness is a separate workstream; this U07 closure covers physical time/deduction/dedup plumbing only.

**Gate:** U07_SOURCE_CLOSED / U07_RUNTIME_NOT_VERIFIED / DO_NOT_RELEASE.
