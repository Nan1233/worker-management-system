# Task18 review-ready technical dossier

Reference source 6297ed941864ffed18a75c11984203e23427d66e. No independent approval granted by this dossier. Target package remains null; official acceptance false.

## Locked scope and labels
Master RC row 18: Setup/Portable runtime, NAS/WPS/Office 2016 and signing remain open. Master Acceptance Register Task18 ACTIVE section additionally identifies installation, upgrade/auto-update and rollback. OF-01–10 are supplemental, not replacement criteria. E is explicitly labeled in commit bb0310782598912c615306e0590b6635f31eaf44. D7/F/G/H UNKNOWN_MAPPING after bounded history/register inspection; no new criteria or exemptions.

## Evidence references
See docs/evidence/task18/technical-acceptance-matrix.json for original source/run/job, per-binary SHA256, retained document Git blob identity and limitations. Git blob SHA1 is not a package SHA256. Candidate review remains unbound to target. D6 original technical PASS LOCK unchanged; no target D6 claim.

### third-party-notices.py
Source bb0310782598912c615306e0590b6635f31eaf44; run 49618004706; job 152805196068; conclusion success. 3/3 notices regression; legal compliance NOT_ASSESSED.
```text
2026-12-15T18:41:49.9637887Z Ran 3 tests in 0.041s
2026-12-15T18:41:49.9638170Z OK
2026-12-15T18:41:49.9950503Z 15a9e530c8b699aba34efba826fc93e2be1976e38817105ad7c33ca951c59164  desktop/scripts/task18/third-party-notices.py
2026-12-15T18:41:49.9956722Z 26e7086a85ad2eba0817afdbd34c6e18809fb9577c3334b8755a27eb369219ed  desktop/scripts/task18/test_third_party_notices.py
```

### final-delivery-evidence.py
Source 0aac8e0f0875ff3ac94349efe46df4395499b657; run 49621349977; job 152817212636; conclusion success. 2/2 detached evidence regression.
```text
2026-12-15T18:58:14.4631869Z Ran 2 tests in 0.056s
2026-12-15T18:58:14.4632287Z OK
2026-12-15T18:58:14.4935066Z 59795607ad877ae8fb7dfb19f3620ef7d4802a36645caf00a3b1a19d8b6048e9  desktop/scripts/task18/final-delivery-evidence.py
2026-12-15T18:58:14.4936329Z efd4812a5a2194afbc42ab222c2d4ea6e997b77d84a5c2cd50611eff0ee324b3  desktop/scripts/task18/test_final_delivery_evidence.py
2026-12-15T18:58:14.4937513Z 5a534abe4bb6a482c6a9cf763f238ca3970fe7d1fc6d3294ac0e925853dabb6e  desktop/scripts/task18/publish-acceptance.py
```

## Native route decision
The historical run-office-local.ps1 deliberately verifies the fixed manifest for run 49537429300; original raw files absent. Do not weaken this route. Existing internal-acceptance.ps1 checks external authorization, clean source/tree/workflow and Windows identity, builds only within approved local scope, and embeds same-run delivery/fixture manifest pair in AcceptanceGui.cs. GUI verifies both trusted manifest hashes before delivery verification and native COM. verify-office2016.ps1 exercises normal open, full rebuild, save/reopen, formula errors and selected metadata; manual edition and repair observations remain required. NAS scratch probe is not company NAS workflow. packaged-acceptance.ps1 provides scoped runtime automation, not interactive installer/auto-update evidence. Prefer existing authorized internal route; no new launcher or source fix demonstrated necessary for this path. Native route not executed or certified.

## Reviewer decision required
Review candidates against exact original scope; bind independently approved catalog entries to target source and package only when justified. Do not use this dossier as approval. Native licensed Excel edition/build/architecture, real workbook and Desktop interactions, authorized NAS/WPS, installer/upgrade/auto-update/rollback and signing evidence remain missing. No build or retention authorization granted. No validator rerun because admissions unchanged. Task18 1/3, project 85%; MAIN/TEST unchanged, PR396 Draft, SX3 NULL, CAN/EP OFF.

## Final bounded mapping provenance trace — 2026-12-16
New sources (not previous register reread): PR396 issue comments (2, no matching definition), reviews (0); repository commit search D7, quoted D6+D7, Task18+closure (0 each), issue search D7+Task18 (0). Search indexes are not exhaustive. Path history of desktop/scripts/task18/final-closure.py returned three commits: 8c12edfa34bd3f2aa7b7a7a9895471e3f7694b2a introduces REQUIRED D6,D7,E,F,G,H,OF-01..10 without definitions for D7/F/G/H; 894d7d07d819ebf96e63b813b12c91ad451e767f preserves labels and tests D7 strict identity, not semantic mapping; 5d230f0b2d91f2736c94eddec0c44bb73701c032 adds partial admission without definitions. Commit diffs inspected. No authoritative semantic mapping recovered from these additional sources. Freeze trace as SEARCH_COMPLETE_WITHIN_SCOPE_OWNER_DEFINITION_REQUIRED, not proof of global absence. Keep unknown labels strict, no invented mapping, no approval, no verifier policy change. Single consolidated owner/IT/reviewer decision: original definitions or authoritative crosswalk for D7/F/G/H; licensed isolated Windows Excel2016 and WPS, authorized scratch NAS; authorization for exact native binary and valid baseline temporary internal retention/cleanup, isolated synthetic runtime; owner disposition of LibreOffice visibility failure without waiving mandatory Native tests; internal signing disposition and official release signing arrangements; independent catalog with target binding and externally supplied checksum. No tests/build or change to candidate. Fixed order 2→3→4→5→6→7 with independent authorized groups only; 1/3, 17/20, 85%, PR396 Draft, SX3 NULL, CAN/EP OFF.
