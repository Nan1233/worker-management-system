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
| 01 | Source verification | Accepted by Technical Lead | `4b70e9a5418d0bf0a7815b6d0048ebf27a114ef9` |
| 02 | Gia công (GC) | BLOCKED for business acceptance | Run identity, approval, concurrency and disposable DB verified. Pending handoff and training/score decisions. |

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
