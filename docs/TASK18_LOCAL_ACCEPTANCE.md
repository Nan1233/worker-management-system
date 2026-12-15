# Local acceptance — remaining gates

From the desktop directory of the validation branch, on an authorized isolated interactive Windows account with licensed Excel 2016, Python 3.11+, Node 22.16+ with node:sqlite, and installed locked npm dependencies:

```powershell
powershell -NoProfile -File scripts/task18/run-office-local.ps1 -EvidenceRoot C:\KTC-OF18-new -ArtifactRoot C:\KTC-OF18-artifacts -ConfirmLicensedExcel2016
```

The artifact directory must contain the exact 15 files named in the committed delivery-run-49537429300-manifest.json, retaining relative paths. The manifest is derived from the recorded build and runner checksums, not from local input bytes. Build source d8747a38bff4647781f841e1e9b1136fa48d18ac, run49537429300 job152517330330. Raw files were not uploaded in that run; they cannot be reconstructed from hashes. If unavailable, the command fails closed. A new authorized local build/collection with separately reviewed provenance is needed, not a substitution of new hashes into this manifest.

Close Excel first; verify About Excel edition and activation, redact account/license identifiers. Observe normal opening, calculation and save/reopen; do not approve repair prompts. The wrapper does not install or launch EXEs. For native UI evidence, use an isolated Windows profile and synthetic loopback backend only; witness actual Setup and Portable launch, native chooser, export/import/sync, restart, upgrade and rollback. Record screenshots and operator observations with checksums. No live credentials, no production profiles, no real MAIN/TEST or unauthorized NAS. NAS gate remains separate: authorized scratch share and app backup/lock/retry evidence required. Exit 1 means failure, exit 2 means manual gates remain; never interpret exit 2 as full acceptance.
