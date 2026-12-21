'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');
const { prepareTestSeedProductionPayload } = require('./testSeedProductionPayload');

function positiveId(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error('TEST_SEED_INVALID_ID');
  return n;
}
async function findSeedReports(connection, plan) {
  const requestId = 'ktc-test-v1-'+plan.worker_code+'-'+plan.work_date;
  if (plan.client_request_id !== requestId) throw new Error('TEST_SEED_REQUEST_ID_MISMATCH');
  const [rows] = await connection.query(
    "SELECT id,worker_id,process_id,DATE_FORMAT(work_date,'%Y-%m-%d') AS work_date,status FROM production_reports_temp WHERE client_request_id=? OR JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.machine_group_request_id'))=? OR JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.gc_group_request_id'))=? ORDER BY id",
    [requestId,requestId,requestId]);
  for (const row of rows) {
    if (positiveId(row.worker_id)!==positiveId(plan.worker_id) || positiveId(row.process_id)!==positiveId(plan.process_id) || row.work_date!==plan.work_date || !['pending','approved'].includes(row.status)) throw new Error('TEST_SEED_RESUME_CONFLICT');
    positiveId(row.id);
  }
  return rows;
}
async function resolveActors(connection, plan) {
  const [workers] = await connection.query("SELECT u.id FROM workers w JOIN users u ON u.id=w.user_id JOIN worker_processes wp ON wp.worker_id=w.id WHERE w.id=? AND w.worker_code=? AND wp.process_id=? AND w.status='active' AND u.status='active' AND u.role='worker' AND u.username=w.worker_code",[plan.worker_id,plan.worker_code,plan.process_id]);
  const [reviewers] = await connection.query("SELECT u.id FROM users u JOIN manager_processes mp ON mp.manager_id=u.id WHERE u.username=? AND u.role='lead' AND u.status='active' AND mp.process_id=?",['test_lead_'+plan.process_code.toLowerCase(),plan.process_id]);
  if (workers.length!==1 || reviewers.length!==1) throw new Error('TEST_SEED_ACTOR_SCOPE');
  return {workerId:positiveId(workers[0].id),reviewerId:positiveId(reviewers[0].id)};
}
async function verifyApprovedLinks(connection, plan, rows) {
  for (const row of rows) {
    const [links] = await connection.query(
      "SELECT id,worker_id,process_id,DATE_FORMAT(work_date,'%Y-%m-%d') AS work_date FROM production_reports WHERE source_temp_id=?",
      [positiveId(row.id)]);
    if (row.status === 'pending' && links.length === 0) continue;
    if (row.status !== 'approved' || links.length !== 1 ||
        positiveId(links[0].worker_id) !== positiveId(plan.worker_id) ||
        positiveId(links[0].process_id) !== positiveId(plan.process_id) ||
        links[0].work_date !== plan.work_date) throw new Error('TEST_SEED_APPROVED_LINK_CONFLICT');
    positiveId(links[0].id);
  }
}
// Intentionally fail closed: the existing services use global DB connections.
// A future connection-scoped adapter must enforce identity on every actual
// write connection, including approval repairs, audit and CVK branches.
// Do not expose a flag or caller-provided boolean that bypasses this boundary.
async function runTestSeedProductionEntry(connection, plan, env = process.env) {
  await assertTestSeedIdentity(connection,env);
  if (!plan?.enabled || ['CAN','EP'].includes(plan.process_code)) return {status:'disabled'};
  const existing = await findSeedReports(connection,plan);
  if (plan.resume && !existing.length) throw new Error('TEST_SEED_RESUME_MISSING');
  await verifyApprovedLinks(connection,plan,existing);
  const actors = await resolveActors(connection,plan);
  const payload = existing.length ? null : await prepareTestSeedProductionPayload(connection,plan,undefined,env);
  if (payload) payload.audit = {userId:actors.workerId};
  // No call to createCompleteReport or approveSelected until their actual
  // executors are guarded. Preflight alone cannot authorize global pool writes.
  throw Object.assign(new Error('TEST_SEED_WRITE_EXECUTOR_NOT_GUARDED'),{existingCount:existing.length});
}
module.exports = {runTestSeedProductionEntry,findSeedReports,resolveActors,verifyApprovedLinks};
