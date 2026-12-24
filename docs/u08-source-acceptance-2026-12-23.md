# U08 — Source acceptance register (2026-12-23)

Scope: `release/ktc-unified`. SOURCE_ONLY=TRUE; DO_NOT_RELEASE=TRUE. This register records **source evidence**, not executed tests or production acceptance. Do not convert SOURCE_PASS into runtime PASS.

## Closed source slices (narrow scope only)

| Slice | Source evidence | Static regression evidence | Source status |
| --- | --- | --- | --- |
| GC MACHINE missing worker machine lines do not produce fabricated zero monthly credit | `backend/services/gcMonthlyScoreSummary.js` | `backend/tests/gc-monthly-score-summary.test.js` | SOURCE_PASS (narrow) |
| GC MACHINE missing physical machine lines do not produce fabricated zero machine KPI quantities | `backend/services/machinePerformanceService.js` | `backend/tests/gc-multi-machine-worker-performance-fallback.test.js` | SOURCE_PASS (narrow) |
| GC MACHINE unsafe aggregate worker OK/NG cannot be used as valid entered output | `shared/productionMetricPrimitives.cjs` | `backend/tests/shared-production-metric-primitives.test.js` | SOURCE_PASS (narrow) |
| Three backend Excel loaders preserve invalid/missing unlinked physical machine hours as unknown, rather than coerce to zero | `backend/services/monthlyExcelService.js`, `backend/services/processExcelExportService.js`, `backend/services/bulkCompanyExcelDataService.js` | `backend/tests/shared-machine-accounting-flow.test.js` | SOURCE_PASS (narrow) |
| GC MACHINE monthly plan uses valid direct deduction details without rejecting an unused malformed persisted fallback | `backend/services/gcMonthlyScoreSummary.js` | `backend/tests/gc-monthly-score-summary.test.js` | SOURCE_PASS (narrow) |

These entries are **not** a claim that their entire parent modules, end-to-end callers, Excel templates, or Dashboard are closed. The listed regression cases have been authored but **not executed**.

## Open U08 acceptance gates

1. Dashboard: **P0 SOURCE_OPEN for quantity identity**. Source audit `docs/u08-gc-shared-machine-source-audit.md` confirms shared-event hour/deduction guards but `calculateReportPerformance` still sums per-line OK/NG/output; trace Dashboard and export consumers before asserting no double-count.
2. Monthly Score: inspect all readers and month grouping, training, deduction, overflow, and missing-data behavior; close only with complete caller evidence.
3. Excel: inspect Web V6, Desktop and all 10 process templates; check writer and importer parity beyond the three loader-hour expressions above.
4. Production write/edit/approve/reject/restore and transaction paths: audit remaining affected caller/writer paths against prior SOURCE_PASS without repeating unchanged checks.
5. Historical XLBV mapping: BLOCKED_EXTERNAL. Never guess mapping or silently backfill; keep fail-closed until official mapping is supplied.

Overall U08: **SOURCE_PARTIAL**. No numerical acceptance percentage is asserted without a complete denominator and source evidence. U01–U07 are inherited historical closures and are not re-audited here. U09–U16 remain outside this register.

## Safety

No tests, builds, SQL, migrations, deployments, merges or MAIN/TEST writes are authorized by this document. Update this register only with source/diff/caller evidence.
