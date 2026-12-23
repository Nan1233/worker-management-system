'use strict';
const { assertTestSeedIdentity } = require('../services/testSeedGuard');

async function provisionTestSeedLedger(pool, env = process.env) {
  if (env.DB_NAME !== 'worker_management_test' || env.KTC_TEST_SEED_DATABASE !== 'worker_management_test' || env.KTC_CLOUDFLARE_WORKER === 'true' || globalThis.__KTC_CLOUDFLARE_WORKER) throw new Error('TEST_SEED_LEDGER_IDENTITY_GUARD');
  const connection = await pool.getConnection();
  try {
    await assertTestSeedIdentity(connection, env);
    await connection.query(
      'CREATE TABLE IF NOT EXISTS ktc_test_seed_runs (seed_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY, completed_at DATETIME NULL) ENGINE=InnoDB'
    );
    await assertTestSeedIdentity(connection, env);
    await connection.query(
      'CREATE TABLE IF NOT EXISTS ktc_test_seed_leases (seed_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY, owner_token VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, fence BIGINT UNSIGNED NOT NULL, write_seq BIGINT UNSIGNED NOT NULL DEFAULT 0, expires_at DATETIME(6) NOT NULL) ENGINE=InnoDB'
    );
    await assertTestSeedIdentity(connection, env);
    const [columns] = await connection.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ktc_test_seed_leases' AND COLUMN_NAME='write_seq'");
    if (columns.length===0) {
      await assertTestSeedIdentity(connection, env);
      try {
        await connection.query('ALTER TABLE ktc_test_seed_leases ADD COLUMN write_seq BIGINT UNSIGNED NOT NULL DEFAULT 0');
      } catch (error) {
        if (error?.code !== 'ER_DUP_FIELDNAME' && Number(error?.errno)!==1060) throw error;
      }
    }
    const [verified] = await connection.query("SELECT COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ktc_test_seed_leases' AND COLUMN_NAME='write_seq'");
    if (verified.length!==1 || !/^bigint(?:\(\d+\))? unsigned$/i.test(verified[0].COLUMN_TYPE) || verified[0].IS_NULLABLE!=='NO' || String(verified[0].COLUMN_DEFAULT)!=='0') throw new Error('TEST_SEED_LEASE_SCHEMA_INVALID');
    // Repair only the TEST notification columns required by the existing runtime contract.
    for (const [column,definition] of [['link_url','VARCHAR(1000) NULL'],['entity_type','VARCHAR(80) NULL'],['entity_id','BIGINT NULL']]) {
      await assertTestSeedIdentity(connection,env);
      const [found]=await connection.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='notifications' AND COLUMN_NAME=?",[column]);
      if (!found.length) {
        try { await connection.query('ALTER TABLE notifications ADD COLUMN '+column+' '+definition); }
        catch(error) { if(error?.code!=='ER_DUP_FIELDNAME'&&Number(error?.errno)!==1060) throw error; }
      }
      const [verifiedColumn]=await connection.query("SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='notifications' AND COLUMN_NAME=?",[column]);
      const expectedType=definition.replace(/ NULL$/,'').toLowerCase();
      const actualType=String(verifiedColumn[0]?.COLUMN_TYPE||'').toLowerCase().replace(/^bigint\(\d+\)$/,'bigint');
      if(verifiedColumn.length!==1||actualType!==expectedType||verifiedColumn[0].IS_NULLABLE!=='YES') throw new Error('TEST_SEED_NOTIFICATION_SCHEMA_INVALID:'+column);
    }
    const [keys] = await connection.query("SELECT TABLE_NAME,COLUMN_NAME,SEQ_IN_INDEX FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('ktc_test_seed_runs','ktc_test_seed_leases') AND INDEX_NAME='PRIMARY'");
    for (const table of ['ktc_test_seed_runs','ktc_test_seed_leases']) {
      const primary=keys.filter(row=>row.TABLE_NAME===table);
      if(primary.length!==1||primary[0].COLUMN_NAME!=='seed_key'||Number(primary[0].SEQ_IN_INDEX)!==1) throw new Error('TEST_SEED_PRIMARY_KEY_INVALID:'+table);
    }
  } finally {
    await connection.release();
  }
}
module.exports = { provisionTestSeedLedger };

if (require.main === module) {
  const db = require('../config/db');
  provisionTestSeedLedger(db.promise()).then(() => console.log('TEST seed ledger ready')).catch(error => { console.error(error.code || error.message); process.exitCode = 1; }).finally(() => db.closePool());
}
