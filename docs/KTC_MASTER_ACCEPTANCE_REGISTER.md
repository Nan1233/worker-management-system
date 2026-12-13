# KTC master acceptance register — Task 08 continuation
Evidence baseline: c0189cfe15a7bcab205ce2558ea3009dfd50658b; subsequent correction in this commit. Master denominator remains 20. Task 01–06 historically source complete and officially accepted per RC release notes; no new official acceptance. Static/targeted/functional task counts not independently established.
Task 08 uses the same 17 criterion categories as Task 07 checkpoint, adapted to EP; this is an operational evidence index, not a replacement for locked requirements. All final-head static and targeted checks NOT RUN, functional PENDING.
| # | Criterion | SOURCE | Evidence / remaining source gap |
|---|---|---|---|
|1|Input|PARTIAL|processPageValidation.ts exactly one machine; actual form wiring not fully traced|
|2|FE validation|PARTIAL|whole-piece rule and manager epQuantity; submit payload parity pending|
|3|BE validation|PARTIAL|processMachinePolicy min/max one; strict quantity helper; all entry paths pending|
|4|Standard|SOURCE PASS|saved net hours × saved hourly rate, no training; manager, engines and dashboard plan independent of missing output, this commit|
|5|Actual|PARTIAL|strictProcessQuantity in engines, legacy ID recognition 279a23b6; persistence parity pending|
|6|OK/NG|PARTIAL|manager and dashboard null/zero patches; submission/persistence parity pending|
|7|NG detail|PARTIAL|validateChildTotals strict integer and sum comparison; approval/restore roundtrip pending|
|8|Worker hours|PARTIAL|saved net hours in common monthly and export; cross-report concurrency pending|
|9|Machine hours|PARTIAL|single-machine policy; physical metrics remain separate; occupancy validation pending|
|10|Deductions|PARTIAL|saved deduction snapshot in commonProcessExportTimes; detail parity pending|
|11|Pending|PARTIAL|shared transactional submission and optimistic edit evidence retained; EP-specific path pending|
|12|Approval/rejection|PARTIAL|historical disposable HTTP lifecycle and shared transaction source; final integration pending|
|13|Approved edit|PARTIAL|prior EP note-only policy retained; scope and restore parity pending|
|14|Daily/monthly aggregate|PARTIAL|approved-only monthly distinct report IDs; daily/shift and physical scope pending|
|15|Score H6|SOURCE PASS|Owner workbook E/F SUMIF, ratio of totals and tiers in buildCommonProcessMonthlySummaries; zero denominator null|
|16|Dashboard|PARTIAL|ccdb5282/c0189cfe and this commit; other consumers and physical units pending|
|17|Excel/Electron|PARTIAL|saved net and legacy identity engine/export; sync quantity validation and workbook mapping parity pending|
Task 08: 2/17 source pass, 15 partial; all five task-level gates remain open. No owner formula blocker for H6.

P0: workerRows malformed SQL at 9b0dfa1d corrected from parent c0189cfe. Actual projection restored; plan independent. Criterion 16 remains PARTIAL; criterion 4 scoped formula evidence retained. Behavioral regression pending execution.

### Group A — EP write boundary (continuation)
- Inherited P0 evidence at ebdb0088be5fd23367637ddd3b1c95e00bd87cc2, supplied by Owner in this session: source integrity PASS; syntax PASS; targeted 1 PASS / 0 FAIL / 0 SKIP (five assertions), exit 0, 57.75 ms. Not independently rerun here. SQLite expression test does not establish TiDB full-query or functional acceptance.
- Criteria 3/5/6/7: scoped source correction in reportValidation.js and productionTempChildTotals.js. Canonical/legacy policy and EP code-only fallback; missing required EP numbers rejected without normalizing to zero, explicit zero retained, strict whole quantities, parent TT=OK+NG, resolved defect totals checked without missing-NG fallback. New write regression source added. Pending controller validates merged stored report + patch; historical read normalization unchanged. Direct model update still has rounding/defaulting paths and historical incomplete note-only updates need a dedicated lifecycle decision/path; no criterion promoted prematurely. FE wiring, machine-line authority and persistence evidence remain open. Group A 0 new full criterion passes; 2/17 overall. New regression NOT RUN.

### Batch 2 — EP raw machine quantities and direct update
- FE machine validation and payload guards reject blank OK/NG and missing selected NG; EP single-defect auto-fill disabled. Machine validator rejects raw invalid quantities and contradictory supplied KQSX. Pending model checks explicit raw quantities, requires authoritative machine line for quantity changes, verifies normalized machine TT/OK/NG/details before writes; no EP truncation. Regression source added, NOT RUN. Full criteria remain 2/17: controller note-only bypass, exact child persistence, FE wiring and runtime parity remain open. No promotion based solely on partial path evidence.

## Impact-based Regression Acceptance (Owner instruction)
- Keep historical Task 01–06 acceptance evidence and its original SHA/job IDs in RC release notes. Historical acceptance is not a new-head runtime assertion. Unaffected criteria inherit PASS; affected previously accepted criteria are REVALIDATION REQUIRED at the impacted level only. Never erase an entire task's evidence. New or incomplete criteria remain open in their owning task. No release gate, requirement or denominator changes.
- Every subsequent commit records parent SHA, direct and indirect task/requirement/function impact, inherited evidence, revalidation scope, severity, test evidence and closure status. Fix serious regressions immediately; queue other mandatory regression in Task 17 and integrated acceptance in Task 20. No blanket CI rerun per commit. Unknown dependency impact remains a candidate for scoped review, not a proven failure or PASS.
| Change | Direct scope | Indirect scope | Evidence / disposition |
|---|---|---|---|
| 60ea349e (Batch 2) | 08 criteria 1,2,3,5,6,7,11; R3/R5 machine quantity, pending edit | 02–06 shared FE payload, validation and model; 07/09/10 shared helpers; 11/12/13 downstream totals | 02–06 affected shared entry/edit paths REVALIDATION REQUIRED; unaffected historical evidence retained. New EP regression not run; Task 17 queue. |
| Batch 3 (this commit; parent 60ea349e5bf12b0b226200b80945a41b669fc511) | 08 criteria 9,10; R3 machine time/deduction input, machineLineValidationService | 08 criteria 11–14, 16–17 downstream; 02–07 shared machine validator | EP-only branch; existing non-EP paths unchanged by inspection except equivalent CAN message interpolation. Inherit unaffected PASS; shared validator compatibility regression queued Task 17. EP raw time regression added, NOT RUN. Occupancy, parent worker deductions and note-only legacy edit remain open. |
- Task 08 remains 2/17 SOURCE PASS; historical Task 01–06 evidence retained (6/20 historical official). Current-head official count not newly established. P0 inherited at ebdb0088; dashboard source unchanged by this commit.

### Batch 4 — pending EP historical note-only path
- Parent a9c3fcfd828c2b295dc2ffc0e4d02bfa8bdffc07. R5 / Task 08 criteria 11,13 (pending note path only, not approved edit): controller after authorization and worker date checks permits pending note-only update, passes only note to existing locked/versioned/audited model; model skips unrelated daily-hours recomputation for this exact mutation. Rejected resubmission remains full validation. No historical quantities or child collections rewritten. Indirect scope Task 02–07/09–10 shared pending controller/model; EP-only predicates, unaffected acceptance inherited; shared authorization/concurrency compatibility queued Task 17. New source contract test NOT RUN; no full criterion promotion. Remaining approval/restore, child synchronization, occupancy and aggregate/export gaps open.

### Task 07 A1 (parent 2c098726cdc9749ecc37c1862653bc38b49c8be6)
- R3/R5, criteria 8/9: pure CAN half-open interval and conflict policy, normalization helper, behavioral regression. Not activated in any writer pending A2–A4. Prior Owner decision blockers resolved; implementation partial. Task 07 1/17 source pass. Indirect Task 02–06 shared module imports only; inherited historical evidence, compatibility regression queued Task 17. NOT RUN.

### Task 07 A2 staged capacity transaction (parent 2198315fb69abf2a6b5062813dcb9ce19e33767d)
- Criteria 8/9/11, R3/R5: canonical worker and machine locks independent of date/shift and daily-hours flag, occupancy reads pending and approved under transaction, legacy dates conservative, helpers staged in create and update. NOT ACTIVE; approved edit/restore, activation and UI still pending. Existing behavior unchanged. Regression source NOT RUN; no criterion promoted. Impact Task 02–06 shared model modules only; unaffected PASS retained, compatibility queued Task 17.

### Task 07 A3 staged approved scope union (parent 23d881fef27f6908c9c6d6eb1a08db13ae41fc6f)
- R3/R5, criteria 8/9/13: lock helper accepts old/new scope union with deterministic deduplication; identity-only historical scope locks do not invent intervals. Approved edit/restore adapters staged, exclude IDs supported by existing checkCanCapacity. No active caller changes until coordinated activation, including approval. Regression source NOT RUN. Task 02–06 unchanged active behavior; inherited evidence preserved, shared compatibility Task 17. Task 07 remains 1/17.


### Task 07 runtime acceptance checkpoint (parent `53441c008e9a2b486f2d8f179140225d9d243dbb`)
- See `KTC_TASK07_SOURCE_ACCEPTANCE.md` for all 17 criteria. Scoped evidence: RC 49057716546, CAN-policy 150901933630 SUCCESS (1/1, no skip), CAN legacy 150901933570 SUCCESS, backend 150901933260 and frontend 150901933576 SUCCESS. 5/17 SOURCE PASS, 12 PARTIAL; OFFICIAL ACCEPTED remains 6/20 historical. No release gate or requirement change.
- Direct scope: Task 07 criteria 4–7, 11–15 runtime evidence and 16–17 consumer regression. Indirect Task 08 shared report consumers; unaffected historical acceptance inherited. New regression not run; targeted RC revalidation required. Activation remains OFF pending authoritative shift windows and consumer parity.


### CAN consumer checkpoint (parent `3cd25ce9a59512b422d5ab551512b23636ac0a44`)
- RC 49058225534 active CAN 150903450874, legacy CAN 150903450735, EP 150903450764, frontend 150903450790, backend RC 150903450429 and aggregate HTTP 150904062066 SUCCESS. CAN consumer evidence recorded per criterion in task register. 8/17 scoped SOURCE PASS; 9 PARTIAL. Task 08 remains 2/17; EP HTTP evidence retained, not full acceptance.
- Standalone backend 49058225513 append-only failure fixed by appending synthetic conflict snapshot instead of overwriting history; original snapshot equality asserted. Direct impact Task 07 criterion 13 test fixture only, no production history mutation. Targeted revalidation required; historical 6/20 official acceptance unchanged.


### Accounting continuation (parent `21b8937a3d50f0f976f9cf50e54d8f0596948099`)
- CAN criteria 9,10,12,14,16: extend existing active HTTP test to follow recovered nonzero deduction/NG through pending edit, approval, persisted parent/children and daily/shift/machine/worker dashboard. New assertions NOT RUN. RC 49058588334 CAN-policy and EP lifecycle SUCCESS; append-only fixture correction revalidated. 8/17 CAN and 2/17 EP scoped SOURCE PASS retained; 6/20 historical official acceptance unchanged. No production policy change.


## CAN workbook parity continuation (parent `c0d55eaba404d67515717f48bd01cbe9692f11d3`)
- RC 49059072459 accounting CAN-policy: success; Electron: not concluded at evidence collection. New test connects actual disposable-MySQL HTTP approved export payload to the existing Electron Workbook1 renderer and reloads the serialized XLSX. Checks four report identities, net/gross, plan, kg/NG, per-row formulas and cached values. New regression NOT RUN; no promotion without result. Shift blocker isolated; policy OFF.


## CAN Excel runtime defect correction (parent `6724661372259084c423d53145b8f892da020d7e`)
- RC 49059291769 job 150906877823 failed in excelDbSync.normalizeEditable -> mergeEditableDetails -> integer parser, because addExcelDbSyncMetadata omitted processCode. Fix passes the existing trusted workbook code; canonical/legacy CAN and EP IDs recognized consistently in report snapshot, original sync patch and desktop calculation engine. Existing strict integer and CAN quantity readers unchanged. Actual workbook regression retained and extends legacy ID and fractional original NG metadata checks. New regression NOT RUN at commit time.
- Accounting evidence from RC 49059072459 CAN-policy 150906441498 SUCCESS: criterion 9 scoped machine accounting (4.5h), 10 nonzero deduction persistence (0.5h) and 14 approved day/shift/month totals verified; criteria 12 external proposal scope and 16 broader UI consumers remain partial despite HTTP PASS. Promote 9/10/14 to scoped SOURCE PASS, with shift boundary separately blocked. Task 07 11/17 scoped SOURCE PASS; 6 PARTIAL. Criterion 17 remains functional FAIL at parent, revalidation required. Task 08 remains 2/17; historical official 6/20 unchanged. Activation OFF. Auto Audit business/security/database/performance/e2e report INCOMPLETE with no failed tests, not established independent P0/P1 defects; no gate change.


## Verified functional checkpoint — RC 49061829380
Evidence HEAD `ffa1b762b7bce33999da15ea456af1a565613b69`; 14/14 jobs SUCCESS. CAN-policy 150914999343: HTTP 1/1 and actual DB/API/XLSX 1/1, no failures/skips; Electron 150914999488 SUCCESS; EP 150914999483: 3/3 HTTP, no failures/skips. No production activation or official acceptance change.
CAN criterion 17: SOURCE PASS, STATIC PASS (scoped), TARGETED PASS, FUNCTIONAL PASS (approved export to serialized Workbook1 and reloaded cells, canonical and legacy 60002, four identities, 50.45 kg output, .15 kg NG, 4h net, 4.5h gross, 400 plan, formulas/caches and sync metadata). Import mutation and whole-month score sheet not claimed by this evidence. 12/17 scoped SOURCE PASS, 5 PARTIAL. Criteria 1/2 browser form end-to-end; 3 authoritative shift window; 12 external proposal transaction; 16 broader dashboard UI remain outstanding. Existing 11 scoped passes retained. Default OFF, owner shift window blocker separate.

### Task 08 — criterion-level runtime checkpoint
| # | Criterion | SOURCE | STATIC/TARGETED | FUNCTIONAL scope / outstanding |
|---|---|---|---|---|
|1|Input|PARTIAL|FE build PASS|HTTP single machine PASS; browser form pending|
|2|FE validation|PARTIAL|FE build PASS|Browser invalid inputs pending|
|3|BE validation|PARTIAL|HTTP PASS scoped|Integer rejection and one line proven; cross-report occupancy absent|
|4|Historical standard|SOURCE PASS|PASS|Historical machine version preserved through edit, approval and restore|
|5|Actual output|SOURCE PASS scoped|PASS|Integer submit/approve persistence, fractional rejection|
|6|OK/NG|PARTIAL|PASS scoped|Integer zero NG path; nonzero child parity pending|
|7|NG detail|PARTIAL|PASS scoped|Nonzero defect persistence/restore pending|
|8|Worker hours|SOURCE PASS scoped|PASS|Parent 3/2.5/.5h stored; note/restore preserves saved hours; occupancy separate|
|9|Machine hours|PARTIAL|PASS scoped|2.5h machine line persisted; cross-report exclusivity unresolved|
|10|Deductions|PARTIAL|PASS scoped|Parent .5h persisted; nonzero child parity pending|
|11|Pending|SOURCE PASS scoped|PASS|Edit, stale conflict, concurrency, reject/resubmit and cache invalidation; occupancy separate|
|12|Approval|SOURCE PASS scoped|PASS|HTTP approval, historical version and one approved identity; occupancy separate|
|13|Approved edit/restore|SOURCE PASS scoped|PASS|Note-only policy, stale/concurrent edit/restore, audit and snapshot integrity|
|14|Aggregate|PARTIAL|PASS scoped|Monthly helper regression; actual EP consumer parity pending|
|15|H6|SOURCE PASS|PASS scoped|Locked formula tiers and net-rate target regression|
|16|Dashboard|PARTIAL|PASS scoped|Actual EP dashboard parity pending|
|17|Excel/Electron|PARTIAL|Electron PASS scoped|EP workbook fixture PASS; same DB/API/XLSX path pending|
Task 08: 7/17 scoped SOURCE PASS, 10 PARTIAL; no official acceptance. Occupancy blocker: canonical schema has nullable participation timestamps, but EP frontend emits null and machine validator does not preserve EP intervals. Existing policy documents one worker/machine per report, not a whole-shift reservation. Net/gross hours do not identify start/end. Cannot safely enforce temporal exclusivity or decide whether same-shift transfers are allowed without owner confirmation of EP capture and historical unknown-time policy. No fabricated intervals or whole-shift ban. Preserve existing writes until coordinated policy is defined. Official historical 6/20.


## Shared CAN/EP dashboard production correction (parent `ecdab2c0bfe41014b3ef23514f9cc904512e97c2`)
- Confirmed discrepancy: headline machine_performance queried only machine_production_events, while CAN/EP approved non-event machine lines were included in machine_summary. Selected CAN/EP now reuse the already authorized machine_summary aggregation, including canonical/legacy identities. GC and mixed-process physical event semantics unchanged. Existing CAN accounting test now checks headline machine KPI; existing EP HTTP fixture checks machine and worker KPI against stored approved report. New assertions NOT RUN. Direct impact CAN/EP criterion 16, indirect 9/14; inherited other scoped evidence retained. CAN 12/17, EP 7/17, historical official 6/20. Occupancy and shift policy blockers unchanged; activation OFF.


## EP payload and workbook integration continuation (parent `24c2d9a257b983a531e034d0870c1efda9778b15`)
- RC 49062995833 at evidence collection: CAN-policy success, EP success. EP production payload preserves selected machine detail in single-machine mode, rejects malformed unselected NG values and mismatched explicit KQSX, and rejects missing machine. Existing EP HTTP fixture expanded to integer nonzero NG and machine deductions with DB child/parent, H6, Dashboard, API and real Electron XLSX parity, including legacy 60003. Existing harness reused; new assertions NOT RUN. Direct EP criteria 1,2,6,7,9,10,14,16,17; no change to occupancy or shift business rules. CAN 12/17 and EP 7/17 scoped SOURCE PASS retained pending new evidence; official 6/20 unchanged.


## CAN need_fix admission and EP verified parity (parent `e6a08a21cdf868284530d177b4f12bf32dd79763`)
- RC 49062995833 CAN-policy 150918814657 and EP 150918814645 SUCCESS; standalone Electron CANCELLED. RC 49063390600 EP 150920076508 SUCCESS: HTTP 3/3 plus disposable DB/API/XLSX 1/1, no skips. Integer output 100, OK97, NG3, net2.5h, gross3h, deduction .5h, plan250, H6 0, legacy60003, cached formulas and sync details asserted. Frontend 49063390602 SUCCESS. Promote CAN16 and EP6/7/10/14/16/17 to scoped SOURCE PASS (API/SQL/workbook); EP9 physical accounting PASS scoped but cross-report occupancy still open. CAN 13/17, EP 13/17; official 6/20 unchanged. Browser UI end-to-end not claimed.
- Production gap: active CAN pending admission excluded manager need_fix, despite approval accepting that status. Include authorized manager need_fix and rejected edits in identity lock discovery/recheck; rejected remains inactive until worker resubmits. Existing external proposal uses caller-owned transaction and atomic approval; need_fix edit now cannot bypass capacity. New HTTP assertion NOT RUN at commit. Criterion12 still partial pending external proposal runtime. No activation change, no shift or EP occupancy rule invented.


## Proposal schema recovery (parent `6e1c64548d1eb45b947b32a0beedea2aa8436aa4`)
- RC 49064491403 CAN-policy 150923592102 failed at create proposal because disposable schema lacks report_edit_proposals. Historical migration 028 recovered verbatim from 06f40892bab6f389fde0cf7b3149b82eaf7515a3 (removed by 2b20343c); identical DDL in browser archive. Restore in canonical SQL and historical/manual migration directory; CREATE TABLE IF NOT EXISTS, no existing row mutation, no migration runner or deploy. Canonical count 51. Existing disposable bootstrap applies 028 twice safely (canonical then historical migration). Schema test checks exact DDL and indexes. Live TEST schema not independently verified; no live DB changes. New regression NOT RUN. Direct CAN12 and Task19, indirect Task17. CAN/EP 13/17 each; official 6/20 unchanged. Activation OFF.


## 2026-12-13 verified evidence and implementation checkpoint
- Evidence SHA `3f595256949a856534f7b71b1d3522f6bbac0e98`: backend run 49065858316 job 150927907448: 1724 PASS, 0 FAIL, 2 SKIP; safe source run 49065854379: 14/14 jobs successful. CAN external proposal job 150927924794: HTTP and disposable DB/API/XLSX each 1/1, no skips; create 201, forbidden 403, overlap 422, stale 409, injected failure 500, successful approval 200, duplicate 409. CAN criterion 12 FUNCTIONAL PASS scoped to this fixture; no live policy activation. Retain 13/17 source count until remaining criterion scope is reconciled.
- Disposable MySQL DO 400 simultaneous submissions, pool 20, run 49065854426 jobs 150928783720/150928783918/150928784004: PASS 3/3, max 2981/1899/2246 ms, p95 2948/1853/2191 ms; each 400 HTTP 201 and 400 persisted, zero missing, duplicates, mismatches or timeouts. Not a deployed TiDB benchmark.
- Browser run 49065854424 job 150927877524: 25 PASS, 2 FAIL (CAN/EP timeout). Fixture repair `8917d800ff959868f9968bc33d946c099959ca6f` supplies CAN synthetic participation interval and explicit EP NG zero; runtime revalidation pending at checkpoint. Run 49066806264 job 150930952621 in progress at last inspection; Windows 49066806199 job 150930952105 in progress. Safe Source 49066806216: 13/14 jobs successful, Electron pending at last inspection.
- Tasks 09/10/11: production commit `6410934edd946ce58fafa5ec2143cb9c3f51c9e0` extends common monthly summary saved OK/NG, net/gross/deduction hours, NG rate and output/hour to XLBV/SX3, using existing strict quantity/null handling. Regression `8dfefe603ffe023c7530b4cab22f8e22c0bffce5` covers approved-only, duplicate identity, missing/invalid values and score remaining null. New tests NOT RUN at checkpoint. Scope: monthly summary helper; API/FE/Excel parity not claimed. XLBV I/K/L and direct/indirect scope, SX3 workbook identity, CAN authoritative shift window and EP historical occupancy remain owner blockers. Next: verify new CI and consumer parity, continue Task 09–20. Official accepted 6/20 unchanged; PR #396 Draft; NOT RELEASE READY. No live database writes, deploy, merge, secret changes or gate reduction.


## 2026-12-13 integration evidence
- Browser tested SHA `8917d800ff959868f9968bc33d946c099959ca6f`, run 49066806264 job 150930952621: 27 PASS, 0 FAIL/SKIP. CAN lifecycle 8.3 s, EP 7.8 s; both submit, pending edit, approve, concurrent approved edit and restore. Prior timeout resolved. This is scoped browser functional evidence, not authoritative shift/occupancy acceptance.
- Backend run 49067063574 job 150931755938: new XLBV/SX3 monthly operational totals regression explicitly PASS (subtest 34). No need to rerun old evidence solely to document it.
- Task 09/10/12 production `a03a6dd25af62132c899a797143ac2a97a8cd618`: Dashboard product summary previously excluded manual XLBV/SX3 rows lacking machine lines. Use approved parent product and saved output/OK/NG once, exclude machine join for these processes, preserve null for invalid integer quantities, mark product plan unavailable pending owner mapping. Regression `06c871803f50ec1b6da407801021fc3641f23de2` executes actual SQL expressions on disposable SQLite with the monthly helper comparison, approved/pending/deleted, duplicate machine lines, zero and invalid values. New regression NOT RUN. MySQL/API/FE/Excel end-to-end parity still open. No H4/H11 inference. Windows job 150930952105 still in progress at inspection. Official accepted 6/20 unchanged; PR Draft; NOT RELEASE READY. Next: verify SQL regression, extend parity to remaining dashboard aggregates, GC physical machine hours and actual Excel export; address Auto Audit gaps.


## 2026-12-13 dashboard and Windows regression checkpoint
- Safe Source run 49067319139 backend job 150932604831 succeeded, but its explicit test list omitted the new Dashboard product/worker SQL regressions; do not claim these ran. Production `6e3c1bc689bde34edfad5d29a8f3e20b6df599c1` extends strict XLBV/SX3 saved integer quantity validity to headline, process, day, shift and worker aggregates (nine expressions). `784fb02edb699711d857e2b2c89e68aa00be4ac3` extends actual SQLite worker aggregate fixture and schema; `cadefebfa60a2ae56e3a61933825fbc4305a5ca7` explicitly includes both dashboard SQL tests in Safe Source. New tests not yet verified. No formula mapping inferred.
- Task18 Windows run 49066806199 job 150930952105 failed yearly-excel-retry.test.cjs:108 on source extraction assertion (7/8 in suite), not evidence of atomic replacement failure. `40c09ba23bf324ac557ad04d0bced379abfe255f` normalizes CRLF before extracting actual function, preserves all fault-injection assertions. Windows rerun required; Office2016/NAS runtime not established.
- Auto Audit 49065858376: business findings generated from historical partial register rows, including duplicates; CAN/EP browser and CAN proposal evidence now exists, other criteria remain separately scoped. Security job 150927890803 dependency audits and security tests PASS, dedicated secret scanner NOT RUN (coverage gap). Database job 150927890851 db tests PASS, live TEST TiDB verification NOT RUN (environment gap). Performance job 150927890762 synthetic metrics PASS, real-load finding partially addressed by 3/3 disposable evidence at 3f595256, deployed TiDB not claimed. E2E job 150927890763 public readiness PASS, authenticated deployed TEST writes not authorized (environment/safety gap); disposable Browser 27/27 at 8917d800 retained. No audit status override.
- GC existing phase2-gc-xlsx-roundtrip.test.cjs explicitly asserts two worker credit rows, one physical event and 8 physical hours rather than doubled hours; no new runtime result claimed here. Next: verify new SQL/Windows workflows, dedicated secret scanning, current acceptance row reconciliation and end-to-end Excel/API parity. Official accepted 6/20; no new full task closure; PR #396 Draft, NOT RELEASE READY; no merge/deploy/live DB writes/secret changes or gate reduction.


## 2026-12-13 security coverage checkpoint
- Task15: integrate pinned Gitleaks v8.24.3 working-tree scan into security Auto Audit; install via Go module checksum verification, redact and suppress scanner stdout/stderr, retain only exit status in artifact, fail closed for findings or execution failure. No secret changes. Historical git history scanning remains separate, runtime NOT RUN at commit.
- Windows CRLF-fix SHA 40c09ba23bf324ac557ad04d0bced379abfe255f has a new push-triggered Windows run 49067546855 job 150933309381 in progress. Do not reuse failed pre-fix run for acceptance. Safe Source 49067576827 and FAST 49067576812 queued at inspection of parent 446293b4. Dashboard and GC XLSX runtime remain pending.
- TiDB direct query tool not available in current connector set; live schema/binding and authenticated remote TEST E2E not verified. No live writes authorized. Owner blockers unchanged (CAN shift window, EP occupancy, XLBV I/K/L mapping, SX3 workbook identity). Official accepted 6/20 unchanged. Next: verify Gitleaks CI, Windows and dashboard/GC regression; distinguish historical evidence from new SHA; continue remaining production gaps. PR #396 Draft, NOT RELEASE READY.


## 2026-12-13 CI stabilization
- Backend run 49067719611 job 150933877718: 1725 PASS, 1 FAIL, 2 SKIP; worker SQL regression PASS, product SQLite fixture lacked JSON_UNQUOTE. Safe Source run 49067715017 GC 150933899333, CAN-policy 150933899273, EP 150933899183, MAI-DO 150933899335, K1-K2 150933899373 each reported ER_WRONG_FIELD_WITH_GROUP on Dashboard product query (HTTP 500). This is a production SQL regression introduced by manual product grouping, not five independent process failures.
- Fix in this atomic batch: group by ordinal 1 (the exact selected product expression, not ambiguous machine product alias), retain ONLY_FULL_GROUP_BY and all existing filters; SQLite harness registers JSON_UNQUOTE for extracted scalar and adds split-parent fixture to prove exclusion. All original quantity assertions retained. New runtime verification pending. No business formula changed. Previous Browser evidence remains scoped to older SHA; affected Dashboard HTTP tests require revalidation.
- Auto Audit 49067719658 security job 150933877934 queued at inspection; Windows CRLF-fix run 49067546855 job 150933309381 still running; P0 backend GC shared-machine job 150933878028 success on parent. Do not claim Windows, Gitleaks or new SQL PASS until confirmed. Official accepted 6/20 remains historical; no additional task acceptance. PR Draft, no merge/deploy/live writes/gate reduction. Owner blockers: CAN shift windows, EP occupancy, XLBV I/K/L and scope, SX3 workbook identity. Environment: TiDB TEST binding, Office2016/NAS, authenticated deployed TEST. Next: verify corrected MySQL/SQLite regression and remaining CI.


## Task 16 audit hot-path optimization (candidate, runtime pending)
- Parent 0c73dbeb269a00262f0e378dcface05a3cde8157 baseline: 29 SQL/request, 12 acquisitions, max 4541/3352/2285 ms (1/3), all 1200 persisted correctly. New audit parent read includes indexed child existence probes; only skips empty child reads for newly inserted reports on caller transaction, falls back when flags missing; snapshot remains based on persisted rows, all three audit writes unchanged. Regression covers exact snapshot/write parity, nonempty children, prior version and failure ownership. Expected three fewer SQL commands for empty reports; no measured after values yet. Pool 20 and 3000 ms gate unchanged. Official 6/20 historical; PR Draft.


## Task 07 sequential acceptance — 2026-12-13
Evidence source SHA 0ac1db0c594f76665270460ced560fc7be560531. Scope CAN only; Task 08–20 paused. Safe Source 49096165473 CAN legacy job 151023537982: 4/4 PASS (one machine, fractional time, stale edits and snapshots, migration 063 twelve columns, decimal lifecycle), active policy job 151023538376: HTTP 1/1 and actual disposable DB/API/XLSX 1/1 PASS, zero failures/skips. Browser 49096165491 job 151023537621: CAN form test 12 PASS, CAN lifecycle test 19 PASS (8.1s); not a claim of whole Browser suite PASS. External proposal path included in active HTTP: unauthorized 403, overlap 422, stale 409, injected rollback 500, approval 200, repeated review 409. Prior 13/17 scoped passes retained; criterion 1 and 12 promoted on scoped functional evidence (15/17 scoped), criterion 2 remains incomplete for actual invalid form and authoritative shift windows, criterion 3 blocked by shift configuration. Scope limitations on 8/9/11/13 remain: active test-only policy, no real activation or schedule; 16 API/SQL parity, no full UI KPI parity; 17 export roundtrip, no claim of import mutation or whole-month workbook recalculation. Scoped count is NOT full official criteria count. New targeted active HTTP regression rejects equal/reversed/missing/malformed/>12h intervals and checks no parent inserted; runtime pending. No production policy change. Task 07 OFFICIAL ACCEPTED NO, historical 6/20 unchanged. Owner must supply A/B/C/D start/end, rotation/calendar and production-date attribution for overnight shifts, and approve eventual policy activation separately; no invented schedule. Stay on CAN. PR Draft, no deployment or database changes.


## CAN browser negative-input candidate
Parent 69db6b44d6b2e309e8514eede42f5c1521e9af5c. Added actual CAN form interaction within existing Playwright lifecycle: equal endpoints, >12h, missing end, gross hours exceeding interval, negative and excess-precision OK. Checks visible validation message and zero observed create POST; restores valid fixture and retains all existing lifecycle assertions. Runtime pending; no promotion yet. Prior active HTTP five invalid intervals PASS (49096722618 job 151025329544). No shift schedule inferred or policy activation. Dashboard UI and full-month import/recalculation remain open. 15/17 scoped, official NO; Tasks 08–20 paused.


## CAN negative browser and dashboard continuation
Parent 24e1ef68c2b6203d1a4ee02a1e5ee6abb3cc5931. Browser 49098234652 job 151030107413 CAN lifecycle PASS 15.5s including six negative cases, CAN assigned form PASS 1.9s. Overall 26 PASS/1 MAI failure outside current scope. Candidate extends same lifecycle with NG mismatch, deduction exceeding participation, actual overnight submit and Dashboard API-to-visible-KPI assertions. No official promotion until runtime; dashboard test is aggregate UI, not independent full CAN-specific dashboard parity. Shift schedule not inferred. Policy OFF. 15/17 scoped, official NO.


## CAN Excel mutation candidate
Parent 5379bdec51859168a77cdc80c447569b653a88b9. Existing active disposable CAN HTTP test now serializes actual API workbook, reads unchanged export with production readExcelChanges, changes permitted note only, submits actual /api/production/excel-sync, asserts stale retry conflict, immutable identities/standard/time/quantity/children and four-row monthly Q6 (50.45/400). No permission expansion: machine aggregate Excel edits remain read-only by existing contract. Runtime pending. No full criterion promotion or policy activation. Scope CAN only.


## CAN Excel/Dashboard failure correction
Parent f362edb5ce44273e46dd1875a13e35553dfb219c. Excel missing note mapping is a real renderer omission: original CAN layout has no note column; append visible permitted note after original layout, before hidden identity, preserving all original column positions and existing import whitelist. Dashboard mixed-process null is a supported unavailable value, not zero; regression now verifies em dash and independently requires numeric CAN-only worker output/plan/hours and machine accounting using approved API fixture. New runtime pending. No policy activation, no new criterion promotion. CAN 15/17 scoped; official NO.


## CAN Excel no-op and layout correction
Parent 46d10f060075ee1ffbd55d9e3261b56340ec5117. Safe 49100500429 job 151037335569 failed unchanged XLSX import: four false operation_type patches (serialized empty string vs normalized null). Fix CAN-only comparison canonicalizes absent operation type, preserves nonempty values; covers legacy metadata. FAST 49100500433 job 151037295710 failed original layout expectation 28 vs 29 after permitted note appended. Replace stale layout assumption with explicit CAN note mapping/header/visibility and adjacent hidden ID, no cells beyond edge; other processes unchanged. Original formulas and columns preserved. Existing live disposable export/edit/import/stale/Q6 assertions unchanged. New regression pending. No policy activation or official promotion.


## CAN note-only import child identity correction
Parent 839bc1a5fd7736e1b0b15933bcead132554c52b9. Safe 49101155936 job 151039366116 reached real Excel note import but failed immutable child identity assertion. Root cause: approvedReportEditService unconditionally deleted/reinserted report-level defect and deduction rows, even for a note-only patch. CAN-only note patch now updates note (plus existing version timestamp/actor) and does not rewrite children; existing authorization, locks, validation, transaction, before/after versions and audit remain intact. Existing full SQL snapshot comparison including IDs remains mandatory. No activation, no criterion promotion before runtime. Tasks 08–20 paused.


## CAN technical sign-off candidate
Parent ef971fc12f74ea3f994fca1d7fe608e37923ae42. Safe 49101367853 CAN-policy job 151040089215 reached monthly assertion line786 after successful real note import, full child snapshot equality and stale 409; failed because projected SQL rows lacked status required by monthly summarizer. Fix test to read complete post-import approved rows; keep all expected metrics. CAN legacy 151040089141 success. Add CAN-only dashboard deduction total from scoped approved parents, dedicated kg/hundredths KPI UI for output, OK/NG, plan, machine efficiency, machine/worker hours and deduction, actual process detail browser parity and HTTP deduction assertion. Runtime pending. No activation, no official promotion.


## Task 07 independent technical sign-off — 2026-12-13

Evidence code SHA: 75e8cc84135b70c765fab98ee90499aad76da282. This table supersedes earlier CAN status tallies only; it does not waive locked requirements or task-level release gates. FULL PASS below is criterion-level technical acceptance in disposable environment, not production activation or official task acceptance.

Verified Safe Source 49101769284: CAN legacy 151041361250 SUCCESS; CAN-policy 151041361361 SUCCESS, actual HTTP 1/1 and serialized DB/API/XLSX 1/1, zero failures. Log explicitly confirms workbook note import, stale retry, immutable accounting and monthly Q6. Four approved rows: 50.45 kg, OK 50.30, NG .15, net 4h, gross 4.5h, deduction .5h, plan 400, completion 12.6125%, score 0. Aggregate HTTP 151042032570 SUCCESS; backend/frontend SUCCESS. FAST 49101769280 all five jobs SUCCESS. Prior Browser 49100500455/151037261552 27/27 and 49101367861/151040011753 SUCCESS; new detailed CAN KPI Browser 49101769329/151041288873 still running at inspection. Electron 151041361182 and Windows 151041288742 still running. Do not claim their completion.

| # | Locked criterion | Source / evidence | Status | Remaining condition |
|---|---|---|---|---|
|01|Input|ProcessBasicInfoSection, ProcessPage; actual CAN browser form/lifecycle 151037261552, current CAN HTTP|FULL PASS|None for input itself|
|02|FE validation|processPageValidation; actual invalid inputs and overnight browser lifecycle 151037261552|SCOPED PASS|Authoritative shift window validation|
|03|BE validation|reportValidation, machineLineValidationService, canCapacityTransaction; current CAN HTTP and active policy|BLOCKED|Owner shift windows and production-date attribution; enforce against confirmed schedule|
|04|Historical standard|approvedReportEditService, maiDoMonthlySummary; historical authority and full post-import SQL parity 151041361361|FULL PASS|None|
|05|Actual kg|productionMetricPrimitives, decimal HTTP lifecycle and export parity 151041361250/151041361361|FULL PASS|None|
|06|OK/NG|parent/child exact hundredths, HTTP/SQL/XLSX 151041361361|FULL PASS|None|
|07|NG detail|machineLineValidationService, approval/edit/restore, child IDs preserved after import 151041361361|FULL PASS|None|
|08|Worker hours|approved parent net accounting and post-import monthly parity 151041361361|FULL PASS|None for accounting; shift admission separately tracked|
|09|Machine hours/capacity|migration 062, canCapacityTransaction; active overlap/return/overnight and 4.5h parity 151041361361|SCOPED PASS|Authoritative shift/date boundaries; policy activation is a separate approval|
|10|Deductions|machineLineValidationService, .5h accounting and unchanged child IDs 151041361361|FULL PASS|None|
|11|Pending|productionTempSubmissionService/productionTempUpdateModel; retry, contention, edit, resubmit and rollback 151041361361|FULL PASS|None for implemented lifecycle in disposable tests|
|12|Approval/external proposal|productionTempApprovalModel and active HTTP; authorization, overlap, stale, rollback, approval/repeat 151041361361|FULL PASS|None for implemented lifecycle|
|13|Approved edit/restore|approvedReportEditService, restore service; concurrency, restore, note-only child identity and stale 409 151041361361|FULL PASS|None for implemented lifecycle|
|14|Day/shift/month aggregate|maiDoMonthlySummary and scoped dashboard SQL; post-import monthly Q6 and day/shift/worker/machine parity 151041361361|SCOPED PASS|Monthly technical calculation PASS; authoritative overnight production-date attribution still open for day/shift aggregation|
|15|Q6 formula|calculateMaiDoMonthlyScore, buildCommonProcessMonthlySummaries; ratio of totals and post-import Q6 151041361361|FULL PASS|None for formula|
|16|Dashboard|dashboardController, ProcessTrackingDetail; SQL/API deduction and accounting 151041361361, frontend build PASS|SCOPED PASS|New detailed seven-KPI Browser runtime not yet concluded|
|17|Excel/Electron|originalProcessExcelTemplate, excelDbSync, real HTTP import and serialized workbook 151041361361; FAST desktop SUCCESS|SCOPED PASS|Independent Electron gate pending; full-month workbook score-sheet recalculation not demonstrated by four-row fixture|

Totals: 11 FULL PASS, 5 SCOPED PASS, 0 FAIL, 1 BLOCKED. Criterion-level promotion recorded, historical task acceptance 6/20 unchanged. Task 07 OFFICIAL ACCEPTED NO. Owner must supply A/B/C/D start/end, calendar/rotation applicability and overnight production-date attribution; separately approve eventual CAN capacity activation. Policy remains OFF. No merge, deploy, live database changes or gate relaxation. Task 08–20 paused. This documentation-only commit preserves code evidence SHA above.


## CAN Dashboard locator correction
Parent 54fa1421432c48b9fcf374351f7d8c78e5f6c09b. Browser 49101769329 job 151041288873: 26 PASS, 1 CAN failure at line385. Scoped API returned 13.25 kg and positive capacity, but Playwright filter.has used region-prefixed inner locator evaluated relative to article; nested region cannot match. Replace with relative text locator, assert region visible, seven cards, unique label and exact value for every existing KPI. No timeout increase or assertion reduction; production unchanged. New runtime pending. Windows 49101769279 SUCCESS. Preserve eleven recorded FULL PASS, five scoped, one blocked. Electron cancelled gate retry requested separately; no claim of workbook formula recalculation. Policy OFF, official NO.


## CAN real calculation engine gate
Parent 28c303e7aae348efc6b931a41f9067aa823d446e. Add CAN-only LibreOffice Calc installation to existing disposable CI shard, export backend SQL monthly summary with existing fixture, and run independent cache-stripped recalculation test against production Workbook1 rows. Test-only TỔNG ĐIỂM sheet uses owner-confirmed M:N:O SUMIF, P ratio and Q tiers translated to Workbook1 C/G/J/K columns; compare actual recalculated results to backend per-worker monthly summaries and check data/identity/error invariants. Not a production score-sheet renderer or Microsoft Excel 2016 certification. Existing regression retained. New engine runtime pending; 11 FULL PASS retained. Browser and Electron pending at inspection, CAN-policy retry SUCCESS. Policy OFF. Official NO.


## Task 07 technical closure checkpoint — 2026-12-13
Evidence parent 26b94002e8e75e5ad3f483765bf3e4d9e7938d79. Promote criterion 16 Dashboard to FULL PASS: Browser 49102371838 job 151043204901 CAN mobile 1.8s and full lifecycle 18.3s PASS, including seven exact visible KPI assertions after relative locator repair; prior SQL/API parity 151041361361 verified. Overall 26 PASS/1 MAI failure at line485, outside CAN; no whole-suite waiver. Preserve prior eleven FULL PASS. Criterion 17 remains SCOPED PASS: real import/child identity/stale 409/monthly Q6 and XLSX parity already PASS, new LibreOffice actual recalculation and independent Electron gate not yet verified. Owner formula evidence establishes Q6 and SUMIF semantics, not an explicit requirement that the standalone production Workbook1 export contain TỔNG ĐIỂM; current renderer emits only matching process sheet plus metadata. Test-only score sheet is not production functionality; no invented layout or Excel 2016 certification. Reviewed RC release notes, owner formula evidence, repository path inventory and canParticipationPolicy/Activation: half-open exclusive intervals, maximum 12h, unknown legacy conflict, default OFF; no authoritative A/B/C/D schedule, rotation or overnight attribution found in these inspected sources. Criteria 02,03,09,14 still require owner schedule/production-date rules; monthly arithmetic itself PASS. Totals 12 FULL PASS, 4 SCOPED PASS, 1 BLOCKED, 0 confirmed unresolved CAN assertion failures in completed jobs. Official 6/20, Task07 NO. Documentation-only evidence update; no application change or activation. Task08–20 paused.


## Task 07 final technical acceptance gate — 2026-12-13
Evidence SHA `911b5f0cf9761d8553a1ba73628c0bf29e779cdd`, Safe Source run 49102830281: 14/14 jobs SUCCESS, no cancellations. Electron 151044738320 SUCCESS: 97 tests passed, 0 failed, 3 skipped in static shard; CAN disposable workbook and actual recalculation skips covered separately by CAN-policy 151044738464 (HTTP, DB/API/XLSX, actual LibreOffice 26.2.7.3 recalculation each 1/1 PASS, zero skips/failures). CAN legacy 151044738290 4/4 PASS, aggregate HTTP 151045459475 SUCCESS. Promote criterion 17 Excel/Electron to FULL PASS at criterion-level technical scope, superseding prior scoped status. Existing production Workbook1 layout and import contract retained; test-only owner score sheet is not a production renderer or Office 2016 certification. Preserve 12 prior FULL PASS. Current statuses: FULL PASS 01,04,05,06,07,08,10,11,12,13,15,16,17; SCOPED PASS 02,09,14; BLOCKED 03; FAIL 0. Total 13/17 FULL PASS (76.47%). OWNER DECISION REQUIRED: authoritative A/B/C/D start/end, calendar/rotation applicability, overnight production-date attribution; enforce confirmed rules in FE/BE validation, capacity boundaries and day/shift aggregation and verify runtime before official acceptance. No independent CAN source gap identified in completed evidence; no claim that owner-dependent implementation is complete. Separate production activation approval remains pending; CAN policy OFF. Prior MAI Browser regression and physical Office2016/NAS/deployed TEST gates remain separately tracked, not waived. Official accepted 6/20; Task07 OFFICIAL ACCEPTED NO; Task08–20 paused. Documentation only; no merge/deploy/live DB/secret/concurrency changes.


## Owner-approved CAN business closure implementation — 2026-12-13
Owner explicitly approves actual participation interval model, A/B/C/D classification without fixed clock windows or rotation, selected production date attribution across midnight, maximum 12h, exclusive machine/worker occupancy, adjacent handoff, independent hours/deductions and production activation OFF. Existing source already implements most rules; no schedule invented. Centralize selected date/shift validation and apply to approved restore admission as well as create/edit normalization. Add exact 12h overnight and cross-shift adjacent handoff, selected-day DB/API/dashboard/Excel/monthly checks, frontend year rollover and browser submitted dates. Existing four-row Q6 fixture unchanged. No technical promotion until runtime; preserve 13 FULL PASS, criteria 02/03/09/14 pending owner-rule verification. Owner decision resolved, production activation remains separately OFF. Official NO, 6/20, Task08–20 paused.
