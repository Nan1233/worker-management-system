const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const file = path.resolve(__dirname, '../src/pages/worker/components/MachineDetailSections.tsx');
const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const m = { exports: {} };
new Function('exports','require','module',out)(m.exports,require,m);
const { MachineDeductionSection, MachineDefectSection } = m.exports;
const base = { index: 1, updateMachineLine() {}, updateMachineDeduction() {}, updateMachineDefectValue() {} };
const render = (C, props) => renderToStaticMarkup(React.createElement(C, props));
test('machine deductions keep other reason gate and adjustment count', () => {
  const props = { ...base, isMaiStyleProcess: true, activeDeductionOptions: [{ key: '__otherDeduction', label: 'Khác' }, { key: 'chinhMay', label: 'Chỉnh máy' }], line: { selectedDeductions: ['__otherDeduction','chinhMay'], deductions: { __otherDeduction: '15', chinhMay: '5' }, adjustmentCount: '2' } };
  const html = render(MachineDeductionSection, props);
  assert.match(html, /Chi tiết dừng máy/);
  assert.match(html, /id="machine-1-__otherDeduction"[^>]*disabled=""/);
  assert.match(html, /id="machine-1-adjustmentCount"/);
  assert.doesNotMatch(render(MachineDeductionSection, { ...props, line: { ...props.line, otherDeductionName: 'Lý do' } }), /id="machine-1-__otherDeduction"[^>]*disabled=""/);
});
test('machine defects keep other name gate and selected filtering', () => {
  const props = { ...base, visibleNgOptions: [{ key: '__otherNg', code: '', label: 'NG khác' }, { key: 'ng1', code: 'N1', label: 'Không chọn' }], getDefectDisplayLabel: item => item.label, line: { selectedDefects: ['__otherNg'], defects: { __otherNg: '3' } } };
  const html = render(MachineDefectSection, props);
  assert.match(html, /id="machine-ng-1-__otherNg"[^>]*disabled=""/);
  assert.doesNotMatch(html, /Không chọn/);
  assert.doesNotMatch(render(MachineDefectSection, { ...props, line: { ...props.line, otherNgName: 'Lỗi khác' } }), /id="machine-ng-1-__otherNg"[^>]*disabled=""/);
});
