# KTC WMS — Release Candidate 2026-12-09

**Status:** Draft, NOT RELEASE READY. **Source:** `test` at `21b6608f9a1da9ff873c1420388ca7c14b5e7352`. **RC branch:** `fix/release-candidate-2026-12-09`. **Draft PR:** #396. No release, merge, deployment or database modification is authorized by this document.

## What changed

- Worker homepage: distinct loading, API failure and genuine empty-history states, ARIA status/alert indicators. Production quantity formulas and access scopes unchanged.
- Isolated 400-worker write test: synthetic worker identities, verified disposable process catalog, runtime ID lookup for DO, stricter contract tests.
- Disposable synthetic notifications DDL adds `link_url`, `entity_type`, `entity_id` and `idx_notification_entity` in the **extraction only**. The original canonical schema and deployed schemas are untouched.
- Branch-scoped read-only CI verifies synthetic schema contract, backend/auth, worker frontend build and Electron contracts.
- Branch-scoped disposable MySQL CI performs 400 authenticated parallel DO submissions with persistence, duplicate, time and status metrics, using ephemeral JWT keys and a disposable MySQL service. No production/test database access.

## Measured evidence

| Environment / revision | Success | Failures | Error rate | p95 | Max | Status |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Historical baseline reported before RC | 14 / 400 | 386 (294 HTTP 401 + 92 HTTP 500) | 96.5% | not provided | not provided | FAIL |
| RC disposable run 48310759382 (initial queue configuration) | 8 / 400 | 392 (297 HTTP 401, 95 HTTP 500) | 98% | 433 ms | 507 ms | FAIL |
| RC disposable run 48311041292 (queue limit 1000, 20 connections) | 364 / 400 | 36 HTTP 500, logged `Queue limit reached` | 9% | 3625 ms | 3812 ms | FAIL |
| RC disposable run 48311274031 (queue limit 10000, 20 connections) | **400 / 400** | 0 | 0% | **3238 ms** | **3299 ms** | **FAIL**: max > 3000 ms |

- On the latest run all 400 rows were persisted; missing = 0, duplicates = 0, unexpected = 0, mismatches = 0, timeouts = 0.
- **The limit increase applies only to disposable CI, NOT production.** The observed improvement must not be represented as a production performance fix.
- This concurrency scenario is 400 simultaneous writes to isolated MySQL on a GitHub Actions runner, **not a TiDB/Cloudflare production benchmark**. The 3000 ms requirement remains unmet.
- CI source verification passed on head `041d6156ced127cce5a2e165e5991146f2c52e70` and later `4448aa9c31d0f0f63b52420b1a6b652060aefa2c` and `4c84a8ebcb11e27aa2849c8824961c0d060f6c15`; each future head must be reverified independently.

## Release blockers

1. 400-submit max latency > 3 seconds; investigate connection pooling, SQL contention, and realistic throughput, with identical hardware and workload for before/after comparison.
2. Confirm baseline HTTP 401/500 root causes via logs; isolated tests suggest pool pressure but do not establish production root causes.
3. Confirm deployed TEST notifications schema **read-only**; propose migration separately, with backup and approval.
4. Complete browser/mobile/Electron end-to-end acceptance across all nine production stages, roles, approvals, conflicts and rejection flows.
5. Verify Excel in Office 2016, desktop installation, signed/unsigned build artifacts and rollback rehearsal.
6. Review before/after UI screenshots, accessibility, load and security evidence for the current head.

## Safety and rollback

Until reviewed and merged there is no runtime rollback required: close Draft PR #396 and discard the RC branch if necessary. `main`, `test`, real databases and original workbooks remain untouched. For a future authorized release, retain previous Worker revision and Windows installer; back up and test DB restoration **before** any separately approved schema migration. Do not perform automatic schema repair or merge/publish/deploy from this RC.

## Master Task Register

| Task | Scope | Status | Evidence |
| --- | --- | --- | --- |
| 01 | Source verification | DONE | VERIFIED on `daf028e3b18be93d77f73ffea4c68d59f40b13f0`: source runs 48450893305, 48450900780, 48450900705, 48450900711, 48450900737; new approved-concurrency changes require final-head verification. |
| 02 | Gia công (GC) | DONE | Technical Lead accepted `3146c63c274a3e7499df49f4a7b55c3f277c3f11`: disposable GC HTTP 6/6 (job 148885605090), backend 1599 PASS (148885497296), API parity 4/4, Desktop/XLSX and Manager KPI accepted on e01eeb6; focused frontend 442/442 including active Worker history detail. Owner-approved capacity policy does not require a real machine roster for functional acceptance. Release gates remain unchanged. |
| 03 | Mài | DONE | Functional acceptance on `8c9ee81eae3df1b61e3e3f0f9d697f56f0b060dd`: MAI/DO HTTP 8/8 and GC revalidation 6/6 (148894792758, 148894772096); Manager/Worker focused frontend accepted by Technical Lead (443/443); four-run Desktop/XLSX PASS (job 148894687041). Historical formula golden 41/41 (148847491668) and real template round-trip (148847511408) retained. Oracle: 2 machines, 4 runs, gross 7.25h, deductions 1.25h, net 6h, training 50%, plan 330, actual 310, OK 280, NG 30, achievement 93.94%, score 20. Office 2016 and device gates unchanged. |
| 04 | Đo | DONE | Technical Lead accepted e83c1716193b71800bb4aac071b53ec1b244d7bd: frontend 443/443, typecheck/ESLint/build PASS; DO MACHINE HTTP, single-machine validation, historical standard/training, edit/restore, Dashboard/Monthly and XLSX accepted. Owner workbook delta review remains required before release. |
| 05 | Kiểm 1 | DONE | Functional acceptance on `072a3400d3a1c8a546f73fe4dc41337278ebfd88`: HTTP inspection 8/8 (job 148950644008), including historical training, Worker/Manager, dashboard and monthly score 25; Workbook1 18/18 (148950644461), R/S XML unmerged, metadata and historical target PASS. Original Owner K1 workbook formula provenance remains unverified; Office 2016/device/release gates remain open. |
| 06 | Kiểm 2 | DONE | Functional acceptance on `072a3400d3a1c8a546f73fe4dc41337278ebfd88`: HTTP inspection 8/8 (148950644008), explicit manual/machine lifecycle and full NG details; Workbook1 18/18 (148950644461), F absent/0/1, mixed workbook, native cached formulas, CE/CH and sync metadata PASS. Historical training/score regression PASS; explicit machine HTTP aggregate checks cover output and hours, not separate score oracle. Office 2016/device/release gates unchanged. |
| 07 | Cán | IN PROGRESS | Migration 063, decimal HTTP lifecycle and Workbook1 round-trip verified on `703e62d17b598ea57874aa9aa041c9d650ff94ee` (jobs 148972028330, 148971277007). Backend/Desktop/Monthly/Manager/Dashboard consumer changes implemented in subsequent commits; batch parent and machine defect precision now implemented. Owner Q6 aggregate dependency now verified in formula supplement; monthly source calculates Q6 using exact centi-kg totals and known tiers; zero target remains unavailable. Final-head runtime parity and zero-target UI representation review remain open. |
| 08 | Ép | OFFICIAL ACCEPTED | 17/17 FULL PASS; source 0361e337; EP-policy 151073656583, legacy 151073656646, aggregate HTTP 151074320038; see final acceptance checkpoint below. |
| 09 | XLBV | IN PROGRESS | Manual entry, retry, persistence and approval disposable HTTP lifecycle pass.  Review lifecycle and concurrent pending edit VERIFIED on `7b77b20f9a9bf5e2ae801bb25795e923da39378d` (HTTP job 148819421307); full aggregate/export/approved concurrency remain open. |
| 10 | SX3 | IN PROGRESS | Manual entry, retry, persistence and approval disposable HTTP lifecycle pass; workbook mapping needs confirmation.  Review lifecycle and concurrent pending edit VERIFIED on `7b77b20f9a9bf5e2ae801bb25795e923da39378d` (HTTP job 148819421307); full aggregate/export/approved concurrency remain open. |
| 11 | Tổng hợp và điểm công nhân | IN PROGRESS | Monthly grouping and approved-only filtering implemented across nine processes; GC and common report-ID deduplication covered by regression. Existing accepted GC/MAI/DO/K1/K2 scoring retained. CAN/EP score implemented from verified Owner SUMIF ranges and tiers; XLBV/SX3 score remains null pending field/scope mapping. Final-head parity pending. |
| 12 | Báo cáo và Dashboard | IN PROGRESS | Approved-only Dashboard filtering and split-parent exclusion aligned with Manager Approved API; CAN/EP historical hourly plans implemented. Cross-consumer runtime parity pending. |
| 13 | Xuất sáu workbook Excel | IN PROGRESS | SQL export filters approved and split parents; common export deduplicates parent identities before GC machine expansion, restarts daily STT and freezes worker identity columns. Regression added; final workbook runtime, original XLBV/SX3 formula evidence and Office 2016 remain open. |
| 14 | UI/UX | IN PROGRESS | Editor synchronous duplicate-save guard, CAN display totals and accessible status/error notifications implemented; monthly process breakdown existing. Final browser/device verification pending. |
| 15 | Bảo mật | IN PROGRESS | Role ceiling and role-aware permission cache retained; legacy auth identifiers bypass canonical user cache to avoid identity namespace collisions. Regression added; final runtime and repository-wide security acceptance pending. |
| 16 | SQL và hiệu năng | IN PROGRESS | Run 48501225204 failed all three repetitions; 400 persisted and zero timeouts each. Audit parent and version high-water mark now share one SELECT, preserving the separate audit transaction and all three audit writes. Focused regression added; 400/pool20/max3000ms/3-of-3 gate unchanged and pending. |
| 17 | E2E | IN PROGRESS | Reconstructed corrupted lifecycle tail from verified boundaries, preserving original XLBV and nine form tests. Added DO single-machine fixture and lifecycle; K1/K2/SX3/CAN/EP retained. Browser runtime pending; GC/MAI and full aggregate/export parity remain open. |
| 18 | Desktop và Office 2016 | IN PROGRESS | Misplaced workbook inspection is non-destructive even for identical copies, preventing NAS check/delete races. Synthetic filesystem regression includes concurrent target replacement. Final Setup/Portable runtime, NAS/WPS/Office 2016 and signing remain open. |
| 19 | Cách ly database test/main | IN PROGRESS | Repository test config declares `worker_management_test`; deployed DB identity, JWT/session separation, and grants remain unverified. Disposable CI DB is separate evidence only. |
| 20 | Chốt RC | IN PROGRESS | Safe Source Verification passes 6/6 on `2ab3c7461a05e6ebefbda61a89ea4e44ea54fe52` (run 48393858193). Browser rerun after the stale-input fix and final acceptance gates remain pending. PR #396 remains Draft. |

### Task 02 checkpoint

Baseline verified against the RC ref and PR #396. Workbook evidence is from `A+B Gia công Tháng 12-2026.xlsx` only. In `Cắt lồng`, H327 = G327 − K327, J327 sums K327:Z327, AB327 uses H327 × F327 × the plan-sheet rate, AD327 = AC327/AB327, AF327 = AC327/H327, and AG327 = AC327 − AH327 with AH327 summing AJ327:AV327 (including KQD). `TỔNG ĐIỂM` G5 and H5 define achievement and score tiers. `Chuyển mã` contains an alias/rate lookup for Cắt and Lồng. It provides no event identity or handoff rule. The original `Đánh giá chuyển giờ máy.txt` was unavailable by title. The prior Phase 1D record identifies it as a 401 TOKEN_MISSING export log without production data.

| Path | Source |
| --- | --- |
| Worker entry, validation, grouping and submit | `frontend/src/pages/worker/{ProcessPage.tsx,processPageValidation.ts,processMachineLines.ts,processMachineReportQueue.ts,processSubmitWorkflow.ts,cutExecutionMode.js}` |
| Machine limits, master data and effective rate | `backend/domain/{processMachinePolicy.js,factoryMachineRuleService.js,standardResolutionPolicy.js}`, `backend/services/{standardResolutionService.js,productStandardLookupService.js}` |
| Output, rates, training and deductions | `backend/domain/{productionCalculationEngine.cjs,productionRates.cjs}`, `shared/{productionOutput.cjs,productionMetricPrimitives.cjs}`, `backend/services/{machinePerformanceService.js,giaCongMachineAccounting.js,giaCongPhysicalMachineHours.js}` |
| API, retries, persistence, approval and edits | `backend/routes/{productionRoutes.js,machineProductionEventRoutes.js}`, `backend/services/{productionTempSubmissionService.js,productionSubmissionLockService.js,machineProductionEventService.js,productionApprovalService.js,approvedReportEditService.js,productionTempReviewScopeService.js}`, `backend/models/{productionTempCreateModel.js,productionTempApprovalModel.js,productionTempReviewModel.js}` |
| Approved data supplied to Excel | `backend/services/{bulkCompanyExcelDataService.js,processExcelExportService.js,gcCommonProcessExcelRows.js,gcWorkerReportRows.js,monthlyExcelService.js}` |

- Same linked event yields 8 physical hours and 600 physical units, with independent participation (5h, 4h) and credit (600, 600). Per-report summaries each expose their own event snapshot. A cross-report consumer must count from the physical event set or deduplicate by ID; summing report-level physical hours can yield 16h. Worker export rows preserve their own net times (4h, 3.5h).
- Capacity regression confirms four machines accepted and the fifth rejected within one submission. The formal requirement lock specifies one worker per machine/date/shift and the save/link paths enforce it. The shared-machine design describes multiple credited participants. Synthetic shared snapshots render correctly at the tested boundary, but a same-shift handoff or second worker is blocked on the write path.
- Distinct product event IDs preserve 5h + 3h for one machine. A second event with the same machine/product/date/shift yields 409. The shared-machine design describes separate runs for a return to the same code, so X → Y → X needs a decision on whether runs remain separate or share one shift snapshot.
- PRODUCT golden case (explicit formula settings) produces 4 net hours, plan 200 at 50% training, actual 200, OK 185, NG 15 including KQD 5, and 50 units/hour. The workbook yields achievement 200/200 = 100% and score 25; the engine's per-hour-over-standard setting yields 50%. Confirm authoritative achievement and point rules and when deductions affect net machine time versus worker hours. No production calculation was changed on this basis.
- Existing mock transactions cover duplicate event identity, a single concurrent approval, balanced scope checks, preservation during note edits, and stale edits without writes. Generic client retry passes on a synthetic Ép fixture, so GC retry through HTTP, database approval/edit/recalculation and API-to-Excel parity remain unverified.

Handoff to Technical Lead and process owner: confirm the same-shift worker limit and how handoff is represented, return-to-product identity, and rules for distinct physical/worker deductions and training-based achievement and score. Keep Task 02 blocked pending these decisions and isolated end-to-end GC evidence.

#### Task 02 continuation

Baseline `65399f4bb0b986443a861b88ebcce021988cadaf`. The X → Y → X rejection came from the event service's application-level tuple guard. Canonical event DDL declares a surrogate primary key and ordinary machine/shift and product/date indexes. No event identity migration is required. Create with `temp_machine_line_ids` locks and uses the pending split line as the request identity. A retry of that linked line returns the same event. Distinct lines can create separate IDs for the same product. Legacy create without a line retains its tuple guard. Report approval resolves event identity inside its transaction, including the legacy fallback for a unique unclaimed event, and rejects implicit reuse of a claimed event.

The HTTP regression exposed a GC capacity rejection leaving a transaction open. A second MySQL session hit ER_LOCK_NOWAIT on the existing machine capacity row. Submission now rolls back before returning the connection to the pool. The HTTP regression also reproduced two approved-edit defects, namely rejecting note edits for split GC machine reports with zero parent actual hours and accepting two same-second edits with the same timestamp token. GC machine edits now validate the persisted parent-time convention and advance the version at second precision. The physical-event route parses ISO version timestamps correctly, advances its version on writes, and the frontend submits the displayed version.

Reviewed GC physical-event consumers in the dashboard, report detail and same-worker shift comparison, bulk/company/process/monthly Excel services, server worker-line exports and Desktop metadata. The physical dashboard and Excel event payload already read one record per event ID. GC worker rows explicitly use participation and credit. The 8h/600 SP historical fixture proves both snapshots may each expose 8h, while the dashboard and Excel physical dataset report 8h/600 once and preserve separate worker entries (5h/600 and 4h/600). No physical aggregation code change was indicated.

Re-read the exact December workbook cells. Its PRODUCT oracle at 5h gross, 1h deduction, 100 SP/h and 50% training gives 4h net, KH 200, TT 200, achievement 100%, and 25 points. Its full point thresholds are ≥101% → 30, >95% → 25, >90% → 20, >85% → 15, ≥80% → 10, otherwise 0. The running engine comparison explicitly selects actual output/net time for SP/h, then `productionRates.calculateProductionRates` follows the configured `OUTPUT_PER_HOUR_DIV_STANDARD` policy, yielding 50 SP/h ÷ 100 = 50%. The difference is the achievement denominator in the policy, not a rounding or KQD issue. The legacy workbook writer's `getReportMetrics` already uses TT/KH. No production training, achievement or point logic changed.

Disposable MySQL integration runs real HTTP routes and uses schema-only extraction, synthetic master data/accounts and two historical-shaped synthetic snapshots. The test fixture adds machine work type and a default for the obsolete event flag omitted by the current writer. Real data, release schema and migration files are outside this integration. Tests cover concurrent create/retry, GC capacity and process scope, three event IDs, refusal to inherit a linked event, concurrent event and report approvals, stale and concurrent edits, recalculated event totals and the Excel payload. Reproduction command with an empty local `ktc_it_gc02` DB is `node --test tests/integration/gc-task02.http.test.js` from `backend` with the harness `KTC_IT_DB_*` settings. The RC source workflow runs this against its own disposable MySQL service. The legacy-link subrequest regression verifies that candidate discovery, current claim checks, and link writes run in the approval transaction within the existing Free-plan cap.

Business acceptance remains blocked on authorized same-shift handoff and worker capacity, and on the treatment of machine versus worker deductions, training-based achievement and scoring. The performance gate remains in force. Task 03 stays pending.

#### Task 02 continuation — policy, race and accounting review

Prior checkpoint HEAD was `63dbd7cb51439a43de3c1021603c8c97bd5e387a`; this continuation is at `5ea30e8c03492bd18e5e6ecfa54f97f92d6a7b47`. PR #396 remains Draft. Source safe verification on the continuation is PASS (run 48336126712, 6/6 jobs). The disposable 400-write benchmark remains FAIL at run 48333676150; this continuation changes only regression/documentation, and no performance threshold was changed. No new production calculation or machine-sharing policy was activated.

**Current machine classification and limits.** `machines.is_automatic` controls the automatic flag; `max_workers_per_machine` is legacy metadata that GC policy overrides to one worker per machine/date/shift. `machines.output_basis` selects MACHINE or PRODUCT when populated; it is not a shared-worker flag. `machines.gc_work_type` separates Cắt/Lồng. GC physical-event-managed machine numbers are exactly 5, 6, 7, 11. The automatic-number fallback is 1, 2, 10, 11, 4, 3, 9, 8, 25, 26, 14, 17, 23, 24, 16; this classification is independent of event-managed status (11 is in both lists, 5/6/7 are event-managed but absent from the automatic fallback). The current `maxWorkers` result for GC remains 1, even when DB says 2 or 4. The proposed one-vs-two-worker and same-shift handoff rules remain unapproved and unchanged.

**GC time and calculation fields.** Worker form `total_time`/`deduction_time` persist to `production_reports_temp`, then `production_reports`; machine line inputs persist in `production_temp_machine_lines` and are copied to `production_report_machine_lines` (`machine_time_hours`, `deductions_json`, `maximum_output`, `counted_output`, `earned_standard_hours`, `machine_event_id`). Physical time and quantities live on `machine_production_events.machine_time_hours`, `physical_counted_output`/`physical_total_output`, and `maximum_output`. For machine snapshots the engine uses physical event totals and maximum output. For ordinary worker calculations, `actual_time` follows the stored snapshot unless a policy explicitly requests `WORKING_MINUS_DEDUCTION`; the global default is `DATABASE_SNAPSHOT`. `output_per_hour` uses adjusted output divided by actual time; current `achievement_formula=OUTPUT_PER_HOUR_DIV_STANDARD` divides that rate by `standard_output`. The worker Excel report payload preserves worker line time/credit and the physical event separately; the company Excel physical-event dataset counts an event once by event ID. Deduction field ownership and whether it changes physical capacity or worker hours remain unresolved business questions.

**Policy change preparation only.** For GC PRODUCT, replacing current achievement with TT/KH changes the denominator from standard output per hour (after the engine forms adjusted-output/net-hours) to the worker plan after training and relevant deduction treatment. In the workbook oracle (gross time 5, deduction 1, standard 100, training 50%, actual 200, OK 185, NG 15 including KQD 5), net time is 4, KH is 200, TT/KH is 100%, and score is 25; current selected engine policy yields 50% because 50 units/hour ÷ 100. The defect is the selected achievement policy for that workbook calculation, not the shared calculation engine or output counting. Before changing policy, add table-driven GC-only expectations for training 50/80/100%, deduction 0/>0, zero plan, missing standard, KQD, and every workbook score boundary, and confirm whether the workbook's KH includes net or gross time. Keep `OUTPUT_PER_HOUR_DIV_STANDARD` for other processes and do not change runtime policy until the process owner approves.

**Race, permissions, rollback and audit.** `createEvent` starts a DB transaction and locks the machine row in `assertUniquePhysicalEvent` before the legacy tuple check/insert. For split-line creation, `lockTempLines` serializes by line row; a second request returns the event ID already written to that line. The disposable HTTP regression exercises simultaneous requests for one line and verifies a stable event ID, while three distinct split lines produce three IDs. Managers are restricted by `manager_processes` through `assertActorProcessScope`; the added integration check rejects an out-of-process event link with 403. Event approval locks the event, validates participants/defects, transitions status and writes its audit in one transaction. New disposable regression temporarily removes only the synthetic DB's audit table, forcing audit insertion to fail after the status transition; the transaction restores `pending`, and the table restoration verifies zero approval audit rows. Approved report edit uses `withApprovedReportTransaction`, writes a version and audit in that same transaction; disposable integration verifies one audit for the successful edit while a stale/concurrent edit produces 409. These tests found no new technical defect.

**Verification this continuation.** Disposable synthetic MySQL 8.4 HTTP integration against this RC checkout — 4/4 PASS after adding assertions for event-link scope, exactly-one event approval audit, approved-edit audit and failed-approval rollback. Existing simultaneous event retry and historical duplicate-snapshot assertions also passed. The local harness and DB were outside the repository; no DB dump or employee data was committed. GitHub safe source CI on the follow-up HEAD completed PASS 6/6.

**Acceptance remains blocked.** The owner must decide (1) whether ordinary GC machines can have a second worker and what the configured “shared” classification is; (2) whether handoff in the same shift is allowed and how runs are identified; (3) independent machine vs worker deduction rules and productivity hours; (4) training's effect on physical capacity and worker plan; (5) PRODUCT achievement denominator and official point boundaries. Implementation plan after approval: add explicit machine capability metadata only if the existing fields do not represent the approved distinction; scope GC-only validation/transaction guards and worker UI to that metadata; preserve a surrogate physical event per run; keep physical totals deduplicated by event ID and worker credit per participant; then run isolated handoff/second-worker/third-worker/fifth-machine/concurrent-claim/approved-edit cases and GC-only golden calculation tests before enabling. Task 03 stays pending.


#### Task 02 approved-policy execution checkpoint — 2026-12-09

This section supersedes earlier Task 02 statements in this document that marked same-shift handoff, shared capacity, X→Y→X identity, training achievement and point formula as awaiting approval. The owner approved those rules. Local implementation checkpoint is based on verified pre-change HEAD `2bffedc46e9c21a22e9a022c019ac6314cb68a9a`; implementation commit `f04892a8f067e5191be0497d02ec38eef3ee3cff` is pushed to the RC branch; final CI is pending. PR #396 remains Draft; no branch protection, merge, deployment or database changes performed.

- Requirement lock updated: `machines.max_workers_per_machine` explicitly controls GC capacity 1 or 2; `is_automatic` remains a separate automation flag. No shared machine list is assigned by code or baseline. Same-shift assignment checks actual participation interval overlap; worker capacity remains four machines. Migration 062 adds nullable intervals to temp/approved machine lines and normalizes only existing GC rows already configured above one down to two. Migration is exercised only on disposable MySQL.
- GC PRODUCT calculation policy migration 061 selects `OUTPUT_DIV_PLANNED_OUTPUT`, with training applied to worker plan only. Expected golden arithmetic: gross 5h, deduction 1h, net 4h, standard 100, training 50%, physical capacity 400, worker plan 200, output 200, OK 185, NG 15 including KQD 5, 50 SP/h, achievement 100%. The same shared engine retains existing policy for other processes. Score threshold integration remains incomplete; the workbook’s golden score of 25 is not yet asserted through the final score-output path.
- A new HTTP regression caught an offset bug comparing MySQL DATETIME objects to submitted intervals: worker three was accepted on a two-person configured machine. The capacity query now casts stored DATETIME values to text and compares the stored wall-clock values consistently. After the correction, disposable MySQL HTTP integration passed 4/4 tests, including retry/concurrent submit, third worker rejection, X→Y→X distinct event creation, event retry identity, approval, cross-process access denial, failed-approval rollback, approved edit/audit and historical duplicate snapshot accounting.
- Focused GC/calc/accounting tests: 57/57 PASS. Includes existing physical-event de-duplication and worker credit separation, training plan rates, zero plan, missing standard, event identity, capacity, and approval boundary tests. A full frontend build and final source CI still need to run on the final pushed HEAD.
- Known blockers: score thresholds through monthly summary/Excel output are not fully wired/asserted; configuration must be explicitly populated for any machine authorized to be shared, and no evidenced machine roster is supplied here; full edit-after-approval interval validation and manager authorization audit breadth require final review; full 20-task suite is incomplete. Task 02 remains IN PROGRESS, not DONE. Task 16 performance benchmark remains FAIL at 4159 ms versus the unchanged 3000 ms gate.

Checkpoint is not release-ready. `BLOCK_TEST`: full task suites, final CI and remaining Task 02 score/output acceptance. `BLOCK_RELEASE`: Task 16 performance gate, all remaining task acceptance and final Technical Lead review. `NON_BLOCKING`: user interface explanatory copy and task register completeness. Merge checklist: verify final branch head and CI; review all migration/schema changes and populated machine capacity data; confirm no cross-process calculation changes; resolve all blockers; only then request merge review. Rollback: revert the RC commit and discard migration artifacts before any separately authorized rollout; no live migration was run.

#### Maximum-execution checkpoint — 2026-12-09

This later checkpoint supersedes earlier completion claims and test counts above where they conflict. Source baseline verified before this batch was `7eb03e0d622683fd7bf09a0795013bd41a48fbce`. Final commit/CI are pending publication. Changes in this batch update stale backend SQL/mock/GC-contract expectations to the approved interval/capacity model without deleting or weakening assertions; optimize approval's machine-line read by fetching configured capacity in the same query; add ordinary-machine non-overlap handoff coverage; and expose a GC monthly score summary through the approved-report manager API.

- Backend full suite on the candidate tree: **1,635 pass, 0 fail, 2 skipped** (1,637 total), including the previously failing interval insert contracts, mocks, and GC machine policy tests.
- Disposable MySQL GC HTTP lifecycle integration: **4/4 pass**, including ordinary-machine A→B handoff with non-overlapping intervals and rejection of overlapping third participation. Existing retry, concurrency, X→Y→X, approval/edit/audit, RBAC, and physical-event dedup coverage remains enabled.
- GC monthly score summary focused tests: **7/7 pass**, including KH 200, TT 200, achievement 100%, score 25; KQD remains in NG and does not reduce TT. Training plan snapshots and workbook point boundaries are table-tested. Productive calculation policy remains GC-scoped.
- Approval subrequest budget and GC score batch: **53/53 pass**; approval line-read contract: **3/3 pass**. Original query gate was retained.
- No new machine roster is guessed. `max_workers_per_machine` remains the explicit shared-capacity configuration; `is_automatic` is separate. Missing per-machine configuration is a data-configuration blocker for enabling two-person participation on named equipment.
- Task 02 remains **IN PROGRESS** pending final CI, full UI/API/approval/edit interval acceptance, payload parity, and owner-populated capacity data. Tasks 03–10 and 13–14, 17–18 are not completed by this checkpoint. Task 16 remains **FAIL** against the unchanged 3000 ms gate; the last recorded 400-worker disposable run had p95 3986 ms/max 4081 ms, and must not be represented as TiDB production performance.
- The first backend CI pass had 0 assertion failures but hit the 60-second test-worker timeout in two Excel tests because an idle mysql2 pool kept their worker alive. Both tests now close their unused pool in teardown; matching focused CI-timeout/concurrency execution passes 13/13. Full CI-equivalent backend verification now passes: **1,581 pass, 0 fail, 2 skipped, 0 cancelled**.

Checkpoint: `BLOCK_TEST` = final source CI and remaining task-specific integration/Office 2016 evidence. `BLOCK_RELEASE` = Task 16 performance gate and incomplete tasks/Technical Lead acceptance. No live DB, migration, merge, deployment, or publishing action was performed.

#### Tasks 03–20 execution checkpoint — 2026-12-09

This checkpoint supersedes the “no Task 03 work authorized” and “Task 03 stays pending” statements above. Verified starting RC HEAD was `a5adb4deb7a04b7deaec8007f474440ae3962c29`. Task 02 remains **IN PROGRESS**; no merge, deployment, real-database write, or workbook-source commit was performed.

- **Tasks 03–04 (Mài/Đo):** focused calculation/policy/monthly grouping/extra-data/backend-budget tests pass 57/57; frontend suite passes 438/438, typecheck and production build pass. Disposable MySQL HTTP lifecycle passes 3/3, including submission, approval and ratio-of-totals monthly output. Fixed the DO one-machine policy mismatch in backend and frontend, and removed an approved-monthly SQL reference to nonexistent `tt_dinh_muc`; plan now uses approved standard, worker net hours and saved training snapshot. No independent workbook score oracle was found for these process templates.
- **Tasks 05–06 (K1/K2):** validation, authorization, calculation, edit and template-focused regressions pass 60/60 across backend/frontend; disposable HTTP submit→persist→approve passes 2/2. No reproduced production defect; score thresholds still need an authoritative row-level oracle.
- **Tasks 07–08 (Cán/Ép):** fixed CAN/EP policy from ten machine lines to one, matching the approved one-machine rule; backend/frontend limits agree. Disposable HTTP lifecycle passes 4/4. Blocker: Cán workbook uses fractional kg TT but current form/API contract exposes integer OK/NG and DB BIGINT fields; the fractional TT versus quality-count rule needs owner confirmation before changing the contract.
- **Tasks 09–10 (XLBV/SX3):** focused lifecycle/validation tests pass 51/51; disposable HTTP submission, retry, persistence and approval passes 2/2. `Workbook1.xlsx` has no SX3 sheet; SX3 workbook mapping remains unverified, so no mapping was changed.
- **Tasks 11–14:** monthly achievement aggregation uses sum(TT)/sum(KH); manager monthly API and worker performance view consume process-specific summaries. Formula sanitizer now preserves supported internal VLOOKUP/structured-reference formulas and removes external, `#REF!` or `#NAME?` formulas; focused Excel tests pass 7/7. Office 2016 runtime validation remains outstanding.
- **Task 15:** focused RBAC/IDOR/scope/read-only suite passes 111/111; full security acceptance remains open.
- **Task 16:** comparable disposable 400-worker run 48355119840 remains **FAIL** at P95 4032 ms / max 4185 ms against the unchanged 3000 ms gate. All 400 writes persisted, with 0 failures, timeouts, missing rows, duplicates or mismatches. This is local MySQL evidence, not TiDB production performance.
- **Tasks 17–19:** disposable HTTP lifecycles cover GC, MAI/ĐO, K1/K2, Cán/Ép and XLBV/SX3. They do not equal full role/device E2E or a complete test/main isolation audit. Fixtures log missing optional schema elements in readiness/notification checks; request and approval assertions pass, but fixture parity needs cleanup.
- **Task 20:** IN PROGRESS, not release-ready. PR #396 remains Draft. Implementation commit `dccacc54bb13990cb39119f3118afa29823bc3cc` source verification PASS 6/6 in run [48355119791](https://github.com/Nan1233/worker-management-system/actions/runs/48355119791). Checkpoint HEAD `8be87d95a03b01075bbdeb5b78791543500e0759` source verification PASS 6/6 in run [48355553403](https://github.com/Nan1233/worker-management-system/actions/runs/48355553403); its disposable write benchmark is run [48355119840](https://github.com/Nan1233/worker-management-system/actions/runs/48355119840) and fails only the latency gate.

`BLOCK_TEST`: current final-head CI, Office 2016 and final Excel payload parity; K1/K2 workbook score oracle; disposable fixture schema warnings. `BLOCK_RELEASE`: Task 16 max-latency gate, unresolved Cán fractional-output contract, SX3 workbook mapping, remaining acceptance across all 20 tasks and Technical Lead review. No shared-machine roster was hardcoded; `max_workers_per_machine` remains the configuration source.

#### Final acceptance execution checkpoint — 2026-12-10

This checkpoint begins from Technical Lead verified HEAD `65067e0cd1b00fa7713da776b4b1ce8d2ea74095`, PR #396 remains Draft. Task 16 is accepted only within the disposable 400-worker benchmark scope: run `48358921104` reports P95 2504 ms, P99 2547 ms, max 2557 ms against the unchanged 3000 ms gate; 400/400 succeeded and missing/duplicate/unexpected/mismatch/timeout are 0. This does not assert TiDB production latency.

- **Task 13 source fix:** reproduced that `backend/templates/Workbook1.xlsx` has `#REF!` at Đo `Z1`, while both the December `TT Đo` workbook header at `Z2` and the verified template-header contract identify this deduction as `kiểm kho`. The sanitizer had blanked the header, so matching worker deduction data could be lost. The export now restores the verified label before mapping detail rows. Regression builds a synthetic Đo export and asserts `Z1 = kiểm kho`, `Z3 = 1`, and `removedBrokenFormulas = 0`; original workbook remains untouched.
- **Regression evidence:** focused Excel mapping/round-trip/machine-row, formula sanitizer/export, and permission matrix/override tests pass **37/37**. The local invocation of `backend/tests/integration/gc-task02.http.test.js` skipped all 4 cases because this execution has no `KTC_IT_DB_*` isolated MySQL credentials; separately, the disposable MySQL lifecycle CI job passes all its configured process integration files on HEAD 83543af. No real database was accessed.
- **Browser E2E:** attempted existing desktop/mobile Playwright visual/protected-route suite against the local Vite frontend. All 8 cases failed before navigation because `/usr/bin/chromium` is a wrapper whose target `/usr/lib/chromium/chromium` is absent. This is an environment failure, not a product assertion result; no role-based E2E is claimed.
- **CI on HEAD 83543af:** source verification run [48363696438](https://github.com/Nan1233/worker-management-system/actions/runs/48363696438) passes 6/6, including the disposable MySQL HTTP lifecycle. Disposable 400-write run [48363696512](https://github.com/Nan1233/worker-management-system/actions/runs/48363696512) fails the unchanged latency gate: 400/400 succeeded, P95 3789 ms, P99 3878 ms, max 3902 ms, 0 missing/duplicate/unexpected/mismatch/timeout. This follow-up run uses the same workload but runs on a different CI execution; the export fix does not touch the submission path and causation is unproven. Previous 48358921104 PASS remains evidence for its earlier HEAD only.
- **Task 18:** inspected Windows workflows. The RC safe-source job checks Electron statically on Linux. `desktop-regression` can build an unsigned portable executable on Windows but was not triggered here; the installer workflow is gated to `refs/heads/test`, so it cannot build from RC. Microsoft Office 2016 runtime is unavailable. No desktop artifact was published.
- **Task 19:** checked repository configuration without reading credentials: `backend/wrangler.jsonc` declares the test database name `worker_management_test`; this does not establish the deployed backend's actual DB identity or prove main/test separation. Cloudflare runtime binding/JWT identity and DB grants remain unverified without authorized read-only environment metadata. No deployed database was queried.
- **Status:** Tasks 02–15 and 17–20 remain IN PROGRESS; this checkpoint closes no full task besides the previously accepted Task 16 benchmark snapshot. Task 13 has a verified defect fix but complete six-workbook API→DB→summary→dashboard→export parity remains open. `T12-2026.xlsx` identifies “Kiểm-SX1” in its source sheet and is not evidence for SX3; do not infer an SX3 mapping. No authorized shared-machine roster was found; no machine was assigned shared status.
- **BLOCK_TEST:** role-based browser E2E unavailable pending a working browser binary; local disposable DB credentials are unavailable though the GitHub disposable MySQL integration job passes; full export parity and Office 2016 runtime remain open. Latest 400-worker benchmark gate is red at the current candidate checkpoint pending controlled repeat/root-cause review.
- **BLOCK_RELEASE:** above test gates plus verified SX3 source mapping, authoritative shared-machine roster, owner-confirmed Cán decimal quality-unit contract, complete acceptance and Technical Lead review. `READY_FOR_TEST` is not claimed. PR remains Draft; no merge/deploy, live write, migration or workbook-source edit occurred.

#### GitHub connector continuation checkpoint

- Baseline `8479e424ae64e9caf072a2eed1cf6dccb65255c0`: source run 48366043734, backend 48366056783, frontend 48366056761, P0 48366057330, overload 48366057011 and PR safe verification 48366056730 all successful. These are not final-head results.
- Task 17: browser run 48366043962 installed managed Chromium successfully but executed zero tests because migration 062 attempted duplicate participation columns during disposable schema setup. Commit `ca2dd3115e64037b2e82251922569adc5ed28e16` reconstructs pre-062 columns in the integration harness and replays the actual migration; no deployed schema or production migration changed. Rerun 48366538583 pending evidence. Trace remains off; synthetic screenshot only. Phone contexts not yet verified at runtime.
- Task 18: commit `ec00c868a1ac026e066ca6b3f951e4feb1c2b0fe` adds RC-only Windows installer verification, read-only token, lockfile installs, Excel and profile tests, unsigned NSIS artifact with publish never and three-day retention. Run 48366433367 pending. Electron --version is runtime-only; packaged app smoke and Office 2016 remain blocked (remote TEST profile, no verified Office installation).
- Task 16: run 48363696512 attempt 2 cancelled; job 148524817193 log unavailable (404). No latency result claimed. Attempt 1 versus 48358921104: SQL count P95 33 each, acquisition count 14 each, connection wait P95 3417.98 vs 2444.70 ms, standard resolution 1265.99 vs 323.27 ms, hold 55.36 vs 38.39 ms; same pool 20, queue 10000 and runner image, different regions. Source comparison only export service/test and notes; no causal inference. New benchmark 48366538613 started by harness commit; subsequent backend test commit may supersede it under existing cancellation policy. Three consecutive passing runs still required.
- Task 15: commit `3bab5b8b52aaf758d1c7fba5fe53e88c6b0fc1ee` adds conflicting role/user override, cache invalidation, peer isolation and legacy mandatory-deny regression tests. Existing precedence contract unchanged; runtime results pending. GC interval edit/reject/resubmit and remaining workbook acceptance still open.
- No new full task accepted. Master Task Register retains twenty entries. No merge, deployment, publish, live DB write or gate relaxation.


#### GC interval and final acceptance continuation — 2026-12-10

- **Verified remote HEAD:** `2b37f9e778f7f7068c05470549e78ca0376f608b`; branch `fix/release-candidate-2026-12-09`; PR #396 open and Draft. This checkpoint adds evidence only; no new source commit is asserted here.
- **Task 02 regression/source:** disposable MySQL GC HTTP suite is green on this HEAD (5/5 test groups, no skips). Regressions cover interval-only overlap rejection with no persisted mutation, exact handoff boundary, concurrent interval claims (one accepted / one rejected), approved interval preservation and explicit rejection of unsupported approved machine-line interval edits, free-capacity reject/resubmit, and capacity-blocked resubmit retaining rejected state/audit. Production fixes on this HEAD compare normalized interval signatures, revalidate changed intervals and rejected resubmissions under capacity lock, allow worker resubmission from rejected status, and reject unsupported approved interval-line patches instead of silently returning success. Focused local policy/edit/accounting suites pass; local GC DB integration cannot run without disposable DB credentials, while GitHub disposable MySQL job provides the integration evidence.
- **Task 02 remaining:** authorized shared-machine roster/configuration source, end-to-end interval editing through every supported UI/API approval route, and physical/worker/export payload parity across the complete lifecycle remain open. Task 02 is not DONE.
- **Task 16 current benchmark:** run [48383376036](https://github.com/Nan1233/worker-management-system/actions/runs/48383376036), 400 synthetic submissions per repetition: (1) P95 4222 / P99 4299 / max 4302 ms, FAIL; (2) P95 2877 / P99 2901 / max 2913 ms, PASS; (3) P95 3293 / P99 3390 / max 3414 ms, FAIL. All three repetitions report 400/400 persisted and failures, timeouts, missing, duplicates, unexpected, and mismatches = 0. Overall benchmark FAIL; gate remains max <=3000 ms, no pool-size or workload reduction used. This is disposable MySQL only, not TiDB production evidence.
- **Task 17:** browser workflow [48383376072](https://github.com/Nan1233/worker-management-system/actions/runs/48383376072) had not passed managed Chromium installation at checkpoint; Playwright role flows had not started. No browser or mobile E2E PASS claimed.
- **Task 20 / blockers:** source CI [48383376037](https://github.com/Nan1233/worker-management-system/actions/runs/48383376037) passes 6/6 on code HEAD above. No new full task becomes DONE from this checkpoint. `BLOCK_TEST`: browser role/device E2E and full Excel payload parity remain unverified. `BLOCK_RELEASE`: Task 16 repeatable latency gate, Office 2016 runtime, verified shared-machine roster and remaining task acceptance. `NON_BLOCKING`: none reclassified. PR remains Draft; no merge, deployment, publish or real DB action.

#### Worker resubmission and approved GC interval checkpoint — 2026-12-10

- Reproduced P0 contract mismatch at `worker-report-edit-flow.test.js:147`: source policy and canonical requirement lock permit a worker to edit a report in `rejected` state and resubmit it; legacy `need_fix` remains read-only. The regression now asserts allowed resubmission (rejection metadata cleared, state returns to pending) and forbidden legacy edit with no write. Ownership, permission, version and edit-window checks remain active.
- Approved GC MACHINE interval edits accept only a complete set of existing line IDs and start/end timestamps. The service locks report and machine lines, serializes machine-capacity checks, excludes the edited report from occupancy, rejects overlap, updates only participation intervals, advances version/audit, and leaves physical event IDs, machine time and worker credits unchanged. A disposable HTTP regression covers valid edit, overlap rejection, preservation of event/output/OK/NG/time, and one-winner optimistic concurrency. Local DB integration is unavailable because this session has no disposable MySQL service/credentials; GitHub CI must execute this regression.
- Manager/Lead approved-report detail now renders datetime-local controls from API interval fields and submits interval-only line patches with the required reason. Worker report detail/edit links now follow the same edit-window policy; rejected reports expose edit/resubmit, while `need_fix` and approved records remain non-editable by workers. Browser test now supplies the required approved-edit reason instead of bypassing validation.
- Local checks: backend full suite **1593 pass / 0 fail / 2 existing skips**; frontend unit suite **438/438 pass**; frontend typecheck **PASS**; production build and bundle gate **PASS**; backend source syntax gate **PASS (277 files)**; `git diff --check` **PASS**. GC DB HTTP test and browser role E2E are not locally executable (no disposable MySQL and no working Chromium binary). Benchmark was not rerun because this change does not touch the submission/performance path.
- Task 02 remains IN PROGRESS pending final disposable HTTP run, live browser E2E, authoritative shared-machine roster, and physical/worker/report/Excel parity. No workbook or database was modified. No task is newly marked DONE. Task 16 remains governed by the previously recorded 3-repetition result; this change makes no new performance claim. `BLOCK_TEST`: final-head CI and runtime browser E2E. `BLOCK_RELEASE`: above plus authoritative roster and full Excel/business parity. PR #396 remains Draft.
- CI run [48388787848](https://github.com/Nan1233/worker-management-system/actions/runs/48388787848) exposed a test-fixture `date` variable typo in the new approved-interval scenario after 4/5 GC HTTP cases passed. The scenario now uses its scoped `editDate`; syntax and diff checks pass locally. This correction is queued for a new-head disposable MySQL run; the failing attempt is not counted as GC integration PASS.
- The next disposable run [48389215419](https://github.com/Nan1233/worker-management-system/actions/runs/48389215419) reached the approved interval API call but waited until HTTP timeout. Root cause: the approved-edit transaction supplies a mysql2 promise connection to a shared helper that invoked `query()` in callback form, leaving its promise unresolved. The shared query adapter now handles both promise-only and callback connections; dedicated regression covers both. A fresh disposable HTTP run is required to verify the fix.
- Browser run [48389215468](https://github.com/Nan1233/worker-management-system/actions/runs/48389215468) failed in the worker resubmission assertion (HTTP request returned 200 but stored `tt_ok` was 100 instead of 90) and the generic Lead approved edit (422 because the form included an empty `machine_lines` list). The current frontend change strips empty machine-line collections from approved edits and asserts the submitted resubmission value; root cause for the unchanged worker quantity remains under investigation until the request-body assertion runs.

#### RC follow-up checkpoint — 2026-12-10

- Commits `22a799d60c9645c9a6ef353e0208b56e7a8163d2` and `2ab3c7461a05e6ebefbda61a89ea4e44ea54fe52` are on `fix/release-candidate-2026-12-09`; PR #396 remains Draft. No main/test ref, live database, migration, workbook, deployment or publish was changed.
- Backend regression and Safe Source Verification pass on `2ab3c7461a05e6ebefbda61a89ea4e44ea54fe52`; Safe Source run [48393858193](https://github.com/Nan1233/worker-management-system/actions/runs/48393858193) passes 6/6. Disposable MySQL GC HTTP lifecycle passes 5/5 on the preceding source commit (run [48392432311](https://github.com/Nan1233/worker-management-system/actions/runs/48392432311)). Local frontend suite passes 438/438; typecheck, production build and bundle gate pass.
- The mysql2 promise-connection fix remains covered by prior disposable HTTP verification. This turn added TT OK edit and browser regressions across commits `3ba6f026`–`210a1a5e`: blur capture, input synchronization, editable DOM submission, and a stronger post-blur assertion. These attempts do **not** resolve the observed payload mismatch and must not be treated as an accepted fix.
- Latest real-browser run [48406901560](https://github.com/Nan1233/worker-management-system/actions/runs/48406901560) on HEAD `210a1a5e31b3ade3a3f5eae468e83c7955847d88` **FAILS**: worker resubmission expected `tt_ok=90`, request contained `100`; Lead approved edit expected `35`, request contained `40`. Eight other browser tests passed; no test was skipped. The explicit post-blur UI value assertion passes, isolating the remaining mismatch to the submit/request path.
- Safe Source Verification [48406901695](https://github.com/Nan1233/worker-management-system/actions/runs/48406901695) passes 6/6 on this HEAD, including disposable MySQL GC lifecycle and frontend build/typecheck. Full frontend unit suite last passed 438/438 on the earlier `b5c15ac6` checkpoint; it was not rerun locally after the latest source edits because the Work execution environment disconnected. The final-head browser workflow is the authoritative failure evidence.
- Windows installer verification run [48406901678](https://github.com/Nan1233/worker-management-system/actions/runs/48406901678) was still running at checkpoint; no result is claimed here. Office 2016 runtime remains unverified.
- Task 02 and Tasks 03–20 remain IN PROGRESS; no additional task is newly DONE. `BLOCK_TEST`: TT OK request-body parity and full Excel parity remain unresolved. `BLOCK_OWNER`: authoritative shared-machine roster remains unavailable. `BLOCK_RELEASE`: performance gate, complete task acceptance, Office 2016 runtime, and deployed DB identity/grants remain unresolved. PR #396 remains Draft.

#### Evidence reconciliation — 2026-12-10 (9232020 baseline)

- Supersedes earlier missing MAI/DO score-oracle statements: December formula golden suite 41/41 (job 148847491668) includes monthly score boundaries and ratio-of-sums, while HTTP job 148847491896 verifies MAI/DO 6/6 and K1/K2 4/4 on 13e3f7fa. P0 desktop job 148847511408 verifies real MAI/DO template and edited-row exports. No repeat of unaffected baseline tests is claimed. The HTTP MAI/DO fixture predominantly exercises manual reports; machine-mode lifecycle remains a specific gap. No task is prematurely marked DONE.

### Owner workbook reconciliation and release readiness
All nine process tasks must reconcile against the six original December 2026 workbooks via `docs/reference/OWNER_DEC_2026_WORKBOOK_FORMULA_EVIDENCE.md`; accepted tasks retain evidence but any discovered discrepancy requires focused correction before release. No original workbook or employee data in public Git. Tasks 18–20 retain Office 2016, Setup/Portable, upgrade/auto-update, compatibility, lossless migration, deployment, version/metadata/checksum/signing and rollback gates. No merge, publish or production deploy before 20/20, all gates PASS and Owner approval.

Inspection follow-up: existing Worker form enters productive hours and computes gross as net plus all deductions; this cannot represent Owner F independently when E differs from F. Do not map F to E or infer CE/CF/CG categories from repository template positions. Owner must confirm whether TT Kiểm applies to K1, K2 or both, whether F is the process-scoped deduction type labelled Thiếu sản lượng (hours), and the exact original headers/category identities for CE, CF, CG. Resolved-hour KPI and independent inspection monthly score contract are implemented; full F/CE input-to-export acceptance remains open.

Inspection XLSX fixture correction: P0 job 148903423814 failed both inspection tests at actualTime because legacy FORMS starts the daily separator at form.first, then writes the report at form.first+1. The regression now finds the report by `_KTC_REPORT_ID` and validates separator and sync identity without relaxing numeric expectations. Owner confirms A+B KIỂM is K2, not K1. K2 F/CE/CH implementation and independent K1 source evidence remain open.

K2 independent contract/export preparation: explicit `extra_data.k2_shortage_hours` distinguishes absent from numeric zero; validates V-F against stored W and writes F separately from E in K2 legacy template. Pure contract regression covers CE/CH counted exclusion using authoritative names, CF/CG retention, and missing/zero/invalid F. No submission/edit activation yet: authoritative catalogue validation, pending/approved persistence and full lifecycle must be wired and verified before Task 06 acceptance. K1 unchanged.

K2 integration batch: strict metadata parsing, explicit manual submit validation, server catalogue counted NG and persistence preflight use the shared K2 contract. Legacy absent F and all K1 rules unchanged. Explicit machine-line mode is not yet supported; approved/pending edit, frontend and full lifecycle acceptance remain open. No release gate waived.

K2 follow-up integrates explicit F preservation into pending/approved manual edits, canonical counted NG on edited defects, and backend read calculation; native W formula uses V-F for explicit K2 XLSX rows. No changes to legacy or K1 policy intended. Runtime focused edit/restore/export and frontend/machine-line completion remain required; K1 original formula evidence remains unavailable.


## Source readiness matrix — Batch 04 review checkpoint

Source readiness is distinct from acceptance. SOURCE COMPLETE here means the accepted implementation is present with no currently identified task-specific source gap; it is not a new runtime pass or a claim of exhaustive review. REVIEWING and NOT REVIEWED are deliberately conservative for incomplete source inspection. External formula or deployment evidence does not authorize guessing. Acceptance statuses in the master register above remain unchanged.

| Task | Source status | Source basis / remaining review | Runtime or external evidence |
|---|---|---|---|
| 01 | SOURCE COMPLETE | Existing verification implementation accepted | Final-head verification |
| 02 | SOURCE COMPLETE | Accepted GC implementation; browser gap tracked in 17 | Final-head regression |
| 03 | SOURCE COMPLETE | Accepted MAI implementation; new browser lifecycle tracked in 17 | Browser runtime |
| 04 | SOURCE COMPLETE | Accepted DO implementation | Workbook owner delta / final regression |
| 05 | SOURCE COMPLETE | Accepted K1 implementation | Original workbook provenance |
| 06 | SOURCE COMPLETE | Accepted K2 implementation | Separate machine score oracle / final regression |
| 07 | REVIEWING | Q6 evidence resolved; Manager/Worker historical KPI, decimal display, Excel null preservation and Dashboard worker completion corrected | Remaining full consumer parity and focused regression; runtime unverified |
| 08 | REVIEWING | H6 evidence resolved; historical worker plan/lifecycle/restore/sync retained; shared Manager/Worker/Excel/Dashboard corrections | Remaining full consumer parity and focused regression; runtime unverified |
| 09 | REVIEWING | Manual lifecycle present; aggregate/export/approved concurrency review outstanding | Final runtime |
| 10 | BLOCK EXTERNAL | Manual lifecycle present; aggregate/export review outstanding | Workbook mapping and score evidence |
| 11 | REVIEWING | CAN/EP score now uses verified aggregate formula; XLBV/SX3 mapping remains unverified | XLBV/SX3 field and scope evidence |
| 12 | REVIEWING | Dashboard approved-only alignment present; cross-consumer review outstanding | Final parity |
| 13 | BLOCK EXTERNAL | Export filtering/deduplication implemented; workbook review outstanding | Original XLBV/SX3 formulas, Office 2016 |
| 14 | REVIEWING | Existing editor and decimal UI fixes; readonly detail stale request and recovery corrected | Device/browser; remaining component review |
| 15 | REVIEWING | Transaction and authorization review begun; broader security review outstanding | Runtime security acceptance |
| 16 | REVIEWING | Submission recovery, review notification and shared proposal post-commit ownership corrected (Batches 03–05); transaction-local statement replay disabled and failed rollback pooled sessions discarded in the task-based static batch. Nested validation pool queries and full successful-path acquisition trace outstanding. | 400 requests, pool 20, max 3000 ms, 3/3 |
| 17 | SOURCE GAP | MAI multi-run lifecycle implemented; GC browser lifecycle and full parity remain | Browser runtime |
| 18 | NOT REVIEWED | Existing non-destructive workbook handling; desktop implementation review outstanding | Setup/Portable/NAS/WPS/Office/signing |
| 19 | BLOCK EXTERNAL | Test DB configuration present; isolation source review outstanding | Actual deployed identity, JWT and grants |
| 20 | REVIEWING | RC verification tooling present; source freeze not reached | Final acceptance |

Count: SOURCE COMPLETE 6/20, SOURCE GAP 1/20, REVIEWING 9/20, NOT REVIEWED 1/20, BLOCK EXTERNAL 3/20. ACCEPTANCE DONE remains 6/20. These are provisional source classifications, not new acceptance decisions.


### Task 16 — static testing checkpoint

| Requirement | Static result before fix | Source fix / remaining gap | Dynamic verification |
|---|---|---|---|
| Atomic parent/child writes under lock errors | STATIC FAIL: per-statement retry inside active transaction could replay after server-side deadlock rollback | productionTempModelShared.queryWithLockRetry now propagates lock errors to transaction owner; no partial statement replay | Deadlock/timeout injection and request-level recovery |
| Failed rollback connection hygiene | STATIC FAIL: pooled session could be reused after rollback error | productionTempModelShared.rollback and withApprovedReportTransaction discard mysql2 sessions on rollback failure; HTTP adapter already discards local transaction handle | Driver-level rollback failure injection |
| Shared proposal and rejection post-commit work | STATIC PASS in reviewed paths after Batches 03–05 | Release before callbacks, notification and proposal read | Saturated pool and callback failure |
| Nested validation pool acquisition | STATIC INCONCLUSIVE | Executor propagation through shared proposal update validation remains to be traced and corrected | Shared proposal concurrency |
| Successful submit SQL/acquisition budget | STATIC INCONCLUSIVE | Exact 13 acquisition / 31 SQL mapping outstanding | Profiled 400-request benchmark, unchanged gate |
| Commit outcome ambiguity | STATIC INCONCLUSIVE | Review transport failure and idempotent recovery across mutations | Commit failure injection |

Task 16 remains REVIEWING / acceptance IN PROGRESS. No new acceptance pass. SOURCE COMPLETE remains 6/20; ACCEPTANCE DONE remains 6/20.


### Final source completion — Task 16 / Task 15 focused corrections
- Task 16 STATIC FAIL corrected: lock timeout during admission (before parent insert) now reaches post-release request-id recovery, rather than bypassing recovery. Audit failure warning no longer overwrites a concurrent rejection/approval review note (only pending with NULL review_note).
- Task 15 STATIC FAIL corrected: approval replay lookup now requires a live approved parent, matching approved temp status/process, and reviewer process scope for non-admins. Deleted reports and out-of-scope results cannot count as recovered approval.
- Task 16 remaining source gaps: shared proposal validation executor propagation, uncertain COMMIT outcome semantics, exact successful-path SQL trace. Task 15 broader security review remains incomplete. Task 17 GC browser and full parity remain open. No source or acceptance count raised.


### Task 07/08 — focused source checklist
- STATIC PASS (scoped): migration 063 preserves two decimal places in CAN parent and child OK/NG/defect columns; CAN/EP policy and form limit one machine per report. Existing evidence retained.
- STATIC FAIL corrected: Desktop calculation engine previously selected quantity precision and historical hourly plan solely from process_code; ID-only CAN snapshots rounded kilograms and ID-only CAN/EP snapshots could use physical capacity instead of historical net-hour plan. Desktop now resolves CAN/EP by process ID consistently with backend. Shared quantityUnits now normalizes whitespace consistently with its validator.
- Q6 (CAN) and H6 (EP) score formulas remain isolated external blockers; no inferred scores or formula changes.
- Remaining source verification: full Monthly/Dashboard/export consumer and frontend decimal tracing, cross-worker machine occupancy beyond per-report limit. Runtime parity and new regression execution pending. Task readiness/acceptance unchanged.


### Task 07 — CAN focused lifecycle static correction
- CAN schema migration 063 and prior engine corrections retained. Frontend CAN machine quantity validation already rejects more than two decimals; approved editor sums hundredths. Manual line submission now sums OK+NG in hundredths.
- STATIC FAIL corrected: manual pending/approved edit output adapters now use process-scoped integer hundredths; approved machine edit parent/defect aggregation uses integer hundredths instead of raw float addition.
- STATIC FAIL corrected: CAN approved v2 restore validation now checks precision and OK+NG=TT / defect sum=NG before destructive child replacement, for parent and each machine line. Other processes' snapshot rules unchanged.
- Q6 external blocker narrowed: sanitized original workbook evidence confirms P6=O6/N6, observed tiers >=101%:30, >95%:25, >90%:20, >85%:15, >=80%:10, else 0. Exact N6/O6 aggregate references and zero-target handling not present in extract; do not activate score without those inputs.
- Remaining: frontend parent aggregation and pending historical authority checks, full monthly/report/dashboard/Excel parity static trace and focused verification. Task 07 remains BLOCK EXTERNAL; no acceptance change.


### Task 07 — remaining checklist checkpoint
- Frontend parent aggregation: CAN totals and per-defect totals accumulated in hundredths; parent displays aggregate counted output. Raw input remains untouched and validation still rejects >2 decimals. Scoped static pass; runtime pending.
- Pending edit model: CAN manual calculation now uses exact hundredths adapter; pending historical standard preservation on changed/full-form payload remains open.
- Backend common Excel export: CAN uses persisted worker net/gross/deduction times, not machine accounting capacity. Scoped static pass; complete workbook parity pending.
- Historical restore: canonical process ID 8 confirmed by processMachinePolicy (legacy 60002 normalized at API boundary). Missing redundant defect array no longer alone rejects historical snapshots; existing nonempty detail totals still checked. Historical graph compatibility needs focused fixtures, particularly legacy JSON-only machine details.
- Q6 remains external (N6/O6 source cells and zero target). Monthly/Reports/Dashboard and Desktop full parity remain open. No readiness or acceptance count raised.


### Task 07 — historical authority and restore checkpoint
- Pending CAN machine validation now retains server-loaded historical line rate and reference IDs when work date, machine identity and product are unchanged. Changed authority resolves normally. Controller and direct model validation both supply server-loaded snapshots, not client rates.
- CAN restore now requires NG detail totals even when relational arrays are empty, with a narrowly scoped fallback to historical JSON arrays (including wrapped defects arrays). Parent may use complete line details when redundant parent detail rows are absent. Missing positive NG detail or invalid precision is rejected.
- Remaining static review: direct historical authority/date edge cases, monthly/report/dashboard/desktop parity, parser and focused regression. Q6 external blocker unchanged. Acceptance unchanged.


### Task 07 — final scoped source corrections
- Dashboard product plan uses CAN historical parent rate × saved actual hours; physical machine capacity queries unchanged.
- Desktop CAN workbook recomputes metrics from approved fields rather than trusting an optional calculationSnapshot, preserves stored deduction hours, reads JSON-only defect details, and preserves decimal NG in reconciliation. Backend common Excel row uses CAN normalized defects, including JSON fallback; shared read normalizer no longer lets an empty relational array mask JSON.
- Restore retains original JSON through machine-line INSERT and exact aggregate comparison; when both nonempty representations exist, both must independently match NG. Positive NG without details remains invalid.
- Static review and Git blob read-back performed; parser and focused execution not verified in this batch. Full source completion not asserted until remaining verification is sufficient. Q6 external blocker and acceptance unchanged.


### Task 07 — acceptance evidence at e959a40115a08a91eab961461e18b61322523aac
- Backend workflow 48512029386, job 149032436455: 1630 pass / 4 fail / 1636 total (remaining two skipped/todo not counted as passes). CAN tests 355, 357–364, 423, 470, 931 pass. Includes exact hundredths, invalid precision, mocked SQL write parameters, historical net-hour plan without training multiplier, ID-only desktop/backend calculation parity, common workbook row calculation, monthly and dashboard contracts. Not proof of HTTP/browser/real workbook lifecycle.
- Frontend workflow 48512029392 and overload workflow 48512029454 success at that SHA. P0 and safe source workflows were in progress when checked.
- Four failed static contracts 55, 122, 1219, 1223 expected direct return of batch builder after notification. Actual production code deliberately constructs result before release and returns it after postcommit delivery. Updated these four assertions to require commit → result construction → release → notification → return, preserving and strengthening ordering requirements. No production behavior changed. New-SHA execution not yet verified.
- Q6: original workbook was not located in available Project/Library search. Existing sanitized formula evidence does not establish N6/O6 cell sources or zero denominator handling. Keep BLOCK EXTERNAL.
- Task 07 acceptance remains IN PROGRESS; HTTP lifecycle, browser CAN, JSON restore and desktop workbook/sync runtime evidence still required. No increase in source or acceptance count without final verification.


### Batch 01 — test infrastructure source checkpoint
- Task 17: MAI Browser pending edit targets persisted machine-line ID from the selected child API snapshot; asserts unique card and input, retains existing sibling/quantity assertions. MachineReportCard exposes the persisted ID without changing business behavior.
- HTTP integration uses seven independent matrix jobs with fail-fast disabled and separate disposable MySQL service per job. GC, MAI/DO, K1/K2, CAN, EP, XLBV and SX3 results no longer suppress each other. Shared MAI/DO and K1/K2 suites remain intact for cross-process assertions. CAN includes migration and decimal lifecycle; EP includes existing cross-process precision boundary. Existing required HTTP job name retained as aggregate gate; non-success matrix result fails the gate. No test removed.
- Runtime verification at this commit pending. Source/acceptance counts unchanged pending broader Task 17 review.


### Task 08 source checkpoint — EP worker plan and Excel parity
- Corrected Backend Excel worker hours and process-ID-only EP recognition; stale physical export snapshots must not override saved gross/net/deduction hours. Desktop workbook recomputes EP metrics instead of trusting an outdated calculationSnapshot. Dashboard product plan uses historical net-hour rate for EP; physical machine capacity query unchanged.
- Added focused regression with gross 3, net 2, deduction 1, rate 10, training 50%, TT 15, plan 20, achievement 75%, conflicting physical times, code and ID-only identity. Tests not executed in this source-only checkpoint.
- H6/Q6 external: sanitized original formula evidence establishes ratio and tiers but not exact aggregate cell sources and zero-target semantics. No score formula inferred. Full Task 08 source closure pending remaining lifecycle and workbook metadata review; counts unchanged.


### Task 08 final source handover
- EP restore validates integer parent/child/JSON quantities and one machine line before restore writes. Existing approved-edit note-only policy retained, without widening permission. Desktop original sync metadata prefers immutable training snapshot. Added focused snapshot and workbook metadata regression assertions; not executed in this source-only checkpoint.
- SOURCE COMPLETE 8/20 (40%), independent of dynamic acceptance. H6 remains BLOCK EXTERNAL; no score inferred. Task 09 next; all final release gates retained.


### Task 07–09 — scoped restore source checkpoint
- CAN: enforce one machine line on machine-mode restore and reject multiple lines; add JSON-only NG validator and mocked persistence regression (no runtime result asserted).
- EP: also reject multiple machine lines even if a malformed snapshot labels the operation manual.
- XLBV: enforce manual-only restore and whole-piece parent/defect quantities; add positive and negative snapshot cases.
- Q6/H6/XLBV H4 aggregate provenance remains external; no inferred score formula activated. Task 09 aggregate/export/lifecycle review remains outstanding. Acceptance counts unchanged.

### Task 07 — Excel sync precision correction
- Desktop Excel-to-DB reader now uses CAN-specific quantity parsing for original metadata, editable OK/NG, diff and create rows; preserves non-editable details and rejects excess kg precision. Other processes retain existing parser behavior.
- Backend Excel create computes CAN output using exact shared hundredths arithmetic; existing scope and transaction checks retained. Focused normalization regression added. Runtime not asserted; Q6/H6/H4 evidence blockers unchanged.


### Task 09 independent source fix — XLBV Excel quantity validation
- Desktop Excel sync now rejects non-integer/negative/unsafe XLBV quantities instead of rounding OK or NG before backend validation. The process-aware quantity reader is reused for original metadata, edits and new rows. Other process readers unchanged.
- Added focused Excel normalization regression and XLBV HTTP negative/positive integer submission case, included by the existing XLBV shard pattern. Tests prepared, not executed.
- No selection of a new XLBV plan formula: original I/L field meaning and tt/BÊN NGOÀI aggregation still require evidence. Q6/H6/H4 remain external. Task 09 remains in progress; source count 8/20.


### Task 10 independent source checkpoint
- SX3 restore enforces manual-only graph and integer parent/defect quantities using the existing XLBV policy; no formula change. Desktop Excel sync uses the same strict whole-piece reader for SX3, without rounding invalid input. Added snapshot, Excel normalization and HTTP integer boundary regressions. Existing lifecycle/concurrency helper covers SX3. Runtime not executed.
- Original SX3 workbook identity/mapping, plan and score provenance remain external; no inferred formula activated. Task 10 remains in progress. Source completion remains 8/20 (40%). Task 07 Q6, Task 08 H6, Task 09 H4/I/L remain open; final gates unchanged.

### CAN/EP score source checkpoint — original dependency supplement
- CAN N/O and EP E/F SUMIF source ranges now verified in OWNER_DEC_2026_WORKBOOK_FORMULA_EVIDENCE.md. Enable their server monthly scores only, with exact CAN hundredths summed before ratio and tier assignment. Preserve null for zero denominator (Excel #DIV/0!), rather than numeric zero. XLBV and SX3 score activation remains gated by original field/scope mapping.
- Added focused score boundaries, ratio-of-totals, duplicate/pending exclusions, zero/missing plan, decimal arithmetic, and manager presentation tests. No runtime acceptance asserted.

### Sprint A/B — CAN EP consumer parity
- Backend Excel uses historical worker inputs directly; missing/zero plan leaves achievement unavailable. Dashboard planned minutes/count uses worker rather than physical machine hours for CAN/EP. Manager approved presentation preserves explicit zero and canonical process IDs; no current target fallback for these processes.
- Focused Excel and Dashboard regressions added; runtime and original workbook monthly score export parity remain pending. No acceptance or completion count changed.

### Scoped Desktop / transaction source batch
- CAN/EP native and fallback Excel targets use net worker time without mirroring gross into net; CAN quantity/rate formatting retains decimals. Regression workbook fixture distinguishes gross 3 and net 2.
- Permission override audit reads previous row with FOR UPDATE. Permission and Excel-create transaction rollback failures discard the pooled session, preventing reuse of an uncertain transaction. Focused source regression added. Runtime not asserted; existing acceptance unchanged.


### Task 16 — submission deadlock reconciliation
- Classify MySQL/TiDB errno 1213 and ER_LOCK_DEADLOCK alongside the existing 1205 recovery at both admission and write boundaries. Preserve the existing rollback and released-connection idempotency lookup; no automatic transaction replay, and no duplicate audit on recovered requests. Unresolved requests remain retryable 409 with the same client request ID.
- Added static regression covering both catch boundaries and ordering of release, reconciliation and audit. Runtime fault injection and the locked 400-request performance gate remain outstanding; no acceptance or source-completion increase.


### Task 16 — pending edit validation connection ownership
- Pending edit fallback machine validation now constructs the existing request-local validator with the active transaction query adapter. Master/category and standard-resolution SQL no longer fall back to the global pool while the edit owns a connection and row locks. Controller-prevalidated lines retain their existing fast path. No change to lock order, deadlock recovery, validation rules or historical authority.
- Added static regression enforcing the transaction-bound adapter. Runtime pool-saturation and query-count measurement remain pending; acceptance and source completion unchanged.

### Task 16 — batch master detail preflight
- Resolve all split report NG/deduction catalogue identities once per request per type, including custom-category registration, then partition results into the original child report groups and retain per-child total validation. No cross-request cache. Existing single-report entry point remains compatible.
- Added focused SQL-count regression; runtime load acceptance remains unchanged.

### Excel create — authoritative training snapshot and SQL binding
- Excel-created approved reports now persist training_percent_snapshot explicitly before version/audit capture, correcting the previously unmatched INSERT placeholder count. Preserve zero machine output/rate with nullish fallback.
- Canonical workers.updated_at is ON UPDATE and no effective-dated training history was found. For past work dates, accept a valid active worker master only when its last update predates the entire Vietnam work date; otherwise reject with TRAINING_SNAPSHOT_HISTORY_REQUIRED rather than fabricate historical training. For today's new report use the valid server master; no missing/invalid-to-100 fallback. Existing reports and existing ordinary submission rules unchanged. Historical records after master changes require an authorized history source; no migration/backfill applied.
- Added historical drift/monthly stability, invalid/zero data, and INSERT binding regression code. No runtime acceptance claimed.


### Current RC source checkpoint — CAN/EP and inherited implementation
- Authoritative task-ID tally: SOURCE COMPLETE = 01, 02, 03, 04, 05, 06 (6/20); ACCEPTANCE DONE = the same six. Earlier 8/20 statements are historical and not supported by two additional identified IDs; do not count them. Other IDs retain the source table classifications. Task 07/08 remain REVIEWING, acceptance IN PROGRESS; Q6/H6 aggregate provenance resolved, not an external formula blocker.
- Executor propagation: `6ac3b83`, `eb434fa`, `6af6325`, `198b786`, `edbafa5`, `69e2954`, `bcc770e`, `765f200` (including seven regression cases, NOT RUN). COMMIT ambiguity: `fce11cde`, `a68d9b2d`, `24b3c787`; adapter discard/reconciliation remains open.
- Yearly Excel details/retry: `2547980c`, `b8f6aa6e`, `3d47b1a0`, `2f7778a7`, `c3588cb9`, `814396a6`; UI/preload/IPC implementation present, runtime and workbook safety regression pending.
- CAN/EP Manager: `fdfd2388`, `428d9c5f`, `b95e1eca`, `d756b3e2`, `b0b17e01`; regression `fd07fb88` (two tests NOT RUN). Worker decimal and historical KPI: `2741fa9e`, `b53f1d38`; Excel historical null preservation `4d16cf33`.
- Dashboard worker summary now returns unavailable completion for missing/invalid CAN/EP inputs and zero target, retaining ratio of totals for valid plans: `e3c6055c`; nullable frontend contract/display `f132dbee`. Scope/approved filters and physical machine metrics unchanged. Full process/product/dashboard parity and targeted tests remain open. No new acceptance pass.
- External XLBV H4/I/L and SX3 mapping remain unresolved. Final-head verification, Office 2016/device/runtime, database isolation and 400 workers/pool 20/max 3000 ms/3-of-3 remain unchanged. PR stays Draft; NOT RELEASE READY.


### RC checkpoint — Tasks 09/10/11/12/14/15/19
- Dashboard process/product unknown historical targets `5457648a`, nullable/decimal Statistics `c01b2a11`, CAN/EP historical precision `00ecc044`, regression `f4f0b39b` (NOT RUN). Tasks 07/08 remain REVIEWING; full consumer parity not established.
- XLBV/SX3 integer historical aggregate validation `34115245`, regression `0ce7b1e7` (NOT RUN). Invalid quantity retains report count and makes aggregate unavailable. H4/I/L and SX3 workbook mapping remain external blockers; no score activated.
- Task 19: bidirectional configured database identity guard `c962589a`, regression `edcb0649` (NOT RUN). This is configuration validation, not evidence of deployed database identity or grants.
- Tasks 15/19: deployment-specific JWT audience on issuance `e68901f7` and both authentication paths `47f73023`, `5da58876`. Existing active session validation retained. Legacy access tokens without audience will require refresh/re-login in explicit deployment profiles; compatibility and cross-environment session regression pending. Actual JWT secret separation and grants remain external/runtime checks. Task 19 remains BLOCK EXTERNAL pending complete source review and runtime evidence.
- Task 14: Worker readonly report request-key isolation, loading/error reset and retry `72f5cd42`; browser regression pending. Task 14 source review begun; broader UI review not completed.
- No new task closure or acceptance pass. SOURCE COMPLETE IDs 01–06 (6/20); ACCEPTANCE DONE 6/20. Final performance gate 400/pool20/max3000ms/3-of-3 unchanged. No deployment or live DB operation.


### Yearly Excel retry — focused regression checkpoint
- Tasks 13/18: `f88f265d` adds behavioral tests executing the actual `performSync` orchestration with injected monthly I/O. Covers mixed success/failure/empty months, full month outcomes, retry of failed months only, partial and complete retry, and changed export-root rejection. No real workbook touched. Test NOT RUN at this checkpoint. Renderer merge, IPC validation, concurrency and workbook preservation remain separate source/test checkpoints; Windows/Office 2016/NAS verification remains runtime-dependent.
- No task closure claimed: SOURCE COMPLETE IDs 01–06 (6/20), ACCEPTANCE DONE 6/20. PR remains Draft; no deploy or live DB operations. Performance gate unchanged: 400 workers, pool 20, max latency <= 3000 ms, 3/3.


### Desktop workbook safety checkpoint
- Tasks 13/18: `7cfca78d` tests actual manual export queue serialization and recovery after failure; `7c5a4082` includes yearly regression in the Excel smoke script; `eb77dd8a` exercises actual `atomicOverwrite` with temporary filesystem and injected EBUSY/ENETUNREACH rename faults, preserving original, existing backup and pending workbook, cleaning temporary files and retrying safely. Backup creation itself is stubbed; separate backup retention/verification evidence is still required. NOT RUN. Remaining source/regression checkpoints: original XLBV/SX3 workbook mapping (external), renderer retry merge/IPC validation, and full export/import parity. Windows/Office 2016/NAS/installer acceptance is runtime-dependent. No additional task closure: SOURCE COMPLETE 6/20; ACCEPTANCE DONE 6/20.


### Task 16 — ambiguous submission COMMIT checkpoint
- Implementation `ba3610a1`; regression `83bd0413` injects lost COMMIT acknowledgement after persistence and missing persistence, checks independent reconciliation after connection release, no mutation/audit replay and dedicated 409. NOT RUN. Grouped partial-child visibility, conflicting request payload, approved edit/approval reconciliation remain source/regression gaps. Task 16 PARTIALLY_FIXED. Task 19 PARTIALLY_FIXED (QR credential isolation and database identity verification outstanding). SOURCE COMPLETE 6/20; ACCEPTANCE DONE 6/20; no gate changes.


### Task 16 — incomplete grouped COMMIT reconciliation regression
- `8f073042` adds fault-injected grouped submission coverage: two expected child IDs, only one visible on recovery, dedicated 409, four read attempts, one transaction and no repeated mutation/audit. NOT RUN; group persistence and audit are mocked, not real database evidence. Conflicting payload identity and approved-edit/approval reconciliation remain SOURCE GAP. Task 16 PARTIALLY_FIXED; SOURCE COMPLETE 6/20; ACCEPTANCE DONE 6/20.


## Master Task Register — NEW-001–007 (REM-006)

These are explicit new requirements; original 20-task acceptance gates are unchanged.

| ID | Scope | Status | Acceptance criteria |
|---|---|---|---|
| NEW-001 | Machine scheduling | OPEN | Day/shift/process/machine/product/quantity/standard/capacity/planned hours; machine timeline; overlap, shift and capacity validation; plan progress; reuse existing planning. |
| NEW-002 | Machine monitoring | OPEN | Run/stop hours, standard/actual capacity, output, utilization, plan progress, irregular/low productivity/NG alerts; physical event deduplication; observed vs inferred labels, no invented PLC data. |
| NEW-003 | GC Lồng KQD first/final | OPEN | Configurable defect codes; first observation only, final contributes to NG; GC Lồng only; 100 first/20 final yields 20 NG; DB/API/UI/dashboard/Excel parity; historical compatibility. |
| NEW-004 | KQD alerts | OPEN | Machine/product/day/shift; configurable count and rate thresholds, abnormal increase, persistent acknowledgement/history; no machine failure diagnosis. |
| NEW-005 | K2 rework | OPEN | Original report/LOT/product/defect/quantity/process/custody/time; partial transfers and repeat cycles; transactional balances, idempotency, history and final disposition without double counting. |
| NEW-006 | OK includes re-stamping | PARTIAL_REVIEW | OK 1000 and re-stamp 100 stays OK 1000; tracking separate; every formula/API/dashboard/Excel path verified. Shared productionOutput uses OK + NG, no re-stamp addition. |
| NEW-007 | Frontend version near branding | SOURCE_IMPLEMENTED | Package metadata supplies web version; existing bundled Desktop display override preserved; login and role layouts show shared label; responsive/typecheck/runtime verification pending. |

NEW-003 changes the previous KQD contract (all declared NG counted). Do not reinterpret historical defect quantities or migrate until the configured first/final mapping and compatibility policy are verified. NEW-005 requires authoritative LOT/source linkage and final accounting policy before schema writes. No runtime acceptance implied.

### REM-009 — NEW-003 partial implementation
Added versioned GC Lồng first-observation metadata at submission and per-child partitioning by machine/product. Final KQD remains ordinary NG; no historical mapping or data rewrite. New metadata is not yet exposed in UI, configured by product, or verified through edit/approval/export; do not mark feature accepted. No migration required for this JSON-only slice.


## Task 08 EP independent note identity correction — 2026-12-13
Parent f2a4904706ee1a11e2ea6b5e95585536769983c0. Task07 official accepted retained, 7/20. Extend existing CAN exact note-only approved mutation guard to EP canonical 9/legacy 60003; no change to permissions, version, validation, transaction or audit. Existing EP HTTP fixture now exercises real production workbook export, unchanged read, note-only import, immutable parent accounting and all child IDs including machine defect, stale 409 and manager web note edit. No EP occupancy semantics invented. New regression pending CI. Preserve prior scoped evidence; no new FULL PASS claimed until logs. Task08 open, Task09–20 paused.


## EP owner approval and staged interval normalization — 2026-12-13
Owner approves actual exclusive worker/machine intervals, adjacent handoff, no fixed shift schedule, selected production date, maximum 12h, conservative legacy unknown interval, independent time/deduction, integer output/H6 unchanged, production activation OFF. EP job 151054677019 failed unchanged-workbook assertion: operation_type original empty string versus normalized null creates false mutation. Normalize EP equivalently to CAN in Excel parser, preserve assertions. Stage optional EP interval validation/serialization using existing CAN wall-clock helper without changing quantity policy. This is not yet complete occupancy integration: FE capture/hydration, transactional admission across writers, independent activation and runtime tests remain. No FULL PASS promotion on new code until verified. Task07 17/17 accepted, official 7/20; EP open, Task09 paused.


## EP writer integration and canonical identity fix — 2026-12-13
EP 151055547019 failed child identity after import; SQL shows canonical EP id 7, not 9 (SX3). Correct exact note-only guard to 7/60003, remove unintended SX3 inclusion. Unchanged workbook assertion now passed before child mismatch. Wire independent test-only EP activation into existing transaction admission, duplicate identity, pending update, approval, approved edit/restore; scope occupancy reads by EP canonical/legacy identity, retain CAN default behavior and production OFF. Add EP form time capture and pending hydration, browser overnight fixture. Runtime not yet verified; dedicated active EP HTTP lifecycle still needs CI coverage and remaining dashboard/H6 acceptance. No criterion promotion on unverified changes. Task07 remains accepted 7/20; Task08 open.


## EP note identity root cause and active runtime shard — 2026-12-13
Job 151056596416 fails at line 369, after Excel import, immutable snapshot and stale replay assertions passed. Actual failing writer is web PUT: productionController strips expected_updated_at but forwards reason in patch. Exact key count misses note-only, triggering DELETE/INSERT worker defects and deductions. Recognize only note plus known transport metadata (process_id equality already checked); retain all authorization/version/transaction/audit. Use official normalizeProcessId for note guard and activation. Add dedicated disposable EP-policy shard with separate test activation and active lifecycle regression (transfer, retry, overlap, contention, reject/resubmit, approval, restore, 12h overnight, cross-shift handoff, selected day, canonical/legacy activation). New tests NOT RUN. External proposal, historical unknown, rollback fault injection, dashboard and spreadsheet recalculation remain to verify. Task07 accepted, 7/20; Task08 open.


## Task 08 verified independent criteria and remaining active coverage — 2026-12-13
Evidence SHA eee24e4dab680082ca969b28991c3af3d0c64c67, Safe Source 49107016286 EP-policy 151057926697 1/1 PASS, legacy EP 151057926822 HTTP 3/3 and serialized DB/API/XLSX 1/1 PASS, CAN-policy 151057926654 and SX3 SUCCESS, FAST 49107016244 5/5 SUCCESS. Promote independent EP criteria 04 historical standard, 05 whole output, 06 OK/NG, 07 NG detail, 08 worker hours, 10 deductions, 11 pending, 13 approved edit/restore to FULL PASS at criterion scope; 15 H6 calculation source/runtime scoped pending actual spreadsheet. 8/17 FULL PASS; remaining 01,02,03,09,12,14,15,16,17 scoped pending final regressions. New active proposal/rollback/legacy unknown/SQL dashboard and spreadsheet engine coverage staged in same source commit, new tests NOT RUN. EP dashboard displays independent hours and pieces, CAN unchanged in scoped selection. Official 7/20, EP NO, production OFF.


## EP final active evidence and browser completion — 2026-12-13
Evidence SHA 3d8f55b049f347d538235009e374804556b151c8, Safe Source 49107286180 EP-policy 151058777599 active HTTP 1/1 and real LibreOffice 26.2.7.3 H6 recalculation 1/1 SUCCESS, EP legacy 151058777564 HTTP 3/3 and workbook 1/1 SUCCESS. Active proposal authorization/overlap/stale/rollback/approval/duplicate review, historical unknown, exact 12h and cross-shift handoff, SQL/API accounting and selected-day/monthly H6 verified. Legacy note import/web edit immutable children, audit reason and stale 409 verified. Promote criteria 03,09,12,14,15,17 to FULL PASS at criterion scope, preserve 04,05,06,07,08,10,11,13 (14/17). Owner H6 formula uses G6=F6/E6 and >=101%, >95%, >90%, >85%, >=80% tiers. Actual spreadsheet test-only owner score sheet, no production layout change or Office2016 claim. Add browser EP interval hydration, invalid intervals/time/deduction/NG, integer input contract and seven KPI assertions in pieces. New browser regression NOT RUN; 01,02,16 remain scoped. Official 7/20, EP NO; production OFF; Task09 paused.


## EP Browser root cause correction — 2026-12-13
Evidence HEAD 86fe979f06ace3bbfbbf6c46f315879f2e44d854, Browser 49107545453 job 151059525686 26 PASS/1 FAIL at critical-flow.spec.ts:314. Expected zero actual-time error; received 'Định mức phải là số dương hợp lệ.' EP derived aggregate plan becomes zero when net machine time is zero; shared numeric validation ran before machine time validation. Add EP-only primary duration check before derived standard validation, retain all existing checks, assert zero input and no POST; no timeout increase or negative case removal. Preserve 14 FULL PASS (03–15 except none, plus 17; 01,02,16 scoped), no official promotion until browser runtime. Task07 accepted, 7/20; production OFF.


## Shared backend regression correction — 2026-12-13
Run 49108081101 job 151061242409: 1718 PASS/11 FAIL. Six source contracts expect old CAN-only activation import/gate; update to exact shared activation import and process-scoped admission while retaining ordering/rollback assertions. Four duplicate tests use an obsolete audit SELECT mock: current query includes three EXISTS aliases, so fixture returned no parents and CREATE audit correctly rejected persistence. Update exact fixture query and presence flags; match fixture process ID 2 to MAI. Version lifecycle contract now asserts the actual high-water mark and three EXISTS aliases. Found real EP gap in stored-line pending admission: missing processId defaulted occupancy read to CAN; pass current.process_id, preserve locking. Runtime pending; no sign-off until related regression verified. EP technical 17/17 evidence on parent, official 7/20; Task09 paused.


## Task 08 OFFICIAL ACCEPTED — 2026-12-13
Evidence source SHA 0361e337dd6321fe6d8166f0041f7a185e738589. Safe Source PR 49111987866: EP-policy 151073656583 SUCCESS (active HTTP and spreadsheet each 1/1, zero failures), EP legacy 151073656646 SUCCESS, CAN-policy 151073656543 SUCCESS, CAN legacy 151073656419 SUCCESS, aggregate HTTP 151074320038 SUCCESS. Backend 49111987870/151073655838 SUCCESS; FAST 49111983712, frontend 49111987818 and overload 49111987843 SUCCESS. Browser 49109030279/151064261607 27/27 PASS, EP mobile form 1.8s and lifecycle 14.2s; Browser 49110760390 and 49111460060 SUCCESS. Latest browser 49111983732 and P0 49111987936 still running at inspection; previous independent evidence retained because final source change is test-only. Electron earlier run 49111464078/151071980764 SUCCESS; prior H6 actual LibreOffice evidence 49107286180/151058777599 retained. No Office2016 certification.
Stored-line pending/rejected overlap, explicit invalid actual hours, released reservation resubmit, immutable child identity, historical standard and independent hours/deductions PASS. EP_ROLLBACK_AUDIT_DIAGNOSTIC proves prior UPDATE activity row 51 belongs to successful request 9cd0c7f4-3a04-4b34-b678-0e8ea789cf32 (independent executor), not HTTP 500 request 3325ed3d-60ac-4df4-bb80-6af502dbc9cc. All transactional tables/version/action/edit logs unchanged and recovery PASS. Deterministic mechanism demonstrated, historical row identity not claimed. EP canonical 7/60003 and CAN 8/60002 existing activation/validation contracts retained; no production activation. Promote 01 input, 02 FE validation, 16 dashboard seven KPI to FULL PASS; preserve and revalidate affected prior criteria. All 01–17 FULL PASS at task scope. Task 08 OFFICIAL ACCEPTED YES; official accepted 8/20 (40%), tasks 01–08. Task 09 XLBV active; Task 10–20 paused for sequential acceptance. Task16 400 workers/pool20/max<=3000ms/3-of-3 unchanged, latest 49111983693 FAILURE; Tasks18–20 unchanged. Draft PR #396, NOT RELEASE READY, no merge/deploy/live DB/secret change.
