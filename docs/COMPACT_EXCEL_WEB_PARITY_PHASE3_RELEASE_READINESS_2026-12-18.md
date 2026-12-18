# Phase 3 release readiness — PR #409

Baseline: 864bb58cec0f5dfcb4cc6a449e9d290b8f5d7fe3.
Technical source accepted: 61e837404283c30cfb90199f5611a91e414f9962.
PHASE_2_CLOSED = TRUE. DO_NOT_RELEASE = TRUE.
No merge, deploy, publish, MAIN changes or feature flag activation authorized.

## Readiness register

| Gate | Status |
|---|---|
| R01 Phase 2 evidence | PASS — existing acceptance register |
| R02 Repository runtime configuration | PASS — render.yaml rootDir ., npm ci --prefix backend, NODE_PATH, backend cwd, /api/health/ready |
| R03 Actual Render environment and feature flag OFF | OWNER_ACTION_REQUIRED — not inspected |
| R04 Private template provisioning | OWNER_ACTION_REQUIRED |
| R05 Rollout and rollback procedure | PREPARED — not executed |
| R06 TEST live endpoint smoke and access control | NOT_RUN |
| R07 Repeated/concurrent export and archive lifecycle | PASS — no-deploy technical gate; live TEST separate |
| R08 Owner authorization | OWNER_ACTION_REQUIRED |

## Runtime contract
Set KTC_WEB_V6_EXCEL_ENABLED=false explicitly in the target service; only exact true activates V6. KTC_V6_TEMPLATE_ROOT must be an absolute deployment-owned private directory, not publicly served or request-writable. Provision the four canonical templates from backend/templates: Workbook1.xlsx, 03_MAU_KIEM_1.xlsx, 04_MAU_KIEM_2.xlsx, Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx. Verify hashes against accepted source, readability, regular nonempty files, no file symlinks. Do not expose secrets. Verify actual Render root, build/start commands and Node version; repository settings alone are not live evidence.

## Proposed rollout (requires separate Owner approval)
1. Record current deployed revision, environment settings (redacted), legacy export baseline and known-good rollback revision. Confirm target TEST service and no automatic MAIN deployment.
2. Deploy accepted candidate to isolated TEST only with flag false; check readiness and legacy export.
3. With explicit authorization enable flag in TEST only; verify authenticated scoped export for all ten processes, denied out-of-scope requests, approved-only data, historical values, empty months, repeat/concurrent exports, cleanup, and latency/error/memory against agreed baseline. The flag is service-wide, not a per-user canary; isolate the TEST service.
4. Disable flag after testing. Record actual evidence and obtain separate production authorization before any merge or production deployment. Production rollout is not authorized by this document.

## Rollback
On authorization/data leak, wrong report identity, workbook corruption, repeated export collision, readiness failure or unacceptable latency/error/memory: stop rollout, set flag false on affected service and apply required restart/redeploy only with authorization. Verify legacy export and readiness; if not restored, redeploy recorded known-good revision under Owner control. Preserve logs and evidence, do not modify production records. No rollback executed here.

## Owner approval
Owner must identify target service, accepted revision, private template root, actual flag state, rollback revision, monitoring thresholds, change window and authorized operators. Explicit TEST approval is separate from production release approval. No credentials in register. R06/R07 require live TEST evidence; simulated packaging PASS is not live acceptance.

PHASE_3_PREPARATION = COMPLETE.
PHASE_3_CLOSED = FALSE.
RELEASE_AUTHORIZED = FALSE.
DO_NOT_RELEASE = TRUE.

## Technical preparation follow-up
Static archive lifecycle finding (source verified, runtime reproduction NOT_RUN):
- processExcelExportService.buildProcessWorkbook passes a deterministic monthly filename and shared tempRoot.
- templateDrivenProcessExcelExportService.buildV6ProcessWorkbook writes that path with wx.
- desktopExcelExportController.sendWorkbook streams the result without cleanup.
- excelExportJobManager.run rejects overlapping active heavy jobs with HTTP 429 EXCEL_JOB_BUSY; this is not proof of archive isolation throughout response streaming.
- A retained archive causes a subsequent identical path write to fail EEXIST. R07 was BLOCKED_PENDING_REGRESSION_AND_FIX at this checkpoint; superseded by final acceptance below.
- Proposed fix: unique private per-request archive directory, preserve download filename and exclusive write, cleanup owned artifacts on success, stream failure and build failure. Preserve legacy archive behavior. Verify sequential repeated exports, overlapping streams, cleanup and failure isolation in no-deploy regression. Do not replace wx with overwrite.

Feature flag static contract: KTC_WEB_V6_EXCEL_ENABLED must equal exact string true to activate V6; unset or false selects legacy. Separate ENABLE_PROCESS_EXCEL_EXPORT must be true for the process endpoint to be available at all (otherwise HTTP 503 PROCESS_EXCEL_DISABLED). Do not change either live setting without authorization. Rollback to V6 false preserves the legacy branch but does not enable a disabled endpoint.

Owner checklist: confirm target TEST service and revision, disable automatic deployment as appropriate, record known-good revision, verify repository-root build and backend cwd, set absolute private template root with four verified files, confirm writable private EXCEL_PROCESS_TEMP_ROOT (or backend/exports-process default), confirm both flags and existing authorization settings, record restart/redeploy requirements and monitoring thresholds. Actual environment and live rollback remain unverified. R03/R04/R06/R08 require Owner involvement; R07 no-deploy regression/fix is now complete; see final acceptance below. No application source changed in this follow-up.

## R07 final technical acceptance
Validated source: ef4fe1d29ef967297a1a1c4e151596ce48f5dd30.
Backend run 50262233188 job 155023476568: 1552 pass, 0 fail. Test 1476 V6 archive repeat, overlap, exclusive write and response cleanup PASS. P0 run 50262233196 SUCCESS; Frontend run 50262233195 SUCCESS.
Unique per-request directories, exclusive write, stable download filename, successful/failed stream cleanup, injected write failure cleanup and legacy fixture isolation passed. Regression uses mocked workbook builder and response streams, not live HTTP or abrupt worker termination. Live TEST verification remains R06 NOT_RUN; include repeated/concurrent HTTP export and archive cleanup in that gate.
R07_TECHNICAL_GATE = CLOSED_PASS.
PHASE_2_CLOSED = TRUE.
PHASE_3_CLOSED = FALSE.
RELEASE_AUTHORIZED = FALSE.
DO_NOT_RELEASE = TRUE. Keep PR Draft and feature flag OFF. No deployment or MAIN changes.

## Final Owner handoff — 2026-12-18
Handoff baseline 39eebbd984dbd14c3102d7a45cf9434fcf5c0659; validated application source ef4fe1d29ef967297a1a1c4e151596ce48f5dd30. PR #409 verified Draft, unmerged. No source changes or CI reruns.

### TEST configuration worksheet
Use isolated TEST service and TEST database only; verify service ID, database identity, deployment branch and auto-deploy disabled before authorization. Repository root ".", build npm ci --prefix backend, start export NODE_PATH="$PWD/backend/node_modules" && cd backend && npm start, readiness /api/health/ready. Verify actual Node version against accepted CI. Explicit KTC_WEB_V6_EXCEL_ENABLED=false; retain current ENABLE_PROCESS_EXCEL_EXPORT until Owner authorizes endpoint testing (must be true for endpoint availability). KTC_V6_TEMPLATE_ROOT absolute private deployment-owned directory, readable by runtime, not public or request-writable. EXCEL_PROCESS_TEMP_ROOT private writable directory; default backend/exports-process. No credentials in this worksheet. Actual service ID, absolute paths, current revision and environment values require Owner confirmation.

### Canonical private template manifest
Verified all four Git blobs at handoff baseline, with ZIP signature. These are Git blob SHA-1, not raw file SHA-256. Compare deployed file using git hash-object or equivalent Git blob hashing.
| Source under backend/templates/ | Git blob SHA |
|---|---|
| Workbook1.xlsx | 894f814a99b87536be218dbaca431881a769e2ba |
| 03_MAU_KIEM_1.xlsx | c227d96c5475c21f06d75c74984b44a0e32054a9 |
| 04_MAU_KIEM_2.xlsx | c905ee03dda3dc055f574a0e2ab4481fe780f8cc |
| Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx | 3135469e6f9ab356d4a1d8a5d3487e29123956df |
Manifest PASS; live provisioning NOT_RUN. Verify regular nonempty files, no file symlinks, private access, exact hashes.

### Live TEST acceptance (all NOT_RUN; separate authorization required)
- T01 verify isolated TEST identity, accepted revision, readiness, legacy export with V6 false.
- T02 authorized TEST-only flag activation and scoped exports for GC, MAI, DO, CAN, EP, XLBV, K1, K2, SX3, CVK; open workbook and compare against accepted Desktop contract, approved-only reports, identity, historical snapshots, NULL/0 and overnight timestamps.
- T03 unauthenticated and out-of-scope requests denied; no cross-process or pending/rejected data leakage.
- T04 empty month, repeated same month/process, overlapping downloads; busy response 429 acceptable per existing contract, retry must succeed; no EEXIST or cross-request file deletion.
- T05 successful and aborted stream cleanup, injected write failure where safe, worker termination/orphan handling observed; no production fault injection.
- T06 record latency, memory, error rate, disk usage against Owner-approved baseline and thresholds; no invented thresholds.
- T07 restore V6 false, verify readiness and legacy export; record rollback evidence.
Each case records timestamp, revision, TEST service, actor role (no credentials), request ID, expected/actual, PASS/FAIL and redacted evidence. No production data mutation.

### Owner authorization checklist
Owner supplies TEST service ID, TEST DB confirmation, accepted source revision, actual flag values, private template root and manifest verification, archive root, known-good revision, maintenance window, authorized operator, monitoring thresholds and explicit TEST deployment/activation authorization. Record prior environment values and rollback procedure. On wrong data, access leak, workbook corruption, EEXIST, readiness or threshold failure stop, restore flag false with authorized restart, verify legacy/readiness; if unsuccessful restore known-good revision with Owner authorization. Preserve logs. Production release requires separate explicit approval after live TEST PASS. Do not infer authorization from technical PASS.

### Final gate disposition
R01 PASS; R02 PASS (repository only); R03 OWNER_ACTION_REQUIRED; R04 MANIFEST_PASS / LIVE_PROVISIONING_OWNER_ACTION_REQUIRED; R05 PREPARED; R06 NOT_RUN; R07 CLOSED_PASS (no-deploy); R08 OWNER_ACTION_REQUIRED.
All no-deploy handoff documentation prepared. No live environment verified, no deployment, no flag changes, no MAIN modifications.
PHASE_3_OWNER_HANDOFF = COMPLETE.
PHASE_3_CLOSED = FALSE.
RELEASE_AUTHORIZED = FALSE.
DO_NOT_RELEASE = TRUE.


## Cloudflare Browser V6 — C07 CI acceptance (supersedes Render rollout assumptions for Browser V6)
Validated source: 42fad56ec62d39cfd2499de4df1577eaf65e471f. Browser V6 acceptance run 50267942320, job 155042631608 SUCCESS. npm ci, TypeScript, Vite build, scoped HTTP fixture regression, private template regression, Desktop workbook regression and packaging contract, real Chromium workbook parity (GC, MAI, DO, CAN, EP, XLBV, K1, K2, SX3, CVK), Wrangler dry-run all PASS within CI scope (8/8). Wrangler 4.176.0 upload 37309.18 KiB, gzip 2306.12 KiB; dry-run exited without deployment. TEST configuration flag KTC_BROWSER_V6_EXCEL_ENABLED=false. Browser V6 uses scoped approved payload and authenticated bundled private templates, not Render or server-side workbook generation. Earlier Render provisioning instructions are historical Node-path evidence only, not the Browser V6 deployment plan.
HTTP tests use fixture authentication and database executor, not full live production middleware; Desktop packaging contract is not a packaged Electron execution. Live TEST identity, actual flag state, full HTTP authorization, historical/empty/concurrent browser cases, performance and rollback remain unverified. C07_CI_GATE = CLOSED_PASS; C08/T01–T07 = NOT_RUN. Adapt live lifecycle checks to browser worker termination and private template delivery rather than Node archive creation. No deployment or activation authorized here. PR #409 verified Draft and unmerged. PHASE_3_CLOSED = FALSE. RELEASE_AUTHORIZED = FALSE. DO_NOT_RELEASE = TRUE.


### C08 offline evidence

Run 50269648829 job 155048429625 SUCCESS: historical NULL/0, overnight, concurrent parity, cancellation, empty month. Fixture latency 259.7/266.2 ms; no Owner threshold. MySQL service initialization run 50270471753 PASS; integration not yet validated. Production data router regression uses SQL-backed fixture controller, not canonical bulk loader. C08 PARTIALLY_VALIDATED; LIVE_TEST NOT_RUN; DO_NOT_RELEASE TRUE.

- Run 50270471753 job 155051254810: actual production template router MySQL integration step SUCCESS; full workflow still running at observation. Data fixture and canonical loader acceptance remain separate.
