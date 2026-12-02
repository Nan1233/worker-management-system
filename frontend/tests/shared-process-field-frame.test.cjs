const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const dir = path.resolve(__dirname, '../src/components/process');
const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const output = ts.transpileModule(fs.readFileSync(path.join(dir, name + '.tsx'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} };
  new Function('exports', 'require', 'module', output)(m.exports, id => id === './ProcessFieldFrame' ? load('ProcessFieldFrame') : require(id), m);
  cache.set(name, m.exports);
  return m.exports;
}
test('process fields preserve label association and native control markup', () => {
  const render = (name, props) => renderToStaticMarkup(React.createElement(load(name).default, { label: 'Test', name: 'test', value: '1', onChange() {}, ...props }));
  assert.match(render('InputField', { required: true }), /<label for="test">Test<span class="required">\*<\/span><\/label>/);
  assert.match(render('NumberField', { allowDecimal: true }), /inputMode="decimal"/i);
  assert.match(render('SelectField', { options: ['1', '2'] }), /<label>Test<\/label><select name="test">/);
  assert.match(render('TextAreaField'), /<label>Test<\/label><textarea[^>]*rows="4"/);
});
