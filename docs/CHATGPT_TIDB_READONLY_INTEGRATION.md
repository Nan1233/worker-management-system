# ChatGPT ↔ TiDB read-only integration (implementation plan)

Status: **design only — no endpoint is implemented or deployed by this commit**.

Target branch: `feature/chatgpt-tidb-readonly` (created from `test`).
Existing runtime: Cloudflare Worker `ktc-be-test`.
Database: `worker_management`.

## Important environment finding

The checked-in `backend/wrangler.jsonc` explicitly says the TEST Worker intentionally uses the existing production database. Therefore, deploying a new query endpoint to this Worker would expose production data even though the Worker is named `test`. Do not deploy or run SQL against it as a test.

## Intended integration

1. A Custom GPT uses a GPT Action (OpenAPI) to call an HTTPS endpoint on the existing Worker.
2. The Worker authenticates a dedicated integration token, applies request and query limits, validates SQL, executes read-only queries, and returns bounded JSON.
3. TiDB remains the existing database. No new server, service, database, or database account is part of this design.

GPT Actions are configured in the GPT editor; adding an OpenAPI file to GitHub does not automatically install an Action in ChatGPT.

## Mandatory security gate

The existing Worker has DB credentials in its Cloudflare bindings. The inspected configuration does not establish that those credentials are read-only. Application-side checks alone are not equivalent to TiDB-enforced read-only privileges.

Before implementing arbitrary SQL execution, verify that the existing TiDB account is already read-only. If it is not, the requirement “no new DB account” conflicts with a strong database-enforced read-only guarantee. Do not silently weaken this guarantee.

Never rely on a regex such as `/^SELECT/`. The eventual implementation must use a real SQL parser and allow only a single read-only query AST. Reject multi-statements, DML/DDL, transaction control, locking reads, outfile/dumpfile, stored procedures, user variables, system schemas, comments/obfuscation bypasses, and unsupported statement types. Enforce:
- fixed database/schema scope;
- statement timeout and bounded result rows/bytes;
- rate limits and concurrency limits;
- no schema mutations or writes;
- no raw credentials, tokens, or SQL parameter values in logs;
- audit metadata (request ID, actor, duration, row count), without sensitive payloads;
- fail closed on parser errors or unknown syntax.

## Deployment and testing rules

- Do not deploy to `ktc-be-test` until the production-database exposure is explicitly accounted for.
- Do not execute test queries against the current Worker: its configured DB is production.
- Test parser and route logic with mocks/fixtures first.
- A live smoke test must use a harmless, bounded SELECT only after read-only enforcement is independently verified.
- Do not commit secrets, tokens, connection strings, or JWTs.
- Keep `main` and `test` unchanged; submit a reviewable PR from this branch only after implementation and tests pass.

## GPT Action setup

After the endpoint exists and is deployed, configure a Custom GPT Action in the GPT editor using an OpenAPI schema for that exact endpoint and API-key authentication. The OpenAPI document should be published only after the route contract and authentication header are finalized.

Official setup guidance:
- https://developers.openai.com/api/docs/actions/getting-started
- https://help.openai.com/en/articles/9442513-configuring-actions-in-gpts

## Current completion

- [x] Created isolated feature branch from `test`.
- [x] Inspected Worker entrypoint, DB adapter, Wrangler config, and route conventions.
- [x] Identified that the TEST Worker is configured to use the existing production database.
- [ ] Verify whether the existing TiDB credential is database-enforced read-only.
- [ ] Implement parser-backed read-only endpoint and automated tests.
- [ ] Publish final OpenAPI schema and GPT instructions.
- [ ] Deploy only after security review; then test through GPT Action.
