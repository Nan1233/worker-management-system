const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/pages/worker/workerReportGcDuration.ts'), 'utf8');
const m = { exports: {} };
new Function('exports', 'module', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(m.exports, m);
const { buildApprovedGcDurationEdits } = m.exports;
function legacy(machineLines, sourceLines) {
        const edits=machineLines.map(line=>{const raw=sourceLines.find((item)=>Number(item.id)===Number(line.id));return {id:Number(line.id),machine_time_hours:Number(line.hours||0)+Number(line.minutes||0)/60+Number(raw?.deduction_time_hours??0)};});
  if(edits.some(line=>!Number.isSafeInteger(line.id)||line.id<=0||!Number.isFinite(line.machine_time_hours)||line.machine_time_hours<=0||line.machine_time_hours>12)) return null;
  return edits;
}
test('approved GC duration extraction preserves historical deductions and validation', () => {
  for (const id of [1, '1', 0, -1, 1.5, undefined]) for (const hours of ['', '0', '1', '12', '13', 'bad']) for (const minutes of ['', '0', '30']) for (const deduction of [null, undefined, 0, 0.5, '1', 'bad']) {
    const lines = Object.freeze([Object.freeze({id, hours, minutes, standardOutputPerHour: 123})]);
    const stored = Object.freeze([Object.freeze({id: 1, deduction_time_hours: deduction})]);
    assert.deepEqual(buildApprovedGcDurationEdits(lines, stored), legacy(lines, stored));
  }
  assert.deepEqual(buildApprovedGcDurationEdits([{id: 1, hours: '1', minutes: '30'}, {id: 2, hours: '2', minutes: '0'}], [{id: 1, deduction_time_hours: 0.5}, {id: 2, deduction_time_hours: null}]), [{id: 1, machine_time_hours: 2}, {id: 2, machine_time_hours: 2}]);
  assert.deepEqual(buildApprovedGcDurationEdits([], []), []);
});
