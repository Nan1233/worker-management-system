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
| 01 | Source verification | Accepted by Technical Lead | Earlier acceptance; current RC head re-verification pending after commit. |
| 02 | Gia công (GC) | IN PROGRESS | Current approved policy implementation and disposable MySQL regressions below; point scoring and full acceptance remain. |
| 03 | Mài | NOT STARTED | No Task 03 work authorized in this execution checkpoint. |
| 04 | Đo | NOT STARTED | No Task 04 work recorded. |
| 05 | Kiểm 1 | NOT STARTED | No Task 05 work recorded. |
| 06 | Kiểm 2 | NOT STARTED | No Task 06 work recorded. |
| 07 | Cán | NOT STARTED | No Task 07 work recorded. |
| 08 | Ép | NOT STARTED | No Task 08 work recorded. |
| 09 | XLBV | NOT STARTED | No Task 09 work recorded. |
| 10 | SX3 | NOT STARTED | No Task 10 work recorded. |
| 11 | Tổng hợp và điểm công nhân | IN PROGRESS | GC monthly score summary is now exposed from the approved-report API and tested; full monthly rollup remains. |
| 12 | Báo cáo và Dashboard | IN PROGRESS | GC monthly score API output is wired; cross-process dashboard and Excel parity remain. |
| 13 | Xuất sáu workbook Excel | NOT STARTED | No Task 13 work recorded. |
| 14 | UI/UX | NOT STARTED | No Task 14 work recorded. |
| 15 | Bảo mật | IN PROGRESS | Read-only RBAC review and GC process-scope integration passed; repository-wide security acceptance remains. |
| 16 | SQL và hiệu năng | IN PROGRESS | Latest recorded isolated 400-write benchmark exceeds 3000 ms; no gate change. |
| 17 | E2E | NOT STARTED | Task 02 HTTP lifecycle is scoped GC integration, not full-system E2E acceptance. |
| 18 | Desktop và Office 2016 | NOT STARTED | No Task 18 work recorded. |
| 19 | Cách ly database test/main | IN PROGRESS | GC disposable MySQL test passed; repo-wide database isolation acceptance remains. |
| 20 | Chốt RC | IN PROGRESS | Draft checkpoint; final CI on final commit and merge checklist/rollback remain. |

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
