# U08.03 — One-pass source closure matrix (2026-12-24)

Repository: `Nan1233/worker-management-system`. Branch: `release/ktc-unified`. Parent baseline: `c2b6dbfc40e857a0b472818ba2fddc3507cf9ac7`.

Scope: source-only acceptance. No runtime tests, builds, SQL, migrations, deploys, merges, or changes to source branches. This matrix records source evidence; it does not claim runtime PASS.

## One-pass closure decisions

| Cluster | Source evidence on Unified | Decision | Remaining boundary |
| --- | --- | --- | --- |
| GC event identity | `machinePerformanceService.calculateGcPhysicalEventOutput`: approved event, positive safe ID, safe quantities, atomic dedup; `bulkCompanyExcelDataService` page-seeded seen-event context | **KEEP — SOURCE_PASS** | Runtime parity remains separate. Do not reopen without affected code or contradictory evidence. |
| GC worker credit vs physical output | `productionCalculationEngine.calculateProductionMetrics` separates GC worker metrics from physical fields; `originalProcessExcelTemplate` uses worker snapshot | **KEEP — SOURCE_PASS** | Do not merge worker and machine dimensions. |
| GC Web V6 approved monthly ledger | `templateDrivenProcessExcelExportService` → `webV6ExcelExportAdapter` → `companyExcelDataController._buildCompanyData` → `bulkCompanyExcelDataService`; unpaged approved rows and approved-month event list | **KEEP — SOURCE_PASS** | Runtime workbook parity remains separate. |
| GC internal paged export | `bulkCompanyExcelDataService`: page-local linked approved events, prior-ID dedup, `physicalMachineEventsComplete=false`, `PAGE_LINKED_APPROVED_EVENTS` | **SOURCE_PARTIAL — KEEP** | Not a complete monthly ledger. Use unpaged export or separately bounded event pagination when full-month ledger is required. |
| GC Excel physical audit | `monthlyWorkbookPhysicalEvents.cjs`: event ID/status guard, quantity domain guard, physical deduction gross-hours prerequisite, scope column | **KEEP — SOURCE_PASS** | Runtime Excel comparison remains separate. |
| MAI/DO monthly worker summary | `backend/services/maiDoMonthlySummary.js`: approved-only rows, report-ID dedup, worker/process/month grouping, saved training snapshot, net-hour target, legacy split recovery only from valid saved gross-minus-deduction, unavailable score on missing/invalid inputs. Dashboard consumes this shared summary. Existing source contract cases cover weighted totals, thresholds, missing values, split reports, and duplicate IDs. | **SOURCE_PASS — CLOSE SOURCE REVIEW** | No new implementation. Runtime checks were not run by design. |
| Dashboard K2 | `dashboardController.getSummary` uses scoped approved monthly rows and `buildInspectionMonthlySummaries`; `validateK2Hours` gates saved hour fields. Process plan minutes derive from covered K2 worker hours × 60; assignment-wide worker performance masks an incomplete denominator rather than inferring labor from machine hours. | **SOURCE_PASS — CLOSE SOURCE REVIEW** | No new implementation. Runtime SQL/performance verification was not run. |
| CVK Create / Approved Edit / Duplicate Lookup | Retain the accepted CVK source set: process identity resolved from authoritative process master, legacy 60006 compatibility only at boundary, duplicate lookup covers pending/need_fix and approved rows, canonical work-type aliases, approved edit preserves non-product identity. | **KEEP — ACCEPTED** | Explicitly inherited as KEEP; not reopened or re-audited in this pass. |
| XLBV approved edit / saved summary | `productionTempSubmissionService` persists explicit owner-approved `xlbv-v1` mapping; `productionTempApprovalSnapshotService` validates process identity and mapping snapshot; `approvedReportEditService` rejects missing/invalid mappings and prevents edits that would stale the saved mapping; `xlbvSavedSummary.cjs` fails closed for unresolved historical rows. | **KEEP — SOURCE_PARTIAL** | Historical unmapped rows remain unresolved; no inferred classification or backfill. A reviewed remapping path and complete temporary-edit lifecycle are not established here. |
| SX3 Monthly | Existing shared monthly summary and accepted source checkpoint retained. | **KEEP — ACCEPTED** | No re-audit in this pass. |

## Closure rules

- Do not equate authored-but-unrun regression cases with runtime PASS.
- Do not label internal paged physical event metadata as a complete monthly ledger.
- Do not reopen source-pass or user-accepted KEEP clusters without demonstrated affected code or contradictory evidence.
- Do not infer XLBV classification for historical rows lacking an owner-approved saved mapping.
- `SOURCE_ONLY = TRUE`; no tests/build/SQL/migration/deploy/merge.
- U08 top-level count remains **2/12**. These focused source decisions do not fabricate an additional top-level closure count.
- `DO_NOT_RELEASE = TRUE`.

## One-pass outcome

MAI/DO and Dashboard K2 source review are closed at source level. CVK Create, Approved Edit, Duplicate Lookup; XLBV Approved Edit and Saved Summary; SX3 Monthly; and GC remain KEEP. XLBV historical unmapped rows and temporary-edit/remapping lifecycle remain the explicit unresolved boundary. No application source change is required by this pass.
