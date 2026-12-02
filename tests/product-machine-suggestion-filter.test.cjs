const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const rules = fs.readFileSync(path.join(root, 'frontend/src/pages/worker/productSuggestionRules.ts'), 'utf8');
const page = fs.readFileSync(path.join(root, 'frontend/src/pages/worker/ProcessPage.tsx'), 'utf8');
const basic = fs.readFileSync(path.join(root, 'frontend/src/pages/worker/components/ProcessBasicInfoSection.tsx'), 'utf8');
const selectors = fs.readFileSync(path.join(root, 'frontend/src/pages/worker/components/MachineProductSelector.tsx'), 'utf8');
const standardController = fs.readFileSync(path.join(root, 'backend/controllers/productStandardController.js'), 'utf8');
const standardModel = fs.readFileSync(path.join(root, 'backend/models/productStandardModel.js'), 'utf8');

test('product suggestions are scoped by operation mode and selected machine', () => {
  assert.ok(rules.includes('getProductMachineHint'));
  assert.ok(rules.includes('AUTO|AUTOMATIC|\\d+'));
  assert.ok(rules.includes('mode === "MANUAL"'));
  assert.ok(rules.includes('mappedMachines.includes(selectedMachine)'));
  assert.ok(rules.includes('hint.value === selectedNumber'));
  assert.ok(rules.includes('isAutomatic'));
  assert.ok(rules.includes('hint.value === selectedNumber'));
  assert.ok(rules.includes('"C9149"'));
  assert.ok(rules.includes('filterC9149FamilyForMachine'));
  assert.ok(rules.includes('selectedMachineWorkType'));
  assert.ok(rules.includes('useEncodedMachineSuffix || selectedRawMachine.startsWith("C")'));
  assert.ok(rules.includes('gcWorkTypeOfMachine(machineOptions, selectedRawMachine)'));
  assert.ok(rules.includes('const byAlias = new Map<string, { value: string; codes: Set<string> }>()'));
  assert.ok(rules.includes('selected?.gc_work_type ?? ""'));
  assert.ok(rules.includes('return /^ML\\d+$/i.test(raw) || /^\\d+$/.test(normalizeMachineKey(raw))'));
  assert.ok(standardController.includes("UPPER(TRIM(COALESCE(pa.alias_code, ''))) LIKE 'C%'"));
  assert.ok(standardController.includes('const PRODUCT_STANDARD_CACHE_VERSION = "v5";'));
  assert.ok(!standardModel.includes("CASE WHEN UPPER(TRIM(pa.alias_code)) LIKE 'C%' THEN 'CUT' ELSE 'LONG' END AS work_type"));
  assert.ok(page.includes('filterProductsForSelection'));
  assert.ok(page.includes('getMachineProductOptions(line.machineCode)'));
  assert.ok(page.includes('useEncodedMachineSuffix: processCode === "GC"'));
});

test('single-machine processes force machine selection before product search', () => {
  assert.ok(basic.includes('!usesMultiMachineLines && !usesSingleMachine'));
  assert.ok(selectors.includes('"Chọn máy trước"'));
  assert.ok(selectors.includes('loadingMasterData || (!form.machineNo.trim() && processCode !== "DO")'));
});

test('changing a machine clears the previous product so stale machine products cannot survive', () => {
  assert.ok(selectors.includes('machineCode: value, productCode: ""'));
  assert.ok(selectors.includes('machineCode: option.value, productCode: ""'));
});
