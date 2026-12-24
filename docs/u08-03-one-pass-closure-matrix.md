# U08.03 — One-pass source closure matrix (2026-12-24)

Repository: `Nan1233/worker-management-system`. Branch: `release/ktc-unified`. Parent baseline: `c2b6dbfc40e857a0b472818ba2fddc3507cf9ac7`.

Scope: source-only acceptance. No runtime tests, builds, SQL, migrations, deploys, merges, or changes to source branches. This matrix records source evidence; it does not claim runtime PASS.

## One-pass closure decisions

| Cluster | Source evidence on Unified | Decision | Remaining boundary |
| --- | --- | --- | --- |
| GC event identity | `machinePerformanceService.calculateGcPhysicalEventOutput`: approved event, positive safe ID, safe quantities, atomic dedup; `bulkCompanyExcelDataService` page-seeded seen-event context | **KEEP — SOURCE_PASS** | Runtime parity remains separate. Do not reopen without affected code or contradictory evidence. |
| GC worker credit vs physical output | `productionCalculationEngine.calculateProductionMetrics` separates GC worker metrics from physical fields; `originalProcessExcelTemplate` uses worker snapshot | **KEEP — SOURCE_PASS** | Do not merge worker and machine dimensions. |
| GC Web V6 approved monthly ledger | `templateDrivenProcessExcelExportService` → `webV6ExcelExportAdapter` → `companyExcelDataController._buildCompanyData` → `bulkCompanyExcelDataService`; unpaged approved rows and approved-month event list | **KEEP — SOURCE_PASS** | Runtime workbook parity remains separate. |
| GC internal paged export | `loadBulkCompanyReports` accepts only a single-process page with a caller-supplied snapshot-bound query, `afterId`, and `limit` 1–500. The only discovered production caller (`companyExcelDataController.buildCompanyData`) calls the unpaged form; the Desktop full-month path also consumes the unpaged approved ledger. The paged branch explicitly marks event data `PAGE_LINKED_APPROVED_EVENTS` and `physicalMachineEventsComplete=false`. | **SOURCE_PASS — CLOSE U08.03** | Paged metadata is intentionally page-scoped and is not the full-month ledger. It has no discovered production caller; actual full-ledger use is served by the already SOURCE_PASS unpaged path. No additional pagination requirement is evidenced, so no code change. |
| GC Excel physical audit | `monthlyWorkbookPhysicalEvents.cjs`: event ID/status guard, quantity domain guard, physical deduction gross-hours prerequisite, scope column | **KEEP — SOURCE_PASS** | Runtime Excel comparison remains separate. |
| MAI/DO monthly worker summary | `backend/services/maiDoMonthlySummary.js`: approved-only rows, report-ID dedup, worker/process/month grouping, saved training snapshot, net-hour target, legacy split recovery only from valid saved gross-minus-deduction, unavailable score on missing/invalid inputs. Dashboard consumes this shared summary. Existing source contract cases cover weighted totals, thresholds, missing values, split reports, and duplicate IDs. | **SOURCE_PASS — CLOSE SOURCE REVIEW** | No new implementation. Runtime checks were not run by design. |
| Dashboard K2 | `dashboardController.getSummary` uses scoped approved monthly rows and `buildInspectionMonthlySummaries`; `validateK2Hours` gates saved hour fields. Process plan minutes derive from covered K2 worker hours × 60; assignment-wide worker performance masks an incomplete denominator rather than inferring labor from machine hours. | **SOURCE_PASS — CLOSE SOURCE REVIEW** | No new implementation. Runtime SQL/performance verification was not run. |
| CVK Create / Approved Edit / Duplicate Lookup | Retain the accepted CVK source set: process identity resolved from authoritative process master, legacy 60006 compatibility only at boundary, duplicate lookup covers pending/need_fix and approved rows, canonical work-type aliases, approved edit preserves non-product identity. | **KEEP — ACCEPTED** | Explicitly inherited as KEEP; not reopened or re-audited in this pass. |
| XLBV temporary edit / explicit remapping / approved edit / saved summary | Pending XLBV edit now reuses `processExtraFields.bavia` and `ProcessExtraFieldsSection`, preserving the same explicit DIRECT/INDIRECT/OUTSIDE fields as create. `WorkerReportEditV2` loads persisted `extra_data` and includes it in `buildProductionReportPayload`; `productionTempUpdateModel` resolves process identity from the stored process ID, merges the explicit classification, rebuilds canonical decimal snapshots and `xlbv_mapping_v1` from the final edited quantities, and rejects missing/invalid classification or process drift. Approval revalidates the rebuilt mapping. Approved-row edits/restores continue to require a valid saved mapping and keep mapped metrics immutable; `xlbvSavedSummary.cjs` excludes unresolved history from numeric output. | **SOURCE_PASS — CLOSE U08.03** | Explicit pending-report remapping is supported; approved historical remapping is intentionally not a generic edit path. Historical approved rows without a saved owner-approved mapping remain a separate data-evidence blocker, not a source blocker: no inference or backfill. No data mutation. |
| SX3 Monthly | Existing shared monthly summary and accepted source checkpoint retained. | **KEEP — ACCEPTED** | No re-audit in this pass. |

## Closure rules

- Do not equate authored-but-unrun regression cases with runtime PASS.
- Do not label internal paged physical event metadata as a complete monthly ledger.
- Do not reopen source-pass or user-accepted KEEP clusters without demonstrated affected code or contradictory evidence.
- Do not infer XLBV classification for historical rows lacking an owner-approved saved mapping.
- `SOURCE_ONLY = TRUE`; no tests/build/SQL/migration/deploy/merge.
- U08.03 is **SOURCE_CLOSED** at the source-acceptance boundary after both remaining clusters pass; U08 top-level progress advances from **2/12 to 3/12**. Historical approved XLBV rows without mappings remain a separate unresolved data-evidence blocker and are not backfilled.
- `DO_NOT_RELEASE = TRUE`.

## One-pass outcome

MAI/DO, Dashboard K2, GC internal paged-export contract, and XLBV temporary-edit/remapping source paths are closed at source level. The XLBV pending editor reuses the existing create-form field definitions; its backend rebuilds the mapping from explicit classification and final edited values. Approved historical rows without owner-approved mappings remain unresolved by policy and are excluded from numeric summaries; no inference or backfill occurs. CVK, SX3 Monthly, GC SOURCE_PASS areas and all inherited KEEP decisions remain unchanged. U08.03 is SOURCE_CLOSED; U08 advances to 3/12 and the next work item is U08.04. No release.
