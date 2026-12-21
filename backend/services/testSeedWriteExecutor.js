'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');

// Explicit dependency for seed-only callers. Never modifies the global pool.
// Promise API works with mysql2 and the Cloudflare compatibility adapter.
function createTestSeedWriteExecutor(db, env = process.env) {
  const pool = db.promise();
  async function getConnection() {
    const connection = await pool.getConnection();
    try {
      await assertTestSeedIdentity(connection, env);
      return connection;
    } catch (error) {
      await connection.release();
      throw error;
    }
  }
  async function withConnection(work) {
    const connection = await getConnection();
    try { return await work(connection); }
    finally { await connection.release(); }
  }
  async function query(sql, params = []) {
    return withConnection(connection => connection.query(sql, params));
  }
  async function execute(sql, params = []) {
    return withConnection(connection => connection.execute(sql, params));
  }
  // Transaction ownership remains with the existing business service.
  // Its transaction must use a connection acquired through getConnection.
  return Object.freeze({getConnection, withConnection, query, execute});
}
module.exports = {createTestSeedWriteExecutor};
