# ChatGPT query catalog for KTC

Status: **query catalog and internal query services partially implemented; no HTTP endpoint, GPT Action, or deployment yet**.
Branch: `feature/chatgpt-tidb-readonly`.

This catalog covers all five groups requested for the first release. It deliberately defines query intents rather than accepting SQL text. Exact SQL templates, selected columns, and permission checks must be reviewed against the live schema before implementation.

## Common contract

- All date values use `YYYY-MM-DD`; date ranges are inclusive and limited to 31 days by default. Longer ranges require a separate reviewed report query.
- Default page size: 25; maximum: 100. Maximum returned rows per call: 100.
- Every request has a server-side query ID. No caller-supplied SQL, table names, column names, ORDER BY fragments, operators, or raw SQL expressions.
- Filters are validated by type and allowlist. All values are bound parameters.
- The server applies the authenticated user's role, process scope, and permission checks before returning data.
- Only explicitly selected response fields are returned. Do not return password hashes, phone numbers, tokens, session IDs, raw JSON blobs, internal audit payloads, or unrestricted `SELECT *`.
- Errors must not reveal SQL, DB connection details, stack traces, or parameter values.
- Audit metadata only: request ID, actor ID, role, query ID, duration, row count, outcome.

## Group 1 — Production report statistics

Query IDs:
- `reports.summary`: aggregate count of approved reports, OK, NG, and totals by requested date range.
- `reports.by_day`: daily report count, OK and NG.
- `reports.by_process`: totals grouped by process.
- `reports.by_shift`: totals grouped by shift.
- `reports.top_products`: top product codes by counted output, bounded to 10.
- `reports.machine_hours`: approved machine event totals/hours for the date range, only when machine-event scope is authorized.

Inputs:
- `from`, `to` (required ISO dates).
- `process_id` (optional positive integer; must be within actor's assigned process scope).
- `shift` (optional; exact allowlisted shift code).
- `limit` (optional integer 1–10 for top products).

Output: aggregate rows only; no individual employee detail unless a separate query and permission allow it.

## Group 2 — Approved and pending reports

Query IDs:
- `reports.approved.list`: paginated approved reports.
- `reports.pending.list`: paginated pending/needs-fix reports.

Inputs:
- `from`, `to` (required ISO dates, maximum 31 days).
- `process_id` (optional, scoped).
- `shift` (optional).
- `worker_code` (optional exact normalized code).
- `status` (server-fixed by query ID; never caller-defined).
- `page` (default 1; max 1000).
- `page_size` (default 25; max 100).

Output allowlist: report ID, work date, shift, process code/name, worker code, display name where authorized, machine number, product name/code, OK, NG, status, created/updated timestamps. Do not return note/free-text by default.

Authorization:
- Approved reports must use the existing `REPORT_APPROVED_VIEW` permission and `manager_processes` process scope.
- Pending reports must use the existing pending-report permission and same process-scope rules as `production-temp/pending`; do not bypass that service's filtering.

## Group 3 — OK/NG and defect statistics

Query IDs:
- `quality.ok_ng.summary`: total OK/NG and NG rate for date range.
- `quality.defects.by_type`: NG quantities grouped by defect code/name.
- `quality.defects.by_process`: defect quantities grouped by process and defect.
- `quality.defects.by_product`: defect quantities grouped by product code and defect.

Inputs:
- `from`, `to` (required ISO dates, maximum 31 days).
- `process_id` (optional, scoped).
- `defect_code` (optional exact code from defect master data).
- `product_code` (optional exact/normalized product code, bounded length).

Output: aggregates only. No worker-level ranking or personal performance inference in this initial group.

## Group 4 — Workers, machines, and standards

Query IDs:
- `workers.directory`: minimal worker directory for authorized managers.
- `machines.by_process`: active machine list for one authorized process.
- `standards.by_process`: active product standards for one authorized process.
- `standards.resolve`: resolve a product standard by process, machine, product, and work date.

Inputs:
- `process_id` (required positive integer, actor must have process access).
- `worker_code` (optional exact code for a single worker lookup).
- `machine_code` and `product_code` (required for standard resolution).
- `work_date` (required ISO date for historical standard resolution).

Output allowlist:
- Worker: worker code, display name, department, position, active status. Do not expose phone, username, auth role, or user ID.
- Machine: machine code/name, process code, active status.
- Standard: product code/name, work type, standard output, and applicable machine codes.
- No personal contact data.

Authorization:
- Worker directory requires the existing user-view permission and manager scope.
- Machine/standard lookup must follow the existing `MASTER_VIEW` / `WORKER_ENTRY` permission and process-access middleware semantics.
- Standard resolution must use the existing product-standard resolver, not duplicate its business rules.

## Group 5 — Period comparison and reconciliation

Query IDs:
- `reconcile.period_totals`: compare aggregate report totals across two date ranges.
- `reconcile.process_totals`: compare OK/NG/report counts by process between two ranges.
- `reconcile.worker_totals`: compare report counts and OK/NG by worker code only when explicitly authorized for employee-level reporting.
- `reconcile.missing_or_unmapped`: **not included in v1** until source-of-truth rules for missing employee/product codes and Excel imports are specified and approved.

Inputs:
- `period_a_from`, `period_a_to`, `period_b_from`, `period_b_to` (required ISO dates).
- `process_id` (optional, scoped).
- Period length maximum 31 days each.
- Worker-level comparison requires a separate permission gate; default is aggregate-only.

Output: period A, period B, absolute difference, percentage difference (null when baseline is zero). Never infer or silently reconcile missing data.

## Required authentication decision

The existing API's `verifyToken` middleware authenticates a specific KTC user and its permission checks depend on that user. A single shared GPT API key would create a shared identity and could bypass per-user authorization if used as a substitute. Therefore, production implementation must use a per-user authentication design compatible with the existing role and permission model (for example, OAuth/token exchange with verified identity), or explicitly reduce the feature to non-sensitive aggregate data under a separately approved service policy. Do not put a user's JWT in the GPT instructions or a shared action configuration.

## Implementation gates

1. Inspect the exact table schema and existing query services for each query ID.
2. Finalize per-user authentication and permission mapping.
3. Implement fixed SQL templates and parameter validation; no arbitrary SQL.
4. Add unit/contract tests with mock DB fixtures for each query ID and negative authorization cases.
5. Generate OpenAPI from the implemented route contract.
6. Deploy only after a security review and explicit approval because `ktc-be-test` points at the production database.


## Implementation status update — first production aggregates

Implemented fixed SQL templates for:
- `reports.summary`
- `reports.by_day`
- `reports.by_process`
- `reports.by_shift`
- `reports.top_products`

Implementation: `backend/services/chatgptProductionAggregateQueries.js`.

The implementation uses the existing `production_reports` and `processes` tables, counts only approved reports, excludes split-parent reports using the same `split_from_report_id` exclusion found in the existing approved-report controller, binds date/process/limit values, and applies the authenticated actor's process scope to every query. The grouping and sorting expressions are server constants, not caller input.

Important limitations:
- This first SQL set sums the stored `tt_ok` and `tt_ng` columns. It does not yet calculate machine-line detail, machine hours, defect categories, or standard-based target output.
- `reports.machine_hours` and all other query IDs remain unimplemented in the executor.
- The caller must validate the request and run the KTC authorization gate first, then pass its returned scope to this executor. This module is not an HTTP endpoint and is not independently safe to expose.
- Unit tests with a fake DB executor were added but have not been run in this environment. No live DB query or deployment has occurred.


## Implementation status update — approved and pending report lists

Implemented internal adapters in `backend/services/chatgptProductionReportListQueries.js` for:
- `reports.approved.list`: delegates to the existing `ProductionTemp.getApproved` model.
- `reports.pending.list`: delegates to the existing `ProductionTemp.getPending` model.

This intentionally reuses the application's existing manager-process filtering, status conditions, split-parent exclusion for approved reports, pagination, pending child enrichment, and machine-line KPI derivation. It disables optional process metadata in the ChatGPT result and projects report and machine-line fields through an explicit response allowlist rather than returning the model's full `SELECT *` rows.

Tests were added in `backend/tests/chatgpt-production-report-list-queries.test.js` for delegation, role scope behavior, pagination inputs, and response projection. Tests have not yet been executed. These are internal services only: no route, GPT Action, live DB access, or deployment has been added. The `worker_code` filter currently uses the existing model's multi-field search behavior (worker code, name, machine, product, and process), not an exact-match lookup.


## Implementation status update — quality aggregates

Added `backend/services/chatgptProductionQualityQueries.js` for:
- `quality.ok_ng.summary`: counts approved, non-split-parent reports; OK comes from `production_reports.tt_ok`, while NG is summed from authoritative `production_report_defects.quantity` detail rows.
- `quality.defects.by_type`: active defect master types grouped by code/name, with optional exact defect-code filter.
- `quality.defects.by_process`: defect detail totals grouped by process, with optional exact defect-code filter.

The SQL uses bound parameters, the same approved/split-parent date filters as the first aggregate set, and the actor's process scope. The underlying KTC detail model confirms the defect relationship `production_report_defects.report_id` → `production_reports.id`, `defect_type_id` → `defect_types.id`, and the quantity field.

Not yet implemented: `quality.defects.by_product`. The catalog currently names a `product_code` filter, but the approved report field used by existing list/detail flows is `product_name`; the exact product-code mapping must be confirmed before adding a filter or grouping that could mislabel results. The quality query tests are authored but have not been run. No live DB query, API route, GPT Action, or deployment has occurred.


## Implementation status update — workers, machines, and standards

Added `backend/services/chatgptMasterDataQueries.js` for:
- `workers.directory`: returns only worker code, display name, department, position, and active status. For non-admin managers it joins `worker_processes` to `manager_processes` and constrains results to the actor's process assignments; optional worker-code lookup is exact.
- `machines.by_process`: returns active machine code/name and operational configuration for one authorized process.
- `standards.by_process`: follows the existing product-standard model's active-status and positive-output rules, including the explicit GC zero-output exceptions `XUATNHAP`, `KTCD`, and `TAIPP`; includes machine-specific standard eligibility.
- `standards.resolve`: delegates to the existing historical `productStandardLookupService.resolveByMachineAndProduct` instead of reimplementing standard-resolution rules.

The service requires an authenticated actor and resolved process scope, and explicitly checks the requested process against that scope for machine/standard lookups. It does not return phone, username, role, user ID, or worker ID.

Tests were added in `backend/tests/chatgpt-master-data-queries.test.js` with a fake DB executor and a stubbed standard resolver. Tests have not been run. These remain internal service modules: no HTTP endpoint, GPT Action, live DB query, or deployment has been added.
