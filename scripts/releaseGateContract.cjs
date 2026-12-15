const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const packageJson = JSON.parse(read('package.json'));
const workerConfig = read('backend/wrangler.jsonc');
const safeWorkflow = read('.github/workflows/rc-2026-12-09-safe-verify.yml');
const requirementLock = read('docs/KTC_REQUIREMENT_LOCK_WAVE0_20260812.md');
const approvalModel = read('backend/models/productionTempApprovalModel.js');
const workerController = read('backend/controllers/productionTempWorkerController.js');
const criticalE2e = read('scripts/zero-cost/critical-e2e.cjs');
const p0Contract = read('backend/tests/p0-release-hardening.contract.test.js');

for (const script of [
  'verify:release-contract',
  'verify:release-consistency',
  'verify:excel-contract',
]) {
  assert.equal(typeof packageJson.scripts?.[script], 'string', `Root package phải có script ${script}`);
}

for (const script of [
  'validate:zero-cost',
  'validate:zero-cost:seed',
  'validate:zero-cost:security',
  'validate:zero-cost:e2e',
  'validate:zero-cost:perf',
  'validate:zero-cost:excel',
]) {
  assert.equal(typeof packageJson.scripts?.[script], 'string', `Root package phải có script ${script}`);
}

// RC validation is read-only, no deployment.
assert.match(safeWorkflow, /contents:\s*read/);
assert.match(safeWorkflow, /persist-credentials:\s*false/);
for (const script of ['quality:all', 'audit:final', 'audit:performance', 'audit:excel:roundtrip']) {
  assert.equal(typeof packageJson.scripts?.[script], 'string', `Root package phải có script ${script}`);
}

assert.match(workerConfig, /worker_management_test/);
assert.match(workerConfig, /worker_management/);
assert.match(workerConfig, /KTC_ENVIRONMENT/);

// P0 business-safety contracts: keep these executable assertions close to the release gate.
assert.match(approvalModel, /await beginTransaction\(connection\)/);
assert.match(approvalModel, /FOR UPDATE/);
assert.match(approvalModel, /TEMP_REPORT_VERSION_CONFLICT/);
assert.match(approvalModel, /await commit\(connection\)/);
assert.match(approvalModel, /await rollback\(connection\)/);
assert.match(approvalModel, /JOIN manager_processes mp ON mp\.process_id = temp\.process_id/);
assert.match(approvalModel, /mp\.manager_id = \?/);
assert.match(workerController, /CLIENT_REQUEST_ID_REQUIRED/);
assert.match(workerController, /DUPLICATE_CONFIRMATION_REQUIRED/);
assert.match(workerController, /duplicate_confirmation_token/);
assert.match(workerController, /client_request_id/);

for (const marker of [
  'Worker login',
  'Duplicate detection',
  'Backdate -14',
  'Backdate -15',
  'MAI multi-machine',
  'GC one worker max4 machines',
  'Shared-machine accounting',
  'manager_processes authorization',
  'Approve/reject',
  'Approved edit conflict',
  'Excel export data',
  'Excel import real-diff',
]) {
  assert.ok(criticalE2e.includes(marker), `Critical E2E thiếu case: ${marker}`);
}
// Bind the renamed scenario to its actual boundary assertions, not merely its label.
const gcLimitCase = criticalE2e.split('\n').find(line => line.includes("tc(15,'GC one worker max4 machines'"));
assert.ok(gcLimitCase, 'GC max4 HTTP scenario missing');
assert.ok(gcLimitCase.includes("required=['5','6','7','11']"), 'GC required machine roster missing');
assert.ok(gcLimitCase.includes('new Set(four.map(x=>String(x.id))).size!==4'), 'GC distinct machine identity check missing');
assert.ok(gcLimitCase.includes('if(!fifth)return {ok:false'), 'GC fifth machine fixture must fail closed');
assert.ok(gcLimitCase.includes('machine_lines:[...four.map(makeLine),makeLine(fifth)]'), 'GC overflow request missing');
assert.ok(gcLimitCase.includes('a.status===201&&b.status===422'), 'GC four accepted/fifth rejected HTTP assertion missing');
assert.match(p0Contract, /P0 approval path keeps transaction/);
assert.match(p0Contract, /P0 worker submission keeps idempotency/);

assert.match(requirementLock, /does \*\*not\*\* require KTC Wi-Fi/i);
assert.match(requirementLock, /today-14/i);
assert.match(requirementLock, /maxWorkers = 4/);
assert.match(requirementLock, /No canonical need_fix workflow/i);
assert.match(requirementLock, /10 files\/month/i);
assert.match(requirementLock, /xSplit=4/i);

console.log('[KTC] Wave 0 / P0 release-hardening gate contract OK');
