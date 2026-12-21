# TEST Auto Seed — source acceptance

Evidence baseline: e10427fdaba520ad82fa929dd0a86b8f85ad7128

DO_NOT_RELEASE = TRUE
SOURCE_ACCEPTED = false
Seed default = OFF

| Criterion | Status | Evidence |
|---|---|---|
| B05 grouped resume | SOURCE_IMPLEMENTED | 404e55f |
| B05 audit/notification isolation | NEED_REVIEW | End-to-end helper traversal incomplete |
| B05 SX3 NULL | SOURCE_IMPLEMENTED (monthly API only) | 453abe1, b0ef602, 3d94ebb; dashboard scoped projection 51f2a30; frontend, persistence and Excel remain NEED_REVIEW |
| B06 mandatory lease and checkpoint fencing | SOURCE_IMPLEMENTED | 98dd031, f865d34 |
| B06 optimistic conflict fence | SOURCE_IMPLEMENTED | ef406c8 |
| B06 legacy schema compatibility | SOURCE_IMPLEMENTED | 9713397 |
| B06 callback lifecycle | NEED_REVIEW | Rollback failure pool reuse prevented; awaited release in audit/CVK/approval (61ec99a, 6c235cf, 6ca2fd7, 6fbd7e6); concurrency and regression remain unverified |
| B06 TEST scheduled handler | SOURCE_IMPLEMENTED | 65b4e8e, d05d79d, 0747850 |
| Scheduler regression source | NOT_RUN | e10427f |

Scheduler calls the existing coordinator once per event. TEST cron is configured every minute; no production config changes in scheduler commits. The source gate remains false. No tests, migrations, database writes, deployment, publication or merge were performed in this execution. B05 and B06 remain OPEN. Readback confirms source persistence, not runtime correctness.

SX3 scoped port references Integration commits `6410934edd946ce58fafa5ec2143cb9c3f51c9e0`, `1ddbd680c494456e4165a1ab327c89cd13ce927c`, `34115245beb95e106f28796e6c25cd30e8255c1c`. Monthly API adds SX3-only common_process_monthly_summary; existing legacy data response retained. Regression source covers 2 hours, rate 100, plan 200, output 40, percent 20, score null. NOT_RUN. No full branch merge. Other common processes are outside this port.

Dashboard source adds a separate scoped SX3 monthly projection using the existing summary helper; legacy completion metrics unchanged. Dashboard integration regression NOT_WRITTEN; runtime NOT_RUN. B05 remains OPEN.

Seed audit/notification: CREATE audit count verified on resume; missing audit fails closed (automatic repair not implemented). Approval notifications reconciled under fenced transaction (c36290e, e75c002); existing notification skipped, duplicate rejected. Regression source added, NOT_RUN. Transaction lifecycle source remediation 008558f, afd0638; runtime unverified. SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE.

Audit recovery update: pending seed reports can reconstruct missing CREATE audit via existing writer under fenced transaction (810be95, 4776db1). Complete audit skipped; partial audit or identity mismatch rejected. Approved historical audit is not reconstructed. Identity regression source added; NOT_RUN. B05 runtime acceptance remains OPEN.

SX3 consumer review: legacy web common-process row values preserve missing output/plan ratio instead of zero (175c52d); regression source added NOT_RUN. Desktop SX3 layout labels achievement as % kế hoạch, not score. Approved snapshot schema has no score field. Inspected frontend presentation exposes operational KPIs, not score. Full Desktop/Web V6 calculation trace and frontend coverage remain NEED_REVIEW; B05 OPEN.

SX3 shared Desktop calculation: saved whole quantities, explicit null score, operational ratio independent of score (14cb574). Web V6 invokes Desktop buildWorkerSplit; calculationSnapshot override and frontend complete consumer coverage remain unverified. Regression source NOT_RUN. B05 OPEN.

SX3 final scoped consumer review: monthlyWorkbookLocal.reportSnapshot now bypasses derived calculationSnapshot for SX3 only (2089d80), using saved report metrics. ApprovedReports, ManagerReportGrid, ProcessTracking and inspected manager/lead dashboards expose no separate SX3 score column; no frontend change justified in inspected paths. Runtime and full workbook parity remain NOT_RUN. B05 OPEN; SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE.

Seed fixture review: 30 workers, 13 management accounts, 10 process scopes, 7 fixed days, 168 enabled report slots and 42 CAN/EP disabled slots. CVK KHO fixture (36af4cb); master validation includes SX3 existing standard and matches planner machine mode (1952f24); fixed window passed to master stage (0bd075f); grouped duplicate validation independent of row order (444fa03). Existing GC/K1/K2 machines and SX3 historical standard remain required; actual TEST catalogue unverified. No runtime acceptance or test execution. SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE.

Provisioning source: 4fcb49c fixes legacy bigint display-width validation and checks both primary keys. de7eada adds manually authorized GitHub Actions TEST-only provisioning (test branch, TEST environment, serialized, source acceptance gate, explicit TEST DB credentials, runtime database identity guard). No manual TiDB SQL needed once authorized. Requires TEST_DB_HOST/USER/PASSWORD environment secrets and workflow availability on default branch; not verified or dispatched. Existing provision mocks may need primary-key metadata fixtures. Migration runtime NOT_RUN. SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE.

Overall source acceptance checkpoint:
- SOURCE_PASS (scoped): notification builder signature/entity mapping; fixture account counts; migration primary-key mock alignment (4725fe5).
- SOURCE_FAIL corrected: CVK pending reports use their atomic CREATE audit path rather than regular version recovery (b6f8b2d).
- NEED_REVIEW: full SQL/schema compatibility, all regression source assertions, transaction driver behavior, workflow availability and actual TEST master catalogue; no runtime evidence.
- B05 remains OPEN; SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE. No tests, database writes or deployment performed.

Further static acceptance: canonical production_reports/temp, report_versions, activity_logs and product_standards columns inspected; notification entity/link columns absent from base canonical DDL and require migration verification (NEED_REVIEW). Fixed CVK operation_type separation (ffefc91), SX3 legacy plan formula using saved training (221b674), regression ratio column derived from MAX_DEDUCTIONS (422ada5). Driver and remaining regression source coverage not fully closed. B05 OPEN; SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE; tests NOT_RUN.

Source checkpoint: TEST-only notification column provisioning added (c645eb1), mock aligned (d59f98d). Cloudflare callback transaction signatures compared to config/db.js; failed explicit rollback now quarantines guarded connection (419f351), regression source added (d5d2a57). SOURCE_PASS scoped to inspected signatures and column presence provisioning; NEED_REVIEW remaining full regression assertions/imports and runtime schema type verification. B05 OPEN; SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE; NOT_RUN.

Notification type acceptance: verifies nullable VARCHAR(1000), VARCHAR(80), signed BIGINT (including legacy display width); incompatible columns fail closed (16b83ec). Metadata mock aligned (d5cd534), negative regression added (534f5ee). Guard, scheduled, lease and lifecycle regression signatures inspected. Full regression assertion coverage and integration remain NEED_REVIEW; B05 OPEN. SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE; NOT_RUN.

Regression source inventory (10 files; NOT_RUN):
- test-seed-guard.test.js: SOURCE_PASS identity/disabled rejection assertions.
- test-seed-scheduled.test.js: SOURCE_PASS dispatch guards and coordinator result.
- test-seed-management.test.js: SOURCE_PASS fixture counts, scope, password and rollback assertions against management implementation.
- test-seed-transaction.test.js: SOURCE_PASS ledger ordering, stale fence, schema metadata and rejection assertions.
- test-seed-write-lifecycle.test.js: SOURCE_PASS callback mock, lease owner/fence, release ordering and quarantine assertions.
- test-seed-audit-recovery.test.js: SOURCE_PASS mismatch rejection; rollback/release assertions strengthened (27dfcc5).
- test-seed-notification.test.js: SOURCE_PASS existing/duplicate branch assertions; identity and lock assertions strengthened (2addeb5). Missing-notification insertion not covered.
- sx3-desktop-metrics.test.js: SOURCE_PASS exported function and null/zero ratio assertions.
- sx3-excel-null.test.js: SOURCE_PASS ratio index 11+MAX_DEDUCTIONS+3 and null/zero assertions.
- sx3-monthly-summary.test.js: SOURCE_PASS approved scope, deduplication and quantity/score assertions.
Existing regression assertions statically reviewed; this is not runtime acceptance or proof of complete coverage. Remaining overall source gate: actual TEST workflow availability/catalogue and full integration coverage not established; B05 OPEN. SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE. No test execution or deployment.

Task 6 scoped source review completion: missing notification insertion, exact payload, same transaction, resume skip and rollback regression added (c18e7ae); startup/scheduled/batch locked-gate integration regression added (b0eb0b4). Both NOT_RUN. No further confirmed defect in the requested regression scope. Task 6 regression source preparation COMPLETE; B05 formal acceptance remains OPEN and SOURCE_ACCEPTED=false by owner instruction. This does not certify full enabled-path integration: source gate prevents exercising it, and the new integration regression covers the locked path only. Task 7 prerequisites: explicit owner authorization to change source gate, verify TEST environment secrets and workflow availability, provision TEST ledger/lease/notification schema, verify TEST master catalogue, then separately authorize TEST deployment and runtime checks. CAN/EP OFF; SX3 NULL unchanged. DO_NOT_RELEASE=TRUE. No test execution, DB writes, merge, deploy or publish.

Task 7 preactivation: PR #412 Draft, target test, mergeable at 8a24e3c; existing CI 2 success/3 failure/4 in progress at inspection. Logs 156516538046,156516440386,156516424592 show stale source regex contracts; corrected in a2c955a,0f2af15,2adc977 without removing ownership, DB resolution or readiness checks. New CI results not yet verified. Branch protection read denied 403; secret/workflow listing unavailable through connector. TEST config ktc-be-test / worker_management_test, seed false; existing backend verification workflow explicitly does not deploy. Provision workflow requires source gate true, test ref, TEST environment and dedicated DB secrets; closePool and SSL config supported. Activation order after explicit authorization: verify required checks and TEST secrets, confirm deploy mechanism and previous TEST Worker version/config, approve source gate and TEST-only PR, provision ledger with seed runtime OFF, deploy TEST candidate with seed OFF, verify identity/readiness, then enable seed and observe checkpoints. Rollback: disable seed first, stop scheduled invocations, wait for active lease/transaction to finish, restore previous TEST Worker version/config; preserve ledger and reports, no destructive DB cleanup without separate approval. No MAIN changes, merge, deploy, dispatch or DB writes. SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE. Task 7 OPEN.

Task 7 provisioning: d7b149a adds push trigger restricted to test and secret-free preflight requiring exact SOURCE_ACCEPTED=true; provision job uses TEST environment and existing DB identity guard. This removes default-branch workflow_dispatch dependency without MAIN edits. Owner must configure/verify TEST environment protection, credentials and Cloudflare Builds pause before authorized integration. Keep seed runtime OFF until provision succeeds. CI at 220e650: 5 PASS, 0 FAIL, 4 pending at inspection; new HEAD checks not yet accepted. No dispatch, merge, deploy or DB write. SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE.

Task 7 verification: malformed duplicated YAML in d7b149a discovered on readback inspection; repaired in 1cd0e2c using grep -Fxq literal exact gate. Workflow remains TEST push only for automatic trigger; no secrets accessed in preflight. Owner prerequisites: verify TEST environment required reviewers and test-only branch policy, TEST_DB_HOST/USER/PASSWORD metadata and TEST-only DDL privileges, Cloudflare Builds TEST pause and rollback version, then separately approve source gate, PR integration, provision and TEST deployment. Connector lacks permission to verify these settings. CI not yet closed. SOURCE_ACCEPTED=false; DO_NOT_RELEASE=TRUE; no merge/deploy/DB writes.

CI remediation: verify job 156518006750 reported 15 stale source assertions across 12 files and two file-level timeouts despite passing individual Auto Seed assertions. Updated transaction/notification/executor markers without removing ordering assertions; added pool teardown to both mocked test files (51c4c03,d3a438d). Timeout root cause remains a hypothesis pending CI. No source gate change, no migration execution, no merge/deploy/DB writes. Owner approval remains pending. DO_NOT_RELEASE=TRUE.
