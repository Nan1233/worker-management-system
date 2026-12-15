# Task 18 field runtime acceptance

Status: OPEN until evidence is recorded. Use only synthetic data, an isolated Windows user profile and a dedicated disposable SMB share; never connect to production or deploy. Record exact commit, EXE SHA256, OS, Office/WPS build and share configuration.

## Setup and Portable
- Install Setup in isolated profile, launch and verify login screen without connecting to real API; close, upgrade with same profile, verify settings and export root survive. Uninstall and verify user data remains.
- Launch Portable twice, verify persistent configuration and no installer auto-update. Record startup time and crash logs. Verify Authenticode separately; unsigned CI artifacts are not signed release evidence.

## Office 2016 and WPS
- Export six workbooks using synthetic approved fixture; compare report IDs, daily STT, quantities, dates, machine event IDs, physical hours once and worker hours independently against fixture oracle. Include different worker deductions, physical deduction 0.5, zero and NULL, historical standard and training snapshot.
- Open in actual Office 2016, force full recalculation, save and reopen. Check no repair prompt, #NAME?, #REF!, #VALUE!, unexpected external links or changed formulas. Compare cached results, number formats, merged cells, widths, freeze panes and hidden metadata. Repeat in WPS; record exact versions separately.

## NAS and restore
- Export to disposable UNC path; repeat export, compare IDs and formulas. Hold destination open in Office, verify failure leaves original intact. Test concurrent writers and interrupted SMB connection; record before/after SHA256 and ensure no silent overwrite or partial workbook.
- Restore a backup to a separate path, reopen and compare workbook content, formulas and metadata. Test malformed-date backup names and verify valid backup retained. Never delete real files.

## Evidence
For every case record PASS/FAIL, timestamps, SHA256, screenshots/logs and expected/actual values. Missing runtime is BLOCK EXTERNAL, not PASS. CI ExcelJS and Windows build evidence do not certify Office 2016 or NAS.

## Operator restore (repository checkout, existing desktop dependencies)
Run `node scripts/restoreWorkbook.cjs "<backup.xlsx>" "<new-local-copy.xlsx>"` from desktop. Review both absolute paths and type RESTORE to confirm; any other response cancels. Use the authorized Windows account and a new local NTFS destination. The OS enforces file access; no application role or renderer IPC is introduced. Never restore directly over the live export. The verified copy is published by a same-directory hard link; unsupported SMB/filesystems fail closed without a copy/rename fallback. Record the actual Windows/SMB result separately.
