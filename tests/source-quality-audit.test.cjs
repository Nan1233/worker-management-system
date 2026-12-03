'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, classifyPath, findDuplicateFunctions } = require('../scripts/auditSourceQuality.cjs');

test('source quality inventory separates application, generated, test and tooling paths', () => {
  const cases = [
    ['frontend/src/pages/worker/ProcessPage.tsx', 'application'],
    ['backend/services/reportService.js', 'application'],
    ['desktop/electron/main.cjs', 'application'],
    ['shared/productionOutput.cjs', 'application'],
    ['frontend/android/app/src/main/assets/public/assets/index-abc.js', 'excluded'],
    ['frontend/ios/App/App/public/assets/index-abc.js', 'excluded'],
    ['frontend/dist/assets/index.js', 'excluded'],
    ['frontend/src/vite-env.d.ts', 'excluded'],
    ['frontend/tests/example.test.cjs', 'test'],
    ['backend/tests/helpers/example.js', 'test'],
    ['frontend/src/example.spec.ts', 'test'],
    ['scripts/auditSourceQuality.cjs', 'tooling'],
    ['frontend/vite.config.ts', 'config'],
    ['README.md', 'non-source'],
  ];
  for (const [file, category] of cases) assert.equal(classifyPath(file), category, file);
});

test('AST audit counts explicit any and ignores decisions inside nested functions', () => {
  const record = analyze('example.ts', [
    'function outer(value: any) {',
    '  function inner() { if (value) return 1; return 0; }',
    '  return value ? inner() : 0;',
    '}',
  ].join('\n'));
  assert.equal(record.parseErrors, 0);
  assert.equal(record.explicitAny, 1);
  assert.deepEqual(record.functions.map(({ name, decisions }) => [name, decisions]),
    [['outer', 2], ['inner', 2]]);
});

test('duplicate candidates ignore comments but retain distinct business literals', () => {
  const source = [
    'function output(value) {',
    '  const base = 510;',
    '  const amount = Number(value);',
    '  if (!Number.isFinite(amount)) {',
    '    return 0;',
    '  }',
    '  if (amount < 0) {',
    '    return 0;',
    '  }',
    '  return amount * base;',
    '}',
  ].join('\n');
  const first = analyze('a.js', source);
  const second = analyze('b.js', source.replace('const base = 510;', '// comment\n  const base = 510;'));
  const third = analyze('c.js', source.replace('510', '593'));
  const groups = findDuplicateFunctions([first, second, third]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].map(item => item.file), ['a.js', 'b.js']);
});
