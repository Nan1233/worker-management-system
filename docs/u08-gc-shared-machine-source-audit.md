# U08 — GC shared-machine source audit (SOURCE_ONLY)

Scope: `release/ktc-unified`, HEAD baseline `e0ffd2424e13e1b45ac2c8b180800af109a0c862`. Source/caller inspection only; no runtime verification.

## Physical machine vs worker credit

| Reader | Source / observed guard | Source verdict |
| --- | --- | --- |
| Backend physical machine accounting | `backend/services/giaCongMachineAccounting.js`: `machine_event_id`, `seenEvents`, `seenDeductionKeys` supplied by aggregation context; missing linked event is classified; no worker parent deductions used for physical time. | SOURCE_PASS **only for event-hour/deduction identity in a shared aggregation**. Not a production-output guarantee. |
| Monthly physical hours | `backend/services/gcMonthlyScoreSummary.js` `buildGcMachineMonthlySummaries`: month-scoped event/deduction sets; approved GC MACHINE report IDs deduplicated. | SOURCE_PASS **only for month-scoped physical hours/deductions**. |
| Monthly worker score | `buildGcMonthlyScoreSummaries`: linked `machine_event_id` suppresses inferred worker output/plan when parent is zero; approved report IDs deduplicated. | SOURCE_PASS **for no inferred linked-event worker credit on zeroed parents**. Explicit worker credit and legacy unlinked cases require separate validation. |
| Per-report performance | `backend/services/machinePerformanceService.js`: `calculateReportPerformance` de-duplicates event **hours within one report**; `total_ok`, `total_ng`, `physical_output`, `counted_output` still sum machine lines. | SOURCE_OPEN: not proven unique per physical event for quantities, within/across reports. |
| Backend monthly Excel | `backend/services/monthlyExcelService.js`: invokes per-report performance and shared physical-hour accounting; physical-hour context shared across reports. | SOURCE_OPEN for physical production quantities and export consumers. |
| Backend process Excel | `backend/services/processExcelExportService.js`: invokes per-report performance and shared physical-hour accounting; loads physical event quantity columns. | SOURCE_OPEN for quantity aggregation/export mapping. |
| Bulk Excel | `backend/services/bulkCompanyExcelDataService.js`: loads physical events and carries accounting contexts; needs quantity and downstream workbook-consumer comparison. | SOURCE_OPEN for output parity. |
| Dashboard and Desktop/Web V6 | Complete caller/writer trace not established by this audit. | SOURCE_OPEN; no claim of parity. |

## P0 acceptance scenarios

1. Two workers reference the **same** `machine_event_id`: physical event OK/NG/TT/KH counted once at machine scope; worker credit must not be inferred from physical output.
2. Multiple machine lines in **one** report reference the same event: quantity and hours must not double-count.
3. Multiple reports across one month reference the same event: uniqueness must survive report boundaries and export grouping.
4. Linked event absent/invalid/unapproved: physical totals remain unknown or blocked; never silently become zero or valid unlinked totals.
5. Legacy unlinked GC MACHINE: retain supported historical line source, do not fabricate event identity or worker allocation.
6. Compare Backend physical event fields, Dashboard KH/TT/%TT, Monthly Score worker/physical views, Web V6 and Desktop Excel for the same event IDs; distinguish worker credit from machine output.

## Resolution boundary

Do **not** simply zero duplicate line OK/NG inside `calculateReportPerformance` without tracing its callers: per-report line quantities may be used as participation records. Introduce physical-event-scoped aggregation at the physical KPI reader and preserve worker-specific semantics. No business-rule change or source closure is justified until caller evidence and regression cases cover the above scenarios.

Status: **SOURCE_OPEN (P0 quantity parity)**; previously closed narrow machine-hour and worker-credit slices remain closed. SOURCE_ONLY=TRUE; DO_NOT_RELEASE=TRUE.

## Source remediation checkpoint — 2026-12-24

- Added `calculateGcPhysicalEventOutput` in `backend/services/machinePerformanceService.js` as a **separate physical-event projection**. It deduplicates approved event IDs with optional shared context, validates event-level physical OK/NG/TT, and fails closed for missing/invalid events. It does **not** modify worker credit or the existing report-level machinePerformance response.
- Added source regression `backend/tests/gc-physical-event-output-identity.test.js` for duplicate lines, cross-report shared identity, missing/unapproved events, unsafe quantities and legacy unlinked lines.
- **SOURCE_PARTIAL**: physical output projection is available but is not yet wired into Dashboard, Web/Desktop Excel or the physical KPI aggregation readers. No runtime tests were executed. Do not mark quantity parity SOURCE_CLOSED.

## Integration checkpoint — 2026-12-24 (Excel backend)

- `backend/services/processExcelExportService.js`: `gcPhysicalEventOutput` attached per approved GC MACHINE report with an export-wide `seenEvents` context. Physical event data is already loaded from `machine_production_events`.
- `backend/services/monthlyExcelService.js`: event SQL now includes `status`, `physical_ok_quantity`, `physical_ng_quantity`, `physical_total_output`; the same event-unique projection is attached using a shared context.
- `backend/services/machinePerformanceService.js`: null/blank physical event quantity snapshots fail closed instead of being interpreted as zero. Regression added in `backend/tests/gc-physical-event-output-identity.test.js`.
- **SOURCE_OPEN**: physical projection is available on the two Backend Excel report objects, but downstream workbook template consumers, bulk Excel, Dashboard and Desktop must still be traced and wired as needed. Existing `machinePerformance` worker-participation semantics are deliberately unchanged.

## Bulk Excel + Dashboard source inspection — 2026-12-24

- Bulk Excel `backend/services/bulkCompanyExcelDataService.js` now attaches `gcPhysicalEventOutput` using a separate `physicalOutputContext.seenEvents`, seeded with prior approved report-linked events in paginated mode. The linked-event query now selects `physical_ok_quantity`, `physical_ng_quantity`, and `physical_total_output` (previously missing), including page mode. Regression source evidence: `backend/tests/gc-physical-event-output-source-parity.test.js`. Not executed.
- Dashboard `backend/controllers/dashboardController.js`: machine totals and machine rows query **approved machine_production_events**, which is event-granular and avoids multiplying one event by its participating workers. However `totalsRows`, `processRows`, `dailyRows`, `shiftRows` aggregate approved `production_reports` worker snapshots, and `productRows` sums `production_report_machine_lines`. The latter is **not** an event-unique physical quantity query. `planRows` and `workerRows` likewise use machine-line report plan projections. These must be classified as worker-report vs physical-machine semantics before comparing Dashboard cards or replacing any source.
- Do not claim Dashboard physical KH/TT/%TT parity or overall U08 closure based solely on the machine event KPI query. Check UI field mapping, legacy unlinked cases, and distinct-event plan/quantity consistency.

## Dashboard physical product view + identity integrity — 2026-12-24

- `backend/controllers/dashboardController.js` exposes `physical_product_summary` from approved `machine_production_events` grouped by product. It aggregates event-level `maximum_output` (KH), `physical_counted_output` (TT), physical OK/NG, and event count **without joining worker participation lines**. Missing event snapshots remain NULL rather than valid zero. Existing report-line `product_summary` remains unchanged and is **not** added to physical totals.
- `frontend/src/pages/manager/Statistics.tsx` adds a separate **Sản phẩm máy vật lý** tab and CSV source with KH/TT/OK/NG/%KH from `physical_product_summary`. The legacy **Theo sản phẩm (báo cáo)** tab remains independent. Unknown KH/TT shows an unavailable percentage.
- `backend/tests/gc-dashboard-physical-product-source.test.js` records static regression for event-granular SQL, scoped approved events and UI source separation. Authored, not executed.
- `calculateGcPhysicalEventOutput` now commits `seenEvents` only after the whole batch validates; an invalid later event cannot consume a valid earlier event ID. Regression in `backend/tests/gc-physical-event-output-identity.test.js` authored, not executed.
- **Narrow SOURCE_PASS by source reading:** new Dashboard physical-product projection uses event-granular source rather than worker participation lines. **SOURCE_OPEN:** global dashboard cards/daily/process/shift/worker summaries still follow report-credit semantics; machine plan/legacy fallback, all template consumers, and end-to-end acceptance need separate review.

## Desktop physical event worksheet — 2026-12-24

- `desktop/electron/monthlyWorkbookPhysicalEvents.cjs` writes `_KTC_MACHINE_EVENTS` as a very-hidden audit worksheet and de-duplicates by event ID. Its previous direct `asNumber` calls could interpret NULL/blank physical OK, NG, counted output, total output, machine hours, maximum output or standard as numeric zero, depending on converter. Source now uses `physicalNumber` so missing/blank/non-finite snapshots remain blank, while explicit numeric zero remains zero.
- Added `backend/tests/gc-desktop-physical-event-metadata.test.js` for null/blank vs explicit zero and repeated physical event ID; regression authored but not run.
- **SOURCE_PASS narrow:** Desktop physical metadata preserves unknown values and unique event rows by source inspection. **SOURCE_OPEN:** original process workbook visible cells and Web V6 export consumer parity, physical event metadata completeness on paginated exports, and U08 full acceptance.

## Workbook1 visible GC cells / source semantics — 2026-12-24

Static trace of `desktop/electron/originalProcessExcelTemplate.cjs`:
- Workbook1 GC visible columns: H workingTime, I actualTime, J deductionTime, AA product, AB standard, AC output, AD achievement, AF OK, AG NG, AH NG rate.
- Each visible row is generated from `helpers.reportSnapshot(report,...)`, then maps `snapshot` to cells. The AB target is recomputed as `snapshot.standard * visibleHours` (non-MAI/DO), and AD is `AC / AB`. This is a **report/worker presentation** and does not read `gcPhysicalEventOutput` or the event-unique physical production projection.
- `gcPhysicalEventOutput` is attached by the three Backend loaders, but this adapter does not consume it. Do not claim Workbook1 visible KH/TT/%TT are physical-machine totals; the approved worker-report semantics must remain independent of the physical event sheet `_KTC_MACHINE_EVENTS`.
- Physical event audit sheet is event-ID deduplicated and preserves unknown physical quantities as blank. It does not by itself change visible Workbook1 formulas.
- Source hardening: `calculateGcPhysicalEventOutput` now rejects present malformed `machine_event_id` values rather than silently treating them as unlinked legacy lines; null/blank links retain legacy semantics. Regression source added, not executed.
- **Acceptance still open:** identify the actual user-facing Web V6/desktop workbook consumer, verify worker participation rows vs physical totals for two linked reports, and compare formulas and rounding. No runtime execution.

## Web V6 end-to-end source trace — 2026-12-24

Verified call chain (source only): `processExcelExportService.buildProcessWorkbook` -> `templateDrivenProcessExcelExportService.buildV6ProcessWorkbook` -> `webV6ExcelExportAdapter.buildWebV6Workbook` -> `companyExcelDataController._buildCompanyData` -> `bulkCompanyExcelDataService.loadBulkCompanyReports` -> `desktop/electron/excelExportContractPatch.v6.cjs.buildWorkerSplit` -> `monthlyWorkbookLocal.buildProcessWorkbookLocal` -> `originalProcessExcelTemplate.renderOriginalProcessTemplate` + `monthlyWorkbookPhysicalEvents.addPhysicalMachineEventsMetadata`.

**Result:** Web V6 does not use the legacy `loadProcessMonthReports` enrichment; it independently receives the bulk loader's event-unique `gcPhysicalEventOutput` and `physicalMachineEvents`. The **visible Workbook1 GC rows remain worker/report snapshots** from `reportSnapshot`, while the very-hidden `_KTC_MACHINE_EVENTS` sheet is deduplicated by event ID. This is intentional source separation, not identical numbers in two accounting dimensions. Web V6 already blocks combined multi-machine GC report rows that lack trustworthy per-machine quantities.

Source regression: `backend/tests/gc-web-v6-physical-event-source-contract.test.js` (authored, not executed).

**Remaining P0**: demonstrate physical event completeness under page filters, approved-event validation and output/KH rounding in each physical consumer; check event-id-linked but missing snapshots fail closed; source review of the exact GC worker-credit formula in `calculateProductionMetrics` and shared event participation. Do not mark all Excel SOURCE_CLOSED yet.

## GC worker credit and paged physical events — 2026-12-24

- `desktop/electron/productionCalculationEngine.cjs.calculateProductionMetrics` explicitly routes GC MACHINE to `calculateGcMachineLineMetrics` and returns `physicalOutput:null, physicalCapacity:null`; the visible Workbook1 GC row is **worker credit**, not physical event output. Do not force `gcPhysicalEventOutput` into AC/AB/AD.
- `backend/services/bulkCompanyExcelDataService.js` now includes `physical_counted_output` in linked approved event hydration, alongside OK/NG/total, for event snapshot completeness.
- **Confirmed open issue (not fixed):** paged bulk mode sets `physicalMachineEvents=[]`, whereas unpaged mode loads all approved events in month/process. Thus a paged workbook's `_KTC_MACHINE_EVENTS` metadata may be empty even when linked worker report rows have events. This is a source-level gap in paged metadata completeness; do not mark paged export parity PASS or claim its physical audit sheet complete.
- Regression source `backend/tests/gc-web-v6-physical-event-source-contract.test.js` updated, not executed. Scope remains SOURCE_ONLY.

## Paged physical audit sheet remediation — 2026-12-24

- `backend/services/bulkCompanyExcelDataService.js` now assembles `pagePhysicalEvents` for paged exports from the approved linked-event map. Each event is emitted only on the first eligible report page by reusing the page-seeded `physicalOutputContext.seenEvents`. An invalid event batch contributes no partial physical audit entries. Unpaged mode retains the existing complete approved month/process event list.
- Regression source `backend/tests/gc-web-v6-physical-event-source-contract.test.js` updated for first-page event ownership, cross-page dedup and explicit paged/unpaged separation. Not executed.
- **Scope limitation:** paged physical audit sheets now include unique events **linked to eligible reports on that page**; unlinked approved physical events are not included in paged mode. This is not equivalent to a complete monthly physical-event ledger. Cross-page identity relies on the existing `pr.id <= afterId` prior-page query and must be verified against cursor/export semantics. Therefore paged/full-month physical metadata parity remains SOURCE_PARTIAL.

## Paged/unpaged Web V6 regression alignment — 2026-12-24

- Corrected stale source assertion in `backend/tests/gc-web-v6-physical-event-source-contract.test.js`: bulk event assignment now branches between page-local linked events and unpaged full-month event ledger. Previous assertion only matched the old unpaged assignment and would reject the current intended source shape.
- Reviewed `loadBulkCompanyReports` page guards: page mode is internal, requires a single selected process, an injected snapshot-bound query, nonnegative safe `afterId`, and limit 1–500. The public Web V6 adapter invokes `_buildCompanyData` **without** page options, so it follows the unpaged approved-event ledger. Do not conflate its full-month physical sheet with internal paged export behavior.
- Remaining acceptance: cross-page cursor ownership and completeness of unlinked physical events in any future paged ledger use; source-only static tests have not been executed.

## Excel physical event provenance validation — 2026-12-24

- Hardened `desktop/electron/monthlyWorkbookPhysicalEvents.cjs`: a physical event metadata row now requires a positive safe-integer event ID and approved status. Invalid/unapproved input throws instead of silently dropping a row or presenting unapproved physical data as approved. Repeated approved IDs are still written once.
- Extended `backend/tests/gc-desktop-physical-event-metadata.test.js` with malformed ID, non-integer/unsafe ID, unapproved status, and dedup cases. Tests authored, **not run**.
- This addresses input provenance at the XLSX audit boundary, not full parity of monthly physical ledger versus paged exports. U08 remains SOURCE_PARTIAL.

## Closure checkpoint: physical ledger provenance contract — 2026-12-24

**SOURCE_CLOSED (narrow subtask):** unpaged versus paged physical event provenance is now explicit end-to-end. Bulk export sets `physicalMachineEventsComplete` and `physicalMachineEventsScope`; the very-hidden Excel audit sheet includes a `physical_ledger_scope` column for each event. A paged linked-event subset is no longer indistinguishable from the complete monthly approved ledger. Static regression source added; not executed.

**NOT CLOSED:** actual paged/full-month ledger equivalence, unlinked approved events in page mode, end-to-end runtime and Excel workbook validation. This closure is for the provenance **labeling contract only**, not all U08. No percent change is claimed for U08's 12 parent items.

## Physical machine deduction gross-hours prerequisite — 2026-12-24

- **Source subcriterion closed:** physical deduction audit metadata no longer accepts a deduction as valid when the corresponding gross machine time is NULL/blank/invalid. Previously a positive deduction could appear with no physical gross-hour basis. `machineEventDeductionSnapshot` now requires finite nonnegative gross hours and deduction <= gross; otherwise returns NULL deduction and `PHYSICAL_DEDUCTION_UNKNOWN`.
- Regression authored in `backend/tests/gc-desktop-physical-event-metadata.test.js` for absent, malformed, negative and insufficient gross hours, plus a valid gross/deduction pair. **Not run.**
- This is one additional **source-level physical deduction validation subcriterion**, not closure of GC/Excel or U08. Existing U08 top-level closed count remains unchanged until its acceptance matrix is satisfied.

## Physical quantity domain validation — 2026-12-24

- **New source-level subcriterion addressed:** `desktop/electron/monthlyWorkbookPhysicalEvents.cjs` now renders event physical OK, NG, counted output and total output only when they are nonnegative safe integers. Negative, fractional, unsafe or malformed values remain blank, not fabricated zero. Explicit zero is retained. Fractional valid machine hours and standards remain supported separately.
- Regression authored in `backend/tests/gc-desktop-physical-event-metadata.test.js`; not executed. Prior subcriterion for gross-hour prerequisite remains addressed.
- Progress accounting: +1 distinct GC/Excel source subcriterion addressed in this turn; **U08 top-level closure remains 2/12 historically confirmed**. Do not infer full GC/Excel SOURCE_CLOSED until its remaining acceptance conditions are met.
