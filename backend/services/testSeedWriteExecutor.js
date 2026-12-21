'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');

// Preserve the driver's native callback transaction API, including isolation
// options and transaction markers. Guard the same acquired connection.
function createTestSeedWriteExecutor(db, env = process.env) {
  function assertSql(sql) {
    if (typeof sql !== 'string' || !/^\s*(?:SELECT\b|INSERT\b|UPDATE\b|DELETE\b|SET\s+TRANSACTION\s+ISOLATION\s+LEVEL\s+READ\s+COMMITTED\s*$)/i.test(sql)) {
      throw new Error('TEST_SEED_SQL_NOT_ALLOWED');
    }
    if (/;\s*\S/.test(sql)) throw new Error('TEST_SEED_MULTIPLE_STATEMENTS');
  }
  async function acquireConnection() {
    const connection = await new Promise((resolve,reject) =>
      db.getConnection((error,value) => error ? reject(error) : resolve(value)));
    try {
      await assertTestSeedIdentity({
        query: (sql,params=[]) => new Promise((resolve,reject) =>
          connection.query(sql,params,(error,rows,fields) =>
            error ? reject(error) : resolve([rows,fields])))
      },env);
      for (const method of ['query','execute']) {
        if (typeof connection[method] !== 'function') continue;
        const original = connection[method].bind(connection);
        connection[method] = function(sql,...args) {
          assertSql(sql);
          return original(sql,...args);
        };
      }
      return connection;
    } catch (error) {
      await connection.release();
      throw error;
    }
  }
  async function withConnection(work) {
    const connection = await acquireConnection();
    try { return await work(connection); }
    finally { await connection.release(); }
  }
  function dispatch(method,sql,params=[],callback) {
    assertSql(sql);
    if (typeof params === 'function') { callback=params; params=[]; }
    const task = withConnection(connection => new Promise((resolve,reject) => {
      connection[method](sql,params,(error,rows,fields) =>
        error ? reject(error) : resolve([rows,fields]));
    }));
    if (typeof callback === 'function') {
      task.then(([rows,fields])=>callback(null,rows,fields),error=>callback(error));
      return;
    }
    return task;
  }
  const query = (...args) => dispatch('query',...args);
  const execute = (...args) => dispatch('execute',...args);
  return Object.freeze({getConnection:acquireConnection,acquireConnection,withConnection,query,execute});
}
module.exports = {createTestSeedWriteExecutor};
