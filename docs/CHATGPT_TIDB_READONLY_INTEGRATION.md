# ChatGPT ↔ TiDB bounded read-only integration (implementation plan)

Status: **design only — no endpoint is implemented or deployed by this commit**.

Target branch: `feature/chatgpt-tidb-readonly` (created from `test`).
Existing runtime: Cloudflare Worker `ktc-be-test`.
Database: `worker_management`.

## Important environment finding

The checked-in `backend/wrangler.jsonc` explicitly says the TEST Worker intentionally uses the existing production database. Therefore, deploying a new query endpoint to this Worker would expose production data even though the Worker is named `test`. Do not deploy or run SQL against it as a test.

## TiDB read-only transaction finding

Official TiDB documentation states that `START TRANSACTION READ ONLY` is parsed for MySQL compatibility but **still allows write operations**. The `READ ONLY` transaction modifier is therefore not a security boundary in TiDB:
- https://docs.pingcap.com/tidb/stable/sql-statement-start-transaction/
- https://docs.pingcap.com/tidb/v7.5/sql-statement-set-transaction/

Do not claim that a read-only transaction or a `SELECT` prefix check makes the existing DB credential read-only. The inspected repository configuration does not establish that the bound DB credential has read-only privileges.

## Intended integration

1. A Custom GPT uses a GPT Action (OpenAPI) to call an HTTPS endpoint on the existing Worker.
2. The endpoint accepts only a **server-defined query identifier and validated parameters**. It does not accept arbitrary SQL from the GPT.
3. The Worker authenticates the caller, maps the query identifier to a fixed SQL template, binds all values as parameters, applies strict limits, and returns bounded JSON.
4. TiDB remains the existing database. No new server, service, database, or database account is part of this design.

This is an application-layer allowlist, **not** a database-enforced read-only guarantee. If database-enforced read-only is a hard requirement, the current constraint of not creating or using an already read-only DB principal may prevent completion. Do not silently represent the weaker design as equivalent.

GPT Actions are configured in the GPT editor; adding an OpenAPI file to GitHub does not automatically install an Action in ChatGPT.

## Security requirements

- No raw SQL field or arbitrary SQL execution endpoint.
- Every query identifier maps to one reviewed, fixed SQL template in backend code.
- Bind user values through placeholders; never concatenate untrusted values into SQL.
- Allowlist tables, columns, joins, sort keys, and filter operators per query template.
- Reject unknown query IDs, unknown parameters, malformed values, and unsupported filters.
- Enforce fixed database/schema scope; bounded rows, response bytes, and execution time.
- Apply authentication, per-identity rate limits, concurrency limits, and request-size limits.
- Return only fields explicitly approved for that query; avoid unrestricted `SELECT * `.
- No writes, DDL, transaction-control statements, stored procedures, or user-supplied SQL fragments.
- Do not log raw credentials, tokens, SQL parameter values, or sensitive result rows.
- Audit request ID, authenticated actor, query ID, duration, and row count only.
- Fail closed on missing configuration, unknown query IDs, parser/validation errors, or limit violations.
- Keep access to sensitive employee and production data scoped to the authenticated user's authorization. Do not use a shared integration identity to bypass existing application authorization.

## Deployment and testing rules

- Do not deploy to `ktc-be-test` until the production-database exposure is explicitly accounted for.
- Do not execute test queries against the current Worker: its configured DB is production.
- Test query registry, parameter validation, authorization, limits, and route behavior with mocks/fixtures first.
- Use synthetic fixtures for automated tests; do not load real production rows into test snapshots.
- A live smoke test requires explicit approval and a reviewed, harmless, bounded query after the exposure risk is addressed.
- Do not commit secrets, tokens, connection strings, or JWTs.
- Keep `main` and `test` unchanged; submit a reviewable PR from this branch only after implementation and tests pass.

## GPT Action setup

After the endpoint exists and is deployed, configure a Custom GPT Action in the GPT editor using an OpenAPI schema for the exact query-ID contract and API-key authentication. The API key authenticates the integration; it must not bypass user-level data authorization. Publish the OpenAPI document only after the route contract and authentication model are finalized.

Official setup guidance:
- https://developers.openai.com/api/docs/actions/getting-started
- https://help.openai.com/en/articles/9442513-configuring-actions-in-gpts

## Implementation progress — authenticated query route

- Added `backend/routes/chatgptQueryRoutes.js` and mounted it at `POST /api/chatgpt/query` in `backend/server.js`.
- The route uses the existing KTC Bearer JWT middleware, revalidates the current user from the database, then runs the query contract validator and effective KTC permission/process-scope authorization.
- The route currently executes only these fixed query IDs:
  - `reports.summary`
  - `reports.by_day`
  - `reports.by_process`
  - `reports.by_shift`
  - `reports.top_products`
  - `reports.approved.list`
  - `reports.pending.list`
- Other IDs in the wider contract are rejected with HTTP 501 until their fixed SQL/model adapters and tests exist. The OpenAPI file was narrowed to the seven implemented IDs and aligned to the actual response envelope.
- Logs contain request/actor/query metadata only; filters, SQL, tokens and returned rows are not logged.
- The route and mount are committed on the feature branch. **No JavaScript test suite or runtime smoke test has been executed in this environment**, so this is not yet a verified release.
- The endpoint requires a per-user KTC Bearer JWT. A shared GPT Action API key is not an acceptable substitute for the user's KTC identity. The OpenAPI bearer scheme describes the endpoint contract but does not configure a GPT Action automatically.

## Remaining release gates

1. Run `npm run check` and the focused ChatGPT query tests in `backend/`, then the full backend test suite.
2. Review the exact SQL and authorization behavior, especially manager/lead/admin_ops process scoping and the report-list model's own scope enforcement.
3. Rotate the previously exposed DB credentials and verify the effective DB grants. The current Worker points to the production database; do not deploy or run live queries until the security gate is cleared.
4. Approve the per-user authentication flow for the intended GPT client. Do not paste JWTs into shared GPT instructions or commit them.
5. Only then deploy and perform a bounded smoke test with an explicitly approved account/query.

## Current completion

- [x] Created isolated feature branch from `test`.
- [x] Inspected Worker entrypoint, DB adapter, Wrangler config, and route conventions.
- [x] Identified that the TEST Worker is configured to use the existing production database.
- [x] Verified from official TiDB documentation that `START TRANSACTION READ ONLY` is not an effective write-prevention boundary.
- [x] Replaced the arbitrary-SQL design with a fixed query-ID allowlist as the safer application-layer approach.
- [x] Draft complete five-group query catalog and field/permission requirements (`docs/CHATGPT_QUERY_CATALOG.md`).
- [x] Add a proposed OpenAPI contract (`docs/openapi/chatgpt-tidb-readonly.openapi.yaml`); it is explicitly not a live endpoint contract yet.
- [ ] Finalize caller authentication and user-level authorization mapping.
- [ ] Verify exact DB schema and implement each allowlisted query with automated mock/contract tests.
- [ ] Finalize OpenAPI against the implemented route and configure the GPT Action.
- [ ] Security review and explicit deployment approval; then controlled smoke test.


## Implementation progress — request contract

- Added `backend/services/chatgptQueryContract.js`: strict query-ID and filter allowlist, date validation, 31-day range bounds, pagination/limit bounds, and required standard-resolution inputs.
- Added `backend/tests/chatgpt-query-contract.test.js`: Node built-in tests for valid input, arbitrary SQL rejection, unknown filter rejection, impossible dates, long date ranges, pagination, process IDs, and required resolver fields.
- These tests have been committed but **have not been executed in this environment**. Run `node --test tests/chatgpt-query-contract.test.js` from `backend/` in CI or a local checkout before relying on them.
- The validator is not a database security boundary. It does not execute queries, authenticate users, enforce permissions, or guarantee read-only database privileges. No route has been mounted and no SQL has been run.

## Security blocker — existing DB credentials

During earlier configuration inspection, secret-bearing database settings were exposed in a diagnostic response. Do not copy or reuse those values. Rotate the affected database credentials through the existing Cloudflare secret-management workflow and review access logs. Do not paste replacement secrets into chat or commit them to GitHub. This integration must remain disabled until the exposure is remediated and the current DB principal's effective grants are verified as read-only. If the existing principal has write privileges and creating a separate read-only principal remains prohibited, stop: application-level SELECT allowlisting alone does not meet a strict DB-enforced read-only requirement.


## Authorization policy mapping

- Added `backend/services/chatgptQueryAuthorization.js` to map the v1 query families to existing KTC permission codes:
  - report aggregates → `STATISTICS_VIEW`
  - approved report list → `REPORT_APPROVED_VIEW`
  - pending report list → `REPORT_PENDING_VIEW`
  - worker directory → `USER_VIEW`
  - machines and standards → `MASTER_VIEW`
  - period/process reconciliation → `REPORT_APPROVED_VIEW`
- Broad ChatGPT query access is limited by this policy to `admin`, `admin_ops`, `manager`, and `lead`; worker-level reconciliation remains excluded from v1.
- Added `backend/tests/chatgpt-query-authorization.test.js`.
- Important: `getQueryAuthorization` only returns a policy decision and required permission code. It does not query effective permissions or enforce manager-process scope. A future route must still call the existing `hasPermission(req.user, permission)` and `getActorProcessScope(req.user)` / `scopeSql(...)` before any query. Never trust a process_id supplied by the caller as proof of authorization.
- No route has been mounted, no SQL template has been executed, and no API deployment has occurred.


## Effective authorization gate added

- Added `backend/services/chatgptQueryExecutionAuthorization.js`.
- This layer now calls the existing effective-permission service (`hasPermission`) and existing process-scope services (`getActorProcessScope`, `assertProcessScope`) before a saved query can be handed to an executor.
- It returns the actor's scope so the SQL executor can apply `scopeSql` to every process-data query. If no process filter is supplied, the SQL executor must still constrain results to the returned scope; absence of a caller filter must never mean all processes.
- Added dependency-injected tests for permission denial, process-scope denial, scope propagation, and worker-role rejection.
- This is still an authorization service, not an HTTP route or SQL executor. No query is run here. The future route must pass the authenticated `req.user`, call this gate, and pass the returned scope to each fixed SQL template. Never use a shared GPT secret as a substitute for KTC user identity.
- Tests are committed but not executed in this environment. No production DB access or deployment was performed.
