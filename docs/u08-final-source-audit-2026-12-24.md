# U08 Final Source Audit — 2026-12-24

Repository: `Nan1233/worker-management-system`
Branch: `release/ktc-unified`
Verified baseline before this audit: `cff59c74903a7d2f252ce521d837fc30a730d445`

Safety gate: the requested Unified branch exists and the supplied baseline commit resolves on GitHub. This audit writes only this evidence document to `release/ktc-unified`. No application source was changed. No MAIN/TEST/source branch was written. No tests, builds, SQL, migrations, deployments, merges, or force pushes were run.

## U08.10 — Dashboard and Excel

### Dashboard — SOURCE_PARTIAL

Confirmed source contracts:
- `backend/controllers/dashboardController.js` retains `product_summary` as approved report/worker-report quantity.
- The separate `physical_product_summary` reads approved `machine_production_events` at event grain, groups by product, and does not join worker participation lines. Its KH/TT/OK/NG aggregates preserve NULL when any event snapshot in the group is absent.
- `frontend/src/pages/manager/Statistics.tsx` exposes separate “Theo sản phẩm (báo cáo)” and “Sản phẩm máy vật lý” tabs; the physical product view displays unavailable percentages when KH/TT is unknown.
- Existing GC worker-credit, physical event identity, and legacy-unlinked source decisions remain separate and are inherited.

Remaining Dashboard blocker:
- The machine KPI aggregate in `dashboardController.js` still applies `COALESCE(SUM(...),0)` to physical event maximum output, counted output, OK, and NG, then maps these through `mapNumber`. The machine summary also maps nullable quantity sums through `mapNumber`. Thus missing physical quantity snapshots can be rendered as numeric zero in these Dashboard surfaces even though the product-level physical summary preserves unknown values.
- The machine summary includes both event-linked physical rows and supported legacy unlinked machine-line rows. Their provenance is not exposed as a separate Dashboard quantity contract.
- No code change was made: changing KPI nullability and legacy/event presentation requires a deliberate UI/data-contract decision, not an inferred formula patch.

Decision: Dashboard quantity identity is **not fully SOURCE_CLOSED**. Worker/report and physical event views are separated correctly in the product summary, but machine KPI unknown-value and mixed-source presentation remain open.

### Excel writer/importer — SOURCE_PASS (source contract only)

- `monthlyWorkbookLocal.cjs` defines all ten process codes and file prefixes: CAN, EP, XLBV, GC, MAI, DO, K1, K2, SX3, CVK.
- Both original-template and generated-template writer paths call `addExcelDbSyncMetadata`; metadata carries the shared sync contract version, process code, sheet name, column mapping, report ID, expected updated timestamp, and original/exported-value snapshot.
- Web V6 routes through the same Desktop worker-split renderer and process workbook builder; its input is freshly built actor-scoped approved data and a single validated process.
- `excelDbSync.cjs` reads the same contract, rejects stale versions, duplicate/unknown IDs and missing original snapshots, checks worker identity, compares editable values against the exported baseline, and does not interpret deleted rows as database deletion.
- `main.cjs` verifies workbook stability and preview snapshot identity before posting changes; import intent/outcome and receipt records guard retries and uncertain partial outcomes.
- Source parity is accepted at the shared writer/metadata/importer contract boundary. No rendered workbook byte-for-byte comparison or runtime import was performed.

U08.10 decision: **SOURCE_PARTIAL** overall because the Dashboard blocker remains, despite the Excel source-contract subgate passing.

## U08.11 — Regression and preservation of U01–U07

**SOURCE_CLOSED** at the source-only acceptance boundary.

- U01–U07 remain inherited SOURCE_CLOSED; no historical U01–U07 audit was repeated.
- The two directly reviewed Desktop calculation commits in this work sequence are scoped to `desktop/electron/productionCalculationEngine.cjs`: CVK snapshot projection, explicit process-code precedence, and SX3 legacy process identity.
- Existing source regression coverage is present for Desktop/Backend calculation contracts, GC physical-event identity and invalid/missing event data, Dashboard physical-product source separation, Desktop physical-event metadata, Web V6 source/provenance, and service/export physical projection.
- No test source was executed. Runtime verification = **NOT_EXECUTED**. Authored regression coverage is not represented as runtime PASS.

Boundary: this is source-scope and regression-case acceptance, not a claim that the full test suite or deployed behavior passed.

## U08.12 — Audit and Closure

**OPEN** because U08.10 is not closed. The evidence supports U08.11 closure but does not satisfy the Dashboard quantity identity gate. No release authorization is implied.

## Final progress

- U08.01–U08.09: SOURCE_CLOSED (inherited).
- U08.10: SOURCE_PARTIAL.
- U08.11: SOURCE_CLOSED.
- U08.12: OPEN.

U08 progress: **10/12 (83.3%)**. Do not advance to 12/12 until the Dashboard machine KPI null/zero and event/legacy source presentation contract is resolved and evidenced.

U09: no authoritative U09 scope/acceptance breakdown was identified in the source acceptance register or B04 checkpoint reviewed for this pass. Do not invent U09 work items; begin only from the original U09 plan/acceptance artifact.

`SOURCE_ONLY = TRUE`
`DO_NOT_RELEASE = TRUE`
`Runtime verification = NOT_EXECUTED`
