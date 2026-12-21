'use strict';
// TEST reset preflight: read-only inventory. Never mutates or seeds data.
const db = require('../config/db');
const EXPECTED = 'worker_management_test';
const WORKER_CODES = Array.from({length:30},(_,i)=>String(9701+i));
const MANAGER_CODES = [...['GC','MAI','DO','K1','K2','XLBV','EP','CAN','SX3','CVK'].map(x=>'test_lead_'+x.toLowerCase()),'test_manager_01','test_manager_02','test_manager_03'];
async function main(pool=db.promise(), env=process.env) {
  if (env.KTC_ENVIRONMENT !== 'test' || env.DB_NAME !== EXPECTED || env.KTC_CLOUDFLARE_WORKER === 'true') throw new Error('TEST_RESET_INVENTORY_GUARD');
  const c=await pool.getConnection();
  try {
    const [identity]=await c.query('SELECT DATABASE() AS name');
    if (identity.length!==1 || identity[0].name!==EXPECTED) throw new Error('TEST_RESET_DATABASE_MISMATCH');
    const [tables]=await c.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME");
    const [foreignKeys]=await c.query("SELECT TABLE_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME,COLUMN_NAME");
    const counts={};
    for(const row of tables) {
      const name=String(row.TABLE_NAME);
      if(!/^[a-zA-Z0-9_]+$/.test(name)) throw new Error('TEST_RESET_UNSAFE_TABLE_NAME');
      const [result]=await c.query('SELECT COUNT(*) AS n FROM `'+name+'`');
      counts[name]=Number(result[0].n);
    }
    const [workers]=await c.query('SELECT worker_code FROM workers WHERE worker_code IN ('+WORKER_CODES.map(()=>'?').join(',')+')',WORKER_CODES);
    const [users]=await c.query('SELECT username FROM users WHERE username IN ('+[...WORKER_CODES,...MANAGER_CODES].map(()=>'?').join(',')+')',[...WORKER_CODES,...MANAGER_CODES]);
    const [processes]=await c.query('SELECT process_code,status FROM processes ORDER BY process_code');
    const [seedRuns]=await c.query('SELECT seed_key,completed_at FROM ktc_test_seed_runs ORDER BY seed_key');
    const [leases]=await c.query('SELECT seed_key,expires_at FROM ktc_test_seed_leases ORDER BY seed_key');
    const report={database:EXPECTED,readOnly:true,tableCounts:counts,foreignKeys,seedWorkerCodeCollisions:workers.map(x=>x.worker_code),seedUsernameCollisions:users.map(x=>x.username),processes,seedRuns,seedLeases:leases};
    console.log(JSON.stringify(report,null,2));
    return report;
  } finally {c.release();}
}
if(require.main===module) main().catch(e=>{console.error(JSON.stringify({error:e.code||e.message}));process.exitCode=1;}).finally(()=>db.closePool());
module.exports={main};
