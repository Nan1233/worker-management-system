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
    "SELECT id,worker_id,process_id,DATE_FORMAT(work_date,'%Y-%m-%d') AS work_date,status,review_note FROM production_reports_temp WHERE client_request_id=? OR JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.machine_group_request_id'))=? OR JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.gc_group_request_id'))=? ORDER BY id",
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
async function verifyCreateAudit(executor, rows, actorId) {
  for (const row of rows) {
    const [actions] = await executor.query(
      "SELECT COUNT(*) AS total FROM report_action_logs WHERE report_type='temp' AND report_id=? AND user_id=? AND action='CREATE'",
      [positiveId(row.id),positiveId(actorId)]);
    if (Number(actions[0]?.total) !== 1) throw new Error('TEST_SEED_CREATE_AUDIT_CONFLICT');
  }
}
async function reconcileApprovedNotifications(executor, rows, actorId) {
  const {buildApprovedPostCommitNotification}=require('./reviewNotificationService');
  const AuditService=require('./auditService');
  for(const row of rows.filter(r=>r.status==='approved')){
    await executor.withConnection(async connection=>{
      await connection.beginTransaction();
      try {
        const tx=connection.promise();
        const [reports]=await tx.query("SELECT id,shift,product_name FROM production_reports WHERE source_temp_id=?",[positiveId(row.id)]);
        if(reports.length!==1)throw new Error('TEST_SEED_APPROVED_LINK_CONFLICT');
        const report=reports[0], id=positiveId(report.id);
        const [existing]=await tx.query("SELECT id FROM notifications WHERE user_id=? AND type='report_approved' AND entity_type='approved_report' AND entity_id=? FOR UPDATE",[positiveId(actorId),id]);
        if(existing.length>1)throw new Error('TEST_SEED_NOTIFICATION_DUPLICATE');
        if(!existing.length)await AuditService.notifyBatch([buildApprovedPostCommitNotification({...report,worker_user_id:actorId},id,row.work_date)],connection);
        await connection.commit();
      }catch(error){await connection.rollback();throw error;}
    });
  }
}
// Only the guarded executor may acquire connections for the business services.
async function runTestSeedProductionEntry(connection, plan, env = process.env, lease = null) {
  await assertTestSeedIdentity(connection,env);
  if (!plan?.enabled || ['CAN','EP'].includes(plan.process_code)) return {status:'disabled'};
  // Runtime schema repair can issue DDL from audit helpers and implicitly commit.
  // Never enter the seed write path while repair is enabled.
  if (process.env.KTC_RUNTIME_SCHEMA_REPAIR === '1' || env.KTC_RUNTIME_SCHEMA_REPAIR === '1') {
    throw new Error('TEST_SEED_RUNTIME_SCHEMA_REPAIR_FORBIDDEN');
  }
  const { WORKER_CODES } = require('./testSeedWorkers');
  if (!WORKER_CODES.includes(plan.worker_code)) throw new Error('TEST_SEED_WORKER_SCOPE');
  const { createTestSeedWriteExecutor } = require('./testSeedWriteExecutor');
  const { createSubmissionService } = require('./productionTempSubmissionService');
  const { createReviewService } = require('./productionTempReviewService');
  const executor = createTestSeedWriteExecutor(require('../config/db'),env,lease);
  const options = {executor,acquireConnection:executor.acquireConnection};
  const submission = createSubmissionService(options);
  const review = createReviewService({...options,deliverNotifications:async()=>{}});
  const [processes] = await executor.query("SELECT process_code FROM processes WHERE id=? AND status='active'",[plan.process_id]);
  if (processes.length !== 1 || processes[0].process_code !== plan.process_code ||
      !['GC','MAI','DO','K1','K2','XLBV','SX3','CVK'].includes(plan.process_code)) throw new Error('TEST_SEED_PROCESS_SCOPE');
  let existing = await findSeedReports(executor,plan);
  if (plan.resume && !existing.length) throw new Error('TEST_SEED_RESUME_MISSING');
  await verifyApprovedLinks(executor,plan,existing);
  let actors = await resolveActors(executor,plan);
  if (!existing.length) {
    const payload = await prepareTestSeedProductionPayload(executor,plan,undefined,env);
    payload.audit = {userId:actors.workerId};
    if (payload.data.force_create) throw new Error('TEST_SEED_FORCE_CREATE_FORBIDDEN');
    const result = await submission.createCompleteReport(payload);

    existing = await findSeedReports(executor,plan);
    if (!existing.length) throw new Error('TEST_SEED_SUBMISSION_MISSING');
    const ids = (result.ids || [result.id]).map(positiveId);
    if (ids.length !== existing.length || existing.some(row => !ids.includes(positiveId(row.id)))) throw new Error('TEST_SEED_SUBMISSION_ID_MISMATCH');
    await verifyApprovedLinks(executor,plan,existing);
  }
  const {createSubmissionAuditWriter}=require('./productionTempSubmissionAuditService');
  const {rollback}=require('../models/productionTempModelShared');
  const recover=createSubmissionAuditWriter(async(connection,error)=>{
    try {await rollback(connection);} catch(cause){throw new AggregateError([error,cause],'TEST_SEED_AUDIT_ROLLBACK_FAILED');}
  },options);
  for(const row of existing.filter(r=>r.status==='pending' && plan.process_code!=='CVK')){
    await recover({tempIds:[positiveId(row.id)],audit:{userId:actors.workerId,note:'Khôi phục audit Auto Seed TEST'},seedRecovery:plan});
  }
  await verifyCreateAudit(executor,existing,actors.workerId);
  // Stable 70% target: seven of every ten worker/date combinations.
  const approve = (Number(plan.worker_code) + Number(plan.work_date.replace(/-/g,''))) % 10 < 7;
  if (approve) {
    actors = await resolveActors(executor,plan);
    const pending = existing.filter(row => row.status === 'pending');
    if (pending.length) await review.approveSelected(pending.map(row => ({id:positiveId(row.id)})),actors.reviewerId,false);
  }
  const finalRows = await findSeedReports(executor,plan);
  if (finalRows.length !== existing.length || finalRows.some(row => !existing.some(old => positiveId(old.id) === positiveId(row.id)))) throw new Error('TEST_SEED_FINAL_ID_MISMATCH');
  await verifyApprovedLinks(executor,plan,finalRows);
  await verifyCreateAudit(executor,finalRows,actors.workerId);
  if (approve && finalRows.some(row => row.status !== 'approved')) throw new Error('TEST_SEED_APPROVAL_INCOMPLETE');
  await reconcileApprovedNotifications(executor,finalRows,actors.workerId);
  return {status:finalRows.every(row => row.status === 'approved')?'approved':'pending',ids:finalRows.map(row => positiveId(row.id))};
}
module.exports = {runTestSeedProductionEntry,findSeedReports,resolveActors,verifyApprovedLinks,reconcileApprovedNotifications};
