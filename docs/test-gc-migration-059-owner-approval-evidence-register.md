# PR #415 — Owner Approval & Evidence Register (Migration 059 / TEST only)

**Form status:** DRAFT / UNVERIFIED — this template is not an approval.  
**PR / branch:** #415 (Draft) / `fix/test-seed-outside-worker-20261221`  
**Acceptance dossier baseline:** `7487e788d7a5b07e033111f3235b91e6860aa072`  
**Source baseline (mock evidence):** `ca00677ac9c49a2a7300afb3f1485886553db16c`  
**Target database (proposed only):** `worker_management_test`  
**Safety:** `DO_NOT_RELEASE = TRUE`. No SQL, migration, seed, tests, workflow, DB connection, deployment, merge, publication or MAIN change is authorized here.

See [migration 059 acceptance dossier](./test-gc-migration-059-acceptance-dossier.md). The dossier distinguishes G01–G08 pre-execution, G09 post-execution, and G10 ongoing release isolation. No gate is marked PASS by creating this form.

## 1. Evidence handling rules

- Enter only independently verified facts with an evidence reference, verifier identity, observation timestamp and scope. `PENDING` is not evidence.
- Do not store DB passwords, tokens, private keys, raw connection strings or personal secrets in Git. Store restricted evidence securely; record only a redacted locator and checksum if permitted.
- The reviewer must ensure evidence refers to the **same** TEST cluster, DB, schema, mapping and intended execution commit; stale or MAIN evidence is not acceptable.
- An Owner signature/approval is separate from `KTC_TEST_GC_MAPPING_APPROVED=true`; environment flags alone cannot prove approval. The manual helper also refuses execution if `KTC_CLOUDFLARE_WORKER=true` or `globalThis.__KTC_CLOUDFLARE_WORKER` is truthy.
- A backup is not proof of successful restore. DDL and DML are not one atomic rollback unit. No automatic drop, restore or retry.
- Each field defaults to `PENDING` or `UNVERIFIED`. Gate closure requires a separate explicit decision with supporting evidence.

## 2. TEST identity and access evidence — G02 / G04

| Field | Value / reference |
| --- | --- |
| Target TiDB organization/project/cluster identifier | **PENDING** |
| Account identity / role (redacted) | **PENDING** |
| Approved TEST endpoint reference (redacted) | **PENDING** |
| Database name observed by independent read-only check | **UNVERIFIED** |
| `KTC_ENVIRONMENT=test` configuration evidence | **UNVERIFIED** |
| `KTC_TEST_SEED_ENABLED=true` configuration evidence | **UNVERIFIED** |
| `KTC_TEST_SEED_DATABASE` and `DB_NAME` configuration evidence | **UNVERIFIED** |
| TEST-only grants / proof of MAIN denial | **UNVERIFIED** |
| Worker auto-invocation exclusion evidence and both Worker guards | **UNVERIFIED** |
| Tables `machines`/`processes`, required columns and `gc_work_type` column type/null/default | **UNVERIFIED** |
| Column ambiguity, invalid existing values and GC process-code/collation review | **UNVERIFIED** |
| Source commit intended for manual invocation | **PENDING** |
| Evidence URI / checksum / verified by / UTC timestamp | **PENDING** |

**Important:** source guard checks database identity but does not prove that a credential lacks MAIN privileges. Unqualified SQL names require verified TEST-only connection and grants.

## 3. Backup, restore and recovery evidence — G03 / G08

| Field | Value / reference |
| --- | --- |
| TEST backup/snapshot immutable ID | **PENDING** |
| Backup scope (database, affected tables, dependencies) | **PENDING** |
| Backup started / completed UTC | **PENDING** |
| Backup status independently confirmed | **UNVERIFIED** |
| Snapshot retention / expiry UTC | **PENDING** |
| Protected recovery point / RPO | **PENDING** |
| Restore target (disposable TEST, never MAIN) | **PENDING** |
| Restore rehearsal ID, timestamp and result | **NOT_RUN / UNVERIFIED** |
| Restore authorization and required access | **PENDING** |
| Restore verification (schema, rows, counts, checksum) | **UNVERIFIED** |
| Recovery operator and escalation contact | **PENDING** |
| Rollback decision owner / maximum outage or RTO | **PENDING** |
| Evidence URI / checksum / verified by / UTC timestamp | **PENDING** |

**Stop condition:** no confirmed backup/recovery capability or unresolved restore risks. Owner risk acceptance cannot turn an untested restore into a PASS; record the exception explicitly and apply the applicable execution gate.

## 4. Exact GC machine inventory and mapping — G05 / G06

**Inventory source / extraction timestamp / TEST cluster:** **PENDING**  
**Inventory file or restricted evidence URI:** **PENDING**  
**Inventory SHA-256:** **PENDING**  
**Approved mapping JSON SHA-256 (UTF-8 exact bytes):** **PENDING**  
**Mapping JSON byte encoding, ordering, source inventory revision:** **PENDING**  
**Mapping approval owner / signature reference / UTC time:** **PENDING**

Required approved JSON shape (illustrative schema only; **not actual machines or approval**):

```json
[
  {
    "id": "<ACTUAL_TEST_MACHINE_ID>",
    "machine_name": "<EXACT_UNTRIMMED_TEST_MACHINE_NAME>",
    "gc_work_type": "CUT"
  }
]
```

Replace illustrative placeholders with verified TEST inventory before any approval. The manual helper expects an **array ordered exactly as the candidate query `ORDER BY m.id`**; it compares IDs as strings and exact machine names/types. Valid inferred patterns are `Máy cắt số [0-9]+` => `CUT` and `Máy lồng số [0-9]+` => `LONG`, anchored to the entire string. An illustrative type is not permission to classify a machine.

| Mapping reconciliation | Evidence / count |
| --- | --- |
| Total GC machine inventory | **PENDING** |
| Matched CUT candidates | **PENDING** |
| Matched LONG candidates | **PENDING** |
| Unmapped names requiring explicit Owner review | **PENDING** |
| Already classified matching rows | **PENDING** |
| NULL rows expected to backfill | **PENDING** |
| Conflicting or invalid existing values | **UNVERIFIED** |
| Duplicate/renamed/ambiguous IDs or names | **UNVERIFIED** |
| Concurrent writes/DDL freeze evidence | **UNVERIFIED** |
| Before-state evidence URI/checksum | **PENDING** |

No actual mapping, machine ID or row count has been verified in this document. The JSON above is intentionally **non-executable placeholder data**; do not set approval flags or supply it to the helper. Review candidate sorting, exact Unicode bytes and database collation independently.

## 5. Operator, window and explicit Owner decision — G01 / G07 / G08

| Field | Value |
| --- | --- |
| Owner approver identity / role | **PENDING** |
| Named TEST-only operator | **PENDING** |
| Independent verifier / observer | **PENDING** |
| Planned execution date, start/end and timezone | **PENDING** |
| Approved exact branch and commit SHA | **PENDING** |
| Approved manual invocation harness/version | **PENDING** |
| Disposable TiDB compatibility / locking evidence | **UNVERIFIED** |
| Preflight freeze and abort thresholds | **PENDING** |
| On-call recovery and rollback decision maker | **PENDING** |
| Backup / mapping / identity evidence reviewed by Owner | **UNVERIFIED** |
| Owner decision: APPROVE / REJECT / DEFER | **NOT RECORDED — NO AUTHORIZATION** |
| Owner sign-off reference, UTC timestamp and scope | **PENDING** |
| Independent evidence verification timestamp, verifier and evidence digest | **PENDING** |

**Approval statement to complete only after evidence review:**  
“I authorize a one-time, manual, TEST-only migration 059 preparation for the explicitly identified TEST cluster/database, exact source commit, exact approved GC mapping checksum, operator and maintenance window above. I acknowledge that DDL may persist if DML rolls back and that ambiguous commits require independent inspection before any retry.”

**Current decision:** **NO OWNER DECISION RECORDED / OWNER_ACTION_REQUIRED**. This is a template, not an executed or signed authorization.

## 6. Gate decision register

| Gate | When assessed | Current status | Required evidence / owner decision |
| --- | --- | --- | --- |
| G01 Owner authorization | Before | **PENDING** | Signed exact scope, operator, window, commit |
| G02 TEST isolation | Before | **UNVERIFIED** | Endpoint, DB identity, TEST-only grants, MAIN denial |
| G03 Backup/restore | Before | **UNVERIFIED** | Snapshot, retention, restore capability and evidence |
| G04 Schema preflight | Before | **UNVERIFIED** | Tables/columns/schema and GC inventory |
| G05 Exact mapping approval | Before | **PENDING** | Approved ordered JSON, checksum, signature |
| G06 Data safety | Before | **UNVERIFIED** | Conflicts, expected writes, freeze, before-state |
| G07 TiDB compatibility | Before | **UNVERIFIED** | Disposable TiDB integration evidence |
| G08 Operator readiness | Before | **PENDING** | Harness, observer, stop/rollback authority |
| G09 Post-change acceptance | After only | **NOT_RUN** | Real post-change evidence; not a preflight gate |
| G10 Release isolation | Throughout | **RESTRICTION REQUIRED; PR DRAFT OBSERVED** | No merge/deploy/publish; DO_NOT_RELEASE remains mandatory, not a PASS |

Do not promote any row to PASS based only on this document. **G10 is a continuously enforced restriction, not a completed release-readiness gate.** The previous offline mock result (22 PASS / 0 FAIL) is source-test evidence, not evidence of TEST TiDB migration or restore.

## 7. Recovery decision record (complete only if separately authorized)

| Field | Value |
| --- | --- |
| Failure time / observed state / evidence | **PENDING** |
| Before-state versus current schema and rows | **UNVERIFIED** |
| DDL committed? / DML committed? / outcome ambiguous? | **UNVERIFIED** |
| Writer freeze and incident owner | **PENDING** |
| Recovery choice: preserve schema / compensating transaction / restore TEST snapshot | **PENDING** |
| Recovery point and risk to later TEST writes | **PENDING** |
| Owner's explicit recovery authorization | **PENDING** |
| Post-recovery validation / actual RPO-RTO | **NOT_RUN** |

**Do not run any action from this form.** The next step is evidence collection and Owner review, not migration execution.
