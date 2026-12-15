# Master Defect Register — REM-004 baseline

Audit baseline: 92a2634e0661cf4bf7f1ac2ea22cc7cb4134581a. Remediation baseline: 2eac71cb4a916469c9045631a30df4f3abdcc852. No runtime PASS implied. Severity provisional; source-fixed is not closed acceptance. IDs refer to prior audit findings; line-level verification remains incomplete.

| ID | Severity | State | Evidence / next action |
|---|---|---|---|
| AUD-001 | P2 | SOURCE_FIXED | excelDbSync.cjs strict quantities; 1c38a0f; tests aaba055 |
| AUD-002 | P2 | SOURCE_FIXED | excelDbSync.cjs strict numeric edits; 1c38a0f; tests aaba055 |
| AUD-003 | P2 | RISK | desktop/package.json quick build gates |
| AUD-004 | P3 | UNKNOWN | desktop package/display version distinction |
| AUD-005 | P3 | SOURCE_FIXED | Capacitor alignment e2723ee; tests 2eac71c; lockfile reproducibility open |
| AUD-006 | P2 | SOURCE_FIXED | backend/worker.js drain before close b29bea3 |
| AUD-007 | P2 | RISK | shared numeric parser comma semantics |
| AUD-008 | P2 | SOURCE_FIXED_PARTIAL | active rejection controller and service now enforce existing 100-report limit; legacy input validation remains open |
| AUD-009 | P2 | RISK | Excel proxy header provenance |
| AUD-010 | P3 | UNKNOWN | legacy Render export paths |
| AUD-011 | P2 | RISK | process-local approved edit lock; DB concurrency review |
| AUD-012 | P2 | RISK | import preview path binding; main call sites |
| AUD-013 | P2 | RISK | compressed workbook resource limits |
| AUD-014 | P2 | RISK | CVK hardcoded ID/client code |
| AUD-015 | P2 | SOURCE_FIXED | active create/reject controller masks internal 5xx errors and uses sanitized DB error logging; runtime required |
| AUD-016 | P3 | UNKNOWN | permission OR semantics; review callers |
| AUD-017 | P2 | RISK | JWT audience main alias |
| AUD-018 | P2 | RISK | auth cache cross-request pending I/O |
| AUD-019 | P2 | RISK | auth cache invalidation across instances |
| AUD-020 | P2 | RISK | user management overlapping process scopes |
| AUD-021 | P2 | RISK | legacy review without version |
| DOC-001 | P1 | RUNTIME_REQUIRED / UNKNOWN | 400-worker latency stability; revalidate against current source and authoritative requirements |
| DOC-002 | P1 | RUNTIME_REQUIRED / UNKNOWN | Office 2016 acceptance; revalidate against current source and authoritative requirements |
| DOC-003 | P1 | RUNTIME_REQUIRED / UNKNOWN | SX3 workbook mapping; revalidate against current source and authoritative requirements |
| DOC-004 | P1 | RUNTIME_REQUIRED / UNKNOWN | shared machine roster; revalidate against current source and authoritative requirements |
| DOC-005 | P1 | RUNTIME_REQUIRED / UNKNOWN | CAN decimal contract; revalidate against current source and authoritative requirements |
| DOC-006 | P2 | RUNTIME_REQUIRED / UNKNOWN | independent scoring oracle; revalidate against current source and authoritative requirements |
| DOC-007 | P1 | RUNTIME_REQUIRED / UNKNOWN | runtime environment isolation; revalidate against current source and authoritative requirements |
| DOC-008 | P1 | RUNTIME_REQUIRED / UNKNOWN | role/device E2E; revalidate against current source and authoritative requirements |

## REM-005 additional evidence

- AUD-022 (P2, OPEN): productionTempController exports its own rejectSelectedReports after spreading managementController, shadowing the tested management rejection implementation. Active service uses partial-success semantics and lacks the model's row-lock/visibility guards. Preserve intended partial success while investigating transactional CAS; do not replace blindly.
- DOC-007: cloudflareDeploymentProfile.cjs enforces explicit test/production names, matching NODE_ENV and effective DB identity; deployed grants and runtime configuration remain unverified.

## Final integration CI remediation batch 1
- AUD-023 (P1, SOURCE_FIXED): manager approved KPI TS18047 nullable actual; explicit null guard, no numeric coercion.
- AUD-024 (P1, SOURCE_FIXED): invalidated auth loader replay can repopulate stale identity; fail closed for original waiters, subsequent request reloads. Updated regression now demands stricter authorization.
- AUD-025 (P2, SOURCE_FIXED): three frontend version contract files still expected literal version after metadata migration; retain source binding, package version and service-worker namespace checks.


## Technical CI / distribution separation and manifest trust checkpoint
Technical push marker `[task18-technical-ci]` runs only the two affected public standard Windows workflows, read-only, logs-only, no upload/publish. Manual distribution still requires both inputs and recorded tree-bound rights, license and cost approval; registers remain BLOCKED. GUI now requires the exact paired SHA256 of delivery and fixture manifests from its embedded trust catalog; standalone catalog is empty until reviewed evidence exists, dedicated CI binds its own same-run manifests after actual delivery verification. COM is blocked if provenance or raw verifier fails; both manifest handles held read-only during checks. Four additional trust self-tests plus same-run provenance probe configured, not yet verified. This is offline digest pinning, not a signature or protection against a compromised build/local host. No license/rights approval inferred; no Office2016/native UI acceptance. Official 17/20 (85%), 97 historical regression locks retained, Task18 OPEN. No MAIN/TEST changes or production publishing.


## T18-B/C checkpoint — 2026-12-15
T18-B PASS LOCK: actual Windows junction 1/1, run 49586394785 job 152691433596, source 721df28db4c8dec991755ff982515ab1cc612199. Probe run 49588703238 job 152699710318 SUCCESS verified 26.06 x64 runtime, source archive SHA256, 1292 files, version header; LF 94179bfcb2af38693acd9c941e847cad53a29a9b8d8c2e0ce46c29479bb09d43 and CRLF bb5ad168c0e9dc297b3e37f252527a3853a1c6fdd56a7bbebca1103ec3fbef69 reproduce previous runner hashes. Evidence docs/evidence/task18/t18-b-c-upstream-evidence.txt. 138 distinct checks retained. T18-C implementation pins official installer/source/runtime and both license hashes in sevenzip-lock.json; dedicated workflow gates build and stages source and original notices before bundle checksum. New scoped run 49589382428 at 5033fc0f77a01bc8aac7ecf01ddf94e1f80c49eb pending final verification; no new PASS claim. No distribution approval, reproducible build claim, real upload or Office native acceptance. Official 17/20 (85%), Task18 OPEN, PR396 Draft, SX3 NULL, CAN/EP OFF.


## T18-B/C verified resolution — 2026-12-15
T18-B PASS LOCK retained (actual junction 1/1 and LF/CRLF proof). T18-C scoped pin implementation and regression PASS LOCK: run 49589382428 job 152702195796 completed SUCCESS at source 5033fc0f77a01bc8aac7ecf01ddf94e1f80c49eb; 10/10 PASS, 0 FAIL/SKIP, 0.045s, actual official installer preparation and corresponding source/license staging SUCCESS. Runtime EXE/DLL hashes match prior dedicated build; no tool/version change or repeated full NSIS build. Both license texts read: source notice includes per-file mapping/public-domain statements, binary notice describes shipped components; retain both originals and source archive. Scope LGPL 2.1+, BSD 3-clause LZFSE/ZSTD, BSD 2-clause XXH64, unRAR restriction; no full distribution legal approval. Lock, preparation, staging and dedicated workflow implemented; packaging ordering test static, full dedicated workflow not rerun. Evidence docs/evidence/task18/pinned-sevenzip-run-49589382428.txt and t18-b-c-upstream-evidence.txt. 148 distinct scoped checks (138+10). No reproducible build assertion, no real artifact upload or publishing, no live DB/secret access. Task18 OPEN, official 17/20 (85%), PR396 Draft, SX3 NULL, CAN/EP OFF. T18-D and overall distribution/native gates remain separate.
