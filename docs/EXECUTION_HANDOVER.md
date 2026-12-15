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


## Task18.3 Windows packaged runtime SCOPED PASS LOCK — 2026-12-15
Accepted source d8747a38bff4647781f841e1e9b1136fa48d18ac, Run49537429300 Job152517330330 SUCCESS. Shared packaging tests2/2 PASS, preflight PASS, actual shared loads both versions PASS, three unsigned EXEs built with SHA256. Setup and Portable each 12/12 packaged IPC PASS; separate identities, actual executable/process proof, restart PASS; setup migration failure expected, schema1 revision2 retained; upgrade schema2 revision3/output193, rollback schema1 revision2/output192, backup/restored hash identical. Independent offline verifier emitted before/after audit with count1, integrity ok, NULL/0 preserved, mutation history. Connector parsed all emitted JSON and checked these invariants; logs-only, no raw artifact independent download. Same installed EXE hash across versions is expected for unedited Electron host binary; package metadata/schema distinguish versions. Evidence docs/evidence/task18/run-49537429300-evidence.json and -log.txt. Lock only synthetic packaged runtime scope; Task18.3 overall remains OPEN for persisted raw artifact verification and native interaction; Office2016 independent BLOCK_ENV, physical power loss not proven. No rerun of accepted CI. Linux full log still pending persistence. Official17/20 (85%), Task19 NOT STARTED, PR396 Draft, SX3 NULL, CAN/EP OFF. No MAIN/live TEST/TiDB/Cloudflare or publishing changes. No artifact uploads (both skipped). Next: verify legitimate licensed Office2016 environment and zero-cost artifact quota before any execution; no substitute evidence.


## Remaining-gate tooling checkpoint
Added local Office one-command wrapper, COM case-set/identity/reopen checks and independent EXE byte/PE verifier. Native UI procedure and exact local prerequisites documented in docs/TASK18_LOCAL_ACCEPTANCE.md. No Windows or licensed Office execution in this session; new tools require actual regression and native validation before acceptance. Existing runtime lock unchanged. Original Linux evidence file available in conversation, SHA256 951b7b65264c2303ae9460b3a2bf52b3608dfc3754fde5ce7c56af06085c6ab2; full log persistence not yet completed. Official17/20, no CI, no MAIN/TEST/hosting changes.


## Local tooling repair checkpoint
Original Linux log persisted in commit cb246b7be1b8cd19de0e72e22dd7343900e360ae; blob 89203416da6e984f82371042eeac5c963214648a matches container git hash-object, 14267 bytes, SHA256 951b7b65264c2303ae9460b3a2bf52b3608dfc3754fde5ce7c56af06085c6ab2. Source audit discovered previous COM edit duplicated script tail through JS replacement dollar-quote expansion. Removed duplicate and restored full hash regex. Static single-header/single-exit checks pass; actual PowerShell/COM not executed, no new acceptance. Official17/20, no CI reruns.


## Delivery PE regression — local scoped result
Source reference 34ba104d92225d8f2b72ed71c0faa0c7830977e3, full verifier blob 0dbc12452b13329d6e41b7faad3e0f09b2fe3d29. Container raw GitHub DNS unavailable; reconstructed only exact PE/checksum function prefix from connector output, not entire verifier. Python 3.13.5, python -m unittest -v test_delivery_pe: 8 PASS, 0 FAIL, 0 SKIP in 0.009s. Header fixture only, not real executable or delivery acceptance. Tested prefix Git blob 7600edd6f6f4f1591db4bd0eda09fef35b0ac761 SHA256 4e5d2dd128937d73800c836921480bb0e202d81c431bbd5f39ded5580e75ccc4; test blob a065ca659fc6954aa4adaf363d325188504337f8 SHA256 cae8e141d7a5146f4dabba5fea23e73c11713248ef79d3100aed3f5e4f60bd76; raw log SHA256 d4c33453f2a2b45469840b9ad6edd35d873c8e05d204af72789b5656c1876db8. Evidence under docs/evidence/task18/delivery-pe-*.txt. Next: full verifier XLSX/SQLite regression and manifest integration; no rerun of locked gates. Official17/20 (85%), Task18 OPEN, PR396 Draft, SX3 NULL, CAN/EP OFF, no live changes or CI.
