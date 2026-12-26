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
  const safety = { async verifyBeforeDestructive() { order.push('identity+grants'); return {}; }, assertDestructiveTarget() { order.push('guard'); } };
  const count = await executeGuardedSqlScript(connection, 'CREATE TABLE t(id INT); INSERT INTO t VALUES (1); UPDATE t SET id=2;', {}, {}, safety);
  assert.equal(count, 3);
  assert.deepEqual(order, [
    'identity+grants', 'guard', 'query:CREATE TABLE t(id INT)',
    'identity+grants', 'guard', 'query:INSERT INTO t VALUES (1)',
    'identity+grants', 'guard', 'query:UPDATE t SET id=2'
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
    await assert.rejects(() => executeGuardedSqlScript(connection, sql, {}, {}, safety), /forbidden|unsupported statement/);
  }
});

test('fails closed for executable comments, TiDB/MySQL comment variants and client delimiters', () => {
  for (const sql of [
    '/*!50000 DROP TABLE users */;',
    '/*M!100100 DROP TABLE users */;',
    '/*T![clustered_index] DROP TABLE users */;',
    '/*+ SET_VAR(optimizer_switch=\'x\') */ SELECT 1;',
    'DELIMITER $$\nDROP TABLE users$$\nDELIMITER ;',
    'DELIMITER //\nDROP TABLE users//\nDELIMITER ;'
  ]) assert.throws(() => splitSqlStatements(sql), /forbidden|unsupported/);
});
test('rejects nested comments and unsupported dynamic SQL statements', async () => {
  assert.throws(() => splitSqlStatements('SELECT 1 /* outer /* inner */ */;'), /Nested block/);
  const queries = [];
  const connection = { async query(sql) { queries.push(sql); } };
  const safety = { async verifyBeforeDestructive() { return {}; }, assertDestructiveTarget() {} };
  for (const sql of ['CALL dangerous_proc();', 'PREPARE s FROM \'DROP TABLE users\';', 'USE other_db;', 'CREATE PROCEDURE p() BEGIN SELECT 1; END;', 'CREATE TRIGGER t BEFORE INSERT ON x FOR EACH ROW SET @x = 1;']) {
    await assert.rejects(() => executeGuardedSqlScript(connection, sql, {}, {}, safety), /forbidden|unsupported statement/);
  }
  assert.deepEqual(queries, []);
});

test('re-verifies cluster identity and grants immediately before every statement', async () => {
  const order = [];
  const connection = { async query(sql) { order.push('query:' + sql); } };
  const safety = {
    async verifyBeforeDestructive() { order.push('identity+grants'); return { clusterId: 'same' }; },
    assertDestructiveTarget() { order.push('guard'); }
  };
  await executeGuardedSqlScript(connection, 'CREATE TABLE t(id INT); INSERT INTO t VALUES (1);', {}, {}, safety);
  assert.deepEqual(order, [
    'identity+grants', 'guard', 'query:CREATE TABLE t(id INT)',
    'identity+grants', 'guard', 'query:INSERT INTO t VALUES (1)'
  ]);
});
