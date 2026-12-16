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
