# Release Readiness Register — 2026-12-16

Independent of locked task acceptance (**SOURCE_CLOSED; IMPLEMENTATION_TASKS = 20/20; ACCEPTED_TASKS = 20/20; DO_NOT_RELEASE**). Final reviewed source HEAD `dd7d4aca3abb44ce1f82222d7159399db12f6422`; authoritative final evidence binding below. Release readiness 0/10; existing TEST public endpoints reachable, aligned candidate TEST deployment and verification NOT_RUN; MAIN not approved. The post-source-closure operational checkpoint below is authoritative for current R01–R10 status (all BLOCKED). No live mutations, publishing or deployment authorized by this register.

Baseline: acceptance 7d4afc3595636f7d335beb95e3b2b119f87140d8; integrated source 8aa572d8024cdf124ed04111dc7a89df3925056f; historical candidate 1256c7bf0abe7de9d8a5080e7034a37521d55f26. Integration branch starts at acceptance HEAD; no historical candidate replacement.

| Gate | Status | Requirement / acceptance | Evidence | Blocker / remediation / approval |
|---|---|---|---|---|
| R01 | IN_PROGRESS | Reconcile all branch changes, freeze aligned release candidate | MAIN 505ee58141600f07bb2d55e4baea09b0f94a0ea4; TEST 21b6608f9a1da9ff873c1420388ca7c14b5e7352; RC 38c53c74451d25563077dd68bb559cf7e68667de; PR396 open draft. Acceptance ahead/behind respectively MAIN 2976/74, TEST 1245/0, RC 621/4, historical candidate 621/15. | Compare API capped at 300 files; reconcile divergent trees and approve new candidate, rerun affected gates. No merge MAIN. |
| R02 | IN_PROGRESS | Verify canonical schema compatibility, operator-selected manual maintenance on disposable DB, preservation and recovery | Commit 033e606f fixes CAN/EP NULL binding; commit 5000bcbd adds ExcelJS round-trip gate; CI run 49810747428/job 153466829447 SUCCESS (132/132 tests); static canonical source audit 52 tables; migration audit docs/evidence/R02/r02-migration-audit.json | Live MAIN/TEST schema metadata, disposable DDL replay, historical data preservation and actual backup/restore remain NOT_EXECUTED; retain gate until independent operational evidence and approval. |
| R03 | BLOCKED | Six actual TiDB identity/grant/denial checks | docs/evidence/task19/live-verification-blocked.json | Both runtime credentials need authorized metadata-only execution; no grants/secrets changes. |
| R04 | IN_PROGRESS | Backend build, security, performance and safe dry-run on aligned source | RC 49784577137 backend and HTTP jobs; Task19 equivalent evidence | Revalidate integrated candidate, dry-run and actual binding readiness; no MAIN deploy. |
| R05 | IN_PROGRESS | Frontend production build, environment mapping, role/E2E regression | RC 49784577137 frontend build; Task17 historical E2E | Candidate-specific regression and TEST runtime pending. |
| R06 | IN_PROGRESS | Exact Setup/Portable, version/channel/feed/checksum and installed update lifecycle | desktop/electron/autoUpdate.cjs, updateChannel.cjs, SETUP_AUTO_UPDATE_TEST.md; historical Task18 synthetic evidence | No new aligned package or installed update proof. Source explicitly disables auto-install on quit and requires user confirmation; production beta override exists, review intended policy. Verify release metadata, assets, signatures and installed eligibility; owner distribution approval. |
| R07 | BLOCKED | Native Office2016, NAS ACL/disconnect, chooser and installed export/recovery | Task18 equivalent closure; historical LibreOffice metadata visibility failure retained | Native operational evidence pending; no equivalent release waiver. |
| R08 | BLOCKED | Authorized TEST deployment and isolated E2E | Historical disposable RC and Task17 E2E | R01/R02/R03/CI and TEST deployment/data cleanup authorization required. |
| R09 | IN_PROGRESS | Backup/restore, rollback, monitoring and incident drill | BACKUP_AND_RECOVERY_PLAN.md; historical Task18 synthetic rollback | Verify exact release recovery, operational alerts and owner operational approval. |
| R10 | BLOCKED | All mandatory gates, signing, artifact retention, distribution and release approvals | Locked task acceptance only | All release blockers remain; no MAIN deployment/publication. |

Retain SX3 score NULL, CAN/EP activation OFF, business mapping D7/F/G/H, cross-day occupancy and gc_work_type historical release blockers until independently reconciled; do not infer activation approval from task acceptance. Historical Task18 candidate binary evidence cannot certify a new candidate. R02.2 CI run 49810747428/job 153466829447 passed on commit 976e184c with 132/132 tests, including isolated backend startup and ExcelJS workbook fixture read-back. This does not certify live schema, database integration, TiDB contention, production Excel, backup or restore. Other inherited RC evidence remains scoped to its original source.

## Migration execution plan (Database-first; not authorized for live execution)
The canonical schema and its compatibility contract define the baseline. The historical manifest records past migration identifiers; it is not a runner input, current file inventory or deployment sequence. Do not restore missing historical SQL or register manual files merely to match the manifest. SQL retained in backend/migrations is operator-only reference or maintenance material, never runtime/build input. In particular, 060_remove_product_aliases.sql is destructive maintenance requiring backup and compatible deployed code; 067_manual_idempotency_lookup_indexes.sql is manual index maintenance requiring structural validation. Inventory canonical schema and actual TEST/MAIN metadata read-only only with separate authorization; establish prerequisites and exact operator-selected delta separately per environment. Validate on a disposable clone first, including second application, schema compatibility, row-count/NULL/zero and historical approved/pending preservation checks. For 067 validate generated-column expressions and index definitions before skipping DDL. Stop on mismatch. Require verified backup and restore drill before operator-approved live maintenance; DDL may auto-commit, so do not promise transaction rollback. Record schema fingerprints and restore procedure. No live SQL executed. R02 remains IN_PROGRESS until evidence and approvals are complete.

## Update investigation
Current updater checks after 8 seconds and every six hours, only packaged non-portable/non-store apps. Download and installation require confirmation; closing the app does not install. TEST beta feed and higher semver required. These are source observations, not a diagnosis of the user's installed binary. Next inspect release metadata and exact installed identity, then isolated package lifecycle.

## R02.8 execution checkpoint

| Requirement | Tested SHA | CI run / job | Actual | Source status | Runtime / operational limits |
|---|---|---|---|---|---|
| T06 GC attendance fixture | ce19098127cab92c8a71cbceda2f059e642266a6 | 49822027550 / 153506724293 | Technical Lead supplied: 495/507 pass, 12 fail, 0 skipped; GC regression pass | IMPLEMENTED; candidate frontend FAIL | Theme/build and operational E2E not established |
| T03 updater | 85bdfb355e3d2ccf5cea241dc49b671c03248919 | 49816033152 / 153485454749 | 19/19 pass, 0 fail/skip | SOURCE_VERIFIED | Installed update NOT_EXECUTED |
| R02 backend regression | 976e184cfe099eb066fe82c8e3c287e41328f314 | 49810747428 / 153466829447 | 132/132 pass | SOURCE_VERIFIED for tested scope | Live DB and recovery NOT_EXECUTED |

CAN/EP: activation default OFF; backend test-only opt-in. Frontend payload intentionally omits clock fields on create/edit. Do not restore unconditional timestamp submission. Enabled-context writer and historical preservation verification remain open. No gate promotion. T01 IMPLEMENTED; T02 IN_PROGRESS; T03 SOURCE_VERIFIED; T04 SOURCE_VERIFIED; T05 IN_PROGRESS; T06 IN_PROGRESS; T07 IN_PROGRESS; T08 IN_PROGRESS; T09 IN_PROGRESS; T10 TODO. Source completion and executable verification denominators NOT_ESTABLISHED. Release readiness 0/10; DO_NOT_RELEASE.

## T04 static safety evidence

T04 SOURCE_VERIFIED at tested SHA `8a8697b33afe4589a5e0d0248205a191d3e88c54`, run 49828662704/job 153530414670, step 7: 10 tests, 10 PASS, 0 FAIL, 0 SKIPPED. Static inventory only: 44 historical entries, 7 listed SQL, 2 unlisted operator SQL, 37 absent historical entries. No SQL executed. Fingerprints supplement limited lexical classification; no live replay or release gate promotion. T09 implementation and fixture CI added at 9adb301391099da6ce68cea3a2045263d444098b; fixture verification recorded below. R02/R09 remain IN_PROGRESS; release readiness 0/10.

## T05 and T09 executable evidence

Technical Lead verified T05 at SHA `e2b73151336f39b44ace6c7a08da4cf9278936c9`, run 49841284112/job 153575304774: 158/158 PASS, 0 FAIL, 0 SKIPPED, including five new T05 regressions. At SHA `93ec1654c3d52c538b5cf418e12dcd67cd38497e`, run 49843348265/job 153582588580: 160/160 PASS, 0 FAIL, 0 SKIPPED, including two additional edit-lock regressions. Counts are cumulative, not additive. T05 IN_PROGRESS: endpoint-level authorization, ownership, escalation and remaining security audit open.

Technical Lead verified T09 at SHA `c47db424c54899472983305b2845ba752302199a`, run 49830191888/job 153535787872: 153/153 PASS including 11 T09 tests and 10 T04 tests. T09 IN_PROGRESS: synthetic recovery evidence only; actual restore, operational recovery and remaining fixture coverage not established. T04 remains SOURCE_VERIFIED for static scope only. No release gate promotion.


## Autonomous continuation checkpoint — 2026-12-16 16:30 UTC+7

Integration branch HEAD verified at `f24e94955882934cba0eff29e0031b0d38e8991e`. No database credentials were present in the isolated CI job; no MAIN/TEST DB, deployment, publication, installer or activation action was performed.

### T05 authorization evidence
- Prior CI run `49845180225`, job `153589104946`, exact tested commit `304b7e34911640c411339e9d8926a67e8d5fc487`: SUCCESS.
- `backend/tests/full-authorization-audit.test.cjs`: 15/15 PASS, 0 FAIL, 0 SKIPPED. The three newly added tests passed: production detail ownership/process scope; persisted-ID bulk approval scope; production report route authentication/role/permission/edit-lock contracts.
- This suite contains static source contract assertions, not route-level adversarial execution. T05 remains IN_PROGRESS. Missing evidence includes full behavior tests for reject/delete, proposal replay and ownership, export job cross-user access, lock expiry/ownership, and approve/reject/edit/delete race + rollback side-effect assertions.

### T08 implementation checkpoint
- `backend/services/productionReconciliationService.js` — pure, read-only comparison contract for report rows, machine lines, defects, deductions, physical events, accounting snapshots, monthly summaries and Excel rows. Emits keyed MISSING, UNEXPECTED, DUPLICATE, VALUE_MISMATCH and NULL_MISMATCH findings; rejects non-numeric values instead of coercing.
- `backend/tests/production-reconciliation.test.js` — six synthetic fixture regressions, including clean fixture, missing/duplicate report, missing machine event, NULL-vs-zero, defect/deduction/accounting/Excel drift, and invalid numeric input.
- CI step added to `.github/workflows/r02-database-first.yml`.
- Commit sequence: `fa46e74177bce75e0fe83660b673629155d4a884`; `ab3dab8dc0732cce6a751912e73985f200ce1773`; `f24e94955882934cba0eff29e0031b0d38e8991e`.
- CI run `49846647866`, job `153594382648`, exact SHA `f24e94955882934cba0eff29e0031b0d38e8991e`: SUCCESS. T08 fixture test 6/6 PASS, 0 FAIL, 0 SKIPPED. The other 20 workflow steps also completed successfully.
- T08 remains IN_PROGRESS: the new service is a fixture-driven pure contract, not yet wired to authoritative database snapshot readers or the actual Excel workbook extraction/read-back path. No production reconciliation was run and no source data was modified.

### T09 carried evidence
- Run `49846647866` includes `database-free-recovery.test.js`: 11/11 PASS, 0 FAIL, 0 SKIPPED.
- This remains synthetic verification. Actual disposable database restore and operational recovery are NOT_EXECUTED.

### Readiness and blockers
- T01 IMPLEMENTED; T02 IN_PROGRESS; T03 SOURCE_VERIFIED; T04 SOURCE_VERIFIED; T05 IN_PROGRESS; T06 IN_PROGRESS; T07 IN_PROGRESS; T08 IN_PROGRESS; T09 IN_PROGRESS; T10 TODO.
- Source Readiness remains 2/10 (no task newly meets full closure criteria); Release Readiness remains 0/10; DO_NOT_RELEASE.
- Remaining T08: add safe canonical snapshot adapter and actual workbook fixture read-back integration. Remaining T05: behavior-level route/controller/service tests for all named sensitive actions. T06: API-to-summary-to-Excel shared-event end-to-end proof and capacity/time-boundary cases. T07: native Excel/atomic overwrite/partial failure operational tests. T09: injected process interruption and actual disposable restore proof.


### T05 endpoint coverage matrix — source-traced, behavior evidence outstanding

| Endpoint family | Methods / action | Role boundary | Ownership / process scope | Status / concurrency boundary | Evidence gap |
|---|---|---|---|---|---|
| Pending report detail | GET `/api/production-temp/:id` | admin/admin_ops/manager/lead/worker | Worker ownership; manager/lead `canManageReport` | Pending or approved detail lookup | HTTP IDOR matrix not run in isolated CI |
| Pending report mutation | PUT/DELETE `/api/production-temp/:id` | Worker/manager/lead; admin_ops pending edit denied | Worker entry permission + lead pending scope; delete permission | Pending edit path; notification middleware | Cross-worker, cross-process, and race behavior require disposable HTTP DB |
| Pending review | POST approve / approve-selected / reject-selected | admin/admin_ops/manager/lead + REPORT_APPROVE | `assertReviewProcessesScope` resolves process from persisted report IDs | Batch service transaction, stale selection/version checks | HTTP mixed-scope batch and concurrent reject/edit/delete not executed |
| Approved report detail | GET `/api/production/:id` | Worker or management roles with corresponding permission | Worker ownership; manager/lead/admin_ops process scope | Read approved report and audit view | HTTP IDOR and forged worker_id tests not run for approved detail |
| Approved report mutation | PUT/DELETE `/api/production/:id`; restore version | Management roles + edit/delete permissions | Update service and delete transaction assert process scope from locked row | Required reason, expected_updated_at, edit lock; delete row lock and transaction | Failure injection for rollback and simultaneous edit/delete/restore remains |
| Edit proposals | GET/POST/PUT/DELETE `/api/production-temp/edit-proposals`; POST review | admin/manager/lead + REPORT_APPROVE | `canManageReport` checks report process; review locks proposal row | Only pending proposal may update/delete/review; review uses transaction and SELECT FOR UPDATE | Cross-user proposal ownership policy and replay/race HTTP tests outstanding |
| Excel jobs | POST/GET `/api/reports/export-excel/jobs`; GET status/download | admin/admin_ops/manager/lead + REPORT_EXPORT | Creation checks requested process(s); read requires requester identity (or admin) and rechecks current process scope | Download only completed job; file path/type/size checked | Cross-user job IDOR and scope revocation tests outstanding |

The current `full-authorization-audit.test.cjs` is a source-contract suite (15/15 PASS), not proof of all runtime behaviors above. The real HTTP integration harness requires a disposable `ktc_it_*` database and was not enabled in the isolated CI workflow because no database configuration was present. Do not promote T05 to SOURCE_VERIFIED until the behavior-level cases and rollback/race checks are executed in an authorized disposable environment.


## Verified continuation — 2026-12-16 16:35 UTC+7

### Exact CI results
- `49845180225` / job `153589104946` / SHA `304b7e34911640c411339e9d8926a67e8d5fc487`: SUCCESS. T05 source-contract suite 15/15 PASS, 0 FAIL, 0 SKIPPED.
- `49847133775` / job `153596079565` / SHA `09013ef84b43b0626f705d7e715356b80a3c5fe5`: SUCCESS. T09 combined recovery suites 33/33 PASS, 0 FAIL, 0 SKIPPED. T05 source-contract suite 15/15 PASS, 0 FAIL, 0 SKIPPED.
- `49847484310` / job `153597325170` / SHA `0d49e6f7bbd3c5da3becf29251077303aa6c0ff9`: SUCCESS. T09 33/33 PASS; T08 reconciliation fixture 6/6 PASS.
- `49847644645` / job `153597902465` / SHA `9b4961e1d3496ee03ba260d40718ea2504170232`: SUCCESS. T09 33/33 PASS; T08 6/6 PASS. (Run/job IDs are not used as a substitute for the latest exact-SHA run below.)
- `49847661560` / job `153597962872` / SHA `d3f9a57e49586d9cb80fb6e0ea9b262eb0527452`: SUCCESS. T05 15/15 PASS; T09 33/33 PASS; T08 7/7 PASS; 0 failures and 0 skipped in each suite. All workflow steps completed successfully.

The two earlier T08 runs `49847265148` and `49847286979` failed only in the duplicate-finding test assertion, which still expected the pre-normalized dataset label. The test expectation was corrected; exact-SHA run `49847661560` proves the corrected 7-test suite passes. Do not count the failed runs as successful evidence.

### T09 source changes and limits
- `disasterRestoreStateStore.js` now exposes exclusive state creation and atomic state replacement; restore orchestrator uses these functions.
- `f16-disaster-restore-cutover.test.js` adds four failure-injection tests: duplicate restore ID, partial temp write, rename failure, and repeatable retry after interruption.
- Tested SHA `d3f9a57e49586d9cb80fb6e0ea9b262eb0527452`; run `49847661560`: combined recovery 33/33 PASS.
- No actual DB restore, no disposable DB target verified, no operational cutover/rollback. T09 remains IN_PROGRESS.

### T08 source changes and limits
- Added aggregate duplicate detection for monthly summary and Excel rows, with variance findings carrying canonical identity.
- Tested SHA `d3f9a57e49586d9cb80fb6e0ea9b262eb0527452`; run `49847661560`: 7/7 PASS.
- The two earlier failed runs were corrected and superseded by this exact-SHA passing run.
- Still no canonical DB snapshot adapter or real Excel workbook parser/read-back integration. No real report data was read or modified. T08 remains IN_PROGRESS.

### T05 endpoint matrix and closure limits
Coverage matrix is recorded above for pending detail/edit/review, approved detail/edit/delete/restore, proposals and export jobs. The existing suite verifies source contracts, not runtime route behaviors. The disposable HTTP harness is gated on an isolated `ktc_it_*` database; CI had no DB credentials and correctly confirmed `DATABASE_CONNECTION_SECRETS_ABSENT`. Cross-user export job IDOR, proposal ownership/replay, reject/delete behavior, lock expiry/ownership, race conditions and transaction rollback side effects remain unexecuted. T05 remains IN_PROGRESS.

### Final checkpoint status
Branch HEAD at the time of this checkpoint: `d3f9a57e49586d9cb80fb6e0ea9b262eb0527452`; documentation update follows separately. T01 IMPLEMENTED; T02 IN_PROGRESS; T03 SOURCE_VERIFIED; T04 SOURCE_VERIFIED; T05 IN_PROGRESS; T06 IN_PROGRESS; T07 IN_PROGRESS; T08 IN_PROGRESS; T09 IN_PROGRESS; T10 TODO. Source Readiness 2/10; Release Readiness 0/10; DO_NOT_RELEASE. CAN/EP activation OFF; SX3 score NULL. No live database access, deployment, merge, publishing or installer release.

## T08-D1 continuation checkpoint — 2026-12-17

Exact tested SHA `29d23c13167162af6239689685b87211749457df`: Security HTTP run 49989300177 SUCCESS (workflow conclusion verified; individual test counts not established). R02 run 49989300143 IN_PROGRESS at inspection. No C6b/C6c promotion pending exact regression results. Canonical reader now validates report extra_data and line detail JSON before permissive accounting and reads persisted line defects for all processes in canonical mode; legacy display filtering remains unchanged. Regression added, not yet verified. Canonical builder, independent accounting/monthly summary and production caller remain SOURCE_GAP. T08 IN_PROGRESS; Source Readiness 2/10; Release Readiness 0/10; DO_NOT_RELEASE. No live database or deployment action.


## Owner decision — EP approved quantity edit — 2026-12-17

Owner confirms EP approved quantity edit is not supported. Keep application source and acceptance gates unchanged. `EP_APPROVED_QUANTITY_EDIT_CONTRACT_BLOCKED` remains OPEN; HTTP 422 `MACHINE_LINES_EDIT_NOT_SUPPORTED` is consistent with current service restriction. Historical Task08 approved note edit/restore evidence is not quantity edit evidence. CAN and EP independent nonzero deduction evidence retained (runs 50031350172 and 50037257935, Owner-confirmed). Original timestamp suite not FULL PASS. See KTC_FINAL_20_TASK_ACCEPTANCE.md decision at f01c6c984890fd1f777a55cc3b4cd50959f5efbc. No new tests executed, no gate relaxation or release approval. FAST unchanged. SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE; CAN/EP OFF, SX3 NULL, 53 Excel columns, PR Draft.


## Candidate FAST acceptance — 2026-12-17
Exact tested SHA `56e0bf047255c9c1855aa04d4411216bbd5a6a08`, standalone push run 50050604419 SUCCESS, run_started_at 12:15:48Z, updated_at 12:16:19Z, official 31s <=35s PASS (internal <=30s unmet). Core job 154295740248: backend159, FE65, Desktop75 PASS/4 historical skips, CI15 PASS, zero failures; TypeScript exit0. Lint job 154295740776 exit0, wall20.30s. Exact full cache 85290668 bytes and lint cache 12441983 bytes restored; no cold install. Compared to run 50012570388 (48s), lint runner initialization marker moved from +22.5s to +5.4s; runtime/scope 3.108s to 0.223s, lint execution 13.79s to 20.30s. Core TS17s unchanged. Runner allocation/setup variability dominates observed difference; no causal source speedup or stable SLA claimed. Feedback and scope scripts byte-identical to 8c0fa532; current workflow includes cold lint audit upload scope guard. No rerun or new executable changes in this review. FAST_PERFORMANCE_CLOSED for measured candidate criterion; retain EP_APPROVED_QUANTITY_EDIT_CONTRACT_BLOCKED, SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE. CAN/EP OFF, SX3 NULL, 53 columns, PR Draft. Documentation-only follow-up does not constitute a new exact-SHA runtime result.


## FAST candidate evidence — 2026-12-17

`FAST_PERFORMANCE_CLOSED` for measured candidate source `56e0bf047255c9c1855aa04d4411216bbd5a6a08`: standalone push run 50050604419 attempt 1 SUCCESS, run_started_at 12:15:48Z, updated_at 12:16:19Z, official 31s <=35s (internal 30s not met). Core job 154295740248 and lint job 154295740776 SUCCESS; 159 backend +65 frontend +75 Desktop +15 CI contracts =314 PASS, 0 FAIL, 4 historical Desktop skips, TypeScript and full ESLint PASS. Exact full V2 and lint closure cache hits; lint integrity PASS; no clean install or cache save on this run. Runtime/scope core 0.212s lint 0.223s; backend11s FE unit8s Desktop16s TS17s lint20.30s. Latest source change only scopes cold lint audit upload to frontend; no causal claim for timing variance. No new optimization or rerun in this audit; warm evidence is not a stable SLA or cold-cache timing guarantee. Existing fallback and acceptance gates retained. EP_APPROVED_QUANTITY_EDIT_CONTRACT_BLOCKED remains OPEN per Owner; original timestamp suite not FULL PASS. SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE; CAN/EP OFF, SX3 NULL, 53 columns, PR Draft. No merge/deploy/publish/live DB.


## Owner-authorized EP contract reconciliation — 2026-12-17
Owner explicitly confirms EP approved quantity edit is unsupported and authorizes replacing the incompatible success expectation with HTTP 422 MACHINE_LINES_EDIT_NOT_SUPPORTED plus persisted immutability verification. No alternative correction procedure has been specified; do not invent one. Approved note edit/restore and pending quantity edit remain supported within existing permissions. Criterion 13 historical acceptance remains scoped to note edit/restore; the new rejection regression is pending CI, not a new PASS. Regression commit 3f6cee1219c54ce44ab44b828e87274a5d19afae; isolated disposable workflow 73a5b3cde620ca9270fdb164f9956ea47e75a19a. No application source change. Prior contradictory requirement for successful EP approved quantity edit is superseded by this explicit Owner decision, not silently waived. EP contract definition resolved; runtime acceptance remains pending until rejection evidence is verified. FAST_PERFORMANCE_CLOSED unchanged (31s run 50050604419); retain all release gates, CAN/EP OFF, SX3 NULL, 53 columns, PR Draft, SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE.


## Final evidence sign-off checkpoint — 2026-12-18
Reviewed HEAD `9c7a2e5c66b9b4db0a19c7db82ee6f3347ecc812`. GitHub API independently confirms all seven runs completed SUCCESS:
| Gate | Run | Exact tested SHA | Result |
|---|---|---|---|
| R02/T08 | 50073740947 | 3f6cee1219c54ce44ab44b828e87274a5d19afae | SUCCESS; T08, canonical schema and final DB configuration guard steps SUCCESS; raw TAP final groups 42/42 and 7/7, no fail/skip |
| Timestamp persistence | 50075119007 | d242f3dc0a54d56d57ac07c0f0ab48e9754781d6 | 9/9 per Technical Lead |
| Timestamp regression | 50075131229 | 36be8048d250afcc07700bd598f38a0e7d626b69 | 9/9 per Technical Lead |
| EP independent deductions/NULL/overnight | 50075174003 | d57065f5e48ab6a9674cfc5dbc0a1444dea7d480 | 2/2 per Technical Lead |
| CAN independent deductions | 50031350172 | f1c8d03ca4ad0ebfba0d84c76c712e0060a50b36 | PASS |
| EP approved rejection | 50073765688 | 73a5b3cde620ca9270fdb164f9956ea47e75a19a | PASS; Owner HTTP 422 contract |
| FAST | 50050604419 | 56e0bf047255c9c1855aa04d4411216bbd5a6a08 | 31s <=35s |
FAST-to-reviewed delta: 24 commits, 0 application files, 2 regression, 4 workflow, 5 documentation files. R02-to-reviewed delta 11 commits, only regression/workflow/docs. Last EP tested SHA to reviewed HEAD: two workflow label-only changes. No reruns required for these deltas. EP_CONTRACT_RESOLVED; timestamp and deduction regression gates PASS; FAST_PERFORMANCE_CLOSED; R02 source regression SUCCESS (not live R02 release readiness). Historical IMPLEMENTATION_TASKS=20/20 and ACCEPTED_TASKS=20/20 retained, Task18/19 ACCEPTED_EQUIVALENT. Candidate criterion-level binding remains incomplete for changes since historical integrated SHA 8aa572d8024cdf124ed04111dc7a89df3925056f (176 commits, includes frontend/E2E, updater and backend changes); candidate frontend/E2E/updater/performance official evidence exact SHA mapping not independently recovered in this checkpoint. Workflow listing endpoint rejected by connector. Do not assert new candidate 20/20 or SOURCE_CLOSED solely from seven runs. SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE. No alternative EP correction workflow specified. CAN/EP OFF, SX3 NULL, Excel 53 columns, PR Draft; all live/native/deployment/signing and release readiness gates unchanged. Documentation follow-up commits are not tested SHAs.

## Final candidate evidence binding — authoritative source sign-off — 2026-12-18

**Reviewed HEAD (before documentation-only sign-off): `dd7d4aca3abb44ce1f82222d7159399db12f6422`** on `release/integration-2026-12-16`. This checkpoint supersedes prior candidate SOURCE_CLOSURE_PENDING statements, stale task-disposition tables and historical open implementation blockers, not the evidence or independent operational release blockers. Source acceptance is impact-based under the Owner's existing locked 20-task policy; no new task, contract, waived mandatory test or new runtime execution is claimed.

### Candidate evidence provenance (exact tested SHA; not the documentation HEAD)

| Evidence key / scope | Exact tested SHA | Run / job and independently verified result |
|---|---|---|
| C — desktop updater | `5e34f363af0494ff203b57d7507e857a8b9b2b13` | 49995037592 / 154107537848 SUCCESS; syntax and 19/19 TAP PASS, 0 fail/skip/cancel; updater, beta version resolution, beta manifest, bundled frontend |
| C — mobile E2E | `5e34f363af0494ff203b57d7507e857a8b9b2b13` | 49995037592 / 154107538074 SUCCESS; discovery and actual execution 56/56 (38 base, 1 GC lifecycle, 2 MAI/DO, 3 GC parity, 3 inspection, 3 XLBV/SX3, 2 CAN/EP, 3 access, 1 touch), all 9 result gates expected count, unexpected=flaky=skipped=0 |
| C — targeted workbook E2E | `5e34f363af0494ff203b57d7507e857a8b9b2b13` | 49995037592 / 154107538126 GC 3/3, 154107537973 inspection 3/3 plus affected manager cache/pagination 20/20, 154107537502 XLBV/SX3 3/3 SUCCESS |
| C — official performance 1 | `5e34f363af0494ff203b57d7507e857a8b9b2b13` | 49995037592 / 154107537911 SUCCESS; p95 1744, p99 1768, max 1790 ms |
| C — official performance 2 | `5e34f363af0494ff203b57d7507e857a8b9b2b13` | 49995037592 / 154107538079 SUCCESS; p95 2139, p99 2177, max 2188 ms |
| C — official performance 3 | `5e34f363af0494ff203b57d7507e857a8b9b2b13` | 49995037592 / 154107538104 SUCCESS; p95 2220, p99 2234, max 2295 ms |
| F — frontend verification | `e176fbe8553b4eb63adc9a7854d58469652d079c` | 49996161722 / 154111216263 SUCCESS; version integrity 2/2 + frontend 507/507, zero fail/skip/cancel, lint, typecheck, theme, production build and bundle validation |
| S — security HTTP | `9a85978fb9cee474806d7d5771f401221a0b3089` | 49991396300 / 154095720685 SUCCESS; 20/20, zero fail/skip/cancel; task19-specific non-selected jobs not claimed as PASS in this run |
| P — FAST | `56e0bf047255c9c1855aa04d4411216bbd5a6a08` | 50050604419 / 154295740248 core, 154295740776 lint SUCCESS, official 31s <=35s; 314 pass, 0 fail, four historical Desktop skips only, no new skip; warm measurement, not cold/stable SLA |
| R — R02 backend and T08 | `3f6cee1219c54ce44ab44b828e87274a5d19afae` | 50073740947 / 154375778302 SUCCESS; static, database-first, migrations, access/session, edit/authorization, recovery/startup, GC accounting/snapshot, retry/fingerprint, CAN/EP, Excel round-trip; reconciliation 42/42, schema 7/7, final DB configuration guard SUCCESS |
| TS-P — timestamp persistence | `d242f3dc0a54d56d57ac07c0f0ab48e9754781d6` | 50075119007 SUCCESS, 9/9 |
| TS-R — timestamp regression | `36be8048d250afcc07700bd598f38a0e7d626b69` | 50075131229 SUCCESS, 9/9 |
| CAN-D — CAN independent deduction | `f1c8d03ca4ad0ebfba0d84c76c712e0060a50b36` | 50031350172 SUCCESS |
| EP-D — EP independent deduction | `d57065f5e48ab6a9674cfc5dbc0a1444dea7d480` | 50075174003 SUCCESS, 2/2; NULL and overnight, independent worker/machine deductions and identity |
| EP-422 — EP approved rejection | `73a5b3cde620ca9270fdb164f9956ea47e75a19a` | 50073765688 SUCCESS; HTTP 422 MACHINE_LINES_EDIT_NOT_SUPPORTED, persisted immutability, Owner-approved contract |

The overall conclusion of run **49995037592 remains FAILURE** (historical FAST core job 154107537986 and frontend job 154107538014 failed). Only the individually successful jobs above are inherited; these two failed criteria are superseded by standalone P and F at their own exact tested SHAs. The checkout SHA for all C jobs was verified from actual logs, not the runner-image commit. All three official performance measurements used 400 authenticated concurrent workers, pool 20, 400 HTTP 201 and 400 persisted each, 0 failures/timeouts/missing/duplicates/unexpected/mismatches; max gate 3000 ms unchanged. Conditional Excel/ramp/profile steps not selected in the official write-burst lane are not counted as skipped required tests or as performance PASS for those other modes.

### Impact binding
- Historical integrated acceptance `8aa572d8024cdf124ed04111dc7a89df3925056f` (49784577137 / 153376364043, aggregate 153377259923) is retained. Compare to C: 122 commits ahead, 0 behind, 57 changed paths. Application changes all predate C: CAN capacity transaction; startup/schema; static migration safety and disaster recovery; GC accounting; common monthly and monthly Excel; reconciliation adapters/service; desktop autoUpdate; frontend version integrity script and WorkerStatistics. The other changes were regressions, workflow and documentation. Original unaffected criteria inherit historical results, affected paths use the scoped evidence above.
- Compare C -> F: 5 commits, 9 regression files only (8 frontend, 1 backend dashboard contract). No source, E2E spec, updater or load-workflow changes. Reviewed assertion deltas: duration-only CAN/EP frontend with activation OFF intentionally omits hidden clocks without overwriting stored intervals; explicit interval helper validates overnight and malformed inputs; actual timestamp persistence under enabled/test context is verified by TS-P/TS-R. Version, validation focus, GC label and save guard tests match the existing source; dashboard cache freshness is asserted behaviorally. No new relaxation by this sign-off.
- Compare F -> reviewed HEAD: 52 ahead, 0 behind; 15 files (6 workflows, 4 backend regression, 5 docs), **zero frontend or application source files**. Compare C -> reviewed HEAD: 57 ahead, 0 behind; 23 files (6 workflows, 12 regression, 5 documentation), **zero application source, unchanged E2E specs, desktop updater, performance harness and official gate**. Thus C's five specifically requested successful jobs and targeted parity jobs remain applicable. New/different regression contracts have F/R/TS-P/TS-R/CAN-D/EP-D/EP-422 coverage. Compare S -> reviewed HEAD: 62 ahead, 0 behind, no application source; task15 security job retained, R revalidates session, authorization, startup. Compare P -> reviewed HEAD: 27 ahead, 0 behind; 11 files (4 workflows, 2 regression, 5 docs), 0 application source.
- No broad CI rerun is required; no claim of one aggregate SUCCESS at the reviewed documentation SHA. All historical failures, skips and Owner decisions remain visible in preceding evidence checkpoints.

### Locked 20-task acceptance impact matrix
Original requirements and historical tested SHAs remain in the Master Task Register, individual task acceptance records and the dossier's locked task index. Evidence keys above bind affected criteria to exact tested source and CI/job; all other criteria inherit their accepted historical evidence.

| Original task | Affected requirement / candidate evidence binding | Final source acceptance |
|---|---|---|
| 01 | Source/build/structure: R static/schema/startup, F full production build, C updater syntax/bundle, P full core/lint; historical full RC source | CLOSED |
| 02 | GC lifecycle/shared event, accounting/UI/export: R GC monthly, snapshot, edits/concurrency/retry and round-trip; C GC lifecycle/parity, F/P | CLOSED |
| 03 | MAI multi-machine, shared export/entry lifecycle: C MAI/DO workbook and browser flows, R export/reconciliation/duplicate and edit guards, F | CLOSED |
| 04 | DO single-machine/historical rates, shared export: C MAI/DO parity and official DO write burst; R export/reconciliation; F | CLOSED |
| 05 | K1 inspection lifecycle and workbook: C inspection parity/cache/pagination plus mobile flows, R round-trip/reconciliation and access/edit; F | CLOSED |
| 06 | K2 inspection lifecycle and workbook: C inspection parity/cache/pagination plus mobile flows, R round-trip/reconciliation and access/edit; F | CLOSED |
| 07 | CAN capacity, timestamps/NULL/overnight, independent deductions, decimal accounting/export: R concurrency/validation/authorization and Excel/T08, TS-P/TS-R/CAN-D, C CAN/EP parity, F; activation OFF | CLOSED |
| 08 | EP integer/lifecycle and capacity, independent deductions/NULL/overnight, approved note edit/restore and rejection of unsupported approved quantity edit: R, TS-P/TS-R/EP-D/EP-422, C CAN/EP parity, F; activation OFF | CLOSED |
| 09 | XLBV authorized mapping/export: C XLBV/SX3 parity, R round-trip/reconciliation, F | CLOSED |
| 10 | SX3 operations/export only: C XLBV/SX3 parity, R round-trip/reconciliation; score NULL per Owner | CLOSED |
| 11 | GC monthly independent machine/worker hours, deductions and snapshots: R accounting/snapshot/T08, C mixed GC KPI workbook parity, F/P | CLOSED |
| 12 | Approved-only dashboard/plan parity and cache: R GC/accounting/reconciliation, C mixed dashboard and inspection manager cache/pagination, F/P including revised contract | CLOSED |
| 13 | Six workbooks, 53 columns, formulas/STT/reports/identity and round-trip: R Excel and T08 42/42, C all process workbook parities, historical six-workbook acceptance | CLOSED |
| 14 | UI/UX/recovery, WorkerStatistics and mobile: F lint/typecheck/full 507/507/theme/build, C full 56/56 browser scenarios/touch, R recovery | CLOSED |
| 15 | Authorization/scope/session/revocation: S 20/20 HTTP, R authorization audit, access/session, approved-edit queue/concurrency, C roles/access | CLOSED |
| 16 | 400-worker max <=3000ms, pool20, official 3/3 and FAST <=35s: C three official jobs; P 31s core/lint; no production SLA inferred | CLOSED |
| 17 | E2E lifecycle/mobile and 56 scenarios: C single candidate mobile job 56/56, all groups zero skip/flaky/unexpected; C scoped parity and F | CLOSED |
| 18 | Historical equivalent OF01–10 remains accepted; affected updater/bundled frontend C 19/19, workbook R/C; exact new native installer/Office/NAS NOT certified | CLOSED / ACCEPTED_EQUIVALENT |
| 19 | Historical EQ19 10/10 retained; startup/schema/security/recovery impact R and S; six actual TiDB checks remain NOT_EXECUTED | CLOSED / ACCEPTED_EQUIVALENT |
| 20 | Historical integrated gate and aggregate PASS retained; affected scopes revalidated by the independent C/F/S/P/R/TS-P/TS-R/CAN-D/EP-D/EP-422 results, not by the failed overall 49995037592 conclusion | CLOSED |

**FINAL SOURCE ACCEPTANCE: IMPLEMENTATION_TASKS = 20/20; ACCEPTED_TASKS = 20/20; SOURCE_CLOSED; FAST_PERFORMANCE_CLOSED; DO_NOT_RELEASE.** No remaining mandatory original source-acceptance criterion requires a new run. Final reviewed source is the SHA above; subsequent sign-off commits modify documentation only and are not new tested SHAs.

**Release readiness remains 0/10 / PRODUCTION_RELEASE_READY BLOCKED.** R02 source regression acceptance is not live canonical/deployed schema or operator-selected DDL/recovery verification. Task18/19 equivalents do not promote release/native/live states. Preserve actual TiDB TEST/MAIN identity, grants, cross-database denial NOT_EXECUTED; native Office2016/NAS/installer and update/rollback, signing, distribution, authorized TEST, MAIN approval, operational recovery and R01–R10 release gates unchanged. No new activation, release artifact, merge, deployment, publication, force push, MAIN or real database access. **CAN/EP OFF · SX3 NULL · Excel 53 columns · PR396 Draft · DO_NOT_RELEASE.** Development in the original 20-task scope stops at SOURCE_CLOSED.

## Post-source-closure release readiness execution — 2026-12-18 (authoritative operational checkpoint)

Reviewed integration HEAD `0180cfe5411438b00602f2810d1a6540a2a65f33` (exact match to Owner baseline). All three acceptance documents were read at that HEAD; SOURCE_CLOSED, 20/20, Task18/19 ACCEPTED_EQUIVALENT, CAN/EP OFF, SX3 NULL and 53 Excel columns are unchanged. PR396 is open, draft=true, merged=false, head `fix/release-candidate-2026-12-09` at `38c53c74451d25563077dd68bb559cf7e68667de`, base test. No source/workflow delta after accepted HEAD before this review. This is operational readiness, not a new source acceptance, task or deployment approval.

### New read-only evidence

**R01 — branch and protection verification.** GitHub Compare against reviewed integration HEAD was capped at 300 files for each reference. Independently obtained complete recursive Git trees (all truncated=false) and compared exact path/blob/mode non-tree entries, without attempting merge or resolving divergent business changes. Integration tree `ce8089c5ac1763f38f6af33ac109ea42edcfdc94`, 2,273 non-tree entries. Counts below are snapshot differences (relative to reference: added/removed/modified in integration), not merge conflicts or counts of commits.

| Reference | Exact SHA | Integration ahead/behind | Non-tree paths in reference | Added / removed / modified | Total differing paths |
|---|---|---:|---:|---:|---:|
| MAIN | `505ee58141600f07bb2d55e4baea09b0f94a0ea4` | 3155/74 | 1644 | 687/58/539 | 1284 |
| TEST | `21b6608f9a1da9ff873c1420388ca7c14b5e7352` | 1424/0 | 1764 | 509/0/339 | 848 |
| RC (PR396 head) | `38c53c74451d25563077dd68bb559cf7e68667de` | 800/4 | 1876 | 397/0/189 | 586 |
| Historic Task18 candidate | `1256c7bf0abe7de9d8a5080e7034a37521d55f26` | 800/15 | 1908 | 368/3/119 | 490 |

All trees untruncated; tree-level inventory VERIFIED, reconciliation/freeze of aligned release candidate NOT completed. MAIN branch API explicitly reports protected=false; TEST protected=true. Repository ruleset list and rule 29075216 detail show ACTIVE enforcement only on refs/heads/test (deletion, non-fast-forward, PR and required checks). MAIN detailed branch protection endpoint returned HTTP 403 (integration lacks administration access). Consequently MAIN=PROTECTED invariant is **NOT VERIFIED / observed protected=false**; Owner/admin must independently confirm and restore required protection under separate authorization. No ref, ruleset, settings or protection changed.

**R02/R04/R05/R08 — existing runtime public read-only probe (no deployment, no authentication).** Browser directly observed old TEST public endpoints on 2026-12-18:
- `https://ktc-be-test.nan978971.workers.dev/api/health/live`: success=true, service=ktc-api, status=live, version=unknown.
- `https://ktc-be-test.nan978971.workers.dev/api/health/ready`: success=true, status=ready, database=ok, schemaReady=true, schemaStatus=READY, schemaContractVersion=26, appVersion=1.9.19, databaseLatencyMs=2615 and startupMs=4661 (single observation, not a benchmark).
- `https://ktc-fe-test.nan978971.workers.dev/#/login`: rendered KTC employee-code login; no login submitted, no test records created; deployed FE version/SHA not established by login page.
- Candidate `backend/services/canonicalSchemaContractService.js` requires CONTRACT_VERSION=28; source package versions backend 1.9.19, frontend 1.9.31, Desktop 1.9.26, so matching backend version string alone does not prove candidate revision. Existing runtime schema contract 26 differs from reviewed source contract 28. Public ready response does not prove actual TEST database identity/grants/schema fingerprint/secret types or compatibility with candidate; no approved candidate deployment occurred. Do not treat historical TEST reachability as R08 PASS or actual final candidate deployed.
- Source config verified: TEST backend `ktc-be-test` (KTC_ENVIRONMENT=test, NODE_ENV=test, DB_NAME=worker_management_test), frontend `ktc-fe-test`; production backend `ktc-backend` (KTC_ENVIRONMENT=production, NODE_ENV=production), frontend `ktc-frontend`. Profile guard source separates origins and rejects mismatched NODE_ENV. TEST Wrangler declared required binding names differ from production profile (TEST JWT_SECRET, GOOGLE_SERVICE_ACCOUNT; production JWT_SECRET, DB_PASSWORD, TIDB_DATABASE_URL); this is a source declaration comparison, not a finding that account-side credentials are absent. Actual names/types/identity must be verified independently; no secret values read or disclosed.
- Cloudflare connector accessible account list, but Workers script enumeration returned HTTP 403 for both available accounts: missing accepted Workers Scripts Read/Workers Metadata Read-Only scope. No settings, deployment IDs, runtime binding names/types or certificate status obtained; no settings/secret changes. Grant narrowly scoped metadata read access only under separate approval. Existing no-deploy workflow and smoke script source reviewed: the TEST runtime verify probes public health and unauthorized session; full smoke includes sign-ins that write refresh session/audit rows, so no unapproved authenticated smoke was run.
- R03 TiDB: TiDB Assistant skill provides no functioning SQL proxy in this session; no connected TiDB SQL execution tool. Browser TiDB console visibly requires sign-in; no authenticated database session, no new SQL sent to MAIN or TEST. The six exact checks (TEST identity, MAIN identity, TEST grants, MAIN grants, TEST->MAIN denial, MAIN->TEST denial) remain NOT_RUN/NOT_EXECUTED. Need authorized read-only metadata execution under **both actual runtime identities**, not a single administrator impersonation or public health response. R02 live metadata/index comparison and disposable DDL replay/data preservation remain NOT_RUN.
- Disposable/native environment availability checked without accessing secret environment values: Linux, Node/npm/git available, no checked-out repository, Docker/Podman/MySQL server/client/MariaDB/LibreOffice/PowerShell/Wine absent; no native Windows apps available in browser environment. No authorized isolated clone, real backup artifact or database credentials available. No new source regression or restore/DDL operation attempted. Existing 132/132 R02 historical, final R02/T08 run 50073740947 and source equivalence are retained, not live data proof.

**R06/R07/R10 — installer/release distribution metadata verification.** Reviewed current source Desktop `desktop/package.json` version 1.9.26, default TEST profile, NSIS + Portable x64, signing configuration signAndEditExecutable/signExecutable=true; production builder overrides deployment profile; source signing configuration is not proof of certificate, Authenticode or signed output. `updateChannel.cjs` TEST uses beta/allowPrerelease, production normally latest, but explicit production beta override remains. Prior updater 19/19 (run 49995037592 job 154107537848 at `5e34f363af0494ff203b57d7507e857a8b9b2b13`) retains source contract scope.
- Existing published prerelease `v1.9.26-beta`, release ID 465900120, tag resolves `a8152b2259e57cf612a497e0cd2f79802249aee8`, published 2026-12-02T06:28:09Z. Setup size 113,000,960 bytes, GitHub asset digest sha256:bff98c87cfc57060d1721e10cad2fea9c885fccf3f30989b4b590748f9d7df02970293d8d775; beta.yml and blockmap metadata present, not bound to candidate (2242 commits behind integration). Source package at that tag version 1.9.26 TEST.
- **Existing published prerelease `v1.9.28-beta.2`** release ID 482509615, title KTC MAIN 1.9.28-beta.2 (Production migration), tag resolves `fc51f17640b29a9a9b13a4ec87ecc5b2611c1df2`, published 2026-12-15T00:50:55Z. Release description explicitly says unsigned MAIN migration package with production FE/BE endpoints retaining beta.yml so TEST-installed clients can detect this update. GitHub reports Setup 138,349,738 bytes SHA256 digest 06dc27ae12cc800878aab876b9b408dac6276e006c031a02c574abc61b411748; beta.yml digest 892b22b2dd207aa5044946d36603a9565aa6462f8e8689db00806346523441aa; blockmap and SHA256SUMS-UNSIGNED-MIGRATION.txt present. Tag source package itself reads version 1.9.27/default TEST; actual built metadata cannot be inferred because packaging may override it. Integration vs tag diverged 3155 ahead/54 behind. **Release/channel isolation blocker:** existing MAIN-migration prerelease is on the shared beta feed consumed by TEST; potential wrong-environment update must be assessed against actual manifest/installed package and explicit Owner distribution approval. No actual client migration/installation or data impact is inferred. Do not alter existing feeds, release, artifact or installer without separate authorization.
- GitHub `releases/latest` returned 404 (no stable latest release established by this connection). Attempts to fetch actual beta.yml and SHA256SUMS content through GitHub connector returned 404; asset digest values are GitHub metadata, **not recalculated local hashes or verified manifest-to-binary consistency**. No new installer download/build/install/publish/signing. Exact candidate binary artifact and signed identity NOT_RUN. Historical run 49738246996 artifact listing returns zero; retained runner evidence says unsigned Setup and Portable, resource/archive PASS for `1256c7bf0abe7de9d8a5080e7034a37521d55f26`, no retained binaries, startup/upgrade/rollback NOT_RUN. Task18 equivalence remains historical source disposition only.
- Native Office 2016 register and backup plan were reviewed; native edition/build/architecture, normal open/recalculate/save/reopen, _KTC_SYNC veryHidden preservation, 53-column/formula/format/report period checks, native chooser/installed sync and authorized NAS ACL/disconnect/atomic recovery NOT_RUN; historical LibreOffice strict metadata visibility failure retained, not a native result. Existing source/E2E/ExcelJS evidence remains PASS in scope, not substitute. No Windows + licensed Office2016 + authorized scratch NAS is available.

**R09 — operational recovery.** Existing BACKUP_AND_RECOVERY_PLAN.md (blob 4fa2ac57b97919d1f52b83b9e83e2cb642939763) documents provider snapshot/PITR conditional on entitlement, logical backup/checksum/encryption/retention, incident procedure, restore rehearsal and Excel backup. Source scripts verify backup artifact and isolate rehearsal targets; actual restore rehearsal requires authorized distinct DB host/identity, real backup file, creates a new staging target and is not read-only. R02 final recovery regression is inherited synthetic evidence. No real backup inventory/checksum/PITR retention, disposable restore/row-count/NULL/zero and integrity, rollback/monitoring/incident drill or operator approval established. No restore, backup extraction, database-write, deployment or cutover attempted.

### Current R01–R10 gate disposition

Original official requirements unchanged; VERIFIED and inherited PASS below refer only to scoped observations/subchecks; all complete release gates remain BLOCKED (none promoted), including gates where the original table said IN_PROGRESS. All ten gates reviewed; NOT_RUN refers to individual required execution activities, not unreviewed gates.

| Gate | Original acceptance criterion | Verified / inherited evidence | Gate status | Remaining blocker / next authorized action |
|---|---|---|---|---|
| R01 | Reconcile all branch changes, freeze aligned release candidate | Exact HEAD, PR Draft, full compare/tree inventory and ruleset 29075216 VERIFIED | BLOCKED | MAIN divergence 74 behind, RC 4 behind, approvals for reconciliation/freeze; MAIN protected=false reported, protection detail 403; owner/admin verify and separately authorize protection/reconciliation |
| R02 | Canonical schema compatibility, manual disposable maintenance, preservation/recovery | R02/T08 50073740947 source PASS; public TEST ready v26 vs candidate v28 VERIFIED | BLOCKED | Live MAIN/TEST metadata, schema/index/DDL prerequisites, operator-approved isolated replay twice, preservation and backup/restore NOT_RUN |
| R03 | Six actual TiDB identity/grant/denial checks | Evidence file retained; login wall observed | BLOCKED | Both actual runtime identities and authorized metadata/read-only probes NOT_RUN |
| R04 | Backend build/security/performance/safe dry-run on aligned source | R02, S, P, 3/3 official source PASS; existing TEST liveness/readiness VERIFIED | BLOCKED | Aligned candidate runtime binding/secret metadata and safe dry-run; Cloudflare Workers metadata 403; schema mismatch, no approved disposable deployment |
| R05 | Frontend production build, environment mapping, role/E2E regression | F 507/507 and C 56/56 PASS; source mapping VERIFIED, old TEST login renders | BLOCKED | Exact deployed candidate mapping and authenticated TEST runtime E2E NOT_RUN; no source rerun needed |
| R06 | Exact Setup/Portable version/channel/feed/checksum and installed update lifecycle | Candidate source updater 19/19 PASS; historical release tag/asset metadata VERIFIED | BLOCKED | No exact aligned package, manifest/byte digest validation, actual native install/update/rollback, signing/distribution; existing production migration beta feed conflict requires Owner decision |
| R07 | Native Office2016, NAS ACL/disconnect, chooser and installed export/recovery | Prior Task18 ACCEPTED_EQUIVALENT; source Excel/T08 evidence PASS | BLOCKED | Real licensed Office2016 Windows and isolated NAS/native lifecycle NOT_RUN; no equivalent release waiver |
| R08 | Authorized TEST deployment and isolated E2E | Existing TEST endpoint reachable; candidate source mobile 56/56 PASS | BLOCKED | R01–R03, authorization, aligned TEST deployment and isolated E2E/cleanup NOT_RUN; observed v26 vs v28 |
| R09 | Backup/restore, rollback, monitoring and incident drill | Recovery plan VERIFIED; R02 synthetic regression PASS | BLOCKED | Actual backup evidence, disposable restore, operational monitoring/rollback drill/approval NOT_RUN |
| R10 | All mandatory gates, signing, retention, distribution and release approvals | Source 20/20 retained, PR Draft VERIFIED, release metadata and branch protection observations | BLOCKED | R01–R09 not closed, actual certificate/signature/artifact retention, beta feed safety, Owner MAIN release authorization NOT_RUN/not granted |

**SOURCE_CLOSED = TRUE; SOURCE_ACCEPTANCE = 20/20; RELEASE_READINESS = 0/10; NEWLY_VERIFIED_GATES = 0 (complete gates, not individual VERIFIED subchecks); BLOCKED_GATES = 10; NOT_RUN_GATES = 0 (all ten reviewed; required native/live/deployment/recovery subchecks remain NOT_RUN); DO_NOT_RELEASE = TRUE.** No accepted CI rerun; overall run 49995037592 remains FAILURE, selected successful jobs alone inherited. No new source, regression or workflow change. Read-only inspection only; no merge, deployment, publish, installer production signing, real database SQL or mutation, authorization bypass or ref/protection changes. CAN/EP OFF · SX3 NULL · Excel 53 columns · PR396 Draft. Documentation-only checkpoint is not a new tested SHA.
