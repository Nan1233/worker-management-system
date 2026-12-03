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

const { analyzeDependencies, resolveRelative, findCycles } = require('../scripts/sourceDependencyAudit.cjs');

test('dependency audit resolves relative runtime imports and reports cycles', () => {
  const records = [
    analyze('backend/services/a.js', "const b = require('./b');"),
    analyze('backend/services/b.js', "const a = require('./a');"),
    analyze('frontend/src/example.ts', "import type { Example } from './types';\nimport { value } from '../../backend/services/a.js';"),
    analyze('frontend/src/types.ts', 'export type Example = string;'),
  ];
  const result = analyzeDependencies(records);
  assert.equal(result.edges, 3);
  assert.equal(result.unresolvedRelativeReferences, 0);
  assert.deepEqual(result.cyclicComponents, [['backend/services/a.js', 'backend/services/b.js']]);
  assert.equal(result.boundaryCandidates.length, 1);
  assert.equal(result.boundaryCandidates[0].reason, 'frontend-imports-server-or-desktop');
});

test('dependency audit resolves index modules and explicit JS references to TS', () => {
  const files = new Set(['frontend/src/helpers/index.ts', 'frontend/src/other.ts']);
  assert.equal(resolveRelative('frontend/src/a.ts', './helpers', files), 'frontend/src/helpers/index.ts');
  assert.equal(resolveRelative('frontend/src/a.ts', './other.js', files), 'frontend/src/other.ts');
  assert.equal(resolveRelative('frontend/src/a.ts', './missing', files), null);
});

test('dependency audit distinguishes self-cycle from acyclic edges', () => {
  const graph = new Map([
    ['a', new Set(['a'])],
    ['b', new Set(['c'])],
    ['c', new Set()],
  ]);
  assert.deepEqual(findCycles(graph), [['a']]);
});

test('architecture audit reports Model to Service and lower-layer reverse dependencies', () => {
  const records = [
    analyze('backend/models/report.js', "const audit = require('../services/audit');"),
    analyze('backend/services/audit.js', "const report = require('../models/report');"),
    analyze('backend/utils/validation.js', "const audit = require('../services/audit');"),
    analyze('backend/domain/rule.js', "const audit = require('../services/audit');"),
    analyze('backend/services/policy.js', "const rule = require('../domain/rule');"),
  ];
  const result = analyzeDependencies(records);
  assert.deepEqual(result.cyclicComponents, [['backend/models/report.js', 'backend/services/audit.js']]);
  assert.deepEqual(result.boundaryCandidates.map(({ from, reason }) => [from, reason]), [
    ['backend/models/report.js', 'model-imports-service'],
    ['backend/utils/validation.js', 'lower-layer-imports-upper-layer'],
    ['backend/domain/rule.js', 'lower-layer-imports-upper-layer'],
  ]);
});
