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
