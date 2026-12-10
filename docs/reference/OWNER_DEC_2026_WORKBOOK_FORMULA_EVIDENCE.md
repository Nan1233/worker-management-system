# Owner December 2026 workbook evidence — sanitized formula reference

Owner supplied six original operational workbooks on 2026-12-10 for reconciliation of all existing process tasks. Read-only OOXML inspection of the original bytes. The repository is PUBLIC: never commit original workbooks, employee identities/codes, actual production rows, cached employee values, hidden sheets, external-link payloads or embedded metadata. The table is a formula/provenance extract only; originals remain with the Owner. No source, workflow, master register, production data or workbook modification was performed.

## Source manifest (SHA-256 of exact original bytes)

| Workbook | Process scope | SHA-256 | Relevant sheets |
|---|---|---|---|
| A+B Gia công Tháng 12-2026(7).xlsx | GC | 5b8f25edd1436b4b23a76a42a82f591f6d5288c56a4ab524135610ed46ad0bd4 | Cắt lồng; KẾ HOẠCH; TỔNG ĐIỂM |
| A+B MÀI - ĐO THÁNG 12-2026(4).xlsx | MAI/DO | 08c1e067bfbae0270913bcec33d00c1aff631837ac85b4a602e25f430bb89838 | TT Mài; TT Đo; ĐỊNH MỨC; TỔNG ĐIỂM |
| A+B KIỂM THÁNG 12-2026(2).xlsx | inspection, K1/K2 mapping to verify | 8bd6c90d7c22e6a1b8eb1737a9ec80136f6a336f6b3cdee479982998f114175b | TT Kiểm; KẾ HOẠCH; TỔNG ĐIỂM; TTKIỂM |
| T12-2026  BÁO CÁO  CÁN- ÉP(1).xlsx | CAN/EP | 69da9d075c81191eed7f98ca9d59eaab217296ec310388b3cbd8370f6982f134 | CÁN; EP; ĐỊNH MỨC; TỔNG ĐIỂM |
| BÁO CÁO XLBV SX1 T12.2026(1).xlsx | XLBV | 6b7ec9f17d3e5d656341a4ef83b4917157d1e5b5c1b8ad95fbb7f7937fbd1543 | tt; KẾ HOẠCH; TỔNG ĐIỂM; BÊN NGOÀI |
| T12-2026(1).xlsx | candidate SX3; confirm exact process mapping | 4aefc7b975d5a1ea847096332741de9445165a3d1171a8f02a0574965b525178 | TT; KẾ HOẠCH; ĐỊNH MỨC; ĐIỂM |

## Task 05/06 — inspection evidence (priority)

Original workbook A+B KIỂM, not merely a repository template.

TT Kiểm row 307 (formulas as authored, leading + retained where present):
- D2: % học việc; E2: Tổng TG trừ giờ; F2: Thiếu sản lượng; V2/W2: Thời gian; X2: SP; Y2: Định mức; Z2: TT; AA2: % năng suất; AD2: OK; AE2: tổng NG.
- E307 = SUM(G307:T307).
- W307 = +V307-F307. IMPORTANT: W references F, not E. Do not substitute total deductions for the F field until the business/field mapping is established.
- Y307 = W307 * D307 * sum of matched hourly rates for X307 from paired rows 5/6,7/8,...,27/28 of KẾ HOẠCH, columns C:DJ (SUMIF for each pair).
- AA307 = +Z307/Y307; AC307 = +Z307/W307.
- AD307 = +Z307-AE307; AE307 = SUM(AG307:CD307)+SUM(CF307:CG307). CE is not included in this formula; verify category mapping, not blanket NG summation.
- TỔNG ĐIỂM E4 = SUMIF('TT Kiểm'!$B$307:$B$4119,C4,'TT Kiểm'!$W$307:$W$4119); F4 same criteria with Y; G4 same criteria with Z; H4 = +G4/F4; I4 = +IF(H4>=101%,30,IF(H4>95%,25,IF(H4>90%,20,IF(H4>85%,15,IF(H4>=80%,10,0))))).
- Aggregate monthly achievement is sum(TT)/sum(KH), not average of percentages. The workbook does not alone establish which rows belong to K1 versus K2, how F is entered/derived, missing/zero target semantics, or historical snapshot handling. Resolve those against approved requirements and actual routes before changing calculation.
- Synthetic arithmetic oracle only (not actual worker data): V=5, F=1, D=.5, rate=100 => W=4, Y=200; Z=200, AE=15 => OK=185, achievement=100%, score=25. Add a second fixture with E different from F to detect the wrong field mapping; do not assume E and F equal.

## Other processes: observed anchors

- GC Cắt lồng H327=G327-K327, J327=SUM(K327:Z327), AB327=H327*F327*matched plan rate (KẾ HOẠCH rows 5/6 through 17/18, B:CK), AD327=AC327/AB327, AG327=AC327-AH327, AH327=SUM(AJ327:AV327). Score TỔNG ĐIỂM H4 uses G4 ratio.
- MAI TT Mài J368=I368-L368; AG368=J368*H368*matched rate (ĐỊNH MỨC rows 5/6,7/8 B:EP); AI368=AH368/AG368. DO TT Đo AC368=I368*G368*matched rate (ĐỊNH MỨC rows 9/10,11/12 B:EP). TT Đo AE3=AD3/AC3 is an aggregate anchor, not a worker input row. TỔNG ĐIỂM I6 uses H6 and R6 uses Q6. Prior accepted MAI/DO synthetic oracle remains applicable; do not replace runtime evidence with this extract.
- EP EP F4=sum(W4:AE4); J4=G4*matched rate (ĐỊNH MỨC paired rows 5/6 and 7/8); L4=K4/J4; N4=K4/G4; O4=SUM(P4:V4); AF4=SUM(W4:AE4,G4). TỔNG ĐIỂM G6=F6/E6; H6 score.
- CAN CÁN I164=F164*matched rate (ĐỊNH MỨC rows 9/10 and 11/12 B:BS); aggregate K3=J3/I3, M3=J3/F3, O3=SUM(P3:S3). TỔNG ĐIỂM P6=O6/N6; Q6 score. Preserve approved kg/decimal contract; no new rounding.
- XLBV tt O246=I246*L246*matched plan rate (KẾ HOẠCH paired rows 5/6 through 27/28 C:CH), Q246=P246/O246, T246=SUM(V246:BU246). TỔNG ĐIỂM G4=F4/E4; H4 score. Verify meaning of I and L and the difference between tt and BÊN NGOÀI before implementation.
- Candidate SX3 TT O234=N234*matched plan rate (KẾ HOẠCH paired rows 5/6 through 27/28 C:CF); Q234=P234/O234. ĐIỂM G11=F11/E11; H11 score. Confirm process identity and time/deduction mapping; do not treat file name alone as proof of SX3.

All six workbooks contain the same observed score tier expression: >=101% =>30; >95% =>25; >90% =>20; >85% =>15; >=80% =>10; else 0. Exact boundaries (95%, 90%, 85%) fall in the lower band. This is separately observed in each workbook, not inferred from MAI/DO. Formula errors, shared formula followers, zero target policy, manually overridden cells and scope differences need separate verification.

## Initial source comparison at e83c1716193b71800bb4aac071b53ec1b244d7bd

- frontend/src/pages/manager/approvedReportsPresentation.ts: useTrainingPlan = isMaiDo || isGcProduct. K1/K2 are not in that explicit training-adjusted branch; fallback uses stored tt_dinh_muc or machineStandardTime or standard*actualTime, and stored nang_suat_percent or ratio. Candidate mismatch against TT Kiểm Y307 at training !=100%; verify actual API shape and manager route using synthetic 50% snapshot before fixing.
- backend/domain/productionCalculationEngine.cjs and productionRates.cjs calculate targets via configurable policy and can select per-hour/standard vs output/plan. Inspect effective K1/K2 policy and aggregate/export consumers; generic capability is not proof of process parity.
- shared/productionMetricPrimitives.cjs already has the matching score boundaries in the MAI/DO monthly score helper. Reuse pure arithmetic only when exact process inputs and semantics are verified; do not blindly reuse MAI/DO field mapping.
- Existing accepted GC/MAI/DO evidence remains valid unless affected by a new source change. Other process evidence is preliminary and requires six-consumer runtime regression.

## Handoff

Use this evidence for Tasks 05–13 and final release acceptance. Preserve all 20 locked tasks, owner-approved business rules, no real database writes, no employee data in public Git, no production deploy or publish. Existing Task 04 functional acceptance must be synchronized by Executor in the next implementation batch. This document is not an acceptance PASS, not an exact clone of the source workbooks, and not authorization to release. Compare approved historical data locally only, using authorized read-only access; synthetic fixtures in Git. Keep actual Excel 2016 and installer/upgrade/rollback gates.

## Technical Lead verified inspection headers (2026-12-10)
E = total deduction G:T; F = shortage hours (Thiếu sản lượng); W=V-F. CE=Tái đi CVN, CF=THIẾU LIỆU, CG=CHỜ XLBV, CH=KQD. AE includes AG:CD and CF:CG only. Aggregate evidence: 558/558 rows match W=V-F; 303 have E different from F; 23 have nonzero CE. No original row data included. The repository K2 template has the matching V/W and AG onward layout and K2 catalogue contains the three named categories; K1 template instead has press-date and press-box fields and different columns. This is evidence of a K2 candidate, NOT authorization to activate the rule for either process without confirmed scope. The legacy form and validator enforce gross=net+all deductions and NG=sum(all defects); preserve these for legacy records. A future confirmed scope must use a versioned explicit shortage field (including zero, distinct from missing), retain excluded quantities separately, and round-trip them through approval/edit/restore/export. Never backfill historical F from E or infer missing F from historical gross/net. 

Owner scope confirmation (2026-12-10): A+B KIỂM (TT Kiểm) is Kiểm 2 (K2); remaining inspection is Kiểm 1 (K1). Do not apply the K2 F/CE/CH field rules to K1. The separate K1 original workbook formula evidence still needs verification. Existing K2 historical records must not be rewritten.


## Original workbook dependency supplement — Owner re-upload 2026-12-10

Read-only OOXML extraction; no actual employee identities, cached production values or original workbooks committed. CAN/EP re-upload SHA-256 c24fb0f025c61979a20abe55e3ca9a892d80ddef80845364dbc51fcb37df0a91 (different bytes from original manifest); XLBV re-upload matches original manifest hash.

- CAN TỔNG ĐIỂM M6 = SUMIF(CÁN!$B$164:$B$3041,K6,CÁN!$F$164:$F$3041); N6 same criteria summing I (plan); O6 summing J (actual). P6=O6/N6; Q6=IF(P6>=101%,30,IF(P6>95%,25,IF(P6>90%,20,IF(P6>85%,15,IF(P6>=80%,10,0))))). No IFERROR around P6/Q6.
- EP TỔNG ĐIỂM D6 = SUMIF(EP!$B$4:$B$2876,B6,EP!$G$4:$G$2876); E6 same criteria summing J (plan); F6 summing K (actual). G6=F6/E6; H6 same tier expression on G6. EP G3 is Thời gian, J3 Định mức, K3 TT. F4 sums W:AE; AF total time sums G and W:AE. No training multiplier in J4.
- XLBV tt row 245 headers: I245 %, K245 Thời gian, L245 Thời gian. O246 multiplies I246*L246 by matched hourly plan for M246 (paired KẾ HOẠCH rows 5/6 through 27/28). TỔNG ĐIỂM D4 sums tt K246:K3099 by worker code in B246:B3099 matching B4; E4 sums O246:O3099; F4 sums P246:P3099. G4=F4/E4; H4 same tiers on G4. These score formulas reference tt only, NOT BÊN NGOÀI. The identical generic K/L header text does not alone prove that K and L are always equal or which DB field maps to L.
- Candidate SX3 TT O234 multiplies N234 by matched hourly rate for D234 (KẾ HOẠCH C:CF, paired rows 5/6 through 27/28); ĐIỂM D11 sums N234:N4044 by worker code TT B234:B4044 matching B11; E11 sums O; F11 sums P; G11=F11/E11; H11 same tiers on G11. No explicit training factor. Process identity still needs confirmation.
- Zero denominator: the four ratio cells are direct divisions, not IFERROR or IF guards. Excel yields #DIV/0! and propagates error into the score; do not silently interpret that as zero points. Existing application unavailable/null representation is the safe nonnumeric mapping, subject to owner confirmation for UI display. Scope rules and missing historical inputs must remain explicit.

This supplement resolves CAN/EP numerator and denominator provenance and XLBV/SX3 score source ranges. It does not constitute runtime acceptance or authorize guessing unresolved mappings.
