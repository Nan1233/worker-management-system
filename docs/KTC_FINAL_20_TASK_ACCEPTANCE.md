# Final 20-task source acceptance dossier — 2026-12-17

**Current status: SOURCE_CLOSED / DO_NOT_RELEASE; IMPLEMENTATION_TASKS = 20/20; ACCEPTED_TASKS = 20/20.** Final reviewed source HEAD: `dd7d4aca3abb44ce1f82222d7159399db12f6422`. The authoritative final candidate evidence binding at the end of this document supersedes the historical pending checkpoints below. Task18/19 remain ACCEPTED_EQUIVALENT; release readiness stays 0/10.

## Locked task evidence index
The original criteria and owner-approved dispositions remain in RC_2026_12_09_RELEASE_NOTES.md and its referenced task registers; this index does not replace or relax them. SHA prefixes below are historical identifiers as recorded in the source register, not new tested SHA claims.

| Task | Locked scope | Historical accepted source / evidence | Candidate disposition |
|---|---|---|---|
|01|Source verification|daf028e3b18be93d77f73ffea4c68d59f40b13f0; 48450893305 et al.; integrated 49784577137|Revalidate affected builds/startup|
|02|GC lifecycle, shared event, accounting|3146c63c274a3e7499df49f4a7b55c3f277c3f11; HTTP job 148885605090; integrated 49784577137|Affected accounting/export|
|03|MAI lifecycle and multi-machine oracle|8c9ee81eae3df1b61e3e3f0f9d697f56f0b060dd; jobs 148894792758,148894687041|Shared export/UI impact review|
|04|DO single machine and historical rates|e83c1716193b71800bb4aac071b53ec1b244d7bd; integrated 49784577137|Shared export/UI impact review|
|05|K1 lifecycle and workbook|072a3400d3a1c8a546f73fe4dc41337278ebfd88; jobs 148950644008,148950644461|Affected inspection E2E/export|
|06|K2 lifecycle and workbook|072a3400d3a1c8a546f73fe4dc41337278ebfd88; same jobs|Affected inspection E2E/export|
|07|CAN 17/17; actual intervals, decimal precision|6561ea4cbbb262f4b84bceddde4b4d68e65cdd2e; 49104874776,49104878735|Affected capacity/export; activation OFF|
|08|EP 17/17; integer quantities, lifecycle|0361e337dd6321fe6d8166f0041f7a185e738589; 49111987866|Affected shared capacity/export; activation OFF|
|09|XLBV 9/9, owner mapping|49222568693 (jobs 151427349416,151427349705,151427349784,151427349876); integrated SHA 8aa572d8024cdf124ed04111dc7a89df3925056f|Affected E2E/export|
|10|SX3 operational; score deferred NULL|49224530270; integrated SHA 8aa572d8024cdf124ed04111dc7a89df3925056f|Affected E2E/export; score NULL|
|11|Monthly accounting, independent hours/deductions|d74bee935fb8215d9e023e139b904342667494fc; 49228173964 16/16|Affected GC accounting|
|12|Approved-only dashboard and nine-process parity|8550bc155fe053602ec8cda03331f4ffd7b92ab2; 49233744940 2/2|Accounting/UI impact review|
|13|Six workbooks, formulas, daily STT, identity|be2d346e2d3f930e32c28746f278ed7dc38811d9; 49235428111|Affected monthly workbook/reconciliation; preserve 53 columns|
|14|UI/UX and recovery|20ded4809fe5385b6b9a109fa1abb34a9b19c1cb; 49239963554 38/38|Affected WorkerStatistics/mobile|
|15|Security, scope, revocation|293f531b5858c4d31dfefc471aa5feeb7704f607; 49242409193 7/7|Candidate security workflow 49991396300 SUCCESS; broader impact review pending|
|16|400 workers/pool20/max<=3000ms 3/3; FAST<=35s|396b95842855ff8d875e89e43dbb9901bef538d6; 49454988920; FAST 3efc7ffa8a53fb4d326b0168c686d0cd710b4afc 49466708908 33s; GC 49468785890|Impact binding/revalidation pending; thresholds unchanged|
|17|E2E lifecycle and 56 browser scenarios|fe6038952785bf383ead113c67704b641cd3d298; 49473344904,49500464671,49504012645,49506172193,49508052326|Affected E2E specs; cumulative historical PASS retained|
|18|Owner-approved equivalent Office/Desktop closure|candidate 1256c7bf0abe7de9d8a5080e7034a37521d55f26; verifier 4d146b9b7c4d2bafd91b4fffd14e6aacc4c8a7d6; 49783210801 1/1|Affected updater/export; native release risks retained|
|19|Owner-approved equivalent isolation 10/10|92abe8e2d459bd56d0243c9f5a2222104dc257f1; reviewed e58684105115324956ec695309c4fa76da21c611; docs/evidence/task19/equivalent-acceptance.json|Startup/security impact review; live TiDB NOT_EXECUTED|
|20|Integrated source gate|8aa572d8024cdf124ed04111dc7a89df3925056f; 49784577137 job 153376364043 and aggregate 153377259923|Candidate integrated evidence pending|

## Candidate evidence and remaining mandatory work
Compare acceptance baseline 7d4afc3595636f7d335beb95e3b2b119f87140d8 to candidate: 114 ahead, 0 behind, 50 changed files returned. Changes include CAN capacity, GC accounting, monthly export/reconciliation, startup/schema, recovery, authorization tests, updater, WorkerStatistics and E2E specs/workflows. This is a file-level impact screen, not completed criterion-level binding. Preserve unaffected historical evidence; do not claim all candidate criteria PASS. R02 49991396366 IN_PROGRESS at inspection; security 49991396300 SUCCESS. OOM resolution not established. No new regression run or source fix claimed. Only fix actual mandatory regressions and revalidate affected criteria; do not expand canonical snapshot. Final candidate CI and exact source binding are required before SOURCE_CLOSED.

## Separate release blockers
Retain R01–R10 in KTC_RELEASE_READINESS_REGISTER.md, including live TiDB six checks, schema/recovery, authorized TEST, exact installer/update, native Office/NAS, signing/distribution, rollback and MAIN approval. Equivalent task closure does not certify native/live execution. Preserve CAN/EP OFF, SX3 NULL, 53 Excel columns, PR396 Draft. No MAIN, real database, secrets, deploy, publish, merge or force push. No release approval.

This dossier is a pending handover checkpoint, not a final acceptance certificate.

## Final acceptance review checkpoint
Reviewed HEAD `988c437d1b04e31df81cd5a49833d051d2efcfd7`. Direct compare from integrated accepted SHA `8aa572d8024cdf124ed04111dc7a89df3925056f`: 118 ahead, 0 behind, 55 changed paths returned. Historical authoritative 20/20 retained; candidate closure pending. R02 49991396366 (tested SHA 9a85978fb9cee474806d7d5771f401221a0b3089), job 154095659247, remains IN_PROGRESS; no OOM outcome inferred. Security run 49991396300 SUCCESS on baseline. No push runs returned for reviewed HEAD. Existing evidence index retained; no additional acceptance criteria, canonical snapshot expansion, source fixes or gate relaxation. This documentation checkpoint does not certify candidate runtime or establish unaffected criterion binding. SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE.

## Candidate follow-up — 2026-12-17

Reviewed branch HEAD `11e2b32a7ce29f7e965bef4c9c37d5efae59df5d`. Historical integrated source `8aa572d8024cdf124ed04111dc7a89df3925056f` remains the accepted source anchor. Comparison at `988c437d1b04e31df81cd5a49833d051d2efcfd7`: 118 ahead, 0 behind, 56 changed files. Historical Task07 17/17, Task08 17/17, Task09 9/9 and Task17 E2E-04 56/56 cumulative checkpoints supersede stale opening register entries. Task18 and Task19 equivalent closure remains authoritative, not native/live PASS. R02 run 49991396366 tested SHA `9a85978fb9cee474806d7d5771f401221a0b3089`: in_progress, conclusion not available at inspection. Security run 49991396300 SUCCESS at baseline. PR396 draft=true, state=open. No exact-candidate integrated PASS established. Do not mark SOURCE_CLOSED. Pending: affected accounting/export/capacity, frontend/E2E, updater, startup/security and performance evidence binding; diagnose R02 only if actual failure is available. No new source functionality or canonical expansion. Release blockers unchanged. DO_NOT_RELEASE.


## Owner contract decision — 2026-12-17 — EP approved quantity edit

Owner explicitly confirms EP does not support approved quantity edit. Preserve backend and existing acceptance gates; do not substitute note edit, skip, remove or weaken the failing regression. `EP_APPROVED_QUANTITY_EDIT_CONTRACT_BLOCKED` remains OPEN pending formal acceptance-contract reconciliation. At reviewed source `23a08d694375233538774c7680aabd39b5116f01`, `backend/services/approvedReportEditService.js` quantity branch excludes EP; fallback returns HTTP 422 `MACHINE_LINES_EDIT_NOT_SUPPORTED`. Historical Task08 accepted SHA `0361e337dd6321fe6d8166f0041f7a185e738589`, run 49111987866, proves approved note edit/restore, not approved quantity edit. Preserve independent CAN nonzero deduction PASS run 50031350172 and EP nonzero deduction PASS run 50037257935 (Owner-confirmed evidence); original timestamp suite is not FULL PASS. No new runtime test or application change in this documentation decision. FAST unchanged. Candidate SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE; CAN/EP OFF, SX3 NULL, 53 Excel columns, PR Draft. No merge/deploy/publish/live DB.


## FAST candidate timing evidence — 2026-12-17
Exact tested SHA `56e0bf047255c9c1855aa04d4411216bbd5a6a08`, standalone run 50050604419 SUCCESS, run_started_at 12:15:48Z, updated_at 12:16:19Z = 31s (official <=35s PASS; internal <=30s unmet). Core job 154295740248 and lint job 154295740776 SUCCESS. Backend159/FE65/Desktop75/CI15 PASS, zero failures, four historical Desktop skips; TypeScript and ESLint PASS, exact installed cache hits and lint closure integrity PASS. Compared with run 50012570388 (48s), runner first-log offsets core/lint 4.99/20.53s versus 4.45/4.49s; lint runtime scope 3.108s versus 0.224s; lint wall 13.79s versus 20.30s. Improvement primarily coincides with reduced allocation skew, not proof of causal source speedup or stable SLA. No new optimization or rerun in this audit; no gate, test or application changes. FAST_PERFORMANCE_CLOSED for measured candidate gate only; stable latency across representative cold/warm runs not established. EP_APPROVED_QUANTITY_EDIT_CONTRACT_BLOCKED remains OPEN, original timestamp suite not FULL PASS, SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE. Preserve CAN/EP OFF, SX3 NULL, 53 columns, PR Draft. Documentation commits are not the tested SHA.


## Candidate FAST acceptance — 2026-12-17
Exact tested SHA `56e0bf047255c9c1855aa04d4411216bbd5a6a08`, standalone push run 50050604419 SUCCESS, run_started_at 12:15:48Z, updated_at 12:16:19Z, official 31s <=35s PASS (internal <=30s unmet). Core job 154295740248: backend159, FE65, Desktop75 PASS/4 historical skips, CI15 PASS, zero failures; TypeScript exit0. Lint job 154295740776 exit0, wall20.30s. Exact full cache 85290668 bytes and lint cache 12441983 bytes restored; no cold install. Compared to run 50012570388 (48s), lint runner initialization marker moved from +22.5s to +5.4s; runtime/scope 3.108s to 0.223s, lint execution 13.79s to 20.30s. Core TS17s unchanged. Runner allocation/setup variability dominates observed difference; no causal source speedup or stable SLA claimed. Feedback and scope scripts byte-identical to 8c0fa532; current workflow includes cold lint audit upload scope guard. No rerun or new executable changes in this review. FAST_PERFORMANCE_CLOSED for measured candidate criterion; retain EP_APPROVED_QUANTITY_EDIT_CONTRACT_BLOCKED, SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE. CAN/EP OFF, SX3 NULL, 53 columns, PR Draft. Documentation-only follow-up does not constitute a new exact-SHA runtime result.


## Candidate FAST evidence — 2026-12-17
Exact tested HEAD `56e0bf047255c9c1855aa04d4411216bbd5a6a08`, standalone push run 50050604419 attempt 1 SUCCESS, run_started_at 12:15:48Z, updated_at 12:16:19Z = 31s official PASS <=35s (internal <=30s unmet). Core job 154295740248 and lint job 154295740776 SUCCESS. Full scope backend/frontend/desktop true; backend 159/159, frontend 65/65, desktop 75/79 (four historical skips), CI contracts 15/15; total 314 PASS, 0 FAIL, 4 SKIP, 0 CANCELLED. ESLint and TS exit 0. Exact core cache 85,290,668 B and lint cache 12,441,983 B hit; fallback retained, no cold performance claim. Core TS17s, desktop16s, backend11s, FE8s, contracts0s; lint wall20.30s. Compared with run 50012570388 (48s), lint wall13.79s then, but lint checkout began much later; runner allocation/overhead variability dominates difference, not proven source speedup. FAST feedback script and two CI contract files byte-identical to historical PASS SHA 3efc7ffa8a53fb4d326b0168c686d0cd710b4afc. No new optimization or benchmark rerun needed for observed warm gate. FAST_PERFORMANCE_CLOSED for exact tested candidate warm gate; no stable SLA or cold <=35s claim. EP_APPROVED_QUANTITY_EDIT_CONTRACT_BLOCKED remains OPEN, original timestamp suite not FULL PASS, SOURCE_CLOSURE_PENDING / DO_NOT_RELEASE. No acceptance relaxation or application changes.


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
