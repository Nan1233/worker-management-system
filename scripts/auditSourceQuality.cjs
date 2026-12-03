'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const ts = require('../frontend/node_modules/typescript');
const { collectRelativeReferences, analyzeDependencies } = require('./sourceDependencyAudit.cjs');

const root = path.resolve(__dirname, '..');
const sourceExtensions = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const excluded = /(?:^|\/)(?:node_modules|dist|release|coverage|\.git|build|vendor|test-results|playwright-report)(?:\/|$)/;
const scopes = ['frontend', 'backend', 'desktop', 'shared', 'scripts', 'tests'];
const topLimit = 25;

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function classifyPath(file) {
  if (!sourceExtensions.test(file)) return 'non-source';
  if (excluded.test(file) || /^frontend\/android\/app\/src\/main\/assets\/public\//.test(file) ||
      /^frontend\/ios\/App\/App\/public\//.test(file) || /\.d\.ts$/.test(file)) return 'excluded';
  if (/(?:^|\/)(?:tests?|__tests__|e2e)(?:\/|$)/.test(file) ||
      /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) return 'test';
  if (/(?:^|\/)scripts\//.test(file)) return 'tooling';
  if (/(?:^|\/)[^/]+\.config\.[cm]?[jt]s$/.test(file)) return 'config';
  return 'application';
}

function inventoryPaths() {
  return git(['ls-files', '-z']).split('\0').filter(file => file && sourceExtensions.test(file));
}

function isFunction(node) {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) || ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) || ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node);
}

function functionName(node, source) {
  if (node.name) return node.name.getText(source);
  if (node.parent && ts.isVariableDeclaration(node.parent)) return node.parent.name.getText(source);
  if (node.parent && ts.isPropertyAssignment(node.parent)) return node.parent.name.getText(source);
  return '(anonymous)';
}

function decisionCount(body) {
  let decisions = 1;
  function visit(node) {
    if (node !== body && isFunction(node)) return;
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node) ||
        ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node) ||
        ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isCatchClause(node) ||
        ts.isCaseClause(node)) decisions += 1;
    if (ts.isBinaryExpression(node) &&
        [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]
          .includes(node.operatorToken.kind)) decisions += 1;
    ts.forEachChild(node, visit);
  }
  visit(body);
  return decisions;
}

function analyze(file, content) {
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
  const lines = content.split(/\r?\n/);
  const functions = [];
  let explicitAny = 0;
  function visit(node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) explicitAny += 1;
    if (isFunction(node) && node.body) {
      const start = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const end = source.getLineAndCharacterOfPosition(node.end).line + 1;
      functions.push({ file, line: start, name: functionName(node, source),
        lines: end - start + 1, decisions: decisionCount(node.body),
        bodyHash: end - start >= 9
          ? crypto.createHash('sha256').update(ts.createPrinter({ removeComments: true })
            .printNode(ts.EmitHint.Unspecified, node, source)).digest('hex')
          : null });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return {
    file, lines: lines.length - Number(lines.at(-1) === ''),
    longLines: lines.filter(line => line.length > 200).length,
    explicitAny, functions, parseErrors: source.parseDiagnostics.length,
    references: collectRelativeReferences(source),
    hash: crypto.createHash('sha256').update(content.replace(/\r\n/g, '\n')).digest('hex'),
  };
}

// Compare complete function bodies without formatting or comments. Keep literals
// and identifier names, so different business rules are not treated as identical.
function findDuplicateFunctions(records) {
  const groups = new Map();
  for (const record of records) {
    for (const fn of record.functions) {
      if (!fn.bodyHash) continue;
      const group = groups.get(fn.bodyHash) || [];
      group.push({ file: fn.file, line: fn.line, name: fn.name, lines: fn.lines });
      groups.set(fn.bodyHash, group);
    }
  }
  return [...groups.values()].filter(group => group.length > 1)
    .sort((a, b) => b.length - a.length || b[0].lines - a[0].lines);
}

function topBy(items, key) {
  return [...items].sort((a, b) => b[key] - a[key] || a.file.localeCompare(b.file)).slice(0, topLimit);
}

// TypeScript diagnostics are advisory here: do not change compiler settings
// or emit output merely to discover unused declarations.
function collectUnusedFrontendSymbols() {
  const configPath = path.join(root, 'frontend', 'tsconfig.app.json');
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) throw new Error('Cannot read canonical frontend TypeScript configuration');
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath));
  if (parsed.errors.length) throw new Error('Cannot parse canonical frontend TypeScript configuration');
  const program = ts.createProgram(parsed.fileNames, {
    ...parsed.options, noEmit: true, noUnusedLocals: true, noUnusedParameters: true,
  });
  const codes = new Set([6133, 6192, 6196, 6198]);
  const diagnostics = program.getSemanticDiagnostics().filter(item => item.file && codes.has(item.code));
  const findings = diagnostics.map(item => {
    const location = item.file.getLineAndCharacterOfPosition(item.start || 0);
    return { file: path.relative(root, item.file.fileName).replaceAll('\\', '/'),
      line: location.line + 1, column: location.character + 1, code: item.code };
  });
  return { count: findings.length, findings };
}

function main() {
  const branch = git(['branch', '--show-current']).trim();
  if (branch !== 'test') throw new Error('Source quality audit requires lowercase test branch');
  const tracked = inventoryPaths();
  const excludedFiles = tracked.filter(file => classifyPath(file) === 'excluded');
  const files = tracked.filter(file => classifyPath(file) !== 'excluded');
  if (!files.length) throw new Error('No tracked source found');
  const records = files.map(file => {
    const absolute = path.join(root, file);
    if (!fs.lstatSync(absolute).isFile()) throw new Error('Not a regular tracked source file: ' + file);
    return { ...analyze(file, fs.readFileSync(absolute, 'utf8')), category: classifyPath(file) };
  });
  const functions = records.flatMap(record => record.functions);
  const application = records.filter(record => record.category === 'application');
  const applicationFunctions = application.flatMap(record => record.functions);
  const duplicateFunctions = findDuplicateFunctions(application);
  const groups = new Map();
  for (const record of records) {
    if (!groups.has(record.hash)) groups.set(record.hash, []);
    groups.get(record.hash).push(record.file);
  }
  const duplicateFiles = [...groups.values()].filter(group => group.length > 1);
  const brief = ({ file, lines, longLines, explicitAny, parseErrors }) =>
    ({ file, lines, longLines, explicitAny, parseErrors });
  const unusedFrontendSymbols = collectUnusedFrontendSymbols();
  const dependencies = analyzeDependencies(application);
  const summary = {
    branch, head: git(['rev-parse', 'HEAD']).trim(),
    trackedChanges: git(['status', '--porcelain', '--untracked-files=no']).trim().length > 0,
    scope: 'Tracked JS/TS; excludes generated Android/iOS assets, generated directories and declarations; application rankings separate from tests/tooling/config',
    excludedSourceCount: excludedFiles.length,
    byCategory: ['application', 'test', 'tooling', 'config'].map(category => {
      const selected = records.filter(item => item.category === category);
      return { category, files: selected.length, lines: selected.reduce((sum, item) => sum + item.lines, 0),
        functions: selected.reduce((sum, item) => sum + item.functions.length, 0),
        explicitAny: selected.reduce((sum, item) => sum + item.explicitAny, 0) };
    }),
    totals: {
      files: records.length, lines: records.reduce((sum, item) => sum + item.lines, 0),
      functions: functions.length, explicitAny: records.reduce((sum, item) => sum + item.explicitAny, 0),
      parseErrors: records.reduce((sum, item) => sum + item.parseErrors, 0),
      duplicateFileGroups: duplicateFiles.length,
      duplicateFunctionCandidates: duplicateFunctions.length,
    },
    byArea: [...scopes, 'other'].map(area => {
      const selected = records.filter(item => area === 'other'
        ? !scopes.includes(item.file.split('/')[0]) : item.file.startsWith(area + '/'));
      return { area, files: selected.length, lines: selected.reduce((sum, item) => sum + item.lines, 0) };
    }),
    largestFiles: topBy(application, 'lines').map(brief),
    longestFunctions: topBy(applicationFunctions, 'lines').map(({ bodyHash, ...fn }) => fn),
    mostDecisionHeavyFunctions: topBy(applicationFunctions, 'decisions').map(({ bodyHash, ...fn }) => fn),
    duplicateFunctionCandidates: duplicateFunctions.slice(0, topLimit),
    filesWithExplicitAny: topBy(records.filter(item => item.explicitAny), 'explicitAny').map(brief),
    filesWithLongLines: topBy(records.filter(item => item.longLines), 'longLines').map(brief),
    parseFailures: records.filter(item => item.parseErrors).map(brief),
    duplicateFiles,
    unusedFrontendSymbols,
    dependencies,
    limitations: [
      'Decision counts are AST-based indicators, not a formal cyclomatic complexity score.',
      'Exact file and normalized function duplicates are review candidates, not proof of duplicated business logic.',
      'Function comparison includes names and parameters; functions shorter than ten lines and renamed clones are not detected.',
      'Unused frontend symbols are advisory TypeScript diagnostics; no whole-project dead-code or runtime verification is performed.',
      'Dependency graph includes literal relative runtime references in application files; aliases, dynamic expressions, type-only declarations and external packages are not fully resolved.',
      'Boundary findings and cyclic components are candidates for review, not automatic violations or runtime failures.',
      'No source content or credentials are printed; no application modules are executed.',
    ],
  };
  console.log(JSON.stringify(summary, null, 2));
  if (summary.totals.parseErrors) process.exitCode = 1;
}

if (require.main === module) main();
module.exports = { analyze, decisionCount, classifyPath, findDuplicateFunctions };
