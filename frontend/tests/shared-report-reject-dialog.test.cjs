const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const dir = path.resolve(__dirname, '../src/pages/manager');
function load(name) {
  const out = ts.transpileModule(fs.readFileSync(path.join(dir, name + (name === 'reportRejectReasons' ? '.ts' : '.tsx')), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} };
  new Function('exports', 'require', 'module', out)(m.exports, id => id === './ReportRejectFields' ? load('ReportRejectFields') : id === './reportRejectReasons' ? load('reportRejectReasons') : require(id), m);
  return m.exports;
}
const Dialog = load('ReportRejectDialog').default;
const props = { reason: 'Sai sản lượng', detail: '', onReasonChange() {}, onDetailChange() {}, busy: true, onClose() {}, onConfirm() {} };
test('detail modal keeps accessibility, busy labels and both disabled buttons', () => {
  const html = renderToStaticMarkup(React.createElement(Dialog, props));
  assert.match(html, /class="detail-reject-modal-backdrop" role="dialog" aria-modal="true"/);
  assert.match(html, /<h3>Từ chối báo cáo<\/h3>/);
  assert.match(html, /Đang xử lý/);
  assert.equal((html.match(/disabled=""/g) || []).length, 2);
  assert.equal(Dialog(props).props.onMouseDown, undefined);
});
test('review modal retains backdrop close, propagation stop and enabled cancel', () => {
  let closed = 0, stopped = 0, confirmed = 0;
  const el = Dialog({ ...props, variant: 'review', onClose: () => closed++, onConfirm: () => confirmed++ });
  el.props.onMouseDown();
  el.props.children.props.onMouseDown({ stopPropagation: () => stopped++ });
  const buttons = el.props.children.props.children[2].props.children;
  buttons[0].props.onClick();
  assert.equal(buttons[0].props.disabled, undefined);
  assert.equal(buttons[1].props.disabled, true);
  buttons[1].props.onClick();
  assert.deepEqual([closed, stopped, confirmed], [2, 1, 1]);
  const html = renderToStaticMarkup(React.createElement(Dialog, { ...props, variant: 'review' }));
  assert.match(html, /<h2>Từ chối báo cáo<\/h2>/);
  assert.match(html, /Ghi chú<textarea/);
  assert.equal((html.match(/disabled=""/g) || []).length, 1);
});
