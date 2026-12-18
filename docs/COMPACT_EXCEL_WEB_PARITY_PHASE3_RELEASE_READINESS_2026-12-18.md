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
