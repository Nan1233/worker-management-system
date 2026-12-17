'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/pages/worker/processPageValidation.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const machineLinesModule = { exports: {} };
const machineLinesSource = fs.readFileSync(path.join(__dirname, '../src/pages/worker/processMachineLines.ts'), 'utf8');
const machineLinesCompiled = ts.transpileModule(machineLinesSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
vm.runInNewContext(machineLinesCompiled, { module: machineLinesModule, exports: machineLinesModule.exports }, {
  filename: 'processMachineLines.js'
});
const mod = { exports: {} };
vm.runInNewContext(compiled, { module: mod, exports: mod.exports, Number, Object, Math, String, require(id) {
  assert.equal(id, './processMachineLines');
  return machineLinesModule.exports;
} }, {
  filename: 'processPageValidation.js'
});
const { validateMachineLines } = mod.exports;
const line = (changes = {}) => ({
  machineCode: 'C01', productCode: 'P01', hours: '8', minutes: '0',
  okQuantity: '100', ngQuantity: '2', defects: { crack: '2' },
  deductions: {}, selectedDefects: [], selectedDeductions: [], ...changes
});
const validate = (changes, processCode = 'GC') => validateMachineLines({
  processCode,
  machineLines: [line(changes)],
  isMachineValid: (code) => code === 'C01',
  isProductValid: (_machine, product) => product === 'P01'
});

test('FE accepts a valid machine line with matching NG and total time', () => {
  assert.equal(validate({}), null);
});

test('FE rejects fractional and negative quantities as backend does', () => {
  assert.match(validate({ okQuantity: '1.5' }), /số nguyên không âm/);
  assert.match(validate({ ngQuantity: '-1' }), /số nguyên không âm/);
});

test('FE rejects missing and excessive actual machine runtime', () => {
  assert.match(validate({ hours: '0', minutes: '0' }), /thời gian thực tế/);
  assert.match(validate({ hours: '13' }), /giờ phải không âm|không quá 12 giờ/);
});

test('FE rejects invalid minutes and negative line deductions', () => {
  assert.match(validate({ hours: '8', minutes: '60' }), /phút phải từ 0 đến 59/);
  assert.match(validate({ hours: '8', minutes: '-1' }), /giờ và phút phải là số nguyên không âm/);
  assert.match(validate({ hours: '8', deductions: { adjustment: '-15' } }), /thời gian trừ phải không âm/);
});

test('FE rejects gross machine hours above 12 including deductions', () => {
  assert.match(validate({ hours: '11', deductions: { change: '120' } }), /thời gian thực tế cộng trừ giờ/);
});

test('FE refuses mismatched GC machine NG breakdown as backend does', () => {
  assert.match(validate({ ngQuantity: '3', defects: { crack: '2' } }), /tổng chi tiết lỗi/);
});

test('FE refuses unknown machines and products', () => {
  assert.match(validate({ machineCode: 'INVALID' }), /Máy INVALID không hợp lệ/);
  assert.match(validate({ productCode: 'INVALID' }), /Sản phẩm INVALID không hợp lệ/);
});

test('FE enforces maximum machine lines', () => {
  assert.match(validateMachineLines({ processCode: 'GC', machineLines: Array(5).fill(null).map(() => line({})), maxMachines: 4 }), /Tối đa 4 máy/);
});

test('backend validator independently enforces the same numeric invariants', () => {
  const backend = fs.readFileSync(path.join(__dirname, '../../backend/services/machineLineValidationService.js'), 'utf8');
  const {validProcessQuantity}=require('../../shared/productionMetricPrimitives.cjs');
  for(const code of ['GC','MAI','DO','K1','K2','EP','XLBV','SX3']){
    assert.equal(validProcessQuantity('12.00',code),true);
    assert.equal(validProcessQuantity(12.35,code),false);
    assert.equal(validProcessQuantity(-1,code),false);
  }
  assert.equal(validProcessQuantity(12.35,'CAN'),true);
  assert.equal(validProcessQuantity(12.351,'CAN'),false);
  assert.match(backend,/!validProcessQuantity\(okQuantity,quantityProcess\)/);
  assert.match(backend, /!Number\.isFinite\(machineTimeHours\) \|\| machineTimeHours > 12/);
  assert.match(backend, /ngQuantity !== calculatedNgQuantity/);
  assert.match(backend, /machineLines\.length > effectiveMaxMachines/);
  assert.match(backend, /\['CAN','EP'\]\.includes\(quantityProcess\) \? 1/);
});

test('CAN machine accepts hundredths and refuses invalid precision or NG mismatch',()=>{const good={okQuantity:'12.35',ngQuantity:'0.15',defects:{crack:'0.15'}};assert.equal(validate(good,'CAN'),null);assert.notEqual(validate({...good,okQuantity:'12.351'},'CAN'),null);assert.notEqual(validate({...good,defects:{crack:'0.14'}},'CAN'),null);assert.notEqual(validate(good,'EP'),null);assert.equal(validate({okQuantity:'12.00',ngQuantity:'2.00',defects:{crack:'2.00'}},'EP'),null);});


test('CAN duration-only form ignores hidden clock fields but validates actual plus deduction',()=>{
 const run=patch=>validateMachineLines({processCode:'CAN',canParticipationRequired:true,machineLines:[line({hours:'2',minutes:'0',participationStart:'23:00',participationEnd:'02:00',...patch})]});
 assert.equal(run({}),null);for(const patch of [{participationEnd:''},{participationEnd:'23:00'},{participationEnd:'00:00'},{participationStart:'25:00'},{deductions:{change:'90'}}]) assert.equal(run(patch),null);
 assert.match(run({hours:'12',deductions:{change:'1'}}),/không được quá 12 giờ/);
 assert.match(run({hours:'0',minutes:'0'}),/thời gian thực tế/);
});
