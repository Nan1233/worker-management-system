# KTC WMS — Release Candidate 2026-12-09

**Status:** Draft, NOT RELEASE READY. **Source:** `test` at `21b6608f9a1da9ff873c1420388ca7c14b5e7352`. **RC branch:** `fix/release-candidate-2026-12-09`. **Draft PR:** #396. No release, merge, deployment or database modification is authorized by this document.

## What changed

- Worker homepage: distinct loading, API failure and genuine empty-history states, ARIA status/alert indicators. Production quantity formulas and access scopes unchanged.
- Isolated 400-worker write test: synthetic worker identities, verified disposable process catalog, runtime ID lookup for DO, stricter contract tests.
- Disposable synthetic notifications DDL adds `link_url`, `entity_type`, `entity_id` and `idx_notification_entity` in the **extraction only**. The original canonical schema and deployed schemas are untouched.
- Branch-scoped read-only CI verifies synthetic schema contract, backend/auth, worker frontend build and Electron contracts.
- Branch-scoped disposable MySQL CI performs 400 authenticated parallel DO submissions with persistence, duplicate, time and status metrics, using ephemeral JWT keys and a disposable MySQL service. No production/test database access.

## Measured evidence

| Environment / revision | Success | Failures | Error rate | p95 | Max | Status |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Historical baseline reported before RC | 14 / 400 | 386 (294 HTTP 401 + 92 HTTP 500) | 96.5% | not provided | not provided | FAIL |
| RC disposable run 48310759382 (initial queue configuration) | 8 / 400 | 392 (297 HTTP 401, 95 HTTP 500) | 98% | 433 ms | 507 ms | FAIL |
| RC disposable run 48311041292 (queue limit 1000, 20 connections) | 364 / 400 | 36 HTTP 500, logged `Queue limit reached` | 9% | 3625 ms | 3812 ms | FAIL |
| RC disposable run 48311274031 (queue limit 10000, 20 connections) | **400 / 400** | 0 | 0% | **3238 ms** | **3299 ms** | **FAIL**: max > 3000 ms |

- On the latest run all 400 rows were persisted; missing = 0, duplicates = 0, unexpected = 0, mismatches = 0, timeouts = 0.
- **The limit increase applies only to disposable CI, NOT production.** The observed improvement must not be represented as a production performance fix.
- This concurrency scenario is 400 simultaneous writes to isolated MySQL on a GitHub Actions runner, **not a TiDB/Cloudflare production benchmark**. The 3000 ms requirement remains unmet.
- CI source verification passed on head `041d6156ced127cce5a2e165e5991146f2c52e70` and later `4448aa9c31d0f0f63b52420b1a6b652060aefa2c` and `4c84a8ebcb11e27aa2849c8824961c0d060f6c15`; each future head must be reverified independently.

## Release blockers

1. 400-submit max latency > 3 seconds; investigate connection pooling, SQL contention, and realistic throughput, with identical hardware and workload for before/after comparison.
2. Confirm baseline HTTP 401/500 root causes via logs; isolated tests suggest pool pressure but do not establish production root causes.
3. Confirm deployed TEST notifications schema **read-only**; propose migration separately, with backup and approval.
4. Complete browser/mobile/Electron end-to-end acceptance across all nine production stages, roles, approvals, conflicts and rejection flows.
5. Verify Excel in Office 2016, desktop installation, signed/unsigned build artifacts and rollback rehearsal.
6. Review before/after UI screenshots, accessibility, load and security evidence for the current head.

## Safety and rollback

Until reviewed and merged there is no runtime rollback required: close Draft PR #396 and discard the RC branch if necessary. `main`, `test`, real databases and original workbooks remain untouched. For a future authorized release, retain previous Worker revision and Windows installer; back up and test DB restoration **before** any separately approved schema migration. Do not perform automatic schema repair or merge/publish/deploy from this RC.
