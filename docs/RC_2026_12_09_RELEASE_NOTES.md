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
| 02 | Gia công (GC) | BLOCKED for business acceptance | Isolated GC regression and Task 02 checkpoint below |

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
