# Task 07 source acceptance checkpoint (07.08)
Evidence baseline: 70eaf3064ec0b285b9f760ef9a2dee0e6cdabcc0. This is a conservative source checkpoint, not a release acceptance. Historical runtime results are not final-HEAD evidence. All static and targeted checks NOT RUN; functional PENDING unless noted.

| # | Requirement | File/function and evidence | SOURCE | STATIC | TARGETED | FUNCTIONAL |
|---|---|---|---|---|---|---|
|1|Input|processPageValidation.ts one line and machine code; complete form integration not established|PARTIAL|NOT RUN|NOT RUN|PENDING|
|2|FE validation|processPageValidation.ts decimal validation and NG cent comparison; full form wiring outstanding|PARTIAL|NOT RUN|NOT RUN|PENDING|
|3|BE validation|machineLineValidationService.js and reportValidation.js quantity/date checks; full paths outstanding|PARTIAL|NOT RUN|NOT RUN|PENDING|
|4|Standard|maiDoMonthlySummary.js saved rate × net; pending historical authority deferred D03|PARTIAL|NOT RUN|NOT RUN|PENDING|
|5|Actual|productionMetricPrimitives.cjs validProcessQuantity; machine and parent checks; persistence deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|6|OK/NG|maiDoMonthlySummary.js exact cents; persistence A03/D04 deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|7|NG detail|machineLineValidationService.js and reportValidation.js cent equality; approval copy deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|8|Worker hours|maiDoMonthlySummary.js net/gross/deduction from parent; B-CAN-02 Owner policy resolved; integration pending|PARTIAL|NOT RUN|NOT RUN|PENDING|
|9|Machine hours|migration 062 interval fields; B-CAN-01 Owner policy resolved; integration pending|PARTIAL|NOT RUN|NOT RUN|PENDING|
|10|Deductions|machineLineValidationService.js strict CAN stored JSON; lifecycle D04 deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|11|Pending|productionTempSubmissionService.js transaction and productionTempUpdateModel.js version; A03/A04 deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|12|Approval|productionTempApprovalModel.js approveSelected/rejectSelected; B03 deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|13|Approved edit|approvedReportEditService.js cent quantities and optimistic version; full persistence deferred|PARTIAL|NOT RUN|NOT RUN|PENDING|
|14|Daily/monthly aggregate|maiDoMonthlySummary.js approved distinct ID and exact monthly cents; day/shift and physical hours not verified|PARTIAL|NOT RUN|NOT RUN|PENDING|
|15|Score formula|maiDoMonthlySummary.js buildCommonProcessMonthlySummaries and shared calculateMaiDoMonthlyScore; Owner Q6 rate × net, ratio of totals, tiers; scoped formula source only|SOURCE PASS|NOT RUN|NOT RUN|PENDING|
|16|Dashboard|monthly summary source improved; SQL input fields, scope and UI parity outstanding|PARTIAL|NOT RUN|NOT RUN|PENDING|
|17|Excel/Electron|commonProcessExcelRowValues.js and productionCalculationEngine.cjs historical net and decimal; actual workbook roundtrip outstanding|PARTIAL|NOT RUN|NOT RUN|PENDING|

Totals: 1 SOURCE PASS (formula scope), 14 PARTIAL, 0 SOURCE FAIL, 2 OWNER DECISION REQUIRED. Prior 8/15 lifecycle checks are a separate scoped tally, not added to 17. A03/A04/B03/C04/D02/D03/D04 deferred to integration. No official task completion change.

Integration risks: ng_rate is a fraction (0.0125 = 1.25%), UI percent fields may use 0–100; verify consumers. WorkerStatistics mixed-unit daily groups currently suppress all quantity totals; separate per-day unit groups. GC/MAI/DO actual_time semantics require process-specific verification; getMyTempReports pagination/completeness unverified. B-CAN-01/02 unchanged. Move to Task 08 independent source, without asserting CAN complete.

## A1 staged CAN policy
Owner decision resolved: separate reports for adjacent transfers; exclusive worker/machine occupancy; unknown legacy interval conservatively conflicts. Pure policy and normalizer implemented, not connected to active writes. 1/17 SOURCE PASS, 16 PARTIAL; supersedes prior owner-decision count. Targeted NOT RUN.
