const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const file = path.resolve(__dirname, '../src/pages/manager/ReportListComponents.tsx');
const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const m = { exports: {} };
new Function('exports', 'require', 'module', output)(m.exports, require, m);
const { ReportPagination, ReportTableState } = m.exports;
test('pagination preserves disabled boundaries and handlers', () => {
  let prev = 0, next = 0;
  for (const page of [1, 2, 3]) for (const busy of [false, true]) {
    const element = ReportPagination({ page, pages: 3, busy, onPrevious: () => prev++, onNext: () => next++ });
    const [a,b] = element.props.children;
    assert.equal(a.props.disabled, busy || page <= 1);
    assert.equal(b.props.disabled, busy || page >= 3);
    a.props.onClick(); b.props.onClick();
  }
  assert.equal(prev, 6); assert.equal(next, 6);
});
test('report state retains table structure and CSS classes', () => {
  const html = renderToStaticMarkup(React.createElement(ReportTableState, { columns: 12, error: true }, 'Error'));
  assert.equal(html, '<tr><td colSpan="12" class="management-error" style="padding:48px;text-align:center;color:#c24141">Error</td></tr>');
  assert.match(renderToStaticMarkup(React.createElement(ReportTableState, { columns: 11 }, 'Empty')), /colSpan="11" class="management-empty"/);
});
