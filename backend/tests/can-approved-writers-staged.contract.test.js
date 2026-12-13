'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../services',name),'utf8');
function ordered(source,markers){let last=-1;for(const marker of markers){const next=source.indexOf(marker,last+1);assert.ok(next>last,marker);last=next;}}
test('CAN approved edit stages identity admission on the real transaction before writing',()=>{
 const source=read('approvedReportEditService.js');
 assert.match(source,/const \{ CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady \} = require\('\.\.\/domain\/canParticipationActivation'\);/);
 ordered(source,['return withApprovedReportTransaction(db, reportId','const [observedRows]','await lockCanApprovedScopes(connection,[canEditScope])','const [lockedRows]','await assertProcessScope(actor, lockedRows[0].process_id','if (expectedUpdatedAt && !timestampsEqual','await checkCanApprovedScope(connection,scope)','await createApprovedReportVersion({ reportId: Number(reportId)','UPDATE production_reports SET']);
 assert.match(source,/excludeApprovedReportId:Number\(reportId\),excludeTempReportId:lockedRows\[0\].source_temp_id/);
 assert.match(source,/signature\(machineLines\)!==signature\(canEditScope.machineLines\)/);
 assert.match(source,/if \(canInterval\(machineLines\[0\]\)\)/);
 assert.match(source,/if \(!capacity.valid\) throw httpError/);
});
test('CAN restore stages current and target union admission before snapshot replacement',()=>{
 const source=read('approvedReportRestoreService.js');
 assert.match(source,/const \{ CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady \} = require\('\.\.\/domain\/canParticipationActivation'\);/);
 ordered(source,['return withApprovedReportTransaction(db, reportId','const [observedRows]','const target = parseSnapshotJson','await lockCanApprovedScopes(connection,[oldScope,nextScope])','const [currentRows]','const [lockedVersion]','if (expectedUpdatedAt && !timestampsEqual','await checkCanApprovedScope(connection,scope)','const preRestoreVersion = await createApprovedReportVersion','UPDATE production_reports SET','await replaceApprovedChildrenFromSnapshot']);
 assert.match(source,/excludeApprovedReportId:id,excludeTempReportId:currentRow.source_temp_id/);
 assert.match(source,/machineLines.length!==1 \|\| !canProductionInterval\(machineLines\[0\],target.report.work_date,target.report.shift\)/);
 assert.match(source,/if \(!capacity.valid\) throw httpError/);
});
