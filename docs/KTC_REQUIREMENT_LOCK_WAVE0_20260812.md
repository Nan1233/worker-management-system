# KTC Requirement Lock — Wave 0

Canonical business rules for release-gate validation.

## R2 — Backdate and network

- Worker reports may be submitted on any Internet path; the worker does **not** require KTC Wi-Fi.
- The canonical work-date window is today through today-14 inclusive (`today-14`).
- Future work dates and dates older than today-14 are rejected by the server.

## R3 — Process and machine policy

- MAI (Mài) may use multiple machines in one worker report.
- DO (Đo) and EP (Ép) are exactly one worker / one machine for the report-level machine policy.
- GC capacity is explicit on `machines.max_workers_per_machine`: 1 means an ordinary machine (one active worker); 2 means shared (up to two active workers); other values are invalid for GC. `is_automatic` describes automation only and does not imply sharing. Do not hardcode a machine-number list to designate shared equipment.
- GC allows a machine handoff in the same shift only when participation intervals do not overlap. Simultaneous shared-machine participation is capped at two; a third overlapping worker is rejected. A worker may be assigned at most four GC machines.
- Each physical return/run is a distinct event identity, including X → Y → X. Physical machine hours/output and worker participation/credit are independent and are never multiplied or divided by worker count. Physical event totals are counted once by event ID; credited worker output may differ from physical output.
- Machine deductions and worker deductions are independent. Training adjusts worker planned output only, not physical capacity. GC PRODUCT achievement is worker actual output divided by training-adjusted worker plan; points follow the verified Gia công workbook thresholds.
- Historical snapshots without participation intervals remain readable and retain their captured accounting; new or edited overlapping GC assignments require interval data and validation.

## R5 — Temporary report lifecycle

- Canonical lifecycle is pending -> rejected -> edit -> pending, with approval as the terminal transition to approved.
- There is No canonical need_fix workflow. Legacy `need_fix` values are read compatibility only.

## R6 — Excel contract

- The current monthly Excel contract produces 10 files/month.
- The current workbook layout uses `xSplit=4` and `ySplit=5` with `topLeftCell=E6`.
- Date separator rows are part of the canonical workbook layout.

## Release rule

Any change to the locked rules above must update this document and the corresponding backend/frontend/Excel contract tests in the same change set.
