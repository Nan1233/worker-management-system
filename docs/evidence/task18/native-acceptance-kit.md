# Task18 offline acceptance kit — custody and operator checklist

Candidate: 1256c7bf0abe7de9d8a5080e7034a37521d55f26; tree cb5026b31341c2d7647d4006681c926148eb4196.

Do not combine hashes across builds. Runs 49738246996 and 49755556471 are distinct, unsigned, ephemeral builds; neither provides retained installer bytes. Obtain authorized retained binaries and independently supplied same-build manifest before running candidate_custody.verify_packages. This helper checks bytes only, not signature, authorization or independent review. Never launch ordinary candidate against MAIN/TEST or production NAS.

| Gate | Operator evidence required |
|---|---|
| OF01–07 | Licensed interactive Excel 2016, trusted same-run GUI and nine fixtures, edition/build/architecture, open/save/reopen, recalculation, NULL/zero, errors, human repair-prompt witness, metadata; use existing verify-office2016.ps1 and AcceptanceGui. |
| OF08 | Authorized isolated installed candidate, actual Windows chooser, import/export/restart and report identity; no injected chooser substitute. |
| OF09 | Owner-approved non-production SMB root supported by app guard, interruption, lock, partial write, retry, restore and source hash; no production NAS or guard bypass. |
| OF10 | Retained same-build Setup/Portable, baseline identity, installed startup, upgrade/rollback, data preservation and independent signing disposition. |

For each observation record requirement/component, candidate, package SHA256, UTC timestamp, environment, operator, actual result, evidence path and SHA256. CI run/job IDs only when actual CI evidence exists; do not invent IDs for manual evidence. Submit separately to independent reviewer; no automatic admission to trusted catalog. Missing inputs remain OPEN. No signing, publishing or deployment.

## Regression checkpoint
CI 49765505467 / job 153310788083: all three regression suites PASS (operator-reported checkpoint). Native acceptance remains OPEN. GUI attachments OF08–OF10 are unreviewed observations, not trusted catalog entries.

## Minimal handoff
Use the existing internal-acceptance.cmd / internal-acceptance.ps1 -Authorization <external owner approval> -PreflightOnly on an IT-approved disposable Windows host; do not fabricate approval. The internal build is not a substitute for exact candidate custody: validation-source packages cannot be represented as candidate packages. Obtain retained exact-candidate bytes and independently reviewed manifest/fixture pairing before GUI execution. Empty trust catalog must remain fail-closed. If the candidate cannot use an approved isolated NAS root, stop OF09 rather than redirecting or bypassing the guard. No further public build is needed to establish these missing external inputs.


### OF10 isolation final checkpoint — 2026-12-16
Run 49768976910 / job 153322568028 SUCCESS means capability probe completed only. Windows Server 2025 Datacenter; sandbox_exe=false; hypervisor_present=true; network_isolation_verified=false; application_started=false; OF10_BLOCK_ISOLATION_NOT_PROVEN. OF10 BLOCKED_ISOLATION; no upgrade/rollback execution. Stop hosted Windows OF10 experiments per Owner. Task18 OPEN, 2/10 sequential, official 17/20. See docs/evidence/task18/native-acceptance-kit.md for consolidated operator handoff. No candidate or live environment change.

## Single authorized operator session (no typed CMD)

**Preparation by authorized IT, before operator session:** provision disposable interactive Windows x64 with licensed Excel 2016 and approved build runtimes; establish OS-level egress isolation covering child processes, IPv4/IPv6, DNS and SMB, allowing only explicitly approved scratch services. Record positive/negative network witnesses and prevent access to MAIN/TEST. Stage dependencies before isolation. Supply external owner authorization bound to current validation HEAD, desktop tree, workflow blob, machine/user. Double-click existing internal-acceptance.cmd to prepare local technical bundle. Independently review receipt, licenses, manifest pair and exact bytes. Obtain exact candidate Setup/Portable and baseline v1.9.25-beta (release SHA256 46052f9ab3cf0ab1bf29b52a3e9d10f074299361b7aec3684fa6807cec6dc0f5); verify baseline bytes and candidate same-build custody separately. Validation packages are not exact candidate. GUI now selects separate delivery and exact candidate roots and an external custody manifest; do not alter trusted manifests or inject files. No automatic launch after technical build.

**Operator session:** double-click reviewed KTC-Task18-Acceptance.exe; select reviewed delivery folder, separate exact candidate folder and external custody manifest; confirm licensed Excel and authorized scratch NAS only if applicable. Click Bắt đầu kiểm tra for native Office harness; capture About Excel and normal-open/repair observation (OF01–07). For OF08 perform real chooser/import/export/restart on isolated exact candidate with synthetic records and capture report identity, duplicate/stale rejection. For OF09 exercise authorized scratch NAS backup, lock, interrupted write, retry and restore, compare source hashes; stop if app guard rejects root. For OF10 install baseline, capture synthetic profile inventory and data, upgrade to exact candidate, verify preservation, then restore verified backup and reinstall baseline, verify rollback; separately observe portable startup. Stop before any application launch if isolation not independently verified. Attach actual OF08–10 evidence using existing GUI attachment control; export ZIP once. Attachments remain UNREVIEWED. No automatic PASS for human observations. Independent reviewer validates all ten gates, exact hashes, signing disposition and final closure contract before register closure. This is a consolidated manual session, not an automated OF08–10 harness.


### Checklist 03 technical integration freeze — 2026-12-16
Source 8be4d241fcbba7291ba332a2036ddbd1c93176a5; run 49770298296 / job 153327051535 SUCCESS, custody 4/4 and GUI self-test 16/16 PASS, upload skipped, no retained artifact. Evidence: docs/evidence/task18/custody-gui-run-49770298296.txt. Freeze technical integration within tested preflight scope: separate synthetic delivery and exact candidate roots, desktop tree identity, reparse/hardlink rejection, locked handle snapshot and mutation detection. Not a guarantee of later installer execution or hostile concurrent directory manipulation; no runtime authorization. Checklist 03 remains OPEN pending owner-authorized internal build/retention and actual verified kit. OF10 BLOCKED_ISOLATION; Task18 OPEN; 2/10 sequential, 17/20 official. Stop further GUI development and unrelated CI.
