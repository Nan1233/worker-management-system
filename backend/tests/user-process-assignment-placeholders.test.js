'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { replaceProcessAssignments } = require('../services/userProcessAssignmentService');
for (const [role, table, id] of [['worker','worker_processes',7],['manager','manager_processes',8]]) {
  test(role + ' process assignment uses flat TiDB-compatible placeholders', async () => {
    const calls = [];
    await replaceProcessAssignments({query: async (...args) => calls.push(args)}, role, 8, 7, [2,3]);
    assert.equal(calls.length, 2);
    assert.match(calls[1][0], new RegExp('INSERT INTO ' + table));
    assert.ok(calls[1][0].endsWith('VALUES (?,?),(?,?)'));
    assert.deepEqual(calls[1][1], [id,2,id,3]);
  });
}
