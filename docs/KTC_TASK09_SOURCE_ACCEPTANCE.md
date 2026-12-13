# Task 09 XLBV — operational evidence register

Source baseline 2915ec2077d5e59e00baa3072db5aad0feaae208. Operational categories adapted from the existing task scope and owner request; not a new locked business requirement or an independently established official denominator. Task 09 ACTIVE; 01–08 accepted, 8/20.

| Scope | Requirement / source | Regression and runtime evidence | Status / gap |
|---|---|---|---|
| Input and FE validation | Manual XLBV form, processFormSchemas.ts | Browser 49113006130/151076873728 SUCCESS (mobile and lifecycle); invalid input coverage remains open | SCOPED; browser assertions needed |
| BE validation and quantities | Whole pieces, manual submission | 49111987866/151073656482 3/3 per Technical Lead | FULL PASS for integer submission boundary only |
| Historical standard, OK/NG and defects | Saved standard and child graph | reviewLifecycleAssertions, same HTTP job | SCOPED; nonzero NG and historical rate parity needed |
| Hours/deductions | Saved operational values | same HTTP job | SCOPED; nonzero details parity needed |
| Pending, retry, review, approved lifecycle | R5 pending/rejected/edit/approval, version checks | same HTTP job | SCOPED; restore, scope and rollback evidence to reconcile |
| Daily/shift/monthly and dashboard | approved-only saved-value totals | 49113010172/151076886611 monthly operational totals and independent output PASS; historical SQL evidence retained | SCOPED; monthly unavailable-plan tests PASS on 1ecef085; consumer parity pending |
| Excel/Electron | preserve layout and identity (R6) | generic row regression PASS 49113010172/151076886611; Electron 49113010126/151076887039 SUCCESS | SCOPED; actual workbook roundtrip needed |
| Classification and plan | direct/indirect/outside, I/K/L | OWNER_DEC_2026_WORKBOOK_FORMULA_EVIDENCE.md | BLOCKED owner mapping |
| H4 | G4=F4/E4 and tiers, tt only | original formula provenance verified | BLOCKED mapping and runtime; no inferred score |

Owner dependencies: exact I percentage source, distinct K/L time definitions, direct/indirect accounting, outside work scope. Do not infer training factor, gross/net or score eligibility. This commit leaves XLBV monthly and generic backend Excel plan/achievement unavailable while retaining saved operational quantities. Desktop/dashboard and other consumers require separate reconciliation. No SX3 formula or scope change. Baseline 1ecef085 verified by Backend 1732 PASS/0 FAIL/2 SKIP, Safe Source PR 15/15 SUCCESS, XLBV HTTP 151076887132 SUCCESS (Technical Lead evidence). New shared backend/Desktop metrics and renderer regression NOT RUN locally; CI required. Operational counts unchanged: 1 FULL PASS, 6 SCOPED, 2 BLOCKED. Task09 not accepted; Task10 paused.
