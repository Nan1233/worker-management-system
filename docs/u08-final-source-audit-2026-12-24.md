# U08 Final Source Audit — 2026-12-24 (Closure Update)

Repository: `Nan1233/worker-management-system`
Branch: `release/ktc-unified`
Starting HEAD: `f5aa58f9ff1b607051d39583947138a643e05e56`

Safety gate: the supplied starting commit resolves and the requested Unified branch is the only write target. Changes in this closure pass are limited to the Dashboard backend response, its Statistics frontend consumer, and this evidence document. No MAIN/TEST/source branch was written. No tests, builds, SQL, migrations, deployments, merges, or force pushes were run.

## U08.10 — Dashboard and Excel

**SOURCE_CLOSED — source contract.**

### Dashboard machine KPI

Integrated the minimum source and consumer changes:

- `backend/controllers/dashboardController.js` now preserves unknown machine quantity snapshots for `maximum_output`, `counted_output`, `physical_ok_quantity`, and `physical_ng_quantity`. Aggregates return `NULL` when there are no approved physical events or when any event in the aggregate lacks that snapshot; an all-present set of actual zero values remains numeric zero.
- Per-machine event and legacy aggregates apply the same completeness rule. A missing value is no longer coerced to zero through `COALESCE` / `mapNumber`.
- `machine_summary` now carries an explicit `source_type`: `PHYSICAL_EVENT` for approved `machine_production_events`, and `LEGACY_UNLINKED` only for approved report machine lines with `machine_event_id IS NULL`. The outer grouping retains this discriminator, so the two origins are not merged even when they share a machine identity.
- `frontend/src/pages/manager/Statistics.tsx` consumes nullable machine quantity fields and renders the source label separately. The machine rows are keyed by machine identity plus source type.
- The existing `product_summary` worker/report projection and separate event-grain `physical_product_summary` remain unchanged. No worker participation line is promoted into a physical event; no missing snapshot is imputed as zero; no calculation formula or business rule is changed.
- Existing Excel writer/importer parity remains inherited and accepted at the source-contract boundary for all ten process codes. No byte-for-byte workbook comparison or runtime import was performed.

Read-only source comparison was limited to the relevant Dashboard controller sections on MAIN, TEST, and the repository's machine-report / worker-line-event fix candidates. Those alternatives either retain COALESCE-to-zero and/or merge event and legacy rows without a source discriminator, or omit parts of the current Unified approved/scope-aware accounting. Unified was therefore retained as the best base; only the identified quantity-nullability and provenance gaps were patched. No other branch was changed.

The Dashboard blocker recorded in the initial audit is resolved at the source contract boundary. This is not runtime verification.

### U08.11 — Regression and preservation of U01–U07

**SOURCE_CLOSED** (inherited from the preceding audit).

- U01–U07 remain inherited SOURCE_CLOSED; no historical audit was repeated.
- Existing source regression coverage and the two scoped Desktop calculation changes remain as previously recorded.
- No tests were executed. Runtime verification = **NOT_EXECUTED**.

## U08.12 — Audit and Closure

**SOURCE_CLOSED.**

Consolidated evidence:
- U08.01–U08.09: SOURCE_CLOSED (inherited; not reopened).
- U08.10: SOURCE_CLOSED — Dashboard nullable physical machine quantities and event/legacy provenance are now explicit in backend response and frontend consumer; Excel source-contract parity is inherited.
- U08.11: SOURCE_CLOSED (inherited; not reopened).

U08 progress: **12/12 — SOURCE_CLOSED (100%)**.

Closure is source-only. It does not authorize release and does not claim runtime PASS.

## U09

No authoritative U09 scope/acceptance breakdown was identified in the source acceptance register or B04 checkpoint reviewed previously. Do not invent U09 work items; proceed only from the original U09 plan/acceptance artifact.

`SOURCE_ONLY = TRUE`
`DO_NOT_RELEASE = TRUE`
`Runtime verification = NOT_EXECUTED`
