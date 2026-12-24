# Master repair matrix — source checkpoint

Baseline: a73831daa7bb4cf3bf7d6c8dc20d39db0a165fd9
Branch: release/ktc-unified
Master plan U01–U16: 16/16 completed per owner confirmation; do not reopen.
SOURCE_ONLY=TRUE; DO_NOT_RELEASE=TRUE.

This matrix records recovered conversation criteria, not an independently authenticated original specification. Runtime acceptance remains pending. Inherited closures are not re-audited here.

| Batch | FIX IDs | Source status |
|---|---|---|
| B01 | 01 | Inherited closed |
| B02 | 02,03,04,05,30 | Inherited closed |
| B03 | 07,08,09,10,12,16,39 | Inherited closed |
| B04 | 15,17,18,22,23,28,36,37 | Inherited closed |
| B05 | 19,20,25,29 | Closed against recovered criteria |
| B05 | 26 | Closed against recovered database claim-fencing criterion; external side effects excluded from closure |
| B06 | 21,27 | FIX21 source closed within local cache scope; FIX27 source closed against recovered client-cache criterion; distributed consistency not accepted |
| B07 | 40,41,44,45 | Source closed against recovered defect descriptions; 606ae1d, 1fdad70 |
| B07 | 42,46,47 | Source closed against recovered defect descriptions |
| Blocked | 06,11,13,14,24,31,32,33,34,35,38,43 | Original contracts/traces pending |

## B05 evidence
- FIX19: invalid workbook cannot deactivate master; 9d5d9ba, 5a9c406.
- FIX20: scoped master mutations and conflict rollback; 26b42b6, 1ac35dc.
- FIX25: exhausted stale job recovery; 1ae3601.
- FIX26: claim fencing; 7d24c38, 7ea5867. Regression not executed; 7c7814f blocks non-object payloads; those jobs require remediation.
- FIX29: preserve differing workbook content; 9913eb5, a73831d. Residual concurrent file change window remains.

## Totals
35/35 recorded source closures including 21 inherited; 35/35 patch coverage against provisional criteria. Zero pending acceptance; twelve separately blocked fixes. No runtime test/build/SQL/migration/deploy/merge authorized. No MAIN/TEST writes.

## FIX27 source acceptance
- productionRoutes GET / binds verifyToken, checkRole, REPORT_APPROVED_VIEW and managerApprovedReportsController.getApprovedReports.
- Controller uses getActorProcessScope and scopeSql; no direct manager list cache reference. Frontend requests server directly and preserves AbortSignal. Runtime and permission middleware behavior remain untested.
- B07 static regression anchors: 81ab40b; not behavioral acceptance.

## FIX26 source acceptance
- Model claim uses unique token and conditional update; success and failure require current processing token. Service passes token on both paths and checks affectedRows.
- Ready selection excludes incompatible non-object payloads before LIMIT, matching claim predicate and avoiding starvation of valid jobs.
- External Google Sheets/Excel writes are not fenced by this database token; runtime and external idempotency remain unverified.

## FIX21 scoped source acceptance
- Assignment fingerprint precedes cache lookup; fresh results recheck assignment before publication (a3a001e).
- Generation fencing prevents publication after local invalidation. Shared report list and approved transaction invalidation: 253910e.
- Submission, review, deletion, rejection and Excel creation invalidate after commit: fe2bcfb.
- Closure is limited to recovered local-cache criteria; cross-isolate consistency, concurrent assignment races and runtime behavior are not certified. Original specification not independently authenticated.

## B07 scoped source acceptance
- FIX40: daily rows use report_count > 0 rather than output sum.
- FIX41: rejected statistics request sets loadError and renders alert instead of empty summary.
- FIX44: unknown profile status displays unknown, not active.
- FIX45: approved report count resets on filter request, failed totals are null, cancelled requests ignored; actual zero preserved.
- Acceptance is source-only against recovered continuation defect descriptions, not independently authenticated detailed original contracts. Runtime not executed.

## B07 final scoped acceptance
- FIX42: monthly KPI clears before request and on failure; successful response accepted only for current month and mounted component.
- FIX46: Cloudflare install page omits unsupported download action; non-Cloudflare behavior unchanged.
- FIX47: optional theme localStorage write is caught before React mount; durable journal unchanged.
- All 35 executable fixes recorded closed against recovered descriptions; 12 blocked remain unchanged. Runtime and full original specification verification remain outstanding.
