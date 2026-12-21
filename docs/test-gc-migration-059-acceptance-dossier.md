# PR #415 — Migration 059 TEST-only acceptance dossier

**Status:** PREPARED / NOT AUTHORIZED TO EXECUTE  
**Release flag:** `DO_NOT_RELEASE = TRUE`  
**PR:** #415 (Draft), branch `fix/test-seed-outside-worker-20261221`  
**Source baseline:** `ca00677ac9c49a2a7300afb3f1485886553db16c`  
**Scope:** `worker_management_test` only. No MAIN access, migration execution, SQL execution, seed, deploy, workflow dispatch, merge or publication is authorized by this document.

## 1. Evidence register

| Evidence | File / identity | Status |
| --- | --- | --- |
| Guarded manual preparation | `backend/scripts/prepareTestGcWorkType.js` — blob `7c448e55ca7bc5beb5a3b4727a3646b97c003cfc` | Source inspected |
| Offline mock regression | `backend/tests/prepare-test-gc-work-type.test.js` — blob `2315d866a4691e27a69f3f10a1fe94b770cfa69b` | 22 PASS / 0 FAIL **reported in prior offline execution**; no new run for this dossier |
| Database identity guard | `backend/services/testSeedGuard.js` — blob `d286984173bace999720657ae743b542cf031e55` | Source inspected |
| Historical origin | `backend/migrations/059_gc_machine_work_type_20261021.sql`, historical commit `1bbfc615206380c5d64fdae6f82d3390065e2b10` | Historical reference only; not executed |
| Real TiDB migration / restore rehearsal | TEST TiDB | **NOT_RUN / NO EVIDENCE** |
| TEST backup and recovery point | Owner-supplied snapshot ID, timestamp, retention and restore proof | **MISSING** |
| Approved GC mapping | Owner-signed exact `id`, `machine_name`, `gc_work_type` list | **MISSING** |

The regression uses a mock connection, not TiDB. It does not establish live pessimistic locking behavior, deadlock handling, transaction isolation, DDL completion, runtime identity, recovery time, or schema parity. Do not label the migration READY, PASS or RELEASED based on mock tests.

## 2. Exact proposed change and risk boundaries

The manual helper adds `machines.gc_work_type VARCHAR(10) NULL` if absent, checks its schema, then assigns `CUT` or `LONG` only to matching GC machines with NULL type. Classification is based on exact names `^Máy cắt số [0-9]+$` and `^Máy lồng số [0-9]+$`; other names remain unclassified. It requires explicit approved mapping JSON, rechecks database identity, locks candidate GC rows using `SELECT ... FOR UPDATE`, refuses conflicts and verifies affected-row counts. It does **not** automatically run from Worker startup. The code is a manually invoked exported function, not an executable CLI. Its TEST-only protection is conditional on correct runtime configuration and DB privileges; there is no independently verified runtime isolation evidence yet.

**Partial DDL:** In TiDB/MySQL, DDL and DML do not form one atomic rollback unit. A failure after successful ADD COLUMN may leave the column present and NULL; rolling back the subsequent DML transaction does not remove that column. A duplicate-column race is handled by re-reading schema; this is not proof of successful backfill. Do not automatically drop the column during recovery.

**Concurrent changes:** The helper checks a locked GC candidate snapshot but does not establish that no new GC machines can be inserted concurrently; DB transaction mode, `SELECT ... FOR UPDATE` semantics, process-code changes, deadlocks and schema-change races require separate TiDB validation. No blind retry after ambiguous commit. SQL comparisons such as `UPPER(TRIM(p.process_code))='GC'` and `gc_work_type NOT IN ('CUT','LONG')` depend on the database collation; case-sensitive value validation and whitespace/Unicode name matching require independent TEST verification. The exact-name regex in JavaScript is stricter than the historical prefix regex; unmapped machines must be explicitly reviewed.

**Identity:** The guard requires `KTC_ENVIRONMENT=test`, `KTC_TEST_SEED_ENABLED=true`, `KTC_TEST_SEED_DATABASE=worker_management_test`, `DB_NAME=worker_management_test`, and `SELECT DATABASE() = worker_management_test`. Cloudflare Worker execution is prohibited. Connection credentials must be restricted to TEST; configuration checks alone do not replace DB grants. The source checks `SELECT DATABASE()` repeatedly but cannot prove the credential lacks privileges on MAIN. Because the SQL uses unqualified table names, a separately verified TEST-only connection and permissions are mandatory.

## 3. Acceptance gates — G01–G08 must close before execution; G09 after execution; G10 remains enforced

- [ ] **G01 Owner authorization:** written approval for *this* branch/commit, manual TEST-only schema preparation, named operator, execution window, and exact target TiDB cluster/account.
- [ ] **G02 Isolation:** independent evidence that credentials and endpoint can access only `worker_management_test`; MAIN access denied; Worker/startup has no auto-invocation path.
- [ ] **G03 Backup:** completed TEST backup or export with immutable identifier, timestamp, retention beyond the change window, scope covering affected tables, and confirmed restore access. Backup status alone is insufficient; document a tested recovery procedure or Owner-accepted recovery risk.
- [ ] **G04 Preflight schema:** read-only evidence of `DATABASE()`, `machines`/`processes` base tables, required columns, existing `gc_work_type` type/null/default, schema-change activity, and exact GC machine inventory.
- [ ] **G05 Mapping approval:** Owner reviews all candidate `id`, *untrimmed* `machine_name`, expected `CUT`/`LONG`, pre-existing values, and unmapped GC machines; signs the exact JSON and records its checksum. Empty, ambiguous, duplicate, renamed or conflicting mappings require review, not automatic inference. Approval must bind to the actual preflight inventory and intended execution commit; environment flags and JSON alone are not cryptographic proof of Owner sign-off.
- [ ] **G06 Data safety:** verify no invalid existing types, no conflicting mappings, and no concurrent GC edits/DDL for the window; capture before-state and expected affected-row counts.
- [ ] **G07 TiDB compatibility:** independently validate transactional/locking behavior on disposable TEST-like TiDB, including `FOR UPDATE`, transaction mode, DDL and deadlock failure handling. Mock PASS does not close this gate.
- [ ] **G08 Operator readiness:** separate human approval for the one-time manual invocation, explicit abort thresholds, observation owner, and rollback decision-maker.
- [ ] **G09 Post-change acceptance (AFTER execution only):** capture schema, mapped/unmapped counts, exact changed IDs, NULL preservation, no MAIN change, application smoke evidence, and backup/recovery status. This gate is intentionally PENDING before the migration; it is not a pre-execution blocker.
- [ ] **G10 Release isolation:** PR stays Draft; no merge, deploy, publish, Worker seed startup, or release authorization from this dossier.

**Current disposition:** G01–G08 are **pre-execution BLOCKED**; G09 is **POST-EXECUTION PENDING**; G10 is an **ongoing release prohibition** (not an authorization to release). **STOP / OWNER_ACTION_REQUIRED.** No migration execution is permitted.

## 4. Preflight procedure (planning only; do not execute from this dossier)

1. Owner selects TEST-only maintenance window and freezes concurrent GC machine edits and schema changes.
2. Independent operator confirms account, TiDB cluster, endpoint, database grants and `SELECT DATABASE()` on a TEST-only read-only connection; save redacted evidence without credentials.
3. Inventory `machines` and `processes`, column metadata, all GC candidate rows and existing `gc_work_type` values; compare to the exact Owner-approved mapping and expected NULL backfill count.
4. Verify successful TEST backup, restore permissions, snapshot retention and recovery point; retain original machine records and schema snapshot.
5. Confirm no unexpected machine names, duplicate IDs, conflicting values, pending DDL, concurrent updates or incomplete prior migration.
6. Review source baseline, configuration guard and operator invocation mechanism. This helper exports a function; it has no automatic CLI execution entrypoint. An invocation requires a separately reviewed manual harness.
7. If any **pre-execution gate G01–G08** lacks evidence, or G10 isolation is not maintained, **do not run** migration or seed. G09 is assessed only after a separately authorized execution.

## 5. Authorized-window change and verification plan (not executed)

After a *separate* Owner approval, a designated operator may run the reviewed manual TEST-only helper with exact approved mapping and TEST-restricted credentials. Record start/end timestamps, commit SHA, redacted logs and DDL/DML results. If any error, timeout, deadlock, unexpected row count or ambiguous commit occurs, **stop**; do not auto-retry. Verify actual schema and data before deciding recovery. Post-check all mapped rows, unchanged pre-existing values, unmapped rows, NULL/zero semantics, and MAIN isolation. Obtain explicit Owner acceptance; do not infer approval from successful SQL.

## 6. Recovery / rollback decision tree (planning only)

| Observed state | Safe response |
| --- | --- |
| Failure before DDL | Confirm no schema/data change; record failure and stop. |
| Column added, no backfill committed | Preserve column and evidence; decide with Owner whether to retain compatible schema or restore TEST backup. **Do not auto-drop**. |
| DML transaction rejected/rolled back | Verify rollback on TEST and exact before/after rows; DDL may persist. Do not rerun without fresh mapping approval. |
| Commit outcome unknown | Treat as **ambiguous**, freeze changes, independently inspect TEST schema/data and transaction evidence; never blindly retry. |
| Partial or incorrect committed data | Stop writers, preserve forensic evidence, choose a reviewed compensating transaction from verified before-state or restore a validated TEST snapshot. Obtain Owner approval and verify no unrelated data loss. |
| Backup/restore unavailable | Stop; escalate to Owner. No destructive rollback without a proven recovery path. |

Restore is a separate, potentially destructive operation; choose the correct TEST recovery point and explicitly account for changes made after that point. Never restore or modify MAIN. Document actual RPO/RTO only after rehearsal.

## 7. Approval record (blank until Owner acts)

- Owner / approver: **PENDING**
- Target TEST cluster and database evidence: **PENDING**
- Approved branch and exact commit: **PENDING**
- GC mapping JSON checksum and sign-off: **PENDING**
- TEST backup snapshot / retention / restore rehearsal: **PENDING**
- Window / operator / rollback authority: **PENDING**
- Disposable TiDB compatibility evidence: **PENDING**
- Decision: **NOT AUTHORIZED — DO_NOT_RELEASE TRUE**

**Next single task:** request the Owner's TEST-only backup/restore evidence and mapping-inventory approval prerequisites, without assuming an actual mapping exists or executing migration. Do not close a gate without evidence.

## 8. G03 static source audit — documentation-only, no execution

**Audit baseline:** `b53a3bb567abd5e3c1961193c8809214c8b0ca03`. This section records source properties only; **G03 remains BLOCKED / NOT_VERIFIED**. No backup, restore, migration, SQL, test or workflow was run.

| G03 criterion | Classification | Source evidence / limitation |
| --- | --- | --- |
| Application logical backup implementation exists | **SOURCE_PASS** | `backend/scripts/createDatabaseBackup.js` writes compressed JSONL, manifest and checksum. Presence of code is not proof of a completed backup. |
| Artifact integrity verification implementation exists | **SOURCE_PASS** | `backend/scripts/verifyDatabaseBackup.js` invokes `disasterBackupArtifactService.verifyBackupArtifact`, which checks digest and structural counts. No real artifact verified here. |
| Encryption support exists | **SOURCE_PASS** | `createDatabaseBackup.js` supports AES-256-GCM when `KTC_BACKUP_ENCRYPTION_KEY` is provided. |
| Encryption is mandatory for backups | **SOURCE_FAIL** | When no encryption key is set, `createDatabaseBackup.js` warns and writes unencrypted `.jsonl.gz`. Proposal: require encryption for TEST migration recovery artifacts and fail closed if key is absent. |
| Backup entrypoint enforces TEST-only DB identity and MAIN denial | **SOURCE_FAIL** | `createDatabaseBackup.js` uses shared `../config/db`, with no call to `assertTestSeedIdentity`; manifest `database` comes from `process.env.DB_NAME`. Proposal: add dedicated TEST-only backup guard, verify `DATABASE()` on the backup connection, and independently restrict DB grants. This is a source gap for the **TEST-only workflow**, not a claim that the general backup tool must never support MAIN. |
| Deterministic full-table extraction | **SOURCE_FAIL** | Backup uses `SELECT * ... LIMIT ? OFFSET ?` without `ORDER BY`; a transaction snapshot alone does not guarantee stable pagination order. Proposal: deterministic keyset or explicitly ordered pagination with unique key and coverage checks. |
| Rehearsal restore entrypoint exists | **SOURCE_PASS** | `backend/scripts/rehearseDatabaseRestore.js` delegates to `restoreDatabaseBackup.js` with a separately named staging target; source presence is not a rehearsal result. |
| Restore target safety checks exist | **SOURCE_PASS** | `backend/services/disasterRestorePolicyService.js` rejects matching active target identity under its specified comparison and requires explicit environment classification/confirmation for mutation. This does not prove actual cluster isolation or permissions. |
| Low-level restore verifies artifact before writes | **SOURCE_PASS** | `backend/scripts/restoreDatabaseBackupIntoTarget.js` requires `KTC_RESTORE_LOW_LEVEL=YES` and invokes `verifyBackupArtifact` before schema/data writes. Its target connection permissions and correctness remain unverified. |
| TEST snapshot ID, timestamps, retention, scope, restore grants and actual restore success | **NOT_VERIFIABLE** | No live TiDB, artifact, operator or restore evidence was accessed in this audit. Owner evidence is still required. |
| Backup/restore compatibility with migration 059 on TEST | **NOT_VERIFIABLE** | No disposable TiDB rehearsal or post-restore schema/data comparison; no assurance of recovering `gc_work_type` state. |

**Additional source risk:** `rehearseDatabaseRestore.js` permits `KTC_ALLOW_NON_TEST_RESTORE_DB=true` to override its target-name pattern and compares the configured active host/database to the rehearsal host/database. A target name or config comparison is not proof of distinct cluster privileges. Proposal: require independently verified disposable target identity and restricted credentials before any authorized rehearsal.

**Scope boundary:** `backend/scripts/prepareTestGcWorkType.js` and `backend/services/testSeedGuard.js` guard the manual GC preparation, **not** the general-purpose backup/restore scripts. The migration helper's transaction rollback cannot undo a successful DDL column addition. Backup source code cannot close G03 without verified TEST snapshot and restore evidence.

**G03 decision:** **BLOCKED / OWNER_ACTION_REQUIRED**. Do not mark PASS or authorize migration based on this static review. Source proposals above are **not implemented** by this docs-only audit.

## 9. G03 remediation design — proposal only, not implemented

**Design baseline:** `e40b9e848fa6d1849f043316c1c1a05e5da2bf21`. Scope is a **dedicated migration-059 TEST backup/recovery entrypoint**, reusing general backup primitives without changing MAIN backup defaults. No application source changed; no regression run.

| Gap | Minimum source design | Required mock/offline regression | Source acceptance |
| --- | --- | --- | --- |
| TEST-only backup identity | Introduce a TEST-only wrapper around backup logic; before opening output, require `KTC_ENVIRONMENT=test`, expected TEST DB config, Worker exclusion, and a dedicated TEST-only DB account. On the **same backup connection**, check `SELECT DATABASE()` against `worker_management_test`; do not infer identity from `DB_NAME` or a query on a different pooled connection. Keep existing generic backup entrypoint behavior unchanged. | Wrong env, wrong DB config, connection reports MAIN, Worker mode, mismatched pooled connections, missing TEST credentials all reject before file creation. | SOURCE_PASS only if no TEST recovery write path bypasses identity guard; credential privilege isolation still needs independent evidence. |
| Mandatory encrypted TEST recovery artifact | TEST wrapper rejects absent/empty encryption key **before** opening any output; reuse AES-256-GCM, metadata, checksum and existing verification. Generic MAIN backup policy remains unchanged. | Missing key, invalid metadata, modified ciphertext, wrong key, truncated artifact, interrupted write and leftover partial file. | No unencrypted TEST migration artifact; verifier rejects corruption; no secrets in logs or Git. |
| Deterministic extraction | Replace unordered `LIMIT/OFFSET` in the TEST recovery path with ordered, uniquely identified rows. Prefer validated primary/unique keyset pagination; where no safe unique key exists, fail closed or use a separately reviewed consistent extraction strategy. Preserve a consistent transaction snapshot and verify table row counts and duplicate/missing-row invariants. | Multiple chunks, nonsequential/composite keys, NULL key components, no unique key, concurrent writers, empty tables, duplicate/missing rows, stable ordering. | Every row exactly once under a supported snapshot; unsupported table schema fails closed, never silently skips rows. |
| Restore target isolation | Dedicated TEST rehearsal wrapper requires separately identified disposable cluster/database, explicit non-MAIN account and grant evidence, verified source/target identity (not name regex alone), distinct endpoint+DB, and no unsafe override. Reuse `disasterRestorePolicyService` and `verifyBackupArtifact`; never restore into live TEST or MAIN. | Reject same endpoint+DB, MAIN destination, mismatched identity, unauthorized account, `KTC_ALLOW_NON_TEST_RESTORE_DB` override, missing confirmation, corrupted artifact. | All restore mutations target an independently verified disposable DB, with a reviewed operator approval and recoverable failure mode. |
| Recovery traceability | Persist redacted artifact metadata: source TEST cluster identity, DB identity observed on backup connection, UTC time, artifact digest, table/row counts, encryption status, retention/expiry, approved source commit and restore rehearsal reference. Keep secrets out of manifests. | Wrong source identity, expired artifact, missing digest, mismatched table counts, missing restore evidence. | Operator can correlate the same TEST scope and artifact across backup, verify, rehearsal and migration approval. |

**Additional implementation caution:** The generic backup script currently reads `VERSION()/DATABASE()` using a separate pool query, then writes `manifest.database` from `process.env.DB_NAME`; the proposed TEST wrapper must instead bind observed identity to the actual extraction connection. Its `SELECT * ... LIMIT ? OFFSET ?` lacks a deterministic order. `rehearseDatabaseRestore.js` allows a non-test target-name override; the TEST wrapper must not inherit that bypass. Do not mistake a target name containing `test` for privilege isolation.

**Review/acceptance sequence (not performed):** (1) approve dedicated TEST-only design, (2) implement source changes in a separately authorized task, (3) run offline mock regression and review results, (4) validate with disposable TiDB and a real restore rehearsal, (5) collect Owner evidence. **G03 remains BLOCKED**, and this design does not grant permission to run any of these steps.

## 10. G03 design feasibility review — static only

**Review baseline:** `614b9c1032320a3680e0c88731fccb2112d1eccc`. **Outcome: DESIGN_NEEDS_REFINEMENT**, not implementation acceptance. No application code or database operation was changed.

1. **A wrapper cannot safely `require()` the current backup CLI.** `backend/scripts/createDatabaseBackup.js` calls `main()` at module load, and currently invokes `db.testConnection()`, creates the backup directory, and opens a `.partial` output before obtaining/validating the extraction connection. **Minimum safe refactor:** extract a reusable backup function accepting an explicit connection, output policy and verified source identity; keep the existing CLI adapter and MAIN behavior unchanged. The dedicated TEST CLI must perform all TEST-only checks and validate encryption prerequisites **before directory/file creation**, then pass the same verified connection into the extractor. Do not silently switch pooled connections.
2. **Snapshot and pagination need a contract, not just `ORDER BY`.** The current backup script ignores failure when setting `REPEATABLE READ`, uses `LIMIT/OFFSET` without order, and records manifest DB name from env while `VERSION()/DATABASE()` runs on another connection. Require an explicitly supported consistent snapshot and a deterministic unique ordering/keyset strategy; fail closed for unsupported key types or absent safe keys. Compare counts and verify manifest identity/row coverage. For TiDB-specific snapshot behavior, classify compatibility **NOT_VERIFIABLE** until disposable validation.
3. **Artifact completion must be atomic from the consumer's perspective.** The current code renames `.partial` to final name before writing `.crypto.json`, `.sha256`, and `.manifest.json`. A crash can leave a final-named but unverifiable artifact. For TEST-only recovery, stage all required sidecars and payload, publish a final completion marker only after full verification, and prevent retention cleanup from treating incomplete artifacts as valid. Tests must cover interruption at each publication boundary and safe cleanup.
4. **Restore guard must run before target creation.** `backend/scripts/restoreDatabaseBackup.js` delegates to `disasterRestoreDatabase.js`, which checks a restore policy and artifact, then connects using separately supplied credentials and executes `CREATE DATABASE` on the target host. `assertSafeRestorePlan` checks configured names/hosts and confirmation, but neither it nor the rehearsal CLI proves that credentials cannot access MAIN. The TEST wrapper must independently attest source and destination identity, restrict grants, reject unsafe override, and deny any MAIN or live-TEST target before `CREATE DATABASE`. Target must be fresh disposable storage; no cutover.
5. **Compatibility with existing backup tooling:** preserve the generic `createDatabaseBackup.js` CLI semantics and MAIN retention policy, but ensure TEST-only path cannot bypass its stricter policy. Reuse `disasterBackupArtifactService.verifyBackupArtifact` and `disasterRestorePolicyService` where their contracts apply; do not change them globally without separate MAIN regression review. Source tests must demonstrate no changes to MAIN defaults and no accidental generic CLI invocation from the TEST wrapper.
6. **Restore lineage and safety:** require backup's observed source DB identity, artifact checksum, encryption status, schema/table inventory and approved mapping revision to match the intended TEST migration. A successful checksum only proves artifact consistency, not source authorization, correct data, retention, or recoverability. Verify restored rows/schema on a disposable target before claiming recovery capability.

**Regression design (NOT_RUN):** mock no-side-effects guard failures; same-connection identity; no-output-on-reject; snapshot isolation rejection; keyset/composite/no-key and multi-page coverage; crash during payload/sidecar publication; checksum/decryption failure; target identity/privilege mismatch; target already exists; unsafe override; MAIN generic backup behavior unchanged. Follow with a separately authorized disposable TiDB restore rehearsal.

**Acceptance:** design review is **SOURCE_REVIEW_COMPLETE / IMPLEMENTATION_NOT_STARTED**. G03 remains **BLOCKED / NOT_VERIFIABLE for actual recovery**. Do not authorize migration 059, backup, restore, test, workflow or deployment based on this document.

## 11. G03 implementation plan — six independently reviewable micro-commits (NOT STARTED)

**Plan baseline:** `57b257fd30bca50affb9079b0767b467a3f5aced`. These are proposed future changes only, not authorized execution. Proposed new paths do not yet exist. Each micro-commit must be reviewed and approved separately; source modifications and tests are out of scope for this docs-only step.

| Sequence | Micro-commit and exact planned paths | Focus / proposed regression files | Stop condition |
| --- | --- | --- | --- |
| M01 | Refactor `backend/scripts/createDatabaseBackup.js`; add `backend/services/databaseBackupEngine.js` (proposed); add `backend/tests/database-backup-engine.test.js` (proposed). | Extract callable backup engine with injected connection, output policy and identity; retain generic CLI adapter and MAIN defaults. Offline mock: module import has no side effects, generic CLI contract unchanged, no hidden second pool connection. | Stop if generic MAIN backup semantics change, CLI auto-run on import, or injected connection cannot be retained through all reads. |
| M02 | Add `backend/scripts/createTestGcMigrationBackup.js` and `backend/services/testGcRecoveryGuard.js` (both proposed); add `backend/tests/test-gc-recovery-guard.test.js` (proposed). Reuse `backend/services/testSeedGuard.js` without modifying its existing seed contract unless separately justified. | Enforce TEST-only env/Worker prohibition, explicit `worker_management_test`, observed `DATABASE()` on extraction connection, required encryption key, and TEST-only credentials before any file/directory creation. Mock wrong DB/env/Worker, absent key, mismatch, unauthorized role. | Stop on any bypass or side effect before guard; never claim database grants proven by mocks. |
| M03 | Update proposed `backend/services/databaseBackupEngine.js`; add `backend/tests/database-backup-pagination.test.js` (proposed). | Require supported consistent snapshot; deterministic primary/unique keyset or reviewed alternative for composite/nullable/no-key tables; full row coverage and count validation. Mock multi-page, concurrent writes, NULL/composite keys, empty/no-key tables, isolation rejection. | Stop if an unsupported table can be silently omitted, duplicated or backed up without snapshot guarantee. |
| M04 | Update proposed backup engine and `backend/scripts/backup/backupUtils.js` with TEST-only policy; add `backend/tests/test-gc-backup-artifact.test.js` (proposed). | Stage encrypted payload + metadata + digest, verify, then publish completion marker; retention must not classify incomplete artifacts as recoverable. Mock crash at each phase, wrong key, checksum mismatch, cleanup and expiration. Preserve generic MAIN retention. | Stop if incomplete artifact is accepted, secret leaks, or MAIN retention behavior changes. |
| M05 | Add `backend/scripts/rehearseTestGcMigrationRestore.js` and `backend/services/testGcRestoreGuard.js` (proposed); use `backend/services/disasterRestorePolicyService.js` and `backend/scripts/disasterRestoreDatabase.js` through an explicitly reviewed adapter; add `backend/tests/test-gc-restore-isolation.test.js` (proposed). | Verify source artifact lineage, target disposable identity and credential restrictions **before** `CREATE DATABASE`; reject MAIN/live TEST, existing targets, overrides and mismatch; require manual approval. Mock all denials. No cutover. | Stop if general restore path can bypass TEST guard or target access cannot be independently restricted. |
| M06 | Add `backend/tests/test-gc-recovery-integration-mock.test.js` (proposed); update this dossier and Owner register with **results only after authorized execution**. | Mock end-to-end artifact identity, guard order, restore verification contract, source parity and generic MAIN non-regression. Separately authorize disposable TiDB rehearsal before any G03 acceptance. | Stop on any source FAIL, incomplete artifact, MAIN regression, or missing real backup/restore evidence. |

**Dependency order:** M01 → M02 → M03 → M04 → M05 → M06. Each proposed source commit must have an explicit future authorization; do not implement or run regressions under the present instruction.

**Design acceptance vs operational acceptance:** SOURCE design review can be completed by inspecting code; G03 operational PASS additionally requires real TEST backup ID/time/retention/scope, restore grants and verified disposable restore. DDL migration 059 remains forbidden until Owner closes all prerequisite gates.

**Current state:** `IMPLEMENTATION_NOT_STARTED`, all proposed regressions `NOT_RUN`, G03 `BLOCKED`, PR #415 Draft, `DO_NOT_RELEASE=TRUE`.

## 12. M01 API and dependency-injection design review — source-only

**Baseline:** `d3b98a800d947ba3a17a42e528f72f17aa3de2de`. **M01 DESIGN_REVIEW_COMPLETE / IMPLEMENTATION_NOT_STARTED.** Proposed paths are not created by this review.

**Existing call graph:** `backend/package.json` maps `backup:db` to `node scripts/createDatabaseBackup.js`. The CLI currently loads dotenv and the shared DB module, then immediately calls `main().catch(...)`; its output directory/file are created before acquiring and checking the extraction connection. `db.testConnection()` and a separate `db.promise().query('SELECT VERSION(), DATABASE()')` are not identity evidence for the extraction connection. It also owns the connection/pool cleanup, writes gzip/AES-256-GCM, manifest/sidecars, and invokes `pruneRetention`.

**Exact proposed M01 API** (interface design, not code):
- `backend/services/databaseBackupEngine.js`: export `async function createDatabaseBackup({ connection, config, io, hooks })`. `connection` is a caller-owned mysql2-compatible connection with `query/beginTransaction/commit/rollback`; engine must never call `getConnection()` or `closePool()`. `config` includes `outputRoot`, `fileName`, `encryptionSecret`, `chunkSize`, `appVersion`, `schemaContractVersion`, `backupPolicy`, `sourceIdentity`. `io` injects file/stream/hash primitives for offline mock verification. `hooks` provides explicit `beforeOutput({connection, config})` and `afterPublish` lifecycle callbacks; `beforeOutput` must be awaited before mkdir/open. Return `{file,sha256,tables,retention,sourceIdentity}` only on complete success.
- Keep `backend/scripts/createDatabaseBackup.js` as a **CLI-only adapter**: `dotenv` and `../config/db` remain there; `npm run backup:db` remains unchanged. Adapter reads existing env/defaults, calls `db.testConnection()`, acquires one connection, invokes engine, releases it, closes pool, logs existing success/failure shape and sets `process.exitCode`. Do not import CLI from a TEST wrapper.
- A later M02 dedicated TEST CLI must acquire its own TEST connection, validate TEST guard and encryption key on that connection, and call the same engine with a strict `beforeOutput` hook. **No TEST-only constraints are imposed on generic MAIN CLI by M01.**

**Initialization order:** CLI env/config → obtain caller-owned connection → validate identity/policy hook on that same connection → validate output policy → create directory and exclusive `.partial` stream → begin consistent transaction → enumerate/extract → commit → finalize artifact and sidecars → retention → release connection in CLI `finally`. For the TEST path, M02 must move all guard failures ahead of output creation. M01 must not claim the existing isolation/pagination/artifact-publication risks are resolved; these remain M02–M04.

**MAIN compatibility invariants:** `backup:db` command, `KTC_BACKUP_DIR` default, `KTC_BACKUP_CHUNK_SIZE` bounds, filename format, optional encryption for generic backup, JSONL record format `KTC_DB_JSONL_GZIP_V1`, checksum/manifest/crypto sidecar names, daily/weekly/monthly retention, success/error CLI interface, and no Cloudflare Worker startup invocation must remain unchanged. Existing backup quirks must not be silently reclassified as verified; stricter TEST behavior belongs in later M02–M04.

**M01 mock regression design (NOT_RUN):** import engine without connecting/writing; require CLI import only as executable entrypoint; injected connection is used for every query/transaction; connection ownership and release exactly once; hook rejection before output; fs/stream failure cleanup; original CLI flags/defaults/exit codes/output contract; no change to MAIN retention or encryption default. A baseline compatibility snapshot must be reviewed before any future source refactor.

**Stop conditions:** any unintended DB query or filesystem effect on engine import, a second pooled connection, pre-guard output, changed MAIN behavior, incomplete cleanup, or unreviewed change to backup artifact format. No authorization to implement M01 or run tests is implied. G03 remains **BLOCKED**, PR Draft, `DO_NOT_RELEASE=TRUE`.

## 13. M02 TEST recovery guard design — static review only

**Baseline:** `daef720ac761c6410cac524ee6c111ea813c0096`. M02 **DESIGN_REVIEW_COMPLETE / IMPLEMENTATION_NOT_STARTED**. No source changes or tests performed.

**Source finding:** `backend/services/testSeedGuard.js` currently requires `KTC_TEST_SEED_ENABLED=true` and `KTC_TEST_SEED_DATABASE=worker_management_test`; this is appropriate for seed/migration but should **not** become a prerequisite for backup. `prepareTestGcWorkType.js` additionally rejects `KTC_CLOUDFLARE_WORKER=true` or `globalThis.__KTC_CLOUDFLARE_WORKER`; this Worker prohibition is not inside the generic seed guard. `backend/config/db.js` supports different Node and Worker connection implementations, so the dedicated backup entrypoint must select a Node-only connection and never import the CLI backup script for side effects.

**Proposed API (not implemented):** `async assertTestGcRecoveryIdentity({ connection, env, runtime, expectedDatabase = 'worker_management_test' })` in `backend/services/testGcRecoveryGuard.js`. Return a frozen, redacted `{database, observedDatabase, runtimeClass, observedAccount, sourceFingerprint}` attestation or throw a stable `TEST_GC_RECOVERY_*` error. The caller must pass the **same** connection to `databaseBackupEngine.createDatabaseBackup`; no separate pool query or connection switching is permitted. Account/cluster fingerprint is informational until independently verified; do not pretend `CURRENT_USER()` alone proves grants.

**Mandatory pre-output sequence:** (1) check `KTC_ENVIRONMENT === 'test'` and a dedicated explicit `KTC_TEST_GC_RECOVERY_ENABLED === 'true'` authorization flag; (2) reject `KTC_CLOUDFLARE_WORKER === 'true'`, `globalThis.__KTC_CLOUDFLARE_WORKER` and Worker runtime capability; (3) validate `DB_NAME === 'worker_management_test'`, required TEST-only connection config and approved target scope; (4) require nonempty `KTC_BACKUP_ENCRYPTION_KEY` and reject plaintext mode; (5) acquire one connection with caller-owned lifetime; (6) on **that connection**, query `SELECT DATABASE() AS db_name, CURRENT_USER() AS current_user` and require exact database identity; (7) verify pre-approved credential/endpoint fingerprint and externally documented least-privilege evidence; (8) pass attestation and same connection to engine; (9) only then allow directory creation, `.partial` stream opening or retention operations. Environment and encryption checks must happen **before even acquiring** a DB connection where feasible. Any guard failure must produce no filesystem side effects.

**Least privilege:** A source guard cannot prove TEST-only grants. Require a separately provisioned read-only TEST account, independent cluster/account evidence and explicit proof that MAIN access is denied; do not query MAIN to test denial in this review. If evidence is missing, classify operational permission `NOT_VERIFIABLE` and prevent authorized backup operation until approved.

**Planned mock regressions (NOT_RUN):** reject wrong environment, missing dedicated enable flag, Worker env/global, wrong DB config, missing/empty encryption key, observed `DATABASE()` mismatch, malformed/missing query row, fingerprint mismatch, unapproved account, switched connection, and simulated connection failure. Assert zero mkdir/open/rename/prune on all rejects, no SQL before static checks, exactly one caller-owned connection, no credentials in logs, seed flag independence, and generic MAIN CLI behavior unchanged.

**Acceptance:** M02 source design `SOURCE_REVIEW_COMPLETE`; runtime account grants, TEST backup existence and restore remain `NOT_VERIFIABLE`. No authorization to implement, test, run backup, SQL or migration. G03 `BLOCKED`, PR Draft, `DO_NOT_RELEASE=TRUE`.

## 14. M03 consistent snapshot and deterministic pagination — static design review

**Baseline:** `cd4dd181815130341bb9df9e218ed16938a6dd87`. **M03 DESIGN_REVIEW_COMPLETE / IMPLEMENTATION_NOT_STARTED**. No SQL, test, backup, migration or TiDB session executed.

**Verified source gaps:** `backend/scripts/createDatabaseBackup.js` calls `SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ` but suppresses errors using `.catch(()=>{})`; then `beginTransaction()`, `SHOW TABLES`, `SHOW CREATE TABLE` and unordered `SELECT * ... LIMIT ? OFFSET ?` across pages. It does not inspect unique keys, check a snapshot-wide expected row count, or prove that schema enumeration and data extraction refer to one stable schema. `backend/config/db.js` uses mysql2 pool on Node but has a distinct Cloudflare HTTP transaction adapter; M03 TEST backup must use the authorized Node connection, not assume parity with Worker semantics.

**Proposed source design (future M03 only):**
1. Acquire and retain the **same caller-owned TEST connection** verified by M02. Explicitly establish supported consistent read transaction and fail closed on isolation or BEGIN error. Do not swallow isolation failures. Verify actual TiDB snapshot guarantees in a disposable environment before accepting correctness; a transaction label alone is insufficient.
2. Enumerate tables and metadata under a reviewed schema-freeze contract. Detect schema changes/DDL drift; abort on ambiguous or unsupported snapshot/metadata behavior. A concurrent DDL lock/freeze requirement is an operational gate, not something a mock can prove.
3. For each table, read ordered primary-key metadata first; alternatively use a **fully non-null, truly unique** key whose uniqueness and ordering are verified. Do not use nullable unique indexes as if they identify every row; if nullable components exist, reject or require a separately reviewed strategy. Validate stable types/collations and deterministic tie-breaking.
4. Build parameterized lexicographic keyset continuation predicates, e.g. `(k1 > ?) OR (k1 = ? AND k2 > ?)` for a two-column ascending composite key, with an explicit unique `ORDER BY k1,k2 LIMIT ?`. Quote identifiers defensively; bind values; do not concatenate row values. Store the last emitted key and require strictly increasing keys, no duplicates, and complete page traversal. For unsupported key types, non-unique keys, no safe key or unsupported comparison/collation: **fail closed**; do not silently fall back to unordered OFFSET.
5. Under the same validated snapshot, compute `COUNT(*)` per table and compare with emitted row count; record expected and emitted counts, key specification and source identity in manifest. This is a **necessary but insufficient** integrity check: equal counts alone cannot prove no missing+duplicate row, so also enforce unique-key monotonicity and end-of-pagination. Schema/table list completeness must be checked independently.
6. Treat concurrent inserts/updates/deletes as invisible or visible according to the **verified snapshot contract**, never by assumption. Keep one transaction/connection for all pages; abort if the connection drops, snapshot expires, transaction restarts, or schema changes. No automatic retry/replay across snapshots.
7. Restore compatibility: preserve generic MAIN backup CLI behavior and the JSONL format unless a separately approved versioned manifest extension is required. M03 applies stricter pagination policy only to the dedicated TEST recovery flow. Do not claim operational completeness until disposable TiDB validation and restore comparison.

**Planned mock regressions (NOT_RUN):** one/multiple/empty pages; exact chunk boundary; ascending single/composite keys; duplicate and out-of-order keys; NULL in unique components; no primary or eligible unique key; non-comparable key type; collation boundary; schema drift; count mismatch despite equal page lengths; concurrent inserts/updates/deletes simulated under snapshot; isolation setup failure; connection drop/transaction restart; malicious identifier escaping; parameterized predicates; generic MAIN CLI unchanged.

**TiDB-specific items — NOT_VERIFIABLE without disposable runtime:** consistent snapshot of DML and schema across `SHOW TABLES`, `SHOW CREATE TABLE`, `SELECT`, `COUNT(*)`; behavior under concurrent DDL and GC/snapshot lifetime; collation/composite-key ordering; transaction and driver semantics; repeatability across long backups. **G03 remains BLOCKED** regardless of design approval.

**M03 stop criteria:** unsupported schema/key, unverifiable isolation, snapshot restart/expiration, unexpected count/key sequence, schema drift, incomplete artifact, or any MAIN regression. No source changes authorized by this review.
