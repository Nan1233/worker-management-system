# Task 08 — EP final acceptance register

| Criterion | Scope | Status |
|---|---|---|
| 01 | Input | FULL PASS |
| 02 | FE validation | FULL PASS |
| 03 | BE validation | FULL PASS |
| 04 | Standard | FULL PASS |
| 05 | Actual | FULL PASS |
| 06 | OK/NG | FULL PASS |
| 07 | NG detail | FULL PASS |
| 08 | Worker hours | FULL PASS |
| 09 | Machine hours | FULL PASS |
| 10 | Deductions | FULL PASS |
| 11 | Pending | FULL PASS |
| 12 | Approval/rejection | FULL PASS |
| 13 | Approved edit/restore | FULL PASS |
| 14 | Daily/monthly aggregate | FULL PASS |
| 15 | Score H6 | FULL PASS |
| 16 | Dashboard | FULL PASS |
| 17 | Excel/Electron | FULL PASS |


## Task 08 OFFICIAL ACCEPTED — 2026-12-13
Evidence source SHA 0361e337dd6321fe6d8166f0041f7a185e738589. Safe Source PR 49111987866: EP-policy 151073656583 SUCCESS (active HTTP and spreadsheet each 1/1, zero failures), EP legacy 151073656646 SUCCESS, CAN-policy 151073656543 SUCCESS, CAN legacy 151073656419 SUCCESS, aggregate HTTP 151074320038 SUCCESS. Backend 49111987870/151073655838 SUCCESS; FAST 49111983712, frontend 49111987818 and overload 49111987843 SUCCESS. Browser 49109030279/151064261607 27/27 PASS, EP mobile form 1.8s and lifecycle 14.2s; Browser 49110760390 and 49111460060 SUCCESS. Latest browser 49111983732 and P0 49111987936 still running at inspection; previous independent evidence retained because final source change is test-only. Electron earlier run 49111464078/151071980764 SUCCESS; prior H6 actual LibreOffice evidence 49107286180/151058777599 retained. No Office2016 certification.
Stored-line pending/rejected overlap, explicit invalid actual hours, released reservation resubmit, immutable child identity, historical standard and independent hours/deductions PASS. EP_ROLLBACK_AUDIT_DIAGNOSTIC proves prior UPDATE activity row 51 belongs to successful request 9cd0c7f4-3a04-4b34-b678-0e8ea789cf32 (independent executor), not HTTP 500 request 3325ed3d-60ac-4df4-bb80-6af502dbc9cc. All transactional tables/version/action/edit logs unchanged and recovery PASS. Deterministic mechanism demonstrated, historical row identity not claimed. EP canonical 7/60003 and CAN 8/60002 existing activation/validation contracts retained; no production activation. Promote 01 input, 02 FE validation, 16 dashboard seven KPI to FULL PASS; preserve and revalidate affected prior criteria. All 01–17 FULL PASS at task scope. Task 08 OFFICIAL ACCEPTED YES; official accepted 8/20 (40%), tasks 01–08. Task 09 XLBV active; Task 10–20 paused for sequential acceptance. Task16 400 workers/pool20/max<=3000ms/3-of-3 unchanged, latest 49111983693 FAILURE; Tasks18–20 unchanged. Draft PR #396, NOT RELEASE READY, no merge/deploy/live DB/secret change.


## Owner-authorized EP contract reconciliation — 2026-12-17
Owner explicitly confirms EP approved quantity edit is unsupported and authorizes replacing the incompatible success expectation with HTTP 422 MACHINE_LINES_EDIT_NOT_SUPPORTED plus persisted immutability verification. No alternative correction procedure has been specified; do not invent one. Approved note edit/restore and pending quantity edit remain supported within existing permissions. Criterion 13 historical acceptance remains scoped to note edit/restore; the new rejection regression is pending CI, not a new PASS. Regression commit 3f6cee1219c54ce44ab44b828e87274a5d19afae; isolated disposable workflow 73a5b3cde620ca9270fdb164f9956ea47e75a19a. No application source change. Prior contradictory requirement for successful EP approved quantity edit is superseded by this explicit Owner decision, not silently waived. EP contract definition resolved; runtime acceptance remains pending until rejection evidence is verified. FAST_PERFORMANCE_CLOSED unchanged (31s run 50050604419); retain all release gates, CAN/EP OFF, SX3 NULL, 53 columns, PR Draft, SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE.
