# Task18 — Desktop / Microsoft Excel 2016 acceptance register

## 2026-12-15 — environment checkpoint
Parent 416f32ec5feeee646c650e19da6a4289e06307a2. Owner authorization: Task18 only. Status ACTIVE / BLOCK_ENV, official17/20 (85%). No actual Office2016 runtime available through current connected tools. No tests executed in this checkpoint; no fabricated pass, failure, screenshot, workbook, installer or CI ID. Historical Master Registers remain authoritative and append-only.

### Locked evidence and gaps
- Task13 six-workbook automated parity run49235428111/job151469035507: inherited structural evidence, not Office2016 proof.
- Historical Task18 Windows run49066806199/job150930952105 failed CRLF-sensitive test extraction, 7/8; fix40c09ba23bf324ac557ad04d0bced379abfe255f. Do not infer final Windows runtime acceptance.
- Existing RC Windows workflow explicitly reports Office2016 BLOCKED, and packaged app launch blocked by remote TEST profile. Desktop regression and phase3 acceptance do not run verified Excel2016.
- Prior historical Excel formula, export and atomic replacement tests are retained at their accepted scope. Four Desktop fixture skips remain independent blockers.

### Supplemental evidence checklist (not replacement for locked criteria)
| ID | Actual test | Required evidence | Status |
|---|---|---|---|
| OF-01 | Microsoft Excel 2016 edition and installation | About Excel screenshot, product/license edition and full build, architecture; version16.0 alone insufficient (also used by later Office editions) | BLOCK_ENV |
| OF-02 | Open, save as copy, close, reopen every relevant production workbook | Input/output hashes, workbook names, screenshot and execution log | NOT RUN |
| OF-03 | Excel full recalculation/rebuild | Native Excel calculation results against locked process-specific oracle; save/reopen values | NOT RUN |
| OF-04 | Unknown/null, intentional blank and explicit numeric zero | Cell-by-cell value/type/formula witnesses, no coercion of unknown to zero; SX3 score remains NULL | NOT RUN |
| OF-05 | Formula errors | Scan actual recalculated formula cells for #NAME?, #REF! and other Excel errors, record exact workbook/sheet/address | NOT RUN |
| OF-06 | Workbook repair | Interactive normal open/save/reopen without repair prompt; retain repair log if any; never suppress alerts to manufacture a pass | NOT RUN |
| OF-07 | Format/metadata | Compare number/date formats, formulas, visible layout, merged ranges, hidden sync identity and report IDs before/after | NOT RUN |
| OF-08 | Desktop export/sync/import | Real Desktop workflow on isolated synthetic data, approved report identity, repeat export, note-only edit/import, stale version rejection, no unintended DB changes | NOT RUN |
| OF-09 | Filesystem/NAS | Isolated scratch directories and authorized test share only; original/backup checksums, locked workbook, partial failure and retry, no destructive production writes | NOT RUN |
| OF-10 | Setup/Portable and upgrades | Actual installed and portable startup, offline/local disposable profile, upgrade preservation, artifact hashes/signing status and rollback evidence per locked criteria | NOT RUN |

### Execution safeguards for a future verified Office2016 session
Use licensed Windows Excel2016 with visible normal open (not repair mode); verify edition, executable path, build and architecture before tests. Use copies of synthetic fixtures and the actual export implementation at the accepted SHA. No company employee data in Git or CI artifacts. Record expected values from existing locked oracle, not from the result under test. Capture workbook/sheet/cell/formula/value/type/error and before/after SHA256, interactive screenshots and native Excel repair evidence. Recalculate with Excel, save copies and reopen normally. Keep null/zero semantics and all nine process mappings across the six original workbook families; do not invent SX3 scoring. For Desktop sync/export, use only a disposable backend/database and scratch local/NAS root, fail closed if identity cannot be proved. Never connect production or live TEST data, change cloud hosting, install unlicensed Office or consume paid infrastructure. Do not accept Office version16.0 or a successful ExcelJS/LibreOffice test as Excel2016 evidence. Record every failure, root cause, fix SHA and scoped rerun append-only. Do not close Task18 until all locked criteria are proven or explicitly resolved by Owner; no Task19 until authorization.

### Decision
BLOCK_ENV; no source defect inferred and no application changes made. No new CI or FAST benchmark. Prior E2E gates, FAST33s, HTTP gate, SX3 NULL, CAN/EP OFF, separate occupancy/gc_work_type and Desktop skips, PR396 Draft and NOT RELEASE READY retained. Cloudflare/TiDB Cloud unchanged. Budget zero.
