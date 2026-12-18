# B01–B04 integrated source preparation — DO_NOT_RELEASE

**Status: integrated candidate patch; portable Node regression and clean apply PASS; native/deployment/publication admission NOT_RUN. This is not an authorized application-source change, installer, or release.**

## Provenance and scope
- Repository: Nan1233/worker-management-system; branch: release/integration-2026-12-16.
- Exact source baseline: `9cb0efba98679a6640d43fe0d01abbb4f309d7a0`.
- Remote pre-write HEAD confirmed: `bd891745c0180525f530d56679f5b5e52284297c`. GitHub compare returned 4 commits ahead, 0 behind, exactly the two documentation deliverable paths changed. PR #396 was open and Draft.
- Terminal Git transport to github.com and git.chatgpt-team.site rejected the certificate chain; no TLS verification bypass. GitHub connector materialized all 48 baseline paths needed by the patch and selected supporting regressions; each returned source blob SHA matched `git hash-object`. This is a path-complete materialized validation baseline, not a complete repository checkout. Local exact baseline tree checkpoint `3f0f9d3faa6be131b1a52e301a6d1e03baa674f3` is a synthetic local Git commit, not a remote source SHA.
- Fetched and SHA-verified all 11 named inputs: feed-and-main-trigger.PARTIAL, B02-data-root, B02-desktop-identity, B04-publication-config, B04-version-manifest-isolation, B04-test-workflow-isolation, B04-main-workflow-isolation, B04-signing-publication-gate, B03-metadata-trust, B03-installer-trust, B03-publisher-signed-metadata; also fetched prior integrated patch, evidence, earlier superseded partial.patch and README. Existing B01 5/5 and B02 8/8 were retained. B02 desktop identity first passed 3/3 independently.
- Result: `B03-B04-integrated-trust.patch` includes B01, B02, B03 and B04; 47 changed paths. Generated against the materialized exact baseline with `git diff --binary --full-index`, not a concatenation of hunks.
- Integrated patch SHA256: `bebdf00989ce06bae1617c98a1e0367755f7531a3a0d40082d35c646ff9c0685`.
- Integrated patch Git blob SHA: `387b77fc6a9f6e52c76f10c85a3006197f9bf7dc`.

## Integration decisions and actual fixes
1. Retained the stronger B01 feed validation and B02 data-root rules from the previous integrated deliverable; applied the remaining B01 updater, regression and MAIN PR-trigger hunks. No ruleset change.
2. B02: TEST Setup/Portable and app model identity separate; MAIN legacy identity and Store/Task18 identities retained. Isolated TEST user/session/cache root; distinct default local Excel fallback `Documents/KTC-Test`, MAIN `Documents/KTC` and Store `Documents/KTC-Store-Test`; explicit authorized Excel/NAS preferences and workbook format unchanged. No automatic legacy profile migration. Regression assertions adapted to the official builder's newly mandatory feed/trust config (synthetic public key/pin fixtures), not weakened to bypass checks.
3. B04: separate TEST beta and MAIN latest destinations and credentials; ordinary local/build workflows publish never; legacy production beta disabled; source-repository feed rejected; actual Setup hashes/sizes and embedded feed checked; stable manifest generated from exact MAIN bytes only if missing, stale manifest rejected. MAIN/TEST official builder metadata embeds distinct controlled public Ed25519 keys, signer thumbprints, official app ID and feed. Private signing keys scoped to final publishing gate; no actual secrets retrieved. Publisher validates packaged anchors and signer pins against controlled config, then validates signature policy before signing update metadata and emitting release command. Controlled variable names added: KTC_TEST_UPDATE_PUBLIC_KEY, KTC_MAIN_UPDATE_PUBLIC_KEY; existing KTC_*_SIGNER_THUMBPRINT and KTC_*_DISTRIBUTION_REPOSITORY; per-environment KTC_*_UPDATE_PRIVATE_KEY is final-gate secret.
4. B03: actual Ed25519 envelope and SHA512/size verification, app identity/acceptance binding, expiry, distinct keys/pins, SemVer downgrade rejection including beta of installed stable version. Runtime verification was moved from unpackaged scripts into electron/windowsSignature.cjs; existing CLI uses shared implementation. Update flow blocks missing trust, Store/Task18/portable/unpackaged, invalid metadata, unsolicited download, direct install, Later, changed installer target; verifies bytes and trusted signature again immediately before user-approved installation. Node event harness exercises real signature envelopes and file hashing but simulates Electron/native signature boundary; it does NOT establish native Authenticode, Windows installation or TOCTOU closure.
5. Corrected obsolete baseline test assumptions about unconfigured builder feeds, profile inheritance, startup acceptance guard and default TEST data root; retained relevant behavioral assertions. Existing Excel cleanup, packaging sync, startup, signing-policy and deployment tests also executed. No backend, accounting, Excel layout/53-column contract, activation, database or protected branch change.

## Execution results on clean materialized baseline
Environment: Linux, Git 2.56.1, Node v24.24.0. Actual initial integrated run failed 2 regression entries (builder identity and setup workflow tests attempted to load official builder without mandatory feed config; 54 PASS, 2 FAIL). Resolved in integration and reran.
| Check | Actual result |
|---|---|
| Git apply --check then git apply (no --recount needed for generated patch) | PASS |
| git diff --check | PASS |
| git diff --binary --full-index compared byte-for-byte with generated patch; reverse apply --check | PASS |
| node --check each changed CJS/JS file | 40/40 PASS |
| YAML parse with duplicate-key rejection (four changed workflows) | 4/4 PASS; static syntax only, no Actions execution |
| JSON parse | 3/3 PASS |
| npm --prefix desktop run test:recovery-trust | 80 PASS, 0 FAIL, 0 SKIP, 0 CANCELLED |
| node --test desktop/tests/{bundled-frontend,packaging-sync,release-signing,deployment-profile,startup-crash-diagnostics,startup-performance,task18-updater-exit}.test.cjs | 20 PASS, 0 FAIL, 0 SKIP, 0 CANCELLED |
| node desktop/scripts/checkPlatformPaths.cjs | PASS |
| Total non-duplicated regression cases on final clean apply | 100 PASS, 0 FAIL, 0 SKIP, 0 CANCELLED; separate platform path check PASS |
| npm --prefix desktop ci --offline --ignore-scripts --no-audit --no-fund | FAIL: ENOTCACHED (minimatch); no complete dependency installation |
| Full desktop npm check/smoke:excel, electron-builder, asar actual packaging, Workflow Actions execution | NOT_RUN; dependency installation and complete repository checkout unavailable, remote validation branch prohibited |
| Windows native Authenticode, NSIS Setup/Portable, SmartScreen, actual electron-updater native install, native replacement/TOCTOU, rollback, Store, Office 2016/NAS | NOT_RUN; Linux environment, no native Windows runner/certificates; no mock counted as native PASS |
| Controlled repository/token/certificate provisioning; live release and distribution isolation; MAIN PR check-context/ruleset verification | NOT_RUN; no credentials or external writes authorized |

The clean-applied worktree's generated diff exactly matched the patch before remote storage. Post-commit readback on GitHub commit `e59ffe32b1fd8c998d6edd4cb51c4cda65ec55f0`: both deliverables downloaded by exact commit; patch SHA256 and Git blob SHA matched the values above, byte-for-byte comparison PASS. Reset the disposable materialized baseline to its exact clean checkpoint; fetched patch `git apply --check`, apply, diff check, regenerated full-index diff byte comparison and reverse check ALL PASS. The 80 focused and 20 supporting Node regressions were rerun on this fetched patch: 100 PASS, 0 FAIL, 0 SKIP, 0 CANCELLED; platform-path check PASS. Remote compare confirmed exactly the two existing docs paths modified in that commit. PR #396 remained Draft. No CI run ID is claimed for this local preparation; repository native/live release gates remain open.

## Historical source acceptance and authorization boundary
The existing authoritative sign-off in docs/KTC_FINAL_20_TASK_ACCEPTANCE.md confirms 20/20 ACCEPTED, SOURCE_CLOSED at reviewed source `dd7d4aca3abb44ce1f82222d7159399db12f6422`, FAST 31s (run 50050604419), and Owner-approved CAN/EP historical evidence (timestamp suites 9/9, independent deduction and EP 422 evidence). Those results are historical, not new 10/10 CI evidence for this patch. No re-open or alteration of the locked 20-task register; no new Task 21. Do not apply this patch to production without separate approved native/release validation. Only the two existing docs deliverables are eligible for a remote commit. No application source commit, force push, new validation branch, ruleset change, publish, deploy, merge, MAIN or real DB access. CAN/EP OFF; SX3 NULL; Excel 53 columns; PR #396 Draft; historical release readiness 0/10 retained.

**DO_NOT_RELEASE = TRUE.**
