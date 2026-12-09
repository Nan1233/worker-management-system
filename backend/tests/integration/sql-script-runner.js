'use strict';

function splitSqlStatements(sql) {
  const source = String(sql || '');
  const statements = [];
  let buffer = '';
  let quote = '';
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1] || '';

    if (lineComment) {
      buffer += ch;
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      buffer += ch;
      if (ch === '*' && next === '/') {
        buffer += next;
        i += 1;
        blockComment = false;
      }
      continue;
    }
    if (quote) {
      buffer += ch;
      if (ch === '\\' && quote !== '\x60' && next) {
        buffer += next;
        i += 1;
      } else if (ch === quote) {
        if (next === quote) {
          buffer += next;
          i += 1;
        } else {
          quote = '';
        }
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '\x60') {
      quote = ch;
      buffer += ch;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      buffer += ch + next;
      i += 1;
      continue;
    }
    if (ch === '#' || (ch === '-' && next === '-' && (!source[i + 2] || /\s/.test(source[i + 2])))) {
      lineComment = true;
      buffer += ch;
      if (ch === '-') {
        buffer += next;
        i += 1;
      }
      continue;
    }
    if (ch === ';') {
      if (buffer.trim()) statements.push(buffer.trim());
      buffer = '';
      continue;
    }
    buffer += ch;
  }

  if (quote || blockComment) throw new Error('SQL script contains an unterminated quoted value or block comment');
  if (buffer.trim()) statements.push(buffer.trim());
  return statements;
}

async function executeGuardedSqlScript(connection, sql, target, identity, safety) {
  const statements = splitSqlStatements(sql);
  for (const statement of statements) {
    // Executable MySQL comments can hide statements from a text-level scope check.
    if (/\/\*!/.test(statement)) throw new Error('Executable SQL comments are forbidden in integration scripts');
    const executable = statement.replace(/^(?:\s|--[^\n]*(?:\n|$)|#[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/g, '').trim();
    // Refuse statements that can escape the pre-provisioned schema or alter account security.
    if (/^(USE|CREATE\s+(DATABASE|SCHEMA|USER)|DROP\s+(DATABASE|SCHEMA|USER)|ALTER\s+(DATABASE|SCHEMA|USER)|GRANT|REVOKE)\b/i.test(executable)) {
      throw new Error('SQL script contains a forbidden database-scope or privilege statement');
    }
    // Guard every individual statement, not just the multi-statement source file.
    safety.assertDestructiveTarget(target, identity);
    await connection.query(statement);
  }
  return statements.length;
}

module.exports = { splitSqlStatements, executeGuardedSqlScript };
