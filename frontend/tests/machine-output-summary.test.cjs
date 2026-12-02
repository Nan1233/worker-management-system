const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const dir = path.resolve(__dirname, '../src/pages/worker');
function load(rel) {
  const out = ts.transpileModule(fs.readFileSync(path.join(dir, rel), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} };
  new Function('exports','require','module',out)(m.exports,id => id === '../processFormUtils' ? load('processFormUtils.ts') : require(id),m);
  return m.exports;
}
const Summary = load('components/MachineOutputSummary.tsx').default;
test('machine summary keeps separate OK, NG and total values and accessible read-only inputs', () => {
  const html = renderToStaticMarkup(React.createElement(Summary, { machineLines: [{okQuantity:'1000',ngQuantity:'5'},{okQuantity:'20',ngQuantity:'3'}] }));
  assert.match(html, /aria-label="Tổng OK các máy"[^>]*value="1\.020"/);
  assert.match(html, /aria-label="Tổng NG các máy"[^>]*value="8"/);
  assert.match(html, /aria-label="Tổng sản lượng các máy"[^>]*value="1\.028"/);
  assert.equal((html.match(/readonly=""/gi) || []).length, 3);
});
test('empty machine summary retains zero values', () => {
  const html = renderToStaticMarkup(React.createElement(Summary, { machineLines: [] }));
  assert.equal((html.match(/value="0"/g) || []).length, 3);
});
