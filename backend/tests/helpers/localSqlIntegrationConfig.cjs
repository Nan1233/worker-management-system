'use strict';
// Never read production DB settings or dotenv in integration tests.
function localSqlIntegrationConfig(env = process.env) {
  if (env.KTC_IT_ALLOW_LOCAL_SQL !== 'YES') throw new Error('Local SQL integration requires explicit opt-in');
  if (env.KTC_IT_MYSQL_SOCKET) throw new Error('Socket mode disabled; use explicit loopback TCP');
  if (env.KTC_IT_MYSQL_HOST !== '127.0.0.1') throw new Error('Only literal 127.0.0.1 is allowed');
  const port = Number(env.KTC_IT_MYSQL_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Explicit local SQL port required');
  const database = env.KTC_IT_MYSQL_DATABASE;
  if (!/^ktc_it_[a-z0-9_]+$/.test(database || '')) throw new Error('Dedicated ktc_it_ scratch database required');
  const user = env.KTC_IT_MYSQL_USER;
  if (user !== 'ktc_it_runner' || !env.KTC_IT_MYSQL_PASSWORD) throw new Error('Dedicated test account and password required');
  return {host:'127.0.0.1',port,database,user,password:env.KTC_IT_MYSQL_PASSWORD,connectionLimit:2,connectTimeout:3000,multipleStatements:false};
}
async function verifyScratchDatabase(pool, config) {
  const [rows] = await pool.promise().query('SELECT DATABASE() AS db, CURRENT_USER() AS account');
  if (rows.length !== 1 || rows[0].db !== config.database || !String(rows[0].account).startsWith('ktc_it_runner@')) throw new Error('Unexpected SQL database or account');
  const [markers] = await pool.promise().query('SELECT purpose FROM ktc_integration_marker WHERE id=1');
  if (markers.length !== 1 || markers[0].purpose !== 'DISPOSABLE_SYNTHETIC_TEST_ONLY') throw new Error('Scratch database marker missing');
}
module.exports = { localSqlIntegrationConfig, verifyScratchDatabase };
