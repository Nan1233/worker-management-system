# U08.04–U08.08 — Desktop calculation source closure (2026-12-24)

Repository: `Nan1233/worker-management-system`
Branch: `release/ktc-unified`
Baseline supplied for this pass: `bb1c2c8fbe62938fc9b06090a27ef21e25cf18e7`
Source commits:
- `e3e9133740c7d60a5bf5f3cee1222b338c4a1307` — align Desktop CVK snapshots with Backend.
- `b367dde5d715f37c1e9381d1943d231adafe507e` — prefer canonical process code and support SX3 legacy ID.

Scope: source-only review and correction. No tests, builds, SQL, migrations, deployments, merges, force pushes, or writes to MAIN/TEST/source branches. No runtime PASS is claimed.

## Decisions

| Slice | Source evidence on Unified | Decision | Boundary |
| --- | --- | --- | --- |
| U08.04 Desktop Calculation Engine | `desktop/electron/productionCalculationEngine.cjs` consumes `shared/productionMetricPrimitives.cjs` (or the packaged shared resource). It retains Desktop's approved-database snapshot semantics, K2 saved-shortage validation, GC MACHINE worker-line aggregation, MAI/DO target handling, and XLBV saved-mapping fail-closed path. Backend parity gaps found in CVK projection and process identity resolution were corrected; CVK now follows the Backend CVK snapshot projection, explicit process codes take precedence over numeric aliases, and SX3 supports legacy ID 60005 when no code is supplied. | **SOURCE_CLOSED** | Runtime calculation/workbook parity was not executed. |
| U08.05 CAN decimal, NULL/0, NG | Shared `asProcessQuantity`, `validProcessQuantity`, `strictProcessQuantity`, and `commonHourlyNg` are consumed by Desktop. CAN quantities retain up to two decimal places; zero is valid; absent/invalid stored quantities remain unknown; detail quantities are validated before summing. KQD remains an ordinary NG item. | **SOURCE_CLOSED** | No runtime or real-data validation. |
| U08.06 Định mức và đào tạo | Desktop reads saved training snapshots for MAI/DO, K2, and GC with the 0–100 validity boundary; explicit missing snapshots remain unavailable. Other paths use the shared normalization primitive. Training factor is applied to plan calculations at the Desktop calculation boundary; approved database output/time snapshots are preserved. | **SOURCE_CLOSED** | Historical data coverage and runtime parity remain unverified. |
| U08.07 Năng suất và %TT | Desktop engine derives planned output, output per hour, and achievement from approved snapshot values and process-specific paths; MAI/DO and inspection use the shared target primitive, GC worker and machine dimensions remain separate, and CAN/EP and SX3 retain their specific handling. | **SOURCE_CLOSED** | This is source acceptance, not a workbook-value comparison. |
| U08.08 Đồng bộ 10 công đoạn | `monthlyWorkbookLocal.cjs` defines the ten Desktop process sheets/file prefixes: CAN, EP, XLBV, GC, MAI, DO, K1, K2, SX3, CVK. The Desktop engine has corresponding shared or process-specific handling; CVK and SX3 legacy identity gaps found in this pass were corrected. | **SOURCE_CLOSED** | This does not certify every template cell, importer, or rendered workbook byte. |

## Remaining slices

- U08.09 Service, Utility and Caller — **OPEN**. Desktop monthly workbook caller is identified, but the complete backend service/writer/utility caller graph is not closed by this pass.
- U08.10 Dashboard and Excel — **OPEN**. Previously accepted narrow Dashboard K2/MAI-DO/GC/XLBV evidence is inherited; full Dashboard quantity identity and all Web V6/Desktop template writer/importer parity are not asserted closed here.
- U08.11 Regression, preservation of U01–U07 — **OPEN**. U01–U07 remain inherited SOURCE_CLOSED and were not reopened; no regression suite was executed in this source-only pass.
- U08.12 Audit and Closure — **OPEN** pending the remaining slices.

## Outcome

U08.04–U08.08 are **SOURCE_CLOSED**. U08 advances from 3/12 to **8/12 (66.7%)**. Remaining: U08.09–U08.12 (4 slices).

The two source corrections are limited to Desktop calculation parity; no shared primitive or Backend calculation behavior was changed. Historical XLBV rows without owner-approved mappings remain fail-closed and are not inferred or backfilled.

`SOURCE_ONLY = TRUE`
`DO_NOT_RELEASE = TRUE`
