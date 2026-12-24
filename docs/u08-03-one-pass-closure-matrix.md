# U08.03 — One-pass source closure matrix (2026-12-24)

Repository: `Nan1233/worker-management-system`. Branch: `release/ktc-unified`. Source-only acceptance; no runtime tests, SQL, migrations, builds, deploy or merges.

## Source evidence and decisions

| Cluster | Read/writer contract evidence | Source disposition | Only remaining work |
| --- | --- | --- | --- |
| GC event identity | `machinePerformanceService.calculateGcPhysicalEventOutput`: approved event, positive safe ID, safe quantities, atomic dedup; `bulkCompanyExcelDataService` page-seeded seen-event context | **SOURCE_PASS for event identity projection**; do not reopen absent affected code | Runtime parity tracked separately |
| GC worker credit vs physical output | `productionCalculationEngine.calculateProductionMetrics` GC MACHINE returns worker metrics with physical fields separated; `originalProcessExcelTemplate` uses worker snapshot | **SOURCE_PASS for separation**; do not merge dimensions | Validate only when an affected caller changes |
| GC Web V6 approved monthly ledger | `templateDrivenProcessExcelExportService` -> `webV6ExcelExportAdapter` -> `companyExcelDataController._buildCompanyData` -> `bulkCompanyExcelDataService`; no page option; approved rows and approved month event list | **SOURCE_PASS for unpaged provenance and caller route** | Runtime workbook parity separate |
| GC internal paged export | `bulkCompanyExcelDataService`: page-local linked approved events, prior-ID dedup, `physicalMachineEventsComplete=false` and `PAGE_LINKED_APPROVED_EVENTS` | **SOURCE_PARTIAL: explicitly incomplete ledger** | If a consumer requires full monthly ledger, use unpaged export or implement separately bounded event pagination; do not label page as complete |
| GC Excel physical audit | `monthlyWorkbookPhysicalEvents.cjs`: event ID/status guard, quantity domain guard, physical deduction gross-hours prerequisite, scope column | **SOURCE_PASS for field validation/provenance** | Runtime Excel comparison separate |
| Dashboard physical product | `dashboardController.getMachineQueryScope` exists, process scope and approved-event product query distinct from worker-report product query | **SOURCE_PASS for query wiring** | Runtime SQL/performance verification separate |
| MAI/DO and K2 | Existing shared target and shortage-hour source work inherited from prior U08 checkpoints; not exhaustively revalidated in this one-pass GC-focused source inspection | **NOT CLOSED BY THIS MATRIX** | Focused writer/caller acceptance, not another GC audit |
| XLBV | Historical missing mapping must fail closed; existing mapping lifecycle unresolved in inherited checkpoint | **BLOCKER / NOT CLOSED** | Confirm mapping writer/readers across create/temp/edit/approve/main, historical missing-mapping policy |
| SX3/CVK | Existing aliases and non-product separation inherited | **NOT CLOSED BY THIS MATRIX** | Targeted monthly/Excel parity and non-product approved edit acceptance |

## Closure rules

- Do **not** equate authored-but-unrun regression cases with runtime PASS.
- Do **not** claim that internal paged physical event metadata is a complete monthly ledger.
- Do **not** reopen SOURCE_PASS GC code without a demonstrated affected caller or contradictory evidence.
- U08.03 is **SOURCE_PARTIAL** until remaining process clusters are source-accepted. U08 top-level count remains **2/12**; do not fabricate 3/12.
- Next execution order: XLBV mapping lifecycle, K2 shortage-hours, MAI/DO target parity, SX3/CVK non-product and monthly parity. Close each cluster once its source evidence is sufficient.
