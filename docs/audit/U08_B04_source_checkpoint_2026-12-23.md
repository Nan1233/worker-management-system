# U08 / B04 — Source completion review (2026-12-23)

Repository: Nan1233/worker-management-system  
Working branch: release/ktc-unified  
Gate: **SOURCE_REVIEW_IN_PROGRESS / RUNTIME_NOT_VERIFIED / DO_NOT_RELEASE**

## Verified source connections

- Shared business primitives: `shared/productionMetricPrimitives.cjs` supports GC machine line targets and worker/month score calculations.
- Backend monthly: `backend/services/gcMonthlyScoreSummary.js` separates GC worker production credit from physical machine totals; `backend/services/gcMonthlyAccountingData.js` projects worker participation hours from independent group data.
- Dashboard: `backend/controllers/dashboardController.js` consumes GC monthly summaries and the separate physical machine accounting source; general monthly summaries cover MAI/DO, K1/K2, CAN/EP/XLBV, SX3 independently.
- Desktop: `desktop/electron/productionCalculationEngine.cjs` consumes shared primitives. Desktop template parity is not runtime-verified.
- Excel: `backend/services/monthlyExcelService.js` hydrates approved machine events and official event-level defect details, passing them to `commonProcessMonthlyExcelService.js`. `gcCommonProcessExcelRows.js` preserves physical event IDs/hours/deductions as provenance while keeping worker participation on individual rows. `commonProcessExcelReportPreparation.js` deduplicates physical hours per event, and the workbook stores independent hidden reconciliation sheets. `commonProcessExcelRowValues.js` uses saved process-specific data; `commonProcessExcelGrouping.js` routes process codes and CAN reconciled defect catalogues.
- Source regression contracts are authored in `backend/tests/common-process-excel-*.test.js`, `gc-common-process-excel-rows.test.js`, `common-process-gc-excel.test.js` and `monthly-physical-event-defects-source.test.js`; these have NOT been executed in this source-only workstream.

## Remaining source and acceptance gates

1. B04 should not be called SOURCE_CLOSED until caller/contract audit covers all GC worker/product/monthly pathways, especially legacy reporting and Desktop-versus-Web calculations, with explicit edge-case evidence.
2. Existing legacy test expectations and newly authored regression checks require execution in a disposable environment. No results have been measured; no PASS status is claimed.
3. Schema dependencies for GC group hours, physical event deductions and event-level defects remain unverified in MAIN/TEST. Do not infer migrations or tables exist.
4. No Excel workbook has been generated and checked in this source-only session; hidden reconciliation metadata and actual sheet layout are unverified at runtime.

No SQL, migration, test, build, merge, MAIN/TEST write or deploy was executed. This is a documentation checkpoint, not a release gate approval.

## Source parity correction — GC MACHINE with machinePerformance

- Backend `backend/domain/productionCalculationEngine.cjs` now prioritizes approved worker-machine lines for **all GC MACHINE reports with lines**, whether or not a physical `machinePerformance.machine_count` snapshot is present. The previous guard caused physical capacity to override worker output for reports that carried both sources.
- Desktop `desktop/electron/productionCalculationEngine.cjs` applies the same line-first rule and now explicitly leaves `physicalOutput` and `physicalCapacity` null on the returned worker metric object; physical totals remain the responsibility of independent event accounting and Dashboard machine summaries.
- Regression contracts in `backend/tests/gc-shared-worker-engine.test.js` cover physical snapshot conflicts and missing worker hours. **Authored only; not executed.**
- This resolves one identified source parity defect but does **not** establish B04 SOURCE_CLOSED: historical GC reports lacking valid machine lines, legacy consumers and Desktop/Web workbook parity still require a complete caller audit; runtime/schema gates remain deferred.

## GC MACHINE historical missing-line source guard

The Backend and Desktop production metric engines now reuse `missingGcMachineWorkerMetrics` from the shared primitives. When an approved GC MACHINE report has no verifiable worker-machine lines, worker hours, output, plan and achievement remain unknown, regardless of physical machine KPIs or parent zero placeholders. The common-process Excel row builder and GC row expansion carry that same unknown rather than substituting physical totals. Synthetic regression contracts are authored but not executed. **B04 remains SOURCE_REVIEW_IN_PROGRESS** because legacy monthly score and all Desktop/Web caller parity have not been fully closed; this is not runtime acceptance.

## Independent MAI/DO monthly-vs-Excel source parity

For approved MAI and DO, the common-process Excel row now uses saved historical output, standard and training snapshots with null-preserving semantics, matching the existing Backend monthly summary. Missing standard/training/output is not silently replaced with zero or a 100% training fallback. Other process codes and unapproved/legacy synthetic rows retain their existing behavior. Regression authored only; no execution or DB change.

## Source-only final review — 2026-12-23, unified commits 158–163

- GC monthly zeroed MACHINE parent with linked physical event no longer attributes shared machine TT or KH to each worker. Without a worker-specific allocation both stay unknown, not zero.
- GC monthly physical plan no longer parses worker-level parent deduction details; only explicit machine-line details contribute.
- GC physical accounting preserves explicit invalid line deductions instead of replacing them with legacy report fallback.
- Web common-process Excel now preserves unknown/invalid machine duration, deductions, line standard, output, and saved training snapshot; GC achievement and NG ratio do not silently become zero when inputs are unknown.
- Dashboard still exposes a separate legacy SQL worker_summary projection. Its line-derived plan is not yet proven equivalent to canonical GC monthly plan, and runtime/schema acceptance is deliberately deferred.

**Gate: SOURCE_REVIEW_IN_PROGRESS / DO_NOT_RELEASE.** No tests, builds, SQL, migrations, deployment or MAIN/TEST writes were performed. Source-only inspection cannot establish Desktop/Web workbook output parity or live data correctness. Do not mark U08 SOURCE_CLOSED while the legacy Dashboard projection is still divergent.

## Dashboard legacy blended KPI safeguard — commit 164

- Dashboard `worker_summary` no longer publishes legacy SQL GC line plans as authoritative for GC-only workers. It replaces output/plan/% with `buildGcMonthlyScoreSummaries` for every GC-only worker regardless of selected-process filter.
- Mixed GC/non-GC workers cannot be correctly separated using the preaggregated SQL row; output/plan/%/score are explicitly null with `gc_source=MIXED_PROCESS_UNALLOCATED`, preventing a fabricated blended KPI. Other process-only workers remain unchanged.
- This closes the identified misleading mixed-view GC projection at source safety level, **not** full blended KPI feature parity. To provide a numeric mixed-process KPI, source must aggregate process-level non-GC facts separately and recombine canonical GC worker summaries.
- U08 remains **SOURCE_REVIEW_IN_PROGRESS** pending complete cross-process feature parity; no runtime/test evidence is claimed.

## Dashboard mixed-process worker blocker — source resolution

- Dashboard `worker_summary` now recombines canonical GC, MAI/DO, K1/K2, CAN/EP/XLBV and SX3 monthly worker output and plan for workers with GC in their scoped reports.
- A completeness guard requires the sum of per-process monthly `report_count` to match the approved SQL worker row count; incomplete or invalid source data remains null rather than presenting a fabricated result.
- Cross-process completion is computed only from a complete, positive aggregate plan; score remains null for mixed processes because process-specific score tiers cannot be blended safely.
- Existing GC-only output/plan and physical event deduplication remain unchanged. No new SQL, schema or migration is required.
- This removes the previously recorded **mixed GC/non-GC KPI blocker at source level**. Source closure of the entire U08 still requires the broader owner acceptance scope; runtime gates remain unverified by design.

## Final static caller review — Dashboard XLBV override (commit 166)

The later XLBV-specific dashboard pass could overwrite a GC worker's canonical mixed-process result if the legacy report count matched the XLBV row count. It now explicitly excludes any worker carrying `gc_source`, preserving the canonical mixed-process KPI or its null completeness guard. This fixes a concrete caller-order regression without changing XLBV-only workbook scoring.

**Source review outcome:** The identified mixed-GC Dashboard blocker and subsequent XLBV overwrite are corrected at source level. Full U08 SOURCE_CLOSED is **not asserted** from these two corrections alone: the broader U08 acceptance inventory and Desktop/Web output contracts have not been exhaustively checked. Runtime remains unverified; DO_NOT_RELEASE.

## Source audit follow-up — GC Excel malformed deduction details (commit 167)

Reading the GC Excel expansion exposed a remaining fail-open path: malformed explicit `deductions_json` was parsed as an empty array, so missing deduction details could produce a numeric net duration and misleading output. The GC-only Excel expansion now distinguishes missing details (valid empty list) from malformed/non-array details (unknown net/deduction hours); empty/non-numeric individual hours also fail closed. This does not change the generic parser or non-GC behavior.

**Acceptance policy:** Static source reading and cross-caller comparison only; no runtime tests or builds. The audit is not represented as exhaustive while newly identified source defects are being corrected. `DO_NOT_RELEASE` remains in force.

## Source audit follow-up — GC Excel training denominator (commit 168)

Reading the Web Excel row builder against `gcMonthlyScoreSummary.js` and Desktop `productionCalculationEngine.cjs` revealed a source divergence: Web GC used a training-adjusted plan only when `achievement_formula` matched one setting, otherwise computed an untrained plan and multiplied achievement by training, producing a different ratio. GC Excel now always uses the saved training snapshot once in the plan denominator via the shared `calculateMaiDoTarget`, independent of UI calculation settings. This matches the GC worker monthly and Desktop PRODUCT plan contract. Invalid saved training remains unknown; no fallback is introduced.

Static source acceptance only; no tests, build, SQL, migration, deploy, merge, or MAIN/TEST writes. Further caller inspection is needed before claiming exhaustive U08 closure.

## GC linked physical event output attribution — source correction (commit 169)

Web Excel previously expanded a shared `machine_event_id` line into every worker's row with the same physical OK/NG and counted output, while GC Monthly correctly returned unknown worker output and plan for that shared event. The GC Excel expansion now flags linked physical events as unallocated and preserves null for worker-specific OK/NG/actual/plan/achievement, while retaining machine-event provenance and independently recorded worker participation hours. This prevents duplicate worker credit and aligns Web Excel with the existing GC Monthly safety contract. No physical-event totals are deleted or reassigned.

Only source reading/changes were performed. No test, build, DB, SQL, deploy or MAIN/TEST writes; U08 full source closure remains subject to remaining caller inspection.

## Source audit — GC Excel missing OK/NG snapshots (commit 170)

The Web Excel row builder used the generic `num` coercion for GC OK/NG, silently replacing missing or invalid approved GC worker quantities with zero. It now preserves unknown GC OK/NG as null, consistent with the GC monthly saved-fact safety policy. Non-GC process behavior remains unchanged. This is a source-only fix; runtime has not been verified.

## GC Excel dual deduction snapshot parity — source fix (commit 171)

The Excel line parser previously read `deductions_json ?? deductions`, while the GC monthly calculator validates both independently and prioritizes nonempty `deductions`. This could hide malformed data in the unselected field or use a different deduction basis. GC Excel now validates both saved representations and applies the same precedence as GC Monthly; invalid snapshots leave net time unknown. No generic parser or unrelated process is changed.

## GC MACHINE line target rounding — static parity fix (commit 172)

The Web Excel row used generic `calculateMaiDoTarget` without per-machine-line rounding, whereas the shared Desktop/Backend GC MACHINE primitive `calculateGcMachineLineTarget` rounds each line and GC Monthly uses that primitive for zeroed MACHINE parent lines. Web Excel now uses the shared GC line target for GC MACHINE rows and derives achievement from the same rounded denominator. GC PRODUCT and non-GC plans retain their existing formulas. Unknown physical-event worker allocation remains null. This is source-only; runtime not verified.

## GC PRODUCT vs MACHINE expansion boundary — source correction (commit 173)

The Web Excel expansion previously expanded any GC report with `machineLines`, including GC PRODUCT parent worker reports carrying auxiliary machine references. This could duplicate an approved PRODUCT worker snapshot and contradict Desktop/Backend operation-mode routing. The expansion now applies only to explicit GC MACHINE; GC PRODUCT remains its parent report, while GC MACHINE missing-line handling is unchanged. This is static source review only, not runtime certification.

## GC PRODUCT approved worker hours vs auxiliary machine references (commit 174)

The Web Excel time resolver still switched GC PRODUCT to physical machine hours whenever auxiliary machine references existed, despite PRODUCT being a saved worker report. It now reads nullable saved worker total/actual/deduction snapshots for GC PRODUCT, preserving missing data as unknown. GC MACHINE and all non-GC branches retain their existing paths. This completes the identified PRODUCT expansion/time-routing pair of defects; it is not runtime certification.

## GC Dashboard incomplete monthly coverage — fail-closed correction (commit 175)

A GC report with an unresolvable month could be counted in the scoped worker report totals yet omitted from `gc_monthly_summary`. Previously the worker loop skipped workers without monthly rows, exposing the legacy blended SQL KPI; partially covered GC-only workers could also retain a numeric monthly score. Dashboard now enters canonical reconciliation for every worker with an approved scoped GC report, and leaves output, plan, achievement and score unknown when monthly report-count coverage is incomplete. This prevents an XLBV override from silently replacing incomplete GC facts. No non-GC-only worker is changed. Source-only; no runtime certification.

## GC MACHINE training provenance — static Excel guard (commit 176)

The GC line expansion now explicitly validates and carries the approved report training snapshot into each worker-machine Excel row, instead of permitting a missing/invalid training snapshot to be silently interpreted from another field. Invalid snapshots remain unknown, consistent with GC Monthly's factor gate. No current worker training fallback is introduced.

## GC PRODUCT historical output snapshot fallback — source correction (commit 177)

GC Monthly resolves historical PRODUCT worker output from approved `actual_output`, then saved OK+NG, then saved `tt` if the primary snapshot is absent. Web Excel previously read only `actual_output` and left valid historical PRODUCT rows unknown. Web Excel now applies the same saved-fact fallback for GC PRODUCT only, without coercing missing quantities to zero; explicit invalid primary values remain unknown, and GC MACHINE line output remains independent. This is static source parity only; no tests or runtime verification.

## Final batch static review — GC missing deduction basis (commit 178)

Web GC MACHINE expanded rows previously treated a completely absent machine deduction basis as zero, while GC Monthly requires at least one explicit saved basis (details, direct hours or adjustment minutes) before calculating a worker-machine plan. Web Excel now leaves deduction/net time and planned output unknown for the same missing-basis case. The Excel training comment was also aligned with the already-existing saved-snapshot calculation; no business formula was changed. Static-only review covered GC PRODUCT/MACHINE routing, monthly scoring, Dashboard reconciliation, Excel preparation and shared Desktop primitives. Runtime and complete template-render parity are not verified; do not infer release readiness from this review.

## Final Desktop/Web Excel source contract decision — commit 179

**Static review scope:** `backend/services/webV6ExcelExportAdapter.js`, `desktop/electron/excelExportContractPatch.v6.cjs`, `desktop/electron/monthlyWorkbookLocal.cjs`, `desktop/electron/originalProcessExcelTemplate.cjs`, `backend/services/monthlyExcelService.js`, `backend/services/commonProcessMonthlyExcelService.js`, `backend/services/commonProcessExcelRowValues.js`, `backend/services/gcCommonProcessExcelRows.js`, and GC Monthly/Dashboard sources.

| Source contract | Static finding | Disposition |
| --- | --- | --- |
| Web V6 vs Desktop V6 workbook engine | Web V6 imports and calls Desktop `buildWorkerSplit` from the same `excelExportContractPatch.v6.cjs`; it does not independently reimplement the GC workbook | **SOURCE_PASS** for shared renderer, subject to different template-provider inputs |
| V6 approved/scoped data gate | Web adapter requires scoped `tidb.production_reports.approved` and one selected process; V6 rejects non-approved report provenance | **SOURCE_PASS** |
| GC multiple-machine parent | V6 filters verified split parents and rejects any remaining combined multi-machine report without trustworthy per-machine quantities | **SOURCE_PASS** (explicit export block, not invented allocation) |
| GC PRODUCT/MACHINE and historical snapshots in legacy common-process workbook | Dedicated backend common-process export follows its own renderer; recent source fixes address PRODUCT routing, MACHINE worker/physical separation, training, deduction and quantity null handling | **SOURCE_REVIEWED**, not identical renderer |
| Desktop/Web actual output bytes, style/formula results and template content | Shared renderer alone cannot establish equivalent output when template providers or input payloads differ | **NOT_VERIFIED** by source reading |
| Runtime/DB/CI/deploy | Excluded by SOURCE_ONLY / DO_NOT_RELEASE | **NOT_RUN** |

**Decision:** The requested static Desktop/Web **V6 renderer parity check is SOURCE_PASS** because both entrypoints call the same V6 workbook builder. Do **not** conflate the separate legacy backend common-process workbook with V6 or claim full workbook/template parity. No additional code change is justified solely to make these distinct export contracts look identical. U08 B04 source-review findings have been dispositioned; release/runtime acceptance remains explicitly unverified. This is the terminal static-review checkpoint, not a request to repeat the audit.

## U08 Fast Closure — consolidated evidence and remaining gates

This section supersedes open-ended requests to re-audit already-reviewed B04 paths. It records **source-level evidence**, not runtime or owner acceptance.

| Cluster | Actual source evidence | Source disposition | Remaining gate |
| --- | --- | --- | --- |
| GC MACHINE worker versus physical | Shared primitives, Backend/Desktop calculation engines, GC monthly accounting, Excel machine-line expansion and Dashboard canonical worker reconciliation reviewed in commits 158–179 | SOURCE_REVIEWED; identified discrepancies corrected | Runtime data/schema and workbook validation are separate |
| GC PRODUCT historical snapshots | GC Monthly, common-process Excel and Desktop worker calculations compared; missing facts remain unknown | SOURCE_REVIEWED | Historical database coverage unknown |
| MAI/DO, K1/K2, CAN/EP, SX3 | Process-specific saved snapshots and monthly/export callers reviewed in prior U08 source checkpoint | SOURCE_REVIEWED within documented paths, not exhaustive all callers | Owner scope and end-to-end data checks |
| Desktop/Web V6 | Both call the same Desktop V6 workbook builder; scoped approved data required | SOURCE_PASS for shared renderer only | Template input and rendered bytes not verified |
| XLBV new/edit/approve | Temp submission classification, SQL decimal canonicalization, temp edit remapping, approval snapshot validation and approved-edit immutable guard reviewed; unsafe legacy and CVK routing paths blocked | SOURCE_REVIEWED, fail-closed | Exhaustive indirect/dynamic writer graph not proven |
| XLBV approved restore/export/Dashboard | Restore validates saved mapping, Web Excel and Desktop use saved mapping, Dashboard uses saved summary; historical missing mapping remains unresolved | SOURCE_REVIEWED, fail-closed | Historical owner-approved remediation evidence absent |
| SQL/migration/script inventory | 18 SQL files, 103 scripts and backend literal DML were inventoried in XLBV approved-write audit | SOURCE_REVIEWED for inspected literal writers | Dynamic table names/external writers not exhaustively established |

### Non-negotiable closure rule

`U08 SOURCE_CLOSED` requires every **in-scope source writer and reader** to have an auditable caller/contract disposition; `SOURCE_PASS` of one renderer or one process does not close U08. No numeric completion percentage can be responsibly inferred from the number of commits. Source-only restrictions forbid claiming runtime, SQL, schema or exported workbook results. Historical XLBV missing mapping is handled **fail-closed without guessed backfill**; owner evidence is required for any actual data repair. Keep `DO_NOT_RELEASE`.
