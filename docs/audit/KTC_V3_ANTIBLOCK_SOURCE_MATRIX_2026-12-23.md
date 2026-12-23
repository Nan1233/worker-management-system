# KTC WMS — V3 Anti-Block source matrix (2026-12-23)

**Safety:** SOURCE_ONLY=TRUE; DO_NOT_RELEASE=TRUE. Only `release/ktc-unified` is writable. This matrix is a source-review checkpoint, **not runtime acceptance**. Regression files are authored but not executed. Do not run tests/build/SQL/migrations/deploy/merge or mutate MAIN/TEST.

## READY / BLOCKED / DONE_SOURCE

| Cluster | Status | Source evidence | Closure requirement |
| --- | --- | --- | --- |
| CVK logical identity | DONE_SOURCE (scoped) | `backend/utils/logicalDuplicateReportIdentity.js` canonicalizes historical 60006 and 30002; `backend/models/productionCvkLookupModel.js` searches aliases in pending and approved; regression in `backend/tests/non-product-work-cvk.test.js` and `backend/tests/production-cvk-lookup-model.test.js`. | Caller-wide Desktop/Web parity remains unverified; do not mark CVK overall closed. |
| SX3 monthly approved summaries | DONE_SOURCE (scoped) | `backend/services/sx3MonthlySummary.js` preserves missing target/output and `score:null`; `backend/tests/sx3-monthly-summary.test.js` covers zero vs unknown and pending exclusion; `backend/tests/sx3-excel-null.test.js` covers Excel null. | Verify dashboard callers and Desktop parity before closing SX3 overall. |
| XLBV saved mapping | DONE_SOURCE (scoped) | `shared/xlbvSavedSummary.cjs`, `shared/xlbvMappingCandidate.cjs`, `backend/services/commonProcessExcelRowValues.js` use saved mapping for projection. | Verify approval provenance and all Desktop/Web callers before overall closure. |
| GC MACHINE historical missing worker-machine lines | BLOCKED | `shared/productionMetricPrimitives.cjs` fail-closed helper; `backend/services/gcWorkerReportRows.js`; `backend/services/commonProcessExcelRowValues.js`. | Official historical worker-machine line evidence and end-to-end monthly score/Excel parity; do not replace worker credit with physical event totals. |
| Unified U01–U16 official milestone mapping | BLOCKED | Repository tree path inventory did not identify an authoritative U01–U16 Master Plan; `docs/PHASE4_SOURCE_WORKPLAN.md` is a separate phase proposal. | Obtain original approved Master Plan; do not invent milestone names or increase SOURCE_CLOSED count. |
| CVK lookup input guard + regression | DONE_SOURCE (scoped, current commit) | Reject blank shift/workType before DB query, normalize surrounding whitespace; correct overescaped SQL-shape assertions. | Test execution explicitly prohibited; leave runtime unverified. |

## Work queue and stop rules

1. READY next: inspect SX3 Dashboard/Excel/Desktop caller-specific differences, then XLBV mapping provenance, then CVK caller-wide identity. Read related callers in one batch before modifying code.
2. A blocker gets one evidence pass. If missing, record required evidence and move to next READY cluster; no speculative business rule changes.
3. Each commit must fix a concrete source defect or close a defined contract slice. Verify branch HEAD with a non-forced expected-SHA update and re-fetch.
4. Keep historical overall checkpoint **7/16 SOURCE_CLOSED** until the official Master Plan and full per-milestone source evidence are available. Runtime status remains **UNVERIFIED**.

## SX3 Dashboard source caller closure — unified commit 180

Static caller audit identified that `sx3_monthly_summary` preserved unknown output/target and unavailable score, but the top-level `worker_summary` still exposed legacy SQL zero-coerced quantities for SX3-only workers. Dashboard now projects SX3-only worker output, target and completion from the canonical monthly summaries, with `score:null`, only when monthly report-count coverage equals the worker's approved scoped report count. Mixed non-GC workers are intentionally not rewritten without a complete canonical reconciliation; mixed GC workers remain under the existing GC reconciliation. The Desktop engine and Web Excel already derive SX3 quantities and target from approved snapshots; no independent renderer change is justified. Static-only; runtime unverified.
