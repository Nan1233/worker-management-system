'use strict';
const MARKER = 'KTC_DISPOSABLE_HTTP_V1';
const TABLE = 'ktc_http_disposable_marker';
function validateTarget(env) {
  const host = String(env.KTC_IT_DB_HOST || '');
  const database = String(env.KTC_IT_DB_NAME || '');
  const port = Number(env.KTC_IT_DB_PORT || 3306);
  if (!['127.0.0.1', '::1'].includes(host) || !/^ktc_it_[A-Za-z0-9_]+$/.test(database) ||
      !env.KTC_IT_DB_USER || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Unsafe disposable database target');
  }
  if (['TIDB_DATABASE_URL','TIDB_URL','DATABASE_URL','DB_URL','KTC_CLOUDFLARE_WORKER'].some(k => env[k])) {
    throw new Error('Conflicting database runtime configuration');
  }
  return Object.freeze({host, database, port, user: env.KTC_IT_DB_USER, password: env.KTC_IT_DB_PASSWORD || ''});
}
async function verifyIdentity(connection, database, bootstrap = false) {
  const [[identity]] = await connection.query('SELECT DATABASE() AS db');
  if (identity?.db !== database) throw new Error('Disposable database identity mismatch');
  const [tables] = await connection.query('SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ?', [database]);
  if (!tables.some(row => row.name === TABLE)) {
    if (!bootstrap || tables.length !== 0) throw new Error('Disposable marker missing');
    await connection.query('CREATE TABLE ktc_http_disposable_marker (id INT PRIMARY KEY, purpose VARCHAR(64) NOT NULL)');
    await connection.execute('INSERT INTO ktc_http_disposable_marker VALUES (1, ?)', [MARKER]);
  }
  const [rows] = await connection.query('SELECT id, purpose FROM ktc_http_disposable_marker');
  if (rows.length !== 1 || Number(rows[0].id) !== 1 || rows[0].purpose !== MARKER) throw new Error('Disposable marker invalid');
  return tables.filter(row => row.name !== TABLE);
}
module.exports = { validateTarget, verifyIdentity, MARKER, TABLE };
