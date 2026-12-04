const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');

test('worker process does not gate on company network and queues offline', () => {
  const src = read('src/pages/worker/ProcessPage.tsx');
  assert.doesNotMatch(src, /getCompanyNetworkAccess|ProcessNetworkGate|networkAllowed|networkChecking/);
  assert.match(src, /createProcessSubmitWorkflow\(/);
  const workflow = read('src/pages/worker/processSubmitWorkflow.ts');
  assert.doesNotMatch(workflow, /getCompanyNetworkAccess|ProcessNetworkGate|networkAllowed|networkChecking/);
  assert.match(workflow, /if \(!navigator\.onLine\)/);
  assert.match(workflow, /queueRemainingMachineReports\(payloads\)/);
  assert.match(workflow, /tự gửi khi có Internet/);
  assert.match(read('src/pages/worker/processMachineReportQueue.ts'), /enqueueOfflineReports\(reports\)/);
});

test('worker and master data have persistent offline fallback', () => {
  const worker = read('src/services/workerService.ts');
  const master = read('src/services/masterDataCache.ts');
  assert.match(worker, /readOfflineSnapshot<WorkerProfile>/);
  assert.match(worker, /writeOfflineSnapshot/);
  assert.match(master, /getCachedDeductions/);
  assert.match(master, /withOfflineSnapshot/);
  assert.match(master, /getCachedProductStandards/);
});
