# Task 09 XLBV — operational evidence register

Source baseline 2915ec2077d5e59e00baa3072db5aad0feaae208. Operational categories adapted from the existing task scope and owner request; not a new locked business requirement or an independently established official denominator. Task 09 ACTIVE; 01–08 accepted, 8/20.

| Scope | Requirement / source | Regression and runtime evidence | Status / gap |
|---|---|---|---|
| Input and FE validation | Manual XLBV form, processFormSchemas.ts | HTTP manual entry does not establish Browser invalid input | SCOPED; browser assertions needed |
| BE validation and quantities | Whole pieces, manual submission | 49111987866/151073656482 3/3 per Technical Lead | FULL PASS for integer submission boundary only |
| Historical standard, OK/NG and defects | Saved standard and child graph | reviewLifecycleAssertions, same HTTP job | SCOPED; nonzero NG and historical rate parity needed |
| Hours/deductions | Saved operational values | same HTTP job | SCOPED; nonzero details parity needed |
| Pending, retry, review, approved lifecycle | R5 pending/rejected/edit/approval, version checks | same HTTP job | SCOPED; restore, scope and rollback evidence to reconcile |
| Daily/shift/monthly and dashboard | approved-only saved-value totals | historical monthly and SQL regression retained | SCOPED; new monthly unavailable-plan tests NOT RUN |
| Excel/Electron | preserve layout and identity (R6) | generic row regression added, NOT RUN | SCOPED; actual workbook roundtrip needed |
| Classification and plan | direct/indirect/outside, I/K/L | OWNER_DEC_2026_WORKBOOK_FORMULA_EVIDENCE.md | BLOCKED owner mapping |
| H4 | G4=F4/E4 and tiers, tt only | original formula provenance verified | BLOCKED mapping and runtime; no inferred score |

Owner dependencies: exact I percentage source, distinct K/L time definitions, direct/indirect accounting, outside work scope. Do not infer training factor, gross/net or score eligibility. This commit leaves XLBV monthly and generic backend Excel plan/achievement unavailable while retaining saved operational quantities. Desktop/dashboard and other consumers require separate reconciliation. No SX3 formula or scope change. Local tests NOT RUN. Task09 not accepted; Task10 paused.
