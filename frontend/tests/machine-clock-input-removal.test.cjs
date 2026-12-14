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
