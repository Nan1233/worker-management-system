# KTC TEST-only MCP OAuth candidate

Status: disabled, not deployed. This branch does not change the MAIN entrypoint, production profile, database schema, or existing report records.

- Worker: existing `ktc-be-test`; endpoint `/mcp`.
- OAuth: Cloudflare's `@cloudflare/workers-oauth-provider@1.4.0`; official Cloudflare MCP lockfile supplies the package SHA-512 entry.
- KV: existing `ktc-mcp-oauth-test`, binding `OAUTH_KV`. It stores grants and tokens, not reports.
- ChatGPT client: CIMD, exact client ID https://chatgpt.com/oauth/client.json, exact redirect https://chatgpt.com/connector_platform_oauth_redirect, S256 PKCE, one resource, one scope.
- Identity: existing KTC management sign-in, a single explicitly authorized active super_admin user ID, fresh role and permission checks on tool access. No DB password or KTC password in source, GitHub, or ChatGPT conversation.
- The two report tools use predefined parameterized SELECT queries, not arbitrary SQL. The existing backend DB credential may still have write privileges; temporary login/logout use existing auth-session writes. This is not a database-level read-only account.
- A test DB or isolated mock must be used for write-path tests. TEST may currently point to MAIN.

## Release gate

1. Run `npm ci --ignore-scripts` and `node --test tests/mcpReadOnly.contract.test.js tests/mcpOAuth.policy.test.js` from backend.
2. Run full backend verification and a Worker dry-run build. Review dependency audit, provider integration, token validation, cookie/consent behavior and deployment profile.
3. Run OAuth conformance/smoke tests with synthetic data; confirm disabled endpoint, wrong client/redirect, invalid PKCE, wrong user, revoked user, missing scope, expired token, and no SQL writes. Add distributed rate limiting for authenticated MCP tool calls before activation.
4. Review and select the authorized user ID. Obtain company authorization to expose production report data to the user's ChatGPT account.
5. Deploy only the reviewed candidate to TEST, initially disabled. Do not deploy MAIN or merge into main automatically. Verify existing health and routes.
6. Explicitly set KTC_MCP_ALLOWED_USER_ID and enable KTC_MCP_OAUTH_ENABLED only after the release gate. Configure ChatGPT's custom MCP using OAuth/CIMD. Verify real reads, and disable immediately if authorization or behavior differs.

No active endpoint or successful live OAuth connection is claimed by this candidate.
