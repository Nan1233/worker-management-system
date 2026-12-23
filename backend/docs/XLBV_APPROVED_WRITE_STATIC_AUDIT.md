# XLBV approved-write static audit (source only)

Scope: `release/ktc-unified`, cumulative commits 200–203. This is a static inspection record, **not** runtime/DB/test acceptance.

## Inspection coverage

- Read all 240 non-test JavaScript/CJS files under `backend/{controllers,models,services,utils}` at the inspected HEAD, searching for literal `INSERT INTO production_reports`, `UPDATE production_reports`, `DELETE FROM production_reports`, and `REPLACE INTO production_reports`. Files were read in bounded batches.
- Also inspected `backend/routes/productionRoutes.js` and `backend/routes/productionTempRoutes.js`, and callers for Excel sync, edit proposals, approved edits and restores.
- Search is limited to literal SQL statement forms and these directories. Dynamic SQL, scripts, migrations, external database clients and files outside this scope are **not certified** by this record.

## Direct approved parent writers

| Source | Operation | XLBV protection |
| --- | --- | --- |
| `models/productionTempApprovalModel.js` | INSERT | `productionTempApprovalSnapshotService` validates saved mapping; requires mapping for process code XLBV |
| `services/approvedReportExcelCreateService.js` | INSERT | Rejects direct Excel creation of XLBV before insert |
| `services/approvedReportEditService.js` | UPDATE | Resolves process code from DB; requires valid mapping and prevents changing mapped fields, defects, deductions and extra_data |
| `services/approvedReportRestoreService.js` | UPDATE | Resolves process code from DB; validates target and post-restore XLBV mapping |
| `models/productionModel.js` | INSERT/UPDATE/DELETE | Legacy writes reject XLBV (including process transitions to XLBV) |
| `controllers/productionController.js` | UPDATE status | Soft delete only; preserves saved mapping and creates approved versions |

## Caller review

- Excel existing-row sync calls `updateApprovedReport`; new-row sync calls `createApprovedReportFromExcel`.
- Web approved edit calls `updateApprovedReport`; approved version restore calls `restoreApprovedReportVersion`.
- Edit proposal updates the temp report then invokes the same approval model; temp update resolves process code and regenerates mapping.
- Dashboard and common-process Excel read `xlbvSavedSummary`; Desktop workbook uses shared XLBV metrics.

## Deliberate limitations / remaining gates

- This is **runtime source-path closure within the inspected scope**, not a claim that every repository file or DB writer has been scanned.
- Scripts, migration SQL, administrative external SQL, dynamic SQL not matching the literal patterns, and direct DB access outside this repository remain outside the guarantee.
- No tests, builds, SQL, migrations or deployments were executed. Static review does not establish runtime correctness.
- Historical approved XLBV records lacking mapping remain unresolved and cannot be silently repaired through edit or restore.

## Additional scripts inventory — 2026-12-23

- Inspected **103** non-test JS/CJS files under `backend/scripts` and `scripts` on the recorded source branch.
- The source scan found **no same-line statement** combining `production_reports` with `INSERT`, `UPDATE`, `DELETE`, `REPLACE`, or `TRUNCATE`. This is a narrow negative finding, **not** proof that scripts contain no writes: multiline SQL, aliases, indirect calls and generated queries can evade it.
- In particular, the known legacy split script contains an update of `production_reports_temp` (not approved parent), while `scripts/productionSmokeE2E.cjs` reads approved report counts. Do not confuse these with approved-parent mutation.
- Remaining static gate: inspect SQL blocks spanning multiple lines, all migration/SQL artifacts, and dynamically generated table names. Do not mark repository-wide SOURCE_CLOSED from this narrow scan.

## Multiline SQL / migration static inventory — 2026-12-23

- Inspected all **18** `.sql` files present in the source tree (including 2 test fixtures), with whitespace-tolerant DML matching against the exact approved-parent table `production_reports` (not `production_reports_temp`).
- `backend/database/KTC_FULL_DATABASE_CANONICAL_20260817.sql` contains one `UPDATE production_reports SET entry_date = COALESCE(DATE(created_at), work_date) WHERE entry_date IS NULL`. It changes only `entry_date`; no XLBV mapping/quantity fields.
- `backend/tests/fixtures/local-sql-synthetic-schema.sql` contains fixture `INSERT INTO production_reports`; it is synthetic test data, not a runtime application writer.
- `backend/tests/fixtures/prepare-group-migration.sql` mentions an approved update in a SQL comment, not executable DML.
- No other direct approved-parent DML was identified in the inspected SQL files by the multiline pattern.
- Re-inspected **103** non-test `backend/scripts` / `scripts` JS/CJS files with whitespace-tolerant multiline DML matching; no exact-table direct DML identified. This does not exclude dynamic table-name construction, aliases, imported execution helpers or external SQL.
- No SQL or migration was executed. Historical unmapped XLBV rows remain explicitly unresolved. Do not classify repository-wide runtime correctness as proven by source-only review.

## Follow-up disposition — source-only, commits 221–223

The following additional paths were read against the current Unified branch:
`backend/models/productionModel.js`, `backend/services/approvedReportExcelCreateService.js`,
`backend/services/approvedReportEditService.js`, `backend/services/approvedReportRestoreService.js`,
`backend/services/productionTempApprovalSnapshotService.js`,
`backend/services/productionTempSubmissionService.js`,
`backend/services/commonProcessExcelRowValues.js`,
`backend/controllers/dashboardController.js`, and
`backend/controllers/productionController.js`.

- Approved edit now protects saved standard-version and machine-standard references as well as mapped hours, quantities, date and shift.
- Approved restore rejects process identity drift and requires a target mapping consistent with the target approved snapshot.
- Legacy approved writes now reject rows carrying `xlbv_mapping_v1` even when the joined process code is no longer XLBV, and reject missing process identity.
- Common-process Excel no longer assumes process ID 6 is XLBV; it treats an explicit saved mapping as XLBV-sensitive, and invalid saved mappings remain unresolved rather than becoming ordinary numeric output.
- Direct Excel approved creation of XLBV is rejected; new XLBV must enter through the classified temp submission and approval path.
- The approved historical-data policy implemented in source is **fail closed, not backfill**: missing or inconsistent mappings are excluded from numeric XLBV saved summaries and rejected for mutation; they are not assigned a guessed DIRECT/INDIRECT/OUTSIDE class. A recovery or backfill requires separately approved historical source evidence and an explicit migration decision. This is a description of current safety behavior, **not** evidence that a business owner authorized any backfill.

### Remaining evidence boundaries

The earlier complete literal-SQL inspection covered backend runtime JS and SQL/script inventory, but not a formally complete dynamic-SQL call graph for every repo directory or external DB writers. Source-only review cannot establish live database state, historical row counts, or deployed runtime behavior. The U08 B04 source checkpoint records shared V6 renderer parity as SOURCE_PASS, not rendered-byte/template parity; U08 as a whole is not SOURCE_CLOSED. Do not equate this static inventory with full U01–U16 acceptance.

## U08 Batch A — legacy approval DML follow-up (commits 225–226)

Additional direct writer discovered during the approval-caller review:
- `backend/models/productionTempReviewModel.js::repairMachineLineReferences`: joined bulk `UPDATE production_temp_machine_lines` used by `productionTempReviewService::repairMachineLineReferences` before approval. Previously it did not exclude XLBV. Now excludes XLBV/CVK/SX3 by authoritative process code, requires a resolved process join, and refuses rows containing `xlbv_mapping_v1` in serialized `extra_data`.
- `findLegacyReports` / `ensureLegacyMachineLines`: auto-generates missing machine lines for legacy MACHINE reports. Now also excludes saved XLBV mappings even when process identity has drifted. Removed historical numeric process-ID exclusion, relying on authoritative process codes instead.
- `linkMachineEvents`: bulk machine-line update was inspected; its service caller only constructs links for GC process rows.
- `productionTempApprovalModel`: identified approved parent insert and temp status updates; parent creation flows through the approval snapshot guard, and status-only updates do not rewrite XLBV metrics.
- Other inspected writers: `productionModel` legacy create/update/delete, `approvedReportExcelCreateService`, `approvedReportEditService`, `approvedReportRestoreService`, `productionTempUpdateModel`, and `productionTempSubmissionService`.

**Scope limit:** This is a static, targeted writer/caller audit, not a claim of an exhaustive scan of all repository files or dynamic SQL expressions. The GitHub API batch scan did not complete the full 267-file backend runtime set. Do not mark Batch A or U08 `SOURCE_CLOSED` until remaining runtime writers and script/migration entrypoints are dispositioned. No SQL, tests, builds, migrations or deployment were executed.

## U08 Batch A continuation — indirect event writer and script/migration entrypoints

The review discovered a **separate, previously unguarded** machine-event participant writer in `backend/services/machineProductionEventService.js::lockTempLines/attachLockedTempLines`. It directly updates `production_temp_machine_lines.machine_event_id` from explicitly supplied participant IDs. The locked source rows now include authoritative process identity and `extra_data`; XLBV, unresolved process identity, or a saved `xlbv_mapping_v1` is rejected before the write (commit 228). This is distinct from the approval-time legacy reference repair addressed in commits 225–226.

The seven current `backend/migrations/060`–`066` SQL files were read: they concern product aliases, GC settings/participation/accounting, CAN decimal schema, and GC worker groups; none performs a direct XLBV data-row rewrite. **Schema-changing DDL is not equivalent to a row writer** and was not executed.

Inspected direct-entry scripts include `disasterRestoreDatabase.js`, `restoreDatabaseBackup.js`, `restoreDatabaseBackupIntoTarget.js`, `rehearseDatabaseRestore.js`, `migrateMainWeekToTest.cjs`, `repair_mai_grouped_pending_20261115.cjs`, `split_legacy_mai_report_1470013.js`, `patchCvkProcessId.cjs`, `ensureGcDefectMasterData.js`, `syncKtcTemplateMasterData.js`, `syncMaiMasterData.js`, `ensureIndexes.js`, `ensureDemoSchema.js`, `ensureGcLong2801Lt.js`, `provisionTestSeedLedger.js`, `createDatabaseBackup.js`, and `validateRealProductionData.js`. These include operational backup/restore, MAIN-to-TEST copying, MAI repair, schema/master-data operations, and read-only audits; they are **not all safe to execute** and none was executed. Dynamic restore writes to table names require separate deployment/target guards and are not equivalent to a guarded runtime XLBV report edit.

Also reviewed runtime entrypoints `systemController`, `governanceController`, `masterControlService`, `bulkCompanyExcelDataService`, `databaseSchemaService`, `machineProductionEventService`, `reportGovernanceService`, `rejectSelectedTempReportsService`, `productionTempModelShared`, `productionTempManagementController`, `approvedReportSnapshotDataModel` and their relevant callers. The approved snapshot children writer is called by the guarded approved-version restore service. A second machine-event link path in `assertApprovedEventForTempLine` is conditional on shared-event management and remains subject to targeted mapping-drift verification.

**Remaining audit limitation:** GitHub's search index is not a reliable branch-complete inventory of Unified, and API per-call limits prevented fetching every one of the 344 runtime/script/migration source files. A full dynamic SQL call graph, scripts outside `backend/scripts`, and all external writers remain NOT_VERIFIED. Therefore **Batch A is still SOURCE_PARTIAL**, and no claim of an exhaustive repository audit or U08 SOURCE_CLOSED is made.

## U08 Batch A continuation — approval-time GC event relink (commit 230)

`machineProductionEventService.assertApprovedEventForTempLine` is a separate approval-time writer of `production_temp_machine_lines.machine_event_id` when an approved GC shared-machine event is selected or recovered. Static inspection found that this path checked the GC process/machine dimensions but did not independently reject a saved `xlbv_mapping_v1` on the report. The guarded branch now refuses an event relink when the report carries that saved mapping, even if its process identity has drifted to GC. This is a source-level fail-closed defense; no mapping is inferred or backfilled.

The approval model calls this helper during machine snapshot validation. This does not establish that every caller supplies `extra_data` or that every dynamic writer is audited. The caller shape, tests and remaining runtime/script paths still need verification before Batch A can be closed. No test, build, SQL, migration, deployment or merge was run.

### Approval caller evidence — U08 V2 targeted closure

`productionTempApprovalModel.buildApprovalScopeQuery` selects `temp.*` from `production_reports_temp` under `FOR UPDATE`, so `extra_data` is included in the approval `item`. `productionTempApprovalSnapshotService.validateMachineApprovalSnapshot` passes this same `item` as `report` to `prepareApprovedEventContext` and `assertApprovedEventForTempLine` for each machine line. Thus the approval-time saved-mapping guard has a verified source-level caller data path. A regression case was added to `shared-machine-accounting-flow.test.js` for drifted GC process identity with saved `xlbv_mapping_v1`; it was NOT executed. This closes the narrow caller-shape question, not the broader Batch A writer inventory or U08 acceptance.

### U08 V2 — GC bulk event-link writer (source fix)

`productionTempReviewService.linkMatchingApprovedMachineEvents` reads candidates through `productionTempReviewModel.findMachineLines`, which already excludes saved XLBV mapping. However `productionTempReviewModel.linkMachineEvents` issued a separate bulk UPDATE without rechecking the parent report's classification, process identity or pending state. The bulk UPDATE now includes a correlated EXISTS against the same temp parent, requiring a resolved GC process, MACHINE operation mode, pending/need_fix state, and no serialized `xlbv_mapping_v1`. This narrows the read/write gap and blocks XLBV mapping drift at the write boundary. Source review only: no execution or DB concurrency validation. The broader Batch A remains SOURCE_PARTIAL.

### U08 V2 — GC bulk link candidate and write-result consistency

`productionTempReviewModel.findMachineLines` now restricts its candidate SELECT to authoritative GC process code, in addition to the existing MACHINE and saved-XLBV exclusion. `productionTempReviewService.linkMatchingApprovedMachineEvents` now checks the guarded bulk UPDATE's `affectedRows` against the number of planned links and raises public 409 `MACHINE_EVENT_LINK_STALE` on a mismatch rather than logging success. This is a targeted source-level detection of skipped writes, **not** proof of all-or-nothing rollback: the pre-approval helper's bulk UPDATE is not shown here to be inside the later approval transaction, so a partial successful update may remain if the guard skips another row. Runtime and transaction-boundary verification remain outstanding. No tests, SQL, build or deployment were run.

### U08 V2 — preapproval GC bulk event link transaction boundary

The GC bulk auto-link stage previously used a guarded UPDATE and detected `affectedRows !== links.length`, but the UPDATE was performed through a nontransactional review-model executor; a partial write could survive an error. `productionTempReviewService.linkMatchingApprovedMachineEvents` now acquires a dedicated connection (the injected `acquireConnection` in the test/integration path or the configured pool in the default path), begins a transaction, executes `linkMachineEvents` via a connection-scoped review model, checks the affected-row count, commits only on full success, and rolls back on any error. The connection is released in `finally`. This is a **source-level** fix for all-or-none persistence of this specific preapproval bulk link, not a guarantee that earlier legacy-repair stages or the later approval transaction are atomic together. No tests, SQL or deploy were executed.

### U08 Fast Closure — pass 1 of 2, source checkpoint

Source inspection identified a production-connection mismatch in the newly introduced GC bulk-link transaction: `productionTempModelShared.getConnection` returns a callback-style mysql2 connection, while the first implementation awaited promise-style `connection.beginTransaction/query/commit/rollback`. The service now uses the established `getConnection/beginTransaction/query/commit/rollback` wrappers and adapts `query` results to the review model's promise-tuple contract. It also reuses `utils/dateKey.toDateKey` for both temp-line and approved-event work dates; mysql2 DATE objects previously produced non-ISO prefixes via `String(date).slice(0,10)`. The guarded bulk-link SQL, candidate GC filter and affected-row fail-closed checks remain in place. This pass covers **source inspection only**. The earlier documented transaction guarantee is contingent on runtime verification and is not yet an acceptance PASS. Preapproval legacy line insert/repair and final approval remain separate transaction scopes. No tests/build/SQL/migration/deploy/merge or MAIN/TEST writes.

### U08 Fast Closure — pass 2 of 2, source evidence and blockers

Verified the preapproval chain from `productionTempReviewService.approveSelected` through `ensureLegacyMachineLines`, `repairMachineLineReferences`, `linkMatchingApprovedMachineEvents`, and `productionTempApprovalModel.approveSelected`. The final approved-report write owns a separate transaction; earlier legacy repair and backfill are not enclosed by that transaction. The GC bulk-link stage now has its own callback-compatible transaction with guarded write and affected-row checks. The legacy machine-line INSERT previously used an unconditional VALUES statement after a stale candidate SELECT; it now uses INSERT ... SELECT guarded by the current temp parent status, MACHINE mode, eligible process identity, absence of saved XLBV mapping, and absence of any preexisting machine line. The caller requires exactly one inserted row and raises `LEGACY_MACHINE_LINE_REQUIRES_REVIEW` if the guard skips it. Existing non-GC legacy MACHINE process eligibility is preserved. **Unclosed**: earlier legacy insert/repair and later final approval are not one atomic unit; cross-request concurrency and SQL behavior are unverified without runtime/DB testing; U08 writer/caller inventory and all Dashboard/Excel acceptance criteria are not proved complete in this pass; historical XLBV rows lacking authoritative mapping remain an external-data blocker and must not be guessed or backfilled. **Status: SOURCE_PARTIAL, not SOURCE_CLOSED.** This is the end of the agreed two-pass source review, not an assertion of full U08 closure. No tests, build, SQL, migration, deploy, merge, MAIN or TEST mutation.

### U08 follow-up — preapproval queue ordering

The three preapproval mutators formerly executed before `approveSelectedSerialized` acquired its report-batch queue. They now execute after the queue is acquired and after the already-approved short-circuit, before the approval retry loop. This closes a same-key, same-process interleaving window and avoids preapproval writes when the batch is already approved. It does **not** create a single database transaction, protect overlapping but nonidentical batch keys, or coordinate separate Cloudflare Worker isolates. A source-level full transaction refactor must thread one callback-compatible connection through legacy standard resolution, all review-model queries and final approval, then defer post-commit callbacks until the outer commit. No runtime validation; U08 remains SOURCE_PARTIAL.

### U08 P0 — unified preapproval/approval transaction source change

The service now acquires one callback-style connection per approval attempt, begins one transaction, and injects a connection-backed promise-tuple review model into legacy machine-line creation, machine-reference repair and GC approved-event linking. The same connection is then passed to `productionTempApprovalModel.approveSelected` using its existing externally-owned `options.connection` contract and `postCommitCallbacks` mechanism. The service owns COMMIT/ROLLBACK and releases the connection in `finally`; notifications execute only after successful COMMIT, and notification failure is logged without re-running an already committed approval. The prior standalone GC bulk-link transaction is retained for callers that do not supply a shared connection. The per-batch queue covers the whole attempt. The approval model already performs version and status checks on the final transition, but cross-isolate concurrency, overlapping batch keys, and TiDB snapshot/lock behavior remain **unverified without runtime tests**. Source evidence does not justify P0 runtime PASS or U08 SOURCE_CLOSED. No test/build/SQL/migration/deploy/merge/MAIN/TEST mutation.

### U08 P0 follow-up — lock retry and cross-isolate review

Source inspection of `productionTempModelShared` confirms callback-style transaction handling, serialized transaction queries, and explicit commit/rollback state tracking. `productionTempApprovalModel.buildApprovedTempTransitionQuery` uses `id`, pending/need_fix status, and `updated_at` compare-and-swap, with exactly-one-row enforcement before COMMIT. The shared transaction now keeps preapproval writes inside that same rollback boundary. The lock-timeout recovery path previously called `loadAlreadyApproved` while still holding the failed transaction connection; it now releases that connection in `finally` before performing the recovery read, preventing one-connection-pool starvation. **Not established**: multi-isolate concurrent approval success/failure under TiDB, commit-ack ambiguity, or transaction conflict outcomes. Those require authorized runtime evidence; do not label P0 runtime PASS or U08 SOURCE_CLOSED from static review alone. SOURCE_ONLY=TRUE; no tests/SQL/deploy/merge.

### U08 P0 — ambiguous commit/rollback outcomes (source-only)

The service now records whether COMMIT was attempted. An error after the COMMIT attempt is fail-closed with `APPROVAL_COMMIT_OUTCOME_UNKNOWN` rather than retried: the server may have committed despite a lost acknowledgment. A failed rollback result is fail-closed with `APPROVAL_ROLLBACK_UNCONFIRMED`. When available, `connection.destroy()` discards an uncertain transaction connection instead of returning it to the pool. Recovery reads after confirmed rollback still occur only after connection release. The existing final temp status/version compare-and-swap remains the database-side guard for concurrent approval, but actual multi-isolate TiDB behavior, driver destroy semantics, and commit-ack recovery need runtime evidence. P0 runtime acceptance remains BLOCKED under SOURCE_ONLY; do not infer SOURCE_CLOSED.
