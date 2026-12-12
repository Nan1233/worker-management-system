# KTC execution checkpoint

- Parent: 4cdbf5fce5ce539ff4ac2a16276efb04ff826658
- Current HEAD: commit containing this checkpoint.
- 07.01: committed at 4cdbf5fce5ce539ff4ac2a16276efb04ff826658, runtime NOT RUN.
- 07.02: requested three corrections implemented: CAN exactly one machine with nonblank code in frontend; CAN kg validation messages; calendar date round-trip validation in backend (all processes).
- Source review: scoped changes only; runtime NOT RUN; no official acceptance change.
- Next: 07.03 OK/NG and defect detail, then 07.04–07.08.
- Remaining: targeted tests and full Task 07 lifecycle acceptance.
- Draft PR #396 and release gates unchanged.

- 07.03: source patch for exact centi-kg parent and machine KQSX/NG comparisons and CAN messages; MAI integer KQSX branch verified separate and unchanged. Added parent regression. Runtime NOT RUN. Remaining full verification; next 07.04 hours/deductions.
- Source parent for this batch: 4ee6a82a3a9c8379877a575f1ba1e022dd7b9c4a.

- 07.04 partial: CAN rejects invalid/negative deduction details and malformed explicit actual hours before master queries; blank actual hours use existing legacy gross-minus-deduction fallback. Added targeted mock regression, NOT RUN. Parent/machine transfer and overlap rules BLOCKED pending owner evidence; Excel missing-hour fallback still open. Next: finish 07.04 and then 07.05. Parent ad2524b2f83e7b2bf57af911256d81dc9ee990e5.

- 07.04 continuation: reject malformed stored CAN deduction JSON and nondecimal hour strings; CAN export time resolver preserves missing parent snapshots instead of using gross/machine hours. Two regression cases added, NOT RUN. Transfer/overlap remains BLOCKED; lifecycle and consumer review pending. Parent de1e6cfa5921800dbbb72167b5209d1965ab80fc.
