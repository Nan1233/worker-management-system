'use strict';

const FORBIDDEN_EXECUTABLE_COMMENT = /\\/\\*(?:!|M!|T!|\\+)/i;
const FORBIDDEN_CLIENT_DIRECTIVE = /^\\s*DELIMITER\\b/im;
const FORBIDDEN_ROUTINE = /^\\s*CREATE\\s+(?:PROCEDURE|FUNCTION|TRIGGER|EVENT)\\b/im;
const ALLOWED_STATEMENT = /^(?:CREATE\\s+TABLE|CREATE\\s+(?:UNIQUE\\s+)?INDEX|ALTER\\s+TABLE|DROP\\s+TABLE|DROP\\s+INDEX|INSERT\\b|REPLACE\\b|UPDATE\\b|DELETE\\b|SELECT\\b)/i;

function splitSqlStatements(sql) {
  const source = String(sql || '');
  if (FORBIDDEN_EXECUTABLE_COMMENT.test(source)) throw new Error('Executable or optimizer SQL comments are forbidden');
  if (FORBIDDEN_CLIENT_DIRECTIVE.test(source)) throw new Error('DELIMITER directives are unsupported in guarded SQL scripts');
  if (FORBIDDEN_ROUTINE.test(source)) throw new Error('Stored routines and triggers require a dedicated parser and are forbidden');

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
      if (ch === '\\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        buffer += '*/';
        i += 1;
        blockComment = false;
      } else {
        if (ch === '/' && next === '*') throw new Error('Nested block comments are unsupported');
        buffer += ch;
      }
      continue;
    }
    if (quote) {
      buffer += ch;
      if (ch === '\\\\' && quote !== '\x60') {
        if (!next) throw new Error('SQL script contains a dangling escape');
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
      buffer += '/*';
      i += 1;
      continue;
    }
    if (ch === '#' || (ch === '-' && next === '-' && (!source[i + 2] || /\\s/.test(source[i + 2])))) {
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

function stripLeadingComments(statement) {
  return statement.replace(/^(?:\\s|--[^\\n]*(?:\\n|$)|#[^\\n]*(?:\\n|$)|\\/\\*[\\s\\S]*?\\*\\/)*/g, '').trim();
}

async function executeGuardedSqlScript(connection, sql, target, identity, safety) {
  const statements = splitSqlStatements(sql);
  for (const statement of statements) {
    const executable = stripLeadingComments(statement);
    if (!ALLOWED_STATEMENT.test(executable)) {
      throw new Error('SQL script contains an unsupported statement type; refusing to execute without a reviewed parser');
    }
    // Refresh independent cluster/database/server identity and live grants immediately
    // before each statement. This intentionally fails closed if identity changes mid-run.
    const currentIdentity = await safety.verifyBeforeDestructive(connection, target, identity);
    safety.assertDestructiveTarget(target, currentIdentity);
    await connection.query(statement);
  }
  return statements.length;
}

module.exports = { splitSqlStatements, executeGuardedSqlScript };
