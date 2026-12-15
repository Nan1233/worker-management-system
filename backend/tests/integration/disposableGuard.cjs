'use strict';
const MARKER = 'KTC_DISPOSABLE_HTTP_V1';
const TABLE = 'ktc_http_disposable_marker';
const URL_KEYS = ['TIDB_DATABASE_URL','TIDB_URL','DATABASE_URL','DB_URL'];
function validateTarget(env) {
  const host = String(env.KTC_IT_DB_HOST || '');
  const database = String(env.KTC_IT_DB_NAME || '');
  const port = Number(env.KTC_IT_DB_PORT || 3306);
  if (!['127.0.0.1', '::1'].includes(host) || !/^ktc_it_[A-Za-z0-9_]+$/.test(database) ||
      !env.KTC_IT_DB_USER || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Unsafe disposable database target');
  }
  if (URL_KEYS.some(k => env[k]) || (env.KTC_CLOUDFLARE_WORKER && env.KTC_CLOUDFLARE_WORKER !== 'false')) {
    throw new Error('Conflicting database runtime configuration');
  }
  return Object.freeze({host, database, port, user: env.KTC_IT_DB_USER, password: env.KTC_IT_DB_PASSWORD || ''});
}
function assertRuntime(env, target, runtime) {
  const current = validateTarget(env);
  for (const key of ['host','database','port','user','password']) {
    if (current[key] !== target[key]) throw new Error('Disposable target changed');
  }
  if (env.DB_HOST !== target.host || env.DB_NAME !== target.database ||
      Number(env.DB_PORT) !== target.port || env.DB_USER !== target.user ||
      env.DB_PASSWORD !== target.password || env.DB_SSL !== 'false' ||
      env.NODE_ENV !== 'test' || env.KTC_CLOUDFLARE_WORKER !== 'false' ||
      URL_KEYS.some(key => env[key] !== '') || runtime.__KTC_CLOUDFLARE_WORKER ||
      runtime.__KTC_CLOUDFLARE_ENV || runtime.__KTC_TIDB_CONNECT) {
    throw new Error('Database runtime configuration changed');
  }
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
async function runInitializer({env, target, runtime, connect, initialize}) {
  assertRuntime(env, target, runtime);
  const connection = await connect({...target, multipleStatements: true});
  try {
    await verifyIdentity(connection, target.database, true);
    assertRuntime(env, target, runtime);
    await initialize(connection);
    assertRuntime(env, target, runtime);
    await verifyIdentity(connection, target.database);
  } finally {
    await connection.end();
  }
}
module.exports = { validateTarget, verifyIdentity, assertRuntime, runInitializer, MARKER, TABLE };
