'use strict';
const { runTestSeedTransaction } = require('./testSeedTransaction');
const { WORKER_CODES } = require('./testSeedWorkers');
const { PROCESS_CODES } = require('./testSeedManagementFixture');
const SEED_KEY = 'ktc-test-worker-processes-v1';
function safeId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('TEST_SEED_INVALID_ID');
  return id;
}
async function seedTestWorkerProcesses(pool, env = process.env, lease = null) {
  return runTestSeedTransaction(pool, SEED_KEY, async connection => {
    const query = async (sql, params) => (await connection.query(sql, params))[0];
    if (WORKER_CODES.length !== 30 || PROCESS_CODES.length !== 10) throw new Error('TEST_SEED_FIXTURE_INVALID');
    const workers = await query('SELECT w.id,w.worker_code FROM workers w JOIN users u ON u.id=w.user_id WHERE w.status=? AND u.status=? AND u.role=? AND u.username=w.worker_code AND w.worker_code IN (' + WORKER_CODES.map(() => '?').join(',') + ')', ['active','active','worker',...WORKER_CODES]);
    const processes = await query('SELECT id,process_code FROM processes WHERE status=? AND process_code IN (' + PROCESS_CODES.map(() => '?').join(',') + ')', ['active',...PROCESS_CODES]);
    if (workers.length !== 30 || processes.length !== 10 || new Set(workers.map(w=>safeId(w.id))).size !== 30 || new Set(processes.map(p=>safeId(p.id))).size !== 10) throw new Error('TEST_SEED_ASSIGNMENT_MASTER_MISSING');
    for (const [i, code] of WORKER_CODES.entries()) {
      const wid = safeId(workers.find(w=>w.worker_code===code)?.id);
      const pid = safeId(processes.find(p=>p.process_code===PROCESS_CODES[Math.floor(i/3)])?.id);
      const existing = await query('SELECT process_id FROM worker_processes WHERE worker_id=? FOR UPDATE',[wid]);
      if (existing.some(row=>safeId(row.process_id)!==pid)) throw new Error('TEST_SEED_WORKER_SCOPE_CONFLICT');
      if (!existing.length) {
        const result = await query('INSERT INTO worker_processes (worker_id,process_id) VALUES (?,?)',[wid,pid]);
        if (result.affectedRows !== 1) throw new Error('TEST_SEED_ASSIGNMENT_INSERT_FAILED');
      }
    }
  }, env, lease);
}
module.exports = { seedTestWorkerProcesses, SEED_KEY };
