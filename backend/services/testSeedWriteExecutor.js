'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');

// Preserve the driver's native callback transaction API, including isolation
// options and transaction markers. Guard the same acquired connection.
function createTestSeedWriteExecutor(db, env = process.env) {
  async function acquireConnection() {
    const connection = await new Promise((resolve,reject) =>
      db.getConnection((error,value) => error ? reject(error) : resolve(value)));
    try {
      await assertTestSeedIdentity({
        query: (sql,params=[]) => new Promise((resolve,reject) =>
          connection.query(sql,params,(error,rows,fields) =>
            error ? reject(error) : resolve([rows,fields])))
      },env);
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
