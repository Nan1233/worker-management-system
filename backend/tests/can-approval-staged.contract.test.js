'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../models/productionTempApprovalModel.js'),'utf8');
const flow=source.slice(source.indexOf('async approveSelected('),source.indexOf('async rejectSelected('));
test('CAN approval stages all batch identity locks before scoped parent selection',()=>{
 assert.match(source,/const \{ CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady \} = require\('\.\.\/domain\/canParticipationActivation'\);/);
 const markers=['await beginTransaction(connection)','const observed = await query(connection','for (const item of observed)','lockCanParticipationKeys(scopes,connection)','const rows = await query(connection, selectionSql, selectionParams)','assertApprovalSelectionVersions(rows, expectedById)','for (const item of rows)','await validateApprovalSnapshot(item','await checkCanCapacity','await query(connection, parentInsertSql'];
 let last=-1;for(const marker of markers){const next=flow.indexOf(marker,last+1);assert.ok(next>last,marker);last=next;}
 assert.match(flow,/assertApprovalSelectionVisible\(observed, reportIds\)/);
 assert.match(flow,/new Date\(item.updated_at\).getTime\(\)!==new Date\(observed.updated_at\).getTime\(\)/);
 assert.match(flow,/excludeTempReportId:item.id/);
 assert.match(flow,/source_temp_id=\?/);
 assert.match(flow,/if \(linked.length\) throw createReviewTransitionConflictError/);
 assert.match(flow,/!canInterval\(machineLines\[0\]\)/);
});
test('CAN approval uses existing atomic copy and transition, with owner rollback and no precommit delivery',()=>{
 const markers=['await checkCanCapacity','await query(connection, parentInsertSql','copyApprovedReportDetails(connection','copyMachineLinesToApproved(item.id','assertApprovedTempTransition(statusUpdate, item)','await AuditService.logActivities','await commit(connection)','await rollbackReviewTransaction(connection, error)','await releaseReviewConnection(connection)','if (ownsTransaction) await deliverApprovedPostCommitNotifications'];
 let last=-1;for(const marker of markers){const next=flow.indexOf(marker,last+1);assert.ok(next>last,marker);last=next;}
 assert.match(flow,/if \(!capacity.valid\) throw Object.assign/);
 assert.match(flow,/options.postCommitCallbacks.push/);
});
