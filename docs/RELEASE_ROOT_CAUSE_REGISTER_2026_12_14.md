# KTC WMS Release Root Cause Register — 2026-12-14

Status: release blocked; no live deployment authorized by this register.

| ID | Task | Status | Evidence |
|---|---|---|---|
| ROOT-01 | Separate frontend CI from CD | COMMITTED / CI RUNNING | PR 401, 65d38250a1531d964fe2a6b0c830eb712249c9e1, run 49210185748 |
| ROOT-02 | CI Cloudflare credentials | FAIL | Run 49210032507: Missing Cloudflare token; account ID and write scope unverified |
| ROOT-03 | Recover live provenance | NOT RESOLVED | FE version 82f306fa-6329-4424-b6bf-eac494bcd089; BE version 1e4473e0-cb1e-4fa1-82d4-9b493fb5d24e; no Git SHA in metadata. Artifact 16716550752 postdates live deployment. |
| ROOT-04 | Nine-process disposable regression | RUNNING | 0bb1717e29e3f86610bea16e80c27373481add5e, run 49210240606 |
| ROOT-05 | Unified FE/BE manifest and independent CD | NOT RUN | Must bind exact SHA, schema contract, artifact hashes and deployed version IDs |
| ROOT-06 | Isolated rollback rehearsal | NOT RUN | No live rollback permitted as a test |
| ROOT-07 | Unified RC + GC + CI candidate | NOT RUN | PR 401 not merged; verify ancestry and all workflow triggers before integration |
| ROOT-08 | Final exact-SHA acceptance and TEST deployment | NOT RUN | Requires all release gates and verified baseline |

## Baseline recovery policy

Never infer a Git SHA from deployment timestamps. Preserve current deployment IDs and versions as an untracked recovery baseline. Recover source only through verifiable build evidence or reproducible artifact comparison. If recovery fails, establish a new baseline only after isolated full regression, compatibility comparison against live read-only contracts, and tested rollback to the preserved versions. Do not modify real databases or MAIN. CI must not activate CD. No manually asserted GC PASS substitutes for test evidence.

## Release requirements

Separate credential preflight from source verification; use existing scoped credentials or supported secure provisioning, never expose tokens. Serialize paired FE/BE releases, verify compatibility and schema before activation, record previous versions, verify smoke and provenance, and stop on unknown ancestry. Rollback must be rehearsed in isolation and must not imply database rollback.
