const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const dir = path.resolve(__dirname, '../src/pages/worker/components');
function load(name) {
  const out = ts.transpileModule(fs.readFileSync(path.join(dir, name + '.tsx'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} };
  new Function('exports', 'require', 'module', out)(m.exports, id => id.includes('AutocompleteInput') ? { default: () => null } : require(id), m);
  return m.exports;
}
test('machine selectors preserve optional machine and reset rules', () => {
  const { MachineProductSelector } = load('MachineProductSelector');
  const updates = [], requests = [];
  const options = [{ value: 'P1', label: 'P1' }];
  const props = { line: { machineCode: '', productCode: '' }, index: 0, visibleMachineOptions: [], loadingMasterData: false, processCode: 'MAI', isMaiStyleProcess: true, isCanProcess: false, getMachineProductAutocompleteOptions: code => { requests.push(code); return options; }, updateMachineLine: (index, patch) => updates.push([index, patch]), refreshMachineLineStandard: async () => {} };
  const element = MachineProductSelector(props);
  const [machine, , product] = element.props.children;
  assert.equal(machine.props.required, false);
  assert.equal(product.props.disabled, false);
  assert.deepEqual(requests, ['']);
  machine.props.onChange('M1');
  assert.deepEqual(updates[0], [0, { machineCode: 'M1', productCode: '', standardOutputPerHour: 0, standardTimeSeconds: null, standardSource: null, standardLoading: false, standardError: '' }]);
  const gc = MachineProductSelector({ ...props, processCode: 'GC', isMaiStyleProcess: false });
  assert.equal(gc.props.children[2].props.disabled, true);
});
test('machine card keeps the original article and header markup', () => {
  const Card = load('MachineReportCard').default;
  const html = renderToStaticMarkup(React.createElement(Card, { line: { machineCode: 'C5', productCode: 'P1' }, index: 0 }, 'Details'));
  assert.match(html, /<article class="machine-line">/);
  assert.match(html, /Máy 1/);
  assert.match(html, /C5/);
  assert.match(html, /P1/);
  assert.match(html, /Details<\/article>/);
});
