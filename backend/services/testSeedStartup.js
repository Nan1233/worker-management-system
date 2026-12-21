'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');
const { assertTestSeedFence } = require('./testSeedLease');
async function fencedMutation(connection,lease,env,work) {
  if (!lease) throw new Error('TEST_SEED_LEASE_REQUIRED');
  await assertTestSeedIdentity(connection,env);
  await connection.beginTransaction();
  try {
    await assertTestSeedFence(connection,lease,env);
    const result = await work();
    await connection.commit();
    return result;
  } catch(error) {
    try { await connection.rollback(); }
    catch(rollbackError) { throw new AggregateError([error,rollbackError],'TEST_SEED_ROLLBACK_FAILED'); }
    throw error;
  }
}

// Deliberately locked until B05 source acceptance is complete.
// No environment variable may bypass this source gate.
const SOURCE_ACCEPTED = false;
// One entry per invocation; caller must provide a bounded, stable plan.
// Report writes own their transactions. Never claim atomicity with the ledger.
async function runProductionBatch(pool, plan, env = process.env, lease = null) {
  if (!SOURCE_ACCEPTED) return {status:'blocked',reason:'B05_SOURCE_ACCEPTANCE_REQUIRED'};
  const { runTestSeedProductionEntry } = require('./testSeedProductionRunner');
  const connection = await pool.getConnection();
  try {
    await assertTestSeedIdentity(connection,env);
    const entries = plan.filter(entry => entry.enabled && !['CAN','EP'].includes(entry.process_code));
    const keys = entries.map(entry => 'report:'+entry.client_request_id);
    if (new Set(keys).size !== keys.length || keys.some(key => !/^[a-zA-Z0-9:_-]{1,128}$/.test(key))) throw new Error('TEST_SEED_BATCH_KEYS');
    if (!keys.length) return {status:'completed',remaining:0};
    const [rows] = await connection.query('SELECT seed_key FROM ktc_test_seed_runs WHERE completed_at IS NOT NULL AND seed_key IN ('+keys.map(()=>'?').join(',')+')',keys);
    const completed = new Set(rows.map(row=>row.seed_key));
    const index = keys.findIndex(key=>!completed.has(key));
    if (index === -1) return {status:'completed',remaining:0};
    // A crash before checkpoint commit re-enters the deterministic Runner.
    const result = await runTestSeedProductionEntry(connection,entries[index],env,lease);
    if (!['approved','pending'].includes(result.status)) throw new Error('TEST_SEED_BATCH_RESULT');
    await fencedMutation(connection,lease,env,()=>connection.query('INSERT INTO ktc_test_seed_runs (seed_key,completed_at) VALUES (?,CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE completed_at=COALESCE(completed_at,CURRENT_TIMESTAMP)',[keys[index]]));
    const remaining = keys.length-completed.size-1;
    return {status:remaining?'partial':'completed',remaining};
  } finally {
    await connection.release();
  }
}
// Store the first date in the existing ledger's completed_at field under a
// dedicated immutable window key. No schema changes or rolling date reset.
async function loadFixedSeedWindow(pool, env = process.env, lease = null) {
  const connection = await pool.getConnection();
  try {
    await assertTestSeedIdentity(connection,env);
    await fencedMutation(connection,lease,env,()=>connection.query("INSERT INTO ktc_test_seed_runs (seed_key,completed_at) VALUES ('window:ktc-test-v1',DATE_SUB(DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR)), INTERVAL 6 DAY)) ON DUPLICATE KEY UPDATE seed_key=seed_key"));
    const [rows] = await connection.query("SELECT DATE_FORMAT(completed_at,'%Y-%m-%d') AS first_date FROM ktc_test_seed_runs WHERE seed_key='window:ktc-test-v1'");
    if (rows.length !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(rows[0].first_date || '')) throw new Error('TEST_SEED_WINDOW_INVALID');
    return rows[0].first_date;
  } finally {
    await connection.release();
  }
}
async function initializeTestSeed(pool, env = process.env) {
  if (env.KTC_ENVIRONMENT !== 'test' || env.KTC_TEST_SEED_ENABLED !== 'true') return {status:'disabled'};
  if (!SOURCE_ACCEPTED) return {status:'blocked',reason:'B05_SOURCE_ACCEPTANCE_REQUIRED'};
  const {acquireTestSeedLease,releaseTestSeedLease} = require('./testSeedLease');
  const connection = await pool.getConnection();
  let lease;
  try { lease = await acquireTestSeedLease(connection,env); }
  finally { await connection.release(); }
  if (!lease) return {status:'busy'};
  try { return await advanceTestSeed(pool,env,lease); }
  finally {
    const releaseConnection = await pool.getConnection();
    try { await releaseTestSeedLease(releaseConnection,lease,env); }
    finally { await releaseConnection.release(); }
  }
}
async function advanceTestSeed(pool, env, seedLease) {
  if (env.KTC_ENVIRONMENT !== 'test' || env.KTC_TEST_SEED_ENABLED !== 'true') return {status:'disabled'};
  if (!SOURCE_ACCEPTED) return {status:'blocked',reason:'B05_SOURCE_ACCEPTANCE_REQUIRED'};
  if (env.KTC_RUNTIME_SCHEMA_REPAIR === '1' || process.env.KTC_RUNTIME_SCHEMA_REPAIR === '1') throw new Error('TEST_SEED_RUNTIME_SCHEMA_REPAIR_FORBIDDEN');
  const connection = await pool.getConnection();
  try {
    await assertTestSeedIdentity(connection,env);
    // Ledger must be provisioned separately in TEST. Startup must never run DDL.
    await connection.query('SELECT seed_key FROM ktc_test_seed_runs LIMIT 1');
  } finally {
    await connection.release();
  }
  const firstDate = await loadFixedSeedWindow(pool,env,seedLease);
  const stages = [
    ['ktc-test-workers-v1',require('./testSeedWorkers').seedTestWorkers],
    ['ktc-test-management-v1',require('./testSeedManagement').seedTestManagement],
    ['ktc-test-worker-processes-v1',require('./testSeedWorkerProcesses').seedTestWorkerProcesses],
    ['ktc-test-production-masters-v1',require('./testSeedProductionMasters').seedTestProductionMasters]
  ];
  for (const [key,seed] of stages) {
    const lease = await pool.getConnection();
    let done;
    try {
      await assertTestSeedIdentity(lease,env);
      const [rows] = await lease.query('SELECT completed_at FROM ktc_test_seed_runs WHERE seed_key=?',[key]);
      done = rows.length === 1 && rows[0].completed_at != null;
    } finally { await lease.release(); }
    if (!done) {
      await seed(pool,env,seedLease,firstDate);
      return {status:'partial',stage:key,firstDate};
    }
  }
  const { PROCESS_CODES } = require('./testSeedManagementFixture');
  const { buildTestSeedProductionPlan } = require('./testSeedProductionPlan');
  const slices = [];
  for (let offset=0;offset<7;offset++) {
    const date = new Date(firstDate+'T00:00:00Z');
    date.setUTCDate(date.getUTCDate()+offset);
    const workDate = date.toISOString().slice(0,10);
    for (const processCode of PROCESS_CODES) {
      if (['CAN','EP'].includes(processCode)) continue;
      slices.push({processCode,workDate,key:'slice:ktc-test-v1:'+processCode+':'+workDate});
    }
  }
  const planner = await pool.getConnection();
  let selected, plan;
  try {
    await assertTestSeedIdentity(planner,env);
    const keys = slices.map(slice=>slice.key);
    const [rows] = await planner.query('SELECT seed_key FROM ktc_test_seed_runs WHERE completed_at IS NOT NULL AND seed_key IN ('+keys.map(()=>'?').join(',')+')',keys);
    const done = new Set(rows.map(row=>row.seed_key));
    selected = slices.find(slice=>!done.has(slice.key));
    if (!selected) return {status:'completed',firstDate};
    plan = await buildTestSeedProductionPlan(planner,env,firstDate,selected);
  } finally { await planner.release(); }
  const result = await runProductionBatch(pool,plan,env,seedLease);
  if (result.status === 'completed') {
    const checkpoint = await pool.getConnection();
    try {
      await assertTestSeedIdentity(checkpoint,env);
      await fencedMutation(checkpoint,seedLease,env,()=>checkpoint.query('INSERT INTO ktc_test_seed_runs (seed_key,completed_at) VALUES (?,CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE completed_at=COALESCE(completed_at,CURRENT_TIMESTAMP)',[selected.key]));
    } finally { await checkpoint.release(); }
  } else if (result.status !== 'partial') throw new Error('TEST_SEED_SLICE_BLOCKED');
  return {status:'partial',firstDate,slice:selected.key,remainingInSlice:result.remaining};
}
module.exports = { initializeTestSeed, runProductionBatch, loadFixedSeedWindow };
