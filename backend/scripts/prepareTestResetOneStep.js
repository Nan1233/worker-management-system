'use strict';
// A single, safe TEST preflight entrypoint; no SQL writes, no workflow required.
// The actual reset must remain disabled until table-level ownership and catalog
// prerequisites are established. No backup was requested by the owner.
const { main: inspect } = require('./inspectTestResetReadOnly');
const { planTestReset } = require('../services/testResetDryRunPlanner');
const REQUIRED = ['GC','MAI','DO','K1','K2','XLBV','EP','CAN','SX3','CVK'];
async function preflight(pool, env = process.env) {
  if (env.KTC_ENVIRONMENT !== 'test' || env.DB_NAME !== 'worker_management_test' ||
      env.KTC_TEST_SEED_DATABASE !== 'worker_management_test' ||
      env.KTC_CLOUDFLARE_WORKER === 'true') throw new Error('TEST_RESET_GUARD');
  const report = await inspect(pool, env);
  const plan = planTestReset(report);
  const active = new Set(report.processes.filter(p => p.status === 'active').map(p => p.process_code));
  const missing = REQUIRED.filter(code => !active.has(code));
  if (missing.length) plan.blockers.push('REQUIRED_PROCESSES_MISSING:' + missing.join(','));
  const connection = await pool.getConnection();
  try {
    // Detect the known GC migration blocker without guessing from table counts.
    const [gcColumn] = await connection.query(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='machines' AND COLUMN_NAME='gc_work_type'"
    );
    if (gcColumn.length !== 1) plan.blockers.push('GC_WORK_TYPE_COLUMN_MISSING');
    const [gc] = await connection.query(
      "SELECT COUNT(*) AS n FROM machines m JOIN processes p ON p.id=m.process_id WHERE p.process_code='GC' AND m.status='active'"
    );
    if (Number(gc[0]?.n || 0) === 0) plan.blockers.push('GC_ACTIVE_MACHINES_MISSING');
    const [standards] = await connection.query(
      "SELECT p.process_code,COUNT(s.id) AS n FROM processes p LEFT JOIN product_standards s ON s.process_id=p.id AND s.status='active' WHERE p.process_code IN ('GC','MAI','DO','K1','K2','XLBV','SX3') GROUP BY p.process_code"
    );
    const present = new Map(standards.map(r=>[r.process_code,Number(r.n)]));
    for (const code of ['GC','MAI','DO','K1','K2','XLBV','SX3']) {
      if (!(present.get(code)>0)) plan.blockers.push('ACTIVE_STANDARD_MISSING:'+code);
    }
  } finally { await connection.release(); }
  plan.blockers = [...new Set(plan.blockers)];
  plan.canExecute = false;
  return plan;
}
if (require.main === module) {
  const db = require('../config/db');
  preflight(db.promise()).then(result => {
    console.log(JSON.stringify(result,null,2));
  }).catch(error => {
    console.error(JSON.stringify({error:error.code || error.message}));
    process.exitCode=1;
  }).finally(()=>db.closePool());
}
module.exports={preflight};
