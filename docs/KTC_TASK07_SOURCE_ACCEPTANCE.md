# Task 07 source acceptance checkpoint (07.08)
Evidence baseline: 70eaf3064ec0b285b9f760ef9a2dee0e6cdabcc0. This is a conservative source checkpoint, not a release acceptance. Historical runtime results are not final-HEAD evidence. All static and targeted checks NOT RUN; functional PENDING unless noted.

| # | Requirement | File/function and evidence | SOURCE | STATIC | TARGETED | FUNCTIONAL |
|---|---|---|---|---|---|---|
|1|Input|processPageValidation.ts one line and machine code; complete form integration not established|PARTIAL|NOT RUN|NOT RUN|PENDING|
|2|FE validation|processPageValidation.ts decimal validation and NG cent comparison; full form wiring outstanding|PARTIAL|NOT RUN|NOT RUN|PENDING|
|3|BE validation|machineLineValidationService.js and reportValidation.js quantity/date checks; full paths outstanding|PARTIAL|NOT RUN|NOT RUN|PENDING|
|4|Standard|maiDoMonthlySummary.js saved rate × net; pending historical authority deferred D03|PARTIAL|NOT RUN|NOT RUN|PENDING|
|5|Actual|productionMetricPrimitives.cjs validProcessQuantity; machine and parent checks; persistence deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|6|OK/NG|maiDoMonthlySummary.js exact cents; persistence A03/D04 deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|7|NG detail|machineLineValidationService.js and reportValidation.js cent equality; approval copy deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|8|Worker hours|maiDoMonthlySummary.js net/gross/deduction from parent; B-CAN-02 Owner policy resolved; integration pending|PARTIAL|NOT RUN|NOT RUN|PENDING|
|9|Machine hours|migration 062 interval fields; B-CAN-01 Owner policy resolved; integration pending|PARTIAL|NOT RUN|NOT RUN|PENDING|
|10|Deductions|machineLineValidationService.js strict CAN stored JSON; lifecycle D04 deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|11|Pending|productionTempSubmissionService.js transaction and productionTempUpdateModel.js version; A03/A04 deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|12|Approval|productionTempApprovalModel.js approveSelected/rejectSelected; B03 deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|13|Approved edit|approvedReportEditService.js cent quantities and optimistic version; full persistence deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|14|Daily/monthly aggregate|maiDoMonthlySummary.js approved distinct ID and exact monthly cents; day/shift and physical hours not verified|PARTIAL|NOT RUN|NOT RUN|PENDING|
|15|Score formula|maiDoMonthlySummary.js buildCommonProcessMonthlySummaries and shared calculateMaiDoMonthlyScore; Owner Q6 rate × net, ratio of totals, tiers; scoped formula source only|SOURCE PASS|NOT RUN|NOT RUN|PENDING|
|16|Dashboard|monthly summary source improved; SQL input fields, scope and UI parity outstanding|PARTIAL|NOT RUN|NOT RUN|PENDING|
|17|Excel/Electron|commonProcessExcelRowValues.js and productionCalculationEngine.cjs historical net and decimal; actual workbook roundtrip outstanding|PARTIAL|NOT RUN|NOT RUN|PENDING|

Totals: 1 SOURCE PASS (formula scope), 14 PARTIAL, 0 SOURCE FAIL, 2 OWNER DECISION REQUIRED. Prior 8/15 lifecycle checks are a separate scoped tally, not added to 17. A03/A04/B03/C04/D02/D03/D04 deferred to integration. No official task completion change.

Integration risks: ng_rate is a fraction (0.0125 = 1.25%), UI percent fields may use 0–100; verify consumers. WorkerStatistics mixed-unit daily groups currently suppress all quantity totals; separate per-day unit groups. GC/MAI/DO actual_time semantics require process-specific verification; getMyTempReports pagination/completeness unverified. B-CAN-01/02 unchanged. Move to Task 08 independent source, without asserting CAN complete.

## A1 staged CAN policy
Owner decision resolved: separate reports for adjacent transfers; exclusive worker/machine occupancy; unknown legacy interval conservatively conflicts. Pure policy and normalizer implemented, not connected to active writes. 1/17 SOURCE PASS, 16 PARTIAL; supersedes prior owner-decision count. Targeted NOT RUN.


## Runtime checkpoint — 2026-12-13
Evidence HEAD `53441c008e9a2b486f2d8f179140225d9d243dbb`, RC run 49057716546; CAN-policy job 150901933630: 1 PASS, 0 FAIL, 0 SKIP; CAN legacy HTTP 150901933570 SUCCESS; backend 150901933260 SUCCESS; frontend 150901933576 SUCCESS; Excel inventory 150901933553 SUCCESS. Electron 150901933405: not concluded. Static PASS below denotes scoped backend/frontend suite evidence, not independent whole-task static certification. Functional PASS scoped is not official acceptance. This checkpoint supersedes the older status table, not its historical evidence.

| # | Requirement | Evidence / remaining gap | SOURCE | STATIC | TARGETED | FUNCTIONAL |
|---|---|---|---|---|---|---|
|1|Input|CAN time inputs and typed machine state wired in ProcessBasicInfoSection; new report validation and payload exercised; browser interaction not exercised|PARTIAL|PASS|PASS scoped|PENDING|
|2|FE validation|processPageValidation interval/precision regression, payload round-trip and frontend build; actual browser flow and configured shift boundaries outstanding|PARTIAL|PASS|PASS scoped|PENDING|
|3|BE validation|quantity/date/interval validation, worker/machine overlap and invalid resubmit exercised; authoritative shift window absent|PARTIAL|PASS|PASS scoped|PENDING|
|4|Standard|historical version retained in CAN lifecycle and monthly Q6 from approved rows: 100 kg/h x 3 net hours = 300 kg|SOURCE PASS|PASS|PASS|PASS scoped HTTP/SQL|
|5|Actual|CAN decimal submit/edit/approve/restore and active quantity edit persist exact output; three approved runs total 37.95 kg after edit|SOURCE PASS|PASS|PASS|PASS scoped HTTP/SQL|
|6|OK/NG|CAN decimal lifecycle verifies parent and child exact hundredths; active quantity edit persists 13.25 kg|SOURCE PASS|PASS|PASS|PASS scoped HTTP/SQL|
|7|NG detail|CAN decimal lifecycle checks parent, machine and JSON defect details through edit/approval/restore; active fault fixture exercises NG|SOURCE PASS|PASS|PASS|PASS scoped HTTP/SQL|
|8|Worker hours|active transfer and concurrency SQL totals; approved distinct runs sum 3 net hours; configured shift boundary and daily/shift consumer parity open|PARTIAL|PASS|PASS scoped|PENDING|
|9|Machine hours|active half-open overlap, return, overnight and persistence PASS; authoritative shift windows and default activation open|PARTIAL|PASS|PASS scoped|PENDING|
|10|Deductions|strict stored JSON and active rollback fixture with 0.5h deduction verified; full nonzero deduction across all writer paths not established|PARTIAL|PASS|PASS scoped|PENDING|
|11|Pending|active create/edit/resubmit, retry mismatch, contention, rollback verified; default activation pending|PARTIAL|PASS|PASS|PASS scoped policy ON|
|12|Approval|active batch approval and all three persisted intervals, legacy lifecycle PASS; external proposal transaction not separately proven with CAN active|PARTIAL|PASS|PASS scoped|PASS scoped policy ON|
|13|Approved edit|quantity edit and restore overlap rejection with version/audit invariants PASS under policy ON; default activation pending|PARTIAL|PASS|PASS|PASS scoped policy ON|
|14|Daily/monthly aggregate|persisted approved rows, exact monthly cents and duplicate-ID suppression PASS; day/shift dashboard parity open|PARTIAL|PASS|PASS scoped|PENDING|
|15|Score formula|Q6 locked ratio of totals, net x saved rate; unit boundaries and actual SQL fixture 37.95/300 = 12.65%, score 0|SOURCE PASS|PASS|PASS|PASS scoped SQL|
|16|Dashboard|dashboard and export consumer parity not yet established; new HTTP regression committed with this evidence update|PARTIAL|PASS scoped|NOT RUN new test|PENDING|
|17|Excel/Electron|backend regression and inventory PASS; Electron job not concluded, actual CAN workbook roundtrip not established|PARTIAL|PASS scoped|PENDING|PENDING|

Totals: 5/17 SOURCE PASS, 12 PARTIAL; official Task 07 remains OPEN. Policy default OFF. Shift configuration blocker: canonical schema and relevant formula/master configuration inspected; no authoritative A/B/C/D start/end or production-day rollover schedule identified. Owner must confirm actual windows, rotation/calendar applicability, and overnight attribution before enforcing shift boundaries. No invented schedule. New consumer regression below is NOT RUN at this checkpoint.


## Consumer and validation checkpoint — 2026-12-13
Evidence HEAD `3cd25ce9a59512b422d5ab551512b23636ac0a44`, RC 49058225534: CAN-policy 150903450874 SUCCESS, legacy CAN 150903450735 SUCCESS, frontend 150903450790 SUCCESS, backend RC 150903450429 SUCCESS, HTTP aggregate 150904062066 SUCCESS. Standalone backend 49058225513 failed one append-only source contract because a disposable fixture overwrote a version; this batch replaces that fixture with append-only insertion and explicitly verifies the original snapshot. Existing history protection is unchanged. New fixture requires rerun.

| Criterion | SOURCE | STATIC / TARGETED | FUNCTIONAL scope |
|---|---|---|---|
|1 Input|PARTIAL|FE regression PASS|Browser end-to-end and configured shift window pending|
|2 FE validation|PARTIAL|FE build/regression PASS including malformed interval rejection|Browser flow and shift boundary pending|
|3 BE validation|PARTIAL|RC backend and active HTTP PASS|Authoritative shift window pending|
|8 Worker hours|SOURCE PASS scoped accounting|Active HTTP PASS|Three approved reports 3h, dashboard worker hours 3; actual shift scheduling excluded|
|9 Machine hours|PARTIAL|Active HTTP PASS|3h persisted, overlap and overnight tested; configured shift boundary pending|
|10 Deductions|PARTIAL|Active HTTP PASS|Rollback and retry nonzero deduction; full lifecycle nonzero parity pending|
|11 Pending|SOURCE PASS scoped policy ON|Active HTTP PASS|Create/edit/retry/rejected resubmit, overlap and rollback|
|12 Approval|PARTIAL|Active HTTP PASS|Three reports and intervals persisted; external proposal transaction path pending|
|13 Approved edit/restore|SOURCE PASS scoped policy ON|Active HTTP PASS|Quantity persistence and conflicting restore rejected; append-only fixture correction pending rerun|
|14 Day/shift/month aggregate|PARTIAL|Active HTTP PASS|Monthly Q6 and daily dashboard totals verified; shift grouping pending|
|16 Dashboard|PARTIAL|Active HTTP PASS|Worker output 37.95 kg, worker hours 3; machine totals and broader consumers pending|
|17 Excel/Electron|PARTIAL|Active HTTP export PASS|Three approved records, output 37.95 kg, net 3h; actual Electron workbook verdict pending|

Criteria 4–7 and 15 retain prior SOURCE PASS. Eight scoped SOURCE PASS / nine PARTIAL; no official acceptance, default activation OFF. Shift schedule remains isolated owner blocker. Electron not concluded; no PASS/FAIL assigned. New test changes not yet executed.


## Accounting continuation — parent `21b8937a3d50f0f976f9cf50e54d8f0596948099`
RC 49058588334 CAN-policy 150904623031, CAN legacy 150904623329, EP 150904623141, backend RC 150904623076 and frontend 150904623019 SUCCESS. Append-only fixture correction revalidated. Nonzero deduction/NG pending edit, approval, child persistence and daily/shift/machine dashboard assertions extended in this batch; NOT RUN at commit time. Criteria 9,10,12,14,16 remain PARTIAL until new evidence. 8/17 scoped SOURCE PASS retained; activation OFF; owner shift window blocker isolated.


## CAN workbook parity continuation (parent `c0d55eaba404d67515717f48bd01cbe9692f11d3`)
- RC 49059072459 accounting CAN-policy: success; Electron: not concluded at evidence collection. New test connects actual disposable-MySQL HTTP approved export payload to the existing Electron Workbook1 renderer and reloads the serialized XLSX. Checks four report identities, net/gross, plan, kg/NG, per-row formulas and cached values. New regression NOT RUN; no promotion without result. Shift blocker isolated; policy OFF.


## CAN Excel runtime defect correction (parent `6724661372259084c423d53145b8f892da020d7e`)
- RC 49059291769 job 150906877823 failed in excelDbSync.normalizeEditable -> mergeEditableDetails -> integer parser, because addExcelDbSyncMetadata omitted processCode. Fix passes the existing trusted workbook code; canonical/legacy CAN and EP IDs recognized consistently in report snapshot, original sync patch and desktop calculation engine. Existing strict integer and CAN quantity readers unchanged. Actual workbook regression retained and extends legacy ID and fractional original NG metadata checks. New regression NOT RUN at commit time.
- Accounting evidence from RC 49059072459 CAN-policy 150906441498 SUCCESS: criterion 9 scoped machine accounting (4.5h), 10 nonzero deduction persistence (0.5h) and 14 approved day/shift/month totals verified; criteria 12 external proposal scope and 16 broader UI consumers remain partial despite HTTP PASS. Promote 9/10/14 to scoped SOURCE PASS, with shift boundary separately blocked. Task 07 11/17 scoped SOURCE PASS; 6 PARTIAL. Criterion 17 remains functional FAIL at parent, revalidation required. Task 08 remains 2/17; historical official 6/20 unchanged. Activation OFF. Auto Audit business/security/database/performance/e2e report INCOMPLETE with no failed tests, not established independent P0/P1 defects; no gate change.


## Verified functional checkpoint — RC 49061829380
Evidence HEAD `ffa1b762b7bce33999da15ea456af1a565613b69`; 14/14 jobs SUCCESS. CAN-policy 150914999343: HTTP 1/1 and actual DB/API/XLSX 1/1, no failures/skips; Electron 150914999488 SUCCESS; EP 150914999483: 3/3 HTTP, no failures/skips. No production activation or official acceptance change.
CAN criterion 17: SOURCE PASS, STATIC PASS (scoped), TARGETED PASS, FUNCTIONAL PASS (approved export to serialized Workbook1 and reloaded cells, canonical and legacy 60002, four identities, 50.45 kg output, .15 kg NG, 4h net, 4.5h gross, 400 plan, formulas/caches and sync metadata). Import mutation and whole-month score sheet not claimed by this evidence. 12/17 scoped SOURCE PASS, 5 PARTIAL. Criteria 1/2 browser form end-to-end; 3 authoritative shift window; 12 external proposal transaction; 16 broader dashboard UI remain outstanding. Existing 11 scoped passes retained. Default OFF, owner shift window blocker separate.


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


## Task 07 OFFICIAL ACCEPTED — 2026-12-13
Final source evidence SHA 6561ea4cbbb262f4b84bceddde4b4d68e65cdd2e. Safe Source push 49104874776 and pull_request 49104878735 both 14/14 SUCCESS on identical SHA/workflow; Electron 151051079381 and 151051091563 SUCCESS; CAN-policy 151051079457 and 151051091768 SUCCESS; aggregate HTTP 151051430808 and 151051653866 SUCCESS. Browser 49104874688/151051078459 27/27 PASS, CAN mobile 1.8s and lifecycle 18.7s; FAST 49104874748 5/5 SUCCESS. Owner-approved actual intervals, selected production date, maximum 12h, cross-shift adjacent handoff, exclusive worker/machine occupancy, separate accounting, no fixed schedule. Active CAN log confirms exact 12h overnight, cross-shift handoff and selected production date SQL/API/XLSX parity; frontend 23/23, approved restore reverified. Existing import, stale 409, child identity, historical rates, Q6 and actual LibreOffice recalculation evidence retained. Promote criteria 02,03,09,14 to FULL PASS, preserve 13 prior criteria (13 restore reverified). All 01–17 FULL PASS; 17/17, zero remaining CAN criterion blockers. Task 07 OFFICIAL ACCEPTED YES at task scope; master official 7/20 (01–07). No production activation; CAN policy OFF. Windows installer/Office2016/NAS and integrated release acceptance remain at their corresponding Tasks 18–20; no waiver or Excel2016 claim. Task 08 EP now authorized; Task 09–20 remain paused until sequential acceptance. Evidence-only checkpoint, no application source changes, merge, deploy or live database action.
