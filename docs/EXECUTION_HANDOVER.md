# KTC WMS execution handover

Read this document first at every new session; verify branch HEAD and latest run, then read Task18 register and master register. Append evidence/history, never erase accepted results. Commit source, tests and small sanitized textual evidence, not secrets, live data, EXEs or large files.

Repository: Nan1233/worker-management-system
Branch: validation/task18-windows-office2016
Parent reference: b80ca5e5247da00ec13f18c372a926d76801b2dd (resolve actual HEAD using GitHub; this file cannot self-reference its commit hash).
Official: 17/20 (85%), Task18 OPEN, Task19 NOT STARTED, PR396 Draft, SX3 NULL, CAN/EP OFF.

## Locked evidence
Task18.1 source/CI PASS; Task18.2 scoped Electron source IPC 12/12 run49514336920 job152436937141. Linux integration26/26 source ce7723d8. Windows affected suite27/27 and three EXE builds at c17bd96e, run49521541284 job152462065357; log excerpt docs/evidence/task18/run-49521541284.txt. Overall run FAIL at Portable first launch exit1 with empty redirected output. No packaged IPC accepted.

## Next action
Read latest [task18.3-runtime] run for startup diagnostic commit. Inspect startup JSONL and actual failure, fix root cause, run affected regression only and verify real Setup/Portable IPC, restart, upgrade and rollback. Persist logs/checksums and update all three registers. Public standard Windows compute logs-only, no cache or upload unless storage budget verified; do not run duplicate jobs. Office2016 actual licensed runtime and persisted artifact verification remain independent blockers. No MAIN/live TEST/TiDB/Cloudflare or publishing changes. Keep official progress until all mandatory evidence. Never claim PASS based on source alone.


## Task18.3 Windows attempt 4 — root cause isolated
Source fca2c59d263dad7ce4c15c16088332a7f9bd2882, Run49533358418 Job152503158324: preflight PASS, startup diagnostics 2 PASS/0 FAIL/0 SKIP (145.8931ms), three unsigned EXEs built, Portable initial FAIL exit1. Synchronous journal proves profile/paths/API ready, patch-v5 then MODULE_NOT_FOUND ../../shared/xlbvSavedSummary.cjs in originalProcessExcelTemplate.cjs. Fixed three direct shared imports to use existing resources/shared pattern and added four XLBV files (including transitive arithmetic) to acceptance and default packaging manifests; no calculation logic changed. Added isolated package-layout regression and post-build actual resource require gate. Both upload steps SKIPPED; prior scoped run49533358316 SKIPPED. Evidence docs/evidence/task18/run-49533358418.txt includes startup journal and checksums. Retry only affected packaging tests and packaged runtime, no separate rerun of locked 27 or 2 tests. No PASS claim for new source until CI. Official17/20, Task18 OPEN, Task19 NOT STARTED; no live MAIN/TEST/hosting/publish changes; Office2016 and persisted artifacts independent blockers.


## Task18.3 attempt 5 — status checkpoint
Verified HEAD d8747a38bff4647781f841e1e9b1136fa48d18ac and read handover/registers. Run49537429300 Job152517330330: checkout, Node setup, diagnostics, PowerShell parser and npm ci SUCCESS; dedicated package build/runtime IN_PROGRESS at inspection. No new runtime PASS/FAIL established. Do not start duplicate CI; fetch completed job log and persist sanitized evidence, then fix any demonstrated failure. Retain prior Linux26/26, Windows27/27 and startup2/2 scoped locks; official17/20 (85%), Task18 OPEN, Task19 not started. Office2016 and persisted artifact independent blockers. No source changes or new CI in this checkpoint. Linux full log still to be persisted. No live DB/hosting/publish changes.
