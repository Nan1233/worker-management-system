const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('machine report payload preserves each machine line OK quantity', () => {
  const submission = read('src/pages/worker/processReportSubmission.ts');
  const basicInfo = read('src/pages/worker/components/ProcessBasicInfoSection.tsx');

  assert.match(basicInfo, /ok=\{line\.okQuantity\}/);
  assert.match(basicInfo, /<MachineQuantitySection decimal=\{isCanProcess\} ok=\{line\.okQuantity\}/);
  assert.match(basicInfo, /updateMachineLine\(index, \{ okQuantity: isCanProcess \? event\.target\.value : event\.target\.value\.replace\(\/\\D\/g, ""\) \}\)/);
  assert.match(submission, /ok_quantity:lineQuantity\(l\.okQuantity\)/);
  assert.match(submission, /const lineQuantity = \(v:unknown\) => ep \? requiredEpQuantity\(v\) : num\(v\)/);
  assert.match(submission, /tt_ok:\(isCvk \|\| isNonProductWorkWithinProcess \|\| noStandardLongWork \|\| \(isMachineLineAccounting && !isMaiWithoutMachine\)\) \? 0/);
});

test('single-machine payload does not overwrite line OK/NG with stale parent totals', () => {
  const submission = read('src/pages/worker/processReportSubmission.ts');

  assert.match(submission, /const selectedMachineLine = lines\.find/);
  assert.match(submission, /ok_quantity:selectedMachineLine \? lineQuantity\(selectedMachineLine\.ok_quantity\) : lineQuantity\(args\.form\.ttOk\)/);
  assert.match(submission, /ng_quantity:selectedMachineLine \? lineQuantity\(selectedMachineLine\.ng_quantity\) : lineQuantity\(args\.form\.ttNg\)/);
});

test('backend accepts camelCase machine quantities without defaulting submitted OK to zero', () => {
  const controller = fs.readFileSync(
    path.join(root, '..', 'backend', 'controllers', 'productionTempWorkerController.js'),
    'utf8'
  );

  assert.match(controller, /ok_quantity:\s*line\?\.ok_quantity\s*\?\?\s*line\?\.okQuantity\s*\?\?\s*0/);
  assert.match(controller, /ng_quantity:\s*line\?\.ng_quantity\s*\?\?\s*line\?\.ngQuantity\s*\?\?\s*0/);
  const payloadService = read('../backend/services/productionTempReportPayloadService.js');
  assert.match(controller, /buildProductionTempReportPayload\(/);
  assert.match(payloadService, /Number\(machineValidation\.totals\?\.totalOk\s*\|\|\s*0\)/);
});

test('editor synchronously fences duplicate saves and announces validation errors',()=>{
 const source=read('src/pages/worker/WorkerReportEditV2.tsx');
 assert.match(source,/const savingRef = useRef\(false\)/);
 assert.match(source,/if \(!report \|\| readOnly \|\| savingRef.current \|\| groupSaved\) return/);
 assert.match(source,/savingRef.current = true;\s*try/);
 assert.match(source,/finally \{ savingRef.current = false; setSaving\(false\); \}/);
 assert.match(source,/role="alert"/);
 assert.match(source,/Math.round\(ok \* 100\) \+ Math.round\(totalNg \* 100\)/);
});
