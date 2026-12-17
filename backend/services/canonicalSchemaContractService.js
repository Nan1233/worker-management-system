'use strict';

const fs = require('node:fs');
const path = require('node:path');

const CANONICAL_SCHEMA_RELATIVE_PATH = '../database/KTC_FULL_DATABASE_CANONICAL_20260817.sql';
const CONTRACT_VERSION = 28;

// The absolute path is resolved on demand, never at module scope. This module is
// pulled into the Cloudflare Worker bundle through databaseSchemaService (which
// needs CONTRACT_VERSION), and __dirname does not exist there, so computing it
// eagerly threw "ReferenceError: __dirname is not defined" during module
// evaluation and made every `wrangler deploy` fail validation with code 10021.
// In Worker mode getCanonicalSchema() is never called, so the path is never
// resolved; under Node the behaviour is unchanged.

function getCanonicalSchemaPath() {
  return path.resolve(__dirname, '..', 'database', 'KTC_FULL_DATABASE_CANONICAL_20260817.sql');
}

function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*--.*$/gm, '');
}

function splitTopLevel(text) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) { parts.push(text.slice(start, i).trim()); start = i + 1; }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function findCreateTableBodies(sql) {
  const result = [];
  const header = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?([A-Za-z0-9_]+)`?\s*\(/gi;
  let match;
  while ((match = header.exec(sql))) {
    const table = match[1].toLowerCase();
    const openIndex = header.lastIndex - 1;
    let depth = 1;
    let quote = null;
    let escaped = false;
    let closeIndex = -1;
    for (let i = openIndex + 1; i < sql.length; i += 1) {
      const ch = sql[i];
      if (quote) {
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { escaped = true; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) { closeIndex = i; break; }
      }
    }
    if (closeIndex < 0) throw new Error(`Canonical SQL parse error: unterminated CREATE TABLE ${table}`);
    result.push({ table, body: sql.slice(openIndex + 1, closeIndex) });
    header.lastIndex = closeIndex + 1;
  }
  return result;
}

function normalizeDefault(value) {
  if (value === null || value === undefined) return null;
  let v = String(value).trim().replace(/^DEFAULT\s+/i, '').trim();
  if (v.toUpperCase() === 'NULL') return null;
  if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1).replace(/''/g, "'");
  return v;
}

function parseColumnDefinition(definition) {
  const text = definition.trim();
  // Table-level clauses are not columns. `INDEX name (col)` is the MySQL spelling of `KEY name (col)`;
  // it used to fall through to the column regex and surface as a bogus column called "index"
  // (health/ready 503 DATABASE_CONTRACT_INVALID on a freshly built database).
  if (/^(PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FULLTEXT|SPATIAL|FOREIGN|CHECK)\b/i.test(text)) return null;
  const match = /^`?([A-Za-z0-9_]+)`?\s+([A-Za-z]+(?:\s*\([^)]*\))?(?:\s+UNSIGNED)?)([\s\S]*)$/i.exec(text);
  if (!match) return null;
  const name = match[1].toLowerCase();
  const type = match[2].replace(/\s+/g, ' ').trim().toLowerCase();
  const rest = match[3] || '';
  const nullable = !/\bNOT\s+NULL\b/i.test(rest);
  const defaultMatch = /\bDEFAULT\s+((?:'[^']*(?:''[^']*)*')|(?:"[^"]*(?:""[^"]*)*")|(?:[^\s,]+))/i.exec(rest);
  const extra = [
    /\bAUTO_INCREMENT\b/i.test(rest) ? 'auto_increment' : '',
    /\bON\s+UPDATE\s+CURRENT_TIMESTAMP(?:\(\d+\))?\b/i.test(rest) ? 'on_update_current_timestamp' : '',
  ].filter(Boolean).join(',');
  return { name, type, nullable, default: normalizeDefault(defaultMatch ? defaultMatch[1] : null), extra, primaryKey: /\bPRIMARY\s+KEY\b/i.test(rest) };
}

function parseIndexDefinition(definition) {
  const text = definition.trim();
  let match = /^PRIMARY\s+KEY\s*\(([\s\S]*)\)$/i.exec(text);
  if (match) return { name: 'primary', unique: true, columns: splitTopLevel(match[1]).map((s) => s.trim().replace(/^`|`$/g, '').toLowerCase()) };
  match = /^(UNIQUE\s+)?(?:KEY|INDEX)\s+`?([A-Za-z0-9_]+)`?\s*\(([\s\S]*)\)$/i.exec(text);
  if (!match) return null;
  return { name: match[2].toLowerCase(), unique: Boolean(match[1]), columns: splitTopLevel(match[3]).map((s) => s.trim().replace(/^`|`$/g, '').toLowerCase()) };
}

function loadCanonicalSchema() {
  const schemaPath = getCanonicalSchemaPath();
  const sql = stripSqlComments(fs.readFileSync(schemaPath, 'utf8'));
  const tables = {};
  for (const { table: tableName, body } of findCreateTableBodies(sql)) {
    const definitions = splitTopLevel(body);
    const columns = {};
    const indexes = {};
    for (const definition of definitions) {
      const column = parseColumnDefinition(definition);
      if (column) {
        columns[column.name] = column;
        if (column.primaryKey) indexes.primary = { name: 'primary', unique: true, columns: [column.name] };
        continue;
      }
      const index = parseIndexDefinition(definition);
      if (index) indexes[index.name] = index;
      else throw new Error(`Canonical SQL parse error: unsupported definition in ${tableName}: ${definition}`);
    }
    if (tables[tableName] || !Object.keys(columns).length || Object.values(indexes).some((index) => index.columns.some((name) => !columns[name]))) {
      throw new Error(`Canonical SQL parse error: invalid table ${tableName}`);
    }
    tables[tableName] = { columns, indexes };
  }
  const externalIndex = /^\s*CREATE\s+(UNIQUE\s+)?INDEX\s+`?([A-Za-z0-9_]+)`?\s+ON\s+`?([A-Za-z0-9_]+)`?\s*\(([^;]+)\)\s*;/gim;
  const externalStatements = sql.match(/^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\b/gim) || [];
  let parsedExternal = 0;
  for (const match of sql.matchAll(externalIndex)) {
    const table = tables[match[3].toLowerCase()];
    const index = parseIndexDefinition((match[1] || '') + 'INDEX ' + match[2] + ' (' + match[4] + ')');
    if (!table || !index || table.indexes[index.name] || index.columns.some((name) => !table.columns[name])) {
      throw new Error('Canonical SQL parse error: invalid external index ' + match[2]);
    }
    table.indexes[index.name] = index;
    parsedExternal += 1;
  }
  if (parsedExternal !== externalStatements.length || !Object.keys(tables).length) {
    throw new Error('Canonical SQL parse error: incomplete schema definitions');
  }
  // Historical bootstrap includes aliases; migration 060 retires them.
  // Current readiness describes the post-migration schema.
  delete tables.product_aliases;
  return Object.freeze({ tables, version: CONTRACT_VERSION, source: schemaPath });
}

let cached;
function getCanonicalSchema() {
  if (!cached) cached = loadCanonicalSchema();
  return cached;
}

function compareColumn(expected, actual) {
  const diffs = [];
  if (String(actual.COLUMN_TYPE || '').toLowerCase() !== expected.type) diffs.push(`type=${actual.COLUMN_TYPE || 'NULL'} expected=${expected.type}`);
  const nullable = String(actual.IS_NULLABLE || '').toUpperCase() === 'YES';
  if (nullable !== expected.nullable) diffs.push(`nullable=${nullable} expected=${expected.nullable}`);
  const actualDefault = actual.COLUMN_DEFAULT == null ? null : String(actual.COLUMN_DEFAULT);
  if (actualDefault !== expected.default) diffs.push(`default=${actualDefault ?? 'NULL'} expected=${expected.default ?? 'NULL'}`);
  const actualExtra = String(actual.EXTRA || '').toLowerCase();
  const expectedAuto = expected.extra.includes('auto_increment');
  const actualAuto = actualExtra.includes('auto_increment');
  if (expectedAuto !== actualAuto) diffs.push(`auto_increment=${actualAuto} expected=${expectedAuto}`);
  const expectedUpdate = expected.extra.includes('on_update_current_timestamp');
  const actualUpdate = actualExtra.includes('on update current_timestamp');
  if (expectedUpdate !== actualUpdate) diffs.push(`on_update_current_timestamp=${actualUpdate} expected=${expectedUpdate}`);
  return diffs;
}

function compareIndex(expected, rows) {
  if (!rows.length) return ['missing'];
  const ordered = [...rows].sort((a, b) => Number(a.SEQ_IN_INDEX) - Number(b.SEQ_IN_INDEX));
  const columns = ordered.map((r) => String(r.COLUMN_NAME).toLowerCase());
  const unique = Number(ordered[0].NON_UNIQUE) === 0;
  const diffs = [];
  if (unique !== expected.unique) diffs.push(`unique=${unique} expected=${expected.unique}`);
  if (JSON.stringify(columns) !== JSON.stringify(expected.columns)) diffs.push(`columns=${columns.join(',')} expected=${expected.columns.join(',')}`);
  return diffs;
}

module.exports = {
  // Kept as a getter so the property still reads like a constant to callers
  // while staying lazy; see the note next to CANONICAL_SCHEMA_RELATIVE_PATH.
  get CANONICAL_SCHEMA_PATH() {
    return getCanonicalSchemaPath();
  },
  CANONICAL_SCHEMA_RELATIVE_PATH,
  CONTRACT_VERSION,
  getCanonicalSchemaPath,
  getCanonicalSchema,
  compareColumn,
  compareIndex,
  normalizeDefault,
  parseColumnDefinition,
  parseIndexDefinition,
};
