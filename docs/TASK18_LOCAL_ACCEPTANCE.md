# Local acceptance — remaining gates

From the desktop directory of the validation branch, on an authorized isolated interactive Windows account with licensed Excel 2016, Python 3.11+, Node 22.16+ with node:sqlite, and installed locked npm dependencies:

```powershell
powershell -NoProfile -File scripts/task18/run-office-local.ps1 -EvidenceRoot C:\KTC-OF18-new -ArtifactRoot C:\KTC-OF18-artifacts -ConfirmLicensedExcel2016
```

The artifact directory must contain the exact 15 files named in the committed delivery-run-49537429300-manifest.json, retaining relative paths. The manifest is derived from the recorded build and runner checksums, not from local input bytes. Build source d8747a38bff4647781f841e1e9b1136fa48d18ac, run49537429300 job152517330330. Raw files were not uploaded in that run; they cannot be reconstructed from hashes. If unavailable, the command fails closed. A new authorized local build/collection with separately reviewed provenance is needed, not a substitution of new hashes into this manifest.

Close Excel first; verify About Excel edition and activation, redact account/license identifiers. Observe normal opening, calculation and save/reopen; do not approve repair prompts. The wrapper does not install or launch EXEs. For native UI evidence, use an isolated Windows profile and synthetic loopback backend only; witness actual Setup and Portable launch, native chooser, export/import/sync, restart, upgrade and rollback. Record screenshots and operator observations with checksums. No live credentials, no production profiles, no real MAIN/TEST or unauthorized NAS. NAS gate remains separate: authorized scratch share and app backup/lock/retry evidence required. Exit 1 means failure, exit 2 means manual gates remain; never interpret exit 2 as full acceptance.


## T18-B/C checkpoint — 2026-12-15
T18-B PASS LOCK: actual Windows junction 1/1, run 49586394785 job 152691433596, source 721df28db4c8dec991755ff982515ab1cc612199. Probe run 49588703238 job 152699710318 SUCCESS verified 26.06 x64 runtime, source archive SHA256, 1292 files, version header; LF 94179bfcb2af38693acd9c941e847cad53a29a9b8d8c2e0ce46c29479bb09d43 and CRLF bb5ad168c0e9dc297b3e37f252527a3853a1c6fdd56a7bbebca1103ec3fbef69 reproduce previous runner hashes. Evidence docs/evidence/task18/t18-b-c-upstream-evidence.txt. 138 distinct checks retained. T18-C implementation pins official installer/source/runtime and both license hashes in sevenzip-lock.json; dedicated workflow gates build and stages source and original notices before bundle checksum. New scoped run 49589382428 at 5033fc0f77a01bc8aac7ecf01ddf94e1f80c49eb pending final verification; no new PASS claim. No distribution approval, reproducible build claim, real upload or Office native acceptance. Official 17/20 (85%), Task18 OPEN, PR396 Draft, SX3 NULL, CAN/EP OFF.
