# XLBV mapping hypothesis v1 — not approved or activated

Workbook evidence: OWNER_DEC_2026_WORKBOOK_FORMULA_EVIDENCE.md records I as %, K/L both as Thời gian, O=I*L*rate, and H4 references tt only. It does not prove that I is training, K is worker net time, L is eligible plan time, or which indirect activities belong in tt. Existing shared operational metrics deliberately return null plan/score. No historical backfill.

Candidate explicit inputs only: trainingFactor (0–1), workerHours (K), eligibleHours (L), hourlyRate, output and classification DIRECT/INDIRECT/OUTSIDE. Separate hours by classification. Candidate excludes indirect/outside from score, not a verified business rule. Non-direct quantities are not represented by this oracle; this is not a restriction on real outside production records.

Pure projection and aggregation reuse verified workbook arithmetic; no production wiring, migration, API or UI activation. Owner must confirm field definitions, time bounds, indirect eligibility, outside quantity handling and sheet mapping before persistence or consumer integration. Original workbook bytes and historical employee rows were not available for this comparison. Synthetic tests pending runtime. Task09 remains 7 technical FULL PASS, 2 business BLOCKED.
