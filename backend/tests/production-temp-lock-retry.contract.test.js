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
  const release = serviceSource.indexOf('parentConnection.release(); endHold();');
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
