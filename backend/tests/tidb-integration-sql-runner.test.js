'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { splitSqlStatements, executeGuardedSqlScript } = require('./integration/sql-script-runner');

test('splits statements without breaking quoted semicolons or comments', () => {
  const sql = [
    '-- comment ; must not split',
    "INSERT INTO t(value) VALUES ('a;b');",
    'UPDATE t SET value="c;d" WHERE id=1;',
    'CREATE TABLE \x60semi;colon\x60 (id INT);',
    '/* block ; comment */ DELETE FROM t WHERE id=2;'
  ].join('\n');
  const statements = splitSqlStatements(sql);
  assert.equal(statements.length, 4);
  assert.match(statements[0], /INSERT INTO/);
  assert.match(statements[1], /UPDATE/);
  assert.match(statements[2], /CREATE TABLE/);
  assert.match(statements[3], /DELETE FROM/);
});

test('rejects unterminated quoted values and block comments', () => {
  assert.throws(() => splitSqlStatements("INSERT INTO t VALUES ('unfinished;"), /unterminated/);
  assert.throws(() => splitSqlStatements('SELECT 1 /* unfinished'), /unterminated/);
});

test('runs one statement at a time and calls the safety guard immediately before each query', async () => {
  const order = [];
  const connection = { async query(sql) { order.push('query:' + sql); } };
  const safety = { assertDestructiveTarget() { order.push('guard'); } };
  const count = await executeGuardedSqlScript(connection, 'CREATE TABLE t(id INT); INSERT INTO t VALUES (1); TRUNCATE TABLE t;', {}, {}, safety);
  assert.equal(count, 3);
  assert.deepEqual(order, [
    'guard', 'query:CREATE TABLE t(id INT)',
    'guard', 'query:INSERT INTO t VALUES (1)',
    'guard', 'query:TRUNCATE TABLE t'
  ]);
});

test('refuses database-scope and privilege statements before any query, including after comments', async () => {
  const connection = { async query() { throw new Error('must not execute'); } };
  const safety = { assertDestructiveTarget() { throw new Error('must not reach guard'); } };
  for (const sql of [
    'DROP DATABASE worker_management;',
    '-- comment before dangerous statement\nDROP DATABASE worker_management;',
    '/* leading comment */ USE worker_management;',
    'CREATE DATABASE other;',
    'GRANT ALL PRIVILEGES ON *.* TO runner;',
    'REVOKE DROP ON ktc_it_db.* FROM runner;',
    '/*! DROP DATABASE worker_management */;'
  ]) {
    await assert.rejects(() => executeGuardedSqlScript(connection, sql, {}, {}, safety), /forbidden database-scope|Executable SQL comments/);
  }
});
