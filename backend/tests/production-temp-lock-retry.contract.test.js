const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const serviceSource = fs.readFileSync(
  path.join(__dirname, '..', 'services', 'productionTempSubmissionService.js'),
  'utf8',
);
const createSource = fs.readFileSync(
  path.join(__dirname, '..', 'models', 'productionTempCreateModel.js'),
  'utf8',
);

test('production temp create serializes submissions and retries TiDB lock wait timeouts', () => {
  const queueSource = fs.readFileSync(path.join(__dirname,'../services/productionSubmissionQueue.js'),'utf8');
  assert.match(queueSource, /submissionQueues\s*=\s*new Map/);
  assert.match(serviceSource, /runSerializedSubmission\(submissionQueueKey\(data, machineLines\), async/);
  assert.match(queueSource, /await previous/);
  assert.match(queueSource, /finally\s*\{\s*release\(\)/);
  assert.match(serviceSource, /recoverAfter1205/);
  // TiDB reports lock wait timeout by errno 1205; message text is not stable across drivers.
  assert.match(serviceSource, /Number\(error\?\.errno\)\s*===\s*1205/);
  // Parent and detail writes must share one transaction so a child failure
  // cannot leave a partial parent that a same-request retry mistakes for success.
  assert.match(serviceSource, /createModel\.create\(data, parentConnection\)/);
  assert.match(serviceSource, /createModel\.createDefects\(tempId, data\.process_id, defects, parentConnection\)/);
  assert.match(serviceSource, /createModel\.createDeductions\(tempId, data\.process_id, deductions, parentConnection\)/);
  assert.match(serviceSource, /createModel\.replaceMachineLines\(tempId, machineLines, parentConnection, \{ isNewReport: true, processId: data\.process_id \}\)/);
  assert.doesNotMatch(serviceSource, /UPDATE production_reports_temp SET status='need_fix'/);
  assert.match(serviceSource, /findExistingClientRequest\(data\)/);
  assert.match(serviceSource, /for \(const delay of \[0, 150, 500, 1000\]\)/);
  assert.match(createSource, /client_request_id, logical_duplicate_key, status/);
});


test('deadlock 1213 reconciles after releasing the transaction, without automatic replay or duplicate audit', () => {
  assert.match(serviceSource, /Number\(error\?\.errno\) === 1213/);
  assert.match(serviceSource, /error\?\.code === "ER_LOCK_DEADLOCK"/);
  assert.match(serviceSource, /is1205\(error\) \|\| is1213\(error\)/);
  assert.match(serviceSource, /error\?\.code === "ER_DUP_ENTRY" \|\| isSubmissionLockConflict\(error\)/);
  assert.match(serviceSource, /if \(error\?\.commitOutcomeUnknown \|\| isSubmissionLockConflict\(error\)\) recoveryError = error/);
  const release = serviceSource.indexOf('await parentConnection.release();');
  const recovery = serviceSource.indexOf('if (recoveryError) {', release);
  const audit = serviceSource.indexOf("profile.measure('audit'");
  const commit = serviceSource.indexOf('await commit(parentConnection)', audit);
  assert.ok(audit >= 0 && commit > audit && release > commit && recovery > release);
  const reconciliation = serviceSource.slice(recovery);
  assert.doesNotMatch(reconciliation, /profile\.measure\('audit'/);
  assert.match(reconciliation, /return recoverAfter1205\(data\)/);
  assert.doesNotMatch(reconciliation, /createCompleteReport\(|createModel\.create\(|beginReadCommittedTransaction\(/);
});


test('pending edit fallback machine validation reuses the active transaction connection', () => {
  const updateSource = fs.readFileSync(path.join(__dirname, '../models/productionTempUpdateModel.js'), 'utf8');
  assert.match(updateSource, /createMachineLineValidator\(\{ query: \(sql, params\) => query\(connection, sql, params\) \}\)\(\{ processId: current\.process_id,/);
  assert.doesNotMatch(updateSource, /await validateMachineLines\(/);
  assert.match(updateSource, /const connection = options\.connection \|\| await getConnection\(\)/);
});


test('CAN create stages capacity admission inside the actual submission transaction before any report write', () => {
  assert.match(serviceSource, /const \{ CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady \} = require\('\.\.\/domain\/canParticipationActivation'\);/);
  const begin = serviceSource.indexOf('await beginReadCommittedTransaction(parentConnection)');
  const logical = serviceSource.indexOf('await assertNoLogicalDuplicate(data, parentConnection)', begin);
  const gate = serviceSource.indexOf('if (participationReady(data.process_id,authoritativeCode))', logical);
  const admission = serviceSource.indexOf('await lockAndCheckCanSubmissionScope(parentConnection, {', gate);
  const write = serviceSource.indexOf('await createModel.createMany(', admission);
  const single = serviceSource.indexOf('await createModel.create(data, parentConnection)', admission);
  assert.ok(begin >= 0 && logical > begin && gate > logical && admission > gate && write > admission && single > admission);
  const branch = serviceSource.slice(gate, serviceSource.indexOf('await createModel.lockMachineCapacityKeys', admission));
  assert.match(branch, /machineLines, workerId, workDate: data\.work_date, shift: data\.shift/);
  assert.match(branch, /if \(!capacity\.valid\)/);
  assert.match(branch, /status: 422, code: "MACHINE_WORKER_LIMIT_EXCEEDED"/);
  assert.match(branch, /else if \(machineLines\.length\)/);
  assert.match(serviceSource, /await createModel\.lockCanParticipationKeys\(scope,connection\);\s*return require\('\.\.\/domain\/canCapacityTransaction'\)\.checkCanCapacity\(\{\.\.\.scope,query:\(sql,params\)=>query\(connection,sql,params\)\}\)/);
});


test('CAN pending edit stages union locks before parent row and validates occupancy before writes', () => {
  const source = fs.readFileSync(path.join(__dirname,'../models/productionTempUpdateModel.js'),'utf8');
  assert.match(source,/const \{ CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady \} = require\('\.\.\/domain\/canParticipationActivation'\);/);
  const begin = source.indexOf('if (ownsTransaction) await beginReadCommittedTransaction(connection)');
  const discover = source.indexOf('const observedRows = await query(connection',begin);
  const union = source.indexOf('await createModel.lockCanParticipationKeys([oldScope,nextScope],connection)',discover);
  const parent = source.indexOf('const rows = await query(connection',union);
  const version = source.indexOf('if (!options.expectedUpdatedAt)',parent);
  const admission = source.indexOf('await lockAndCheckCanPendingScope(connection,scope)',version);
  const write = source.indexOf('UPDATE production_reports_temp SET',admission);
  assert.ok(begin>=0 && discover>begin && union>discover && parent>union && version>parent && admission>version && write>admission);
  assert.match(source,/observed.status === 'pending' \|\| \(!isWorkerEdit && observed.status === 'need_fix'\) \|\| observed.status === 'rejected'/);
  assert.match(source,/const oldScope = \{workerId:observed.worker_id,machineLines:previousLines,identityOnly:true\}/);
  assert.match(source,/nextScope.machineLines = resolvedLines/);
  assert.match(source,/canIdentityKeys\(scope\).some\(key => !canPendingAdmission.keys.has\(key\)\)/);
  assert.match(source,/excludeTempReportId:id/);
  assert.match(source,/if \(!lockedCapacity.valid\) throw Object.assign/);
  assert.match(source,/else if \(assignmentChanged \|\| intervalChanged \|\| resubmittingRejected\)/);
  assert.match(source,/if \(canPendingAdmission && !hasMachineLines\)/);
  assert.match(source,/const rolledBack = ownsTransaction \? await rollback\(connection\)/);
});


test('CAN resubmit stages identity locks for rejected edits but only workers reactivate capacity', () => {
  const source = fs.readFileSync(path.join(__dirname,'../models/productionTempUpdateModel.js'),'utf8');
  assert.match(source,/const \{ CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady \} = require\('\.\.\/domain\/canParticipationActivation'\);/);
  assert.match(source,/observed.status === 'pending' \|\| \(!isWorkerEdit && observed.status === 'need_fix'\) \|\| observed.status === 'rejected'/);
  assert.match(source,/current.status === 'pending' \|\| \(!isWorkerEdit && current.status === 'need_fix'\) \|\| current.status === 'rejected'/);
  assert.match(source,/String\(observed.status\)!==String\(current.status\)/);
  assert.match(source,/current.status !== canPendingAdmission.observed.status/);
  assert.match(source,/const resubmittingRejected = isWorkerEdit && current.status === "rejected"/);
  const union=source.indexOf('await createModel.lockCanParticipationKeys([oldScope,nextScope],connection)');
  const parent=source.indexOf('const rows = await query(connection',union);
  const version=source.indexOf('if (!options.expectedUpdatedAt)',parent);
  const explicit=source.indexOf("if ((current.status !== 'rejected' || resubmittingRejected) && (resubmittingRejected || assignmentChanged || intervalChanged || canInterval(normalizedMachineLines[0])))",version);
  const check=source.indexOf('await lockAndCheckCanPendingScope(connection,scope)',explicit);
  const stored=source.indexOf('if (resubmittingRejected && (machineLines.length !== 1 || !canInterval(machineLines[0])))',check);
  assert.match(source,/if \(\(current.status !== 'rejected' \|\| resubmittingRejected\) && machineLines.length === 1 && canInterval\(machineLines\[0\]\)\)/);
  const storedCheck=source.indexOf('await lockAndCheckCanPendingScope(connection,{processId:current.process_id,workerId:current.worker_id,machineLines,workDate:nextWorkDate,shift:current.shift,excludeTempReportId:id})',stored);
  const write=source.indexOf('UPDATE production_reports_temp SET',storedCheck);
  assert.ok(union>=0 && parent>union && version>parent && explicit>version && check>explicit && stored>check && storedCheck>stored && write>storedCheck);
  assert.match(source,/if \(!canPendingAdmission && resubmittingRejected && !hasMachineLines/);
  assert.match(source,/if \(!canInterval\(normalizedMachineLines\[0\]\)\) throw Object.assign/);
  assert.match(source,/status='pending',review_note=NULL,reviewed_by=NULL,approved_at=NULL/);
  assert.match(source,/action:resubmittingRejected \? "RESUBMIT" : "UPDATE"/);
});
