'use strict';

const path = require('node:path').posix;
const ts = require('../frontend/node_modules/typescript');

// Only literal relative references to tracked source are resolved. Never load
// an application module to discover dependencies.
function collectRelativeReferences(source) {
  const references = [];
  function add(node) {
    if (node && ts.isStringLiteralLike(node) && /^\.{1,2}\//.test(node.text)) {
      references.push({ specifier: node.text, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
    }
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly && !node.importClause?.isTypeOnly) add(node.moduleSpecifier);
    } else if (ts.isCallExpression(node) && node.arguments.length === 1 &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return references;
}

function resolveRelative(from, specifier, files) {
  const target = path.normalize(path.join(path.dirname(from), specifier));
  const extensions = ['.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs', '.mts', '.cts'];
  const candidates = [target];
  if (/\.m?js$/.test(target)) candidates.push(target.replace(/\.m?js$/, '.ts'), target.replace(/\.m?js$/, '.tsx'));
  for (const ext of extensions) candidates.push(target + ext, path.join(target, 'index' + ext));
  return candidates.find(candidate => files.has(candidate)) || null;
}

function boundaryReason(from, to) {
  const area = file => file.split('/')[0];
  const a = area(from);
  const b = area(to);
  if (a === 'shared' && ['frontend', 'backend', 'desktop'].includes(b)) return 'shared-depends-on-application';
  if (a === 'frontend' && ['backend', 'desktop'].includes(b)) return 'frontend-imports-server-or-desktop';
  if (a === 'backend' && ['frontend', 'desktop'].includes(b)) return 'backend-imports-frontend-or-desktop';
  if (a === 'desktop' && ['frontend', 'backend'].includes(b)) return 'desktop-imports-application-internals';
  if (from.startsWith('backend/models/') && /^backend\/(controllers|routes)\//.test(to)) return 'model-imports-upper-layer';
  if (from.startsWith('backend/models/') && to.startsWith('backend/services/')) return 'model-imports-service';
  if (/^backend\/(utils|domain)\//.test(from) && /^backend\/(controllers|routes|services)\//.test(to)) return 'lower-layer-imports-upper-layer';
  if (from.startsWith('backend/services/') && /^backend\/(controllers|routes)\//.test(to)) return 'service-imports-upper-layer';
  return null;
}

// Tarjan SCC: report each cyclic component once rather than enumerating an
// exponential number of individual paths through a large component.
function findCycles(graph) {
  let nextIndex = 0;
  const indices = new Map();
  const low = new Map();
  const active = new Set();
  const stack = [];
  const cycles = [];
  function visit(file) {
    indices.set(file, nextIndex);
    low.set(file, nextIndex++);
    stack.push(file);
    active.add(file);
    for (const dependency of graph.get(file) || []) {
      if (!indices.has(dependency)) {
        visit(dependency);
        low.set(file, Math.min(low.get(file), low.get(dependency)));
      } else if (active.has(dependency)) {
        low.set(file, Math.min(low.get(file), indices.get(dependency)));
      }
    }
    if (low.get(file) !== indices.get(file)) return;
    const component = [];
    let current;
    do {
      current = stack.pop();
      active.delete(current);
      component.push(current);
    } while (current !== file);
    if (component.length > 1 || graph.get(file)?.has(file)) cycles.push(component.sort());
  }
  for (const file of graph.keys()) if (!indices.has(file)) visit(file);
  return cycles.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

function analyzeDependencies(records) {
  const files = new Set(records.map(record => record.file));
  const graph = new Map(records.map(record => [record.file, new Set()]));
  const boundaryCandidates = [];
  let unresolvedRelativeReferences = 0;
  for (const record of records) {
    for (const ref of record.references || []) {
      const target = resolveRelative(record.file, ref.specifier, files);
      if (!target) {
        unresolvedRelativeReferences++;
        continue;
      }
      graph.get(record.file).add(target);
      const reason = boundaryReason(record.file, target);
      if (reason) boundaryCandidates.push({ from: record.file, to: target, line: ref.line, reason });
    }
  }
  return {
    modules: graph.size,
    edges: [...graph.values()].reduce((sum, edges) => sum + edges.size, 0),
    unresolvedRelativeReferences,
    cyclicComponents: findCycles(graph),
    boundaryCandidates,
  };
}

module.exports = { collectRelativeReferences, resolveRelative, boundaryReason, findCycles, analyzeDependencies };
