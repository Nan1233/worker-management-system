# Master repair matrix — source checkpoint

Baseline: a73831daa7bb4cf3bf7d6c8dc20d39db0a165fd9
Branch: release/ktc-unified
SOURCE_ONLY=TRUE; DO_NOT_RELEASE=TRUE.

This matrix records recovered conversation criteria, not an independently authenticated original specification. Runtime acceptance remains pending. Inherited closures are not re-audited here.

| Batch | FIX IDs | Source status |
|---|---|---|
| B01 | 01 | Inherited closed |
| B02 | 02,03,04,05,30 | Inherited closed |
| B03 | 07,08,09,10,12,16,39 | Inherited closed |
| B04 | 15,17,18,22,23,28,36,37 | Inherited closed |
| B05 | 19,20,25,29 | Closed against recovered criteria |
| B05 | 26 | Provisional; JSON contract and mock compatibility pending |
| B06 | 21,27 | Open; cache scope/invalidation and permission context (recovered criteria) |
| B07 | 40,41,42,44,45,46,47 | Open; recover exact criteria before patch |
| Blocked | 06,11,13,14,24,31,32,33,34,35,38,43 | Original contracts/traces pending |

## B05 evidence
- FIX19: invalid workbook cannot deactivate master; 9d5d9ba, 5a9c406.
- FIX20: scoped master mutations and conflict rollback; 26b42b6, 1ac35dc.
- FIX25: exhausted stale job recovery; 1ae3601.
- FIX26: claim fencing; 7d24c38, 7ea5867. Regression not executed; JSON object assumption unverified.
- FIX29: preserve differing workbook content; 9913eb5, a73831d. Residual concurrent file change window remains.

## Totals
25/35 source closures including 21 inherited; 26/35 including provisional FIX26. Nine open executable fixes and twelve separately blocked fixes. No runtime test/build/SQL/migration/deploy/merge authorized. No MAIN/TEST writes.
