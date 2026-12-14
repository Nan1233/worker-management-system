const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../src/pages/worker',name),'utf8');
test('approved GC editor no longer exposes or requires participation clock inputs',()=>{
 const source=read('WorkerReportEditV2.tsx');
 assert.doesNotMatch(source,/approvedGcIntervalOnly|approved-gc-interval-editor|gc-start-\$|gc-end-\$/);
 assert.match(source,/const approvedMachineNoteOnly = isApprovedMachineReport\(source, operationMode\) && managerRoute && !approvedMaiDoQuantity/);
 assert.match(source,/buildApprovedMachineNotePatch/);
});
test('CAN and EP line validation retains duration limits without requiring clock timestamps',()=>{
 const source=read('processPageValidation.ts');
 assert.doesNotMatch(source,/line\.participationStart|line\.participationEnd/);
 assert.match(source,/actualHours <= 0 \|\| actualHours > 12/);
 assert.match(source,/grossHours > 12/);
});

test('shared GC CAN EP machine form has duration inputs only',()=>{
 const source=read('components/ProcessBasicInfoSection.tsx');
 assert.doesNotMatch(source,/type=["']time["']|participationStart|participationEnd|data-(?:gc|can|ep)-participation-interval|qua nửa đêm|Giờ tham gia được ghi theo khoảng thời gian/);
 assert.match(source,/<WorkerTimeInput machine hours=\{line\.hours\} minutes=\{line\.minutes\}/);
 assert.match(source,/data-worker-time-value="machine-deduction" value=\{formatMachineHours\(getMachineDeductionMinutes\(line\)\)\}/);
 assert.match(source,/data-worker-time-value="machine-total" value=\{formatMachineHours\(getMachineActualMinutes\(line\) \+ getMachineDeductionMinutes\(line\)\)\}/);
 assert.match(source,/<MachineProductSelector/);assert.match(source,/<MachineQuantitySection/);
});

test('all new and edit payload builders omit clock fields instead of rebuilding or clearing them',()=>{
 const source=read('processReportSubmission.ts');
 const begin=source.indexOf('export function buildProductionReportPayload(');
 const end=source.indexOf('export function restoreCanParticipationTime',begin);
 assert.ok(begin>=0&&end>begin);
 const builders=source.slice(begin,end);
 assert.doesNotMatch(builders,/participationStart|participationEnd|participation_start_at|participation_end_at|buildCanParticipationPayload/);
 assert.match(builders,/actual_time_hours:lineActualTimeHours, machine_time_hours:lineActualTimeHours\+lineDeductionHours/);
 assert.match(builders,/deduction_time_hours:lineDeductionHours, deductions:lineDeductions/);
 assert.match(builders,/machine_code:l\.machineCode\.trim\(\), product_code:fullProductCode/);
 assert.match(builders,/ok_quantity:lineQuantity\(l\.okQuantity\), ng_quantity:lineQuantity\(l\.ngQuantity\)/);
 assert.match(builders,/standard_output:resolvePositiveStandardOutput\(l\.productCode, l\.standardOutputPerHour\)/);
 assert.match(builders,/machine_code:args\.form\.machineNo\.trim\(\), product_code:fullProductCode, actual_time_hours:parseHours/);
 assert.match(read('processReportPayload.ts'),/export \{ buildProductionReportPayload \} from "\.\/processReportSubmission"/);
});
