'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
// This file injects every persistence boundary; prevent transitive modules from
// creating a real mysql2 pool and keeping the isolated test process alive.
const dbPath = require.resolve('../config/db');
require.cache[dbPath] = {id:dbPath,filename:dbPath,loaded:true,exports:{query(){throw Error('Unexpected database query in atomicity unit test');},promise(){throw Error('Unexpected database query in atomicity unit test');}}};

function loadSubmissionHarness({ failDetails = true, auditFailure = null, ambiguousCommit = null, failTraining = false } = {}) {
  const persisted = [];
  const sqlLog = [];
  let nextId = 100;
  let failNextDetails = failDetails;
  let failAudit = auditFailure;
  const history = [];
  const connections = [];
  const leaseEvents = [];
  let mutationCount = 0;
  let recoveryReads = 0;
  let lostResponse = false;

  const db = {};
  const query = async (executor, sql, params = []) => {
    const text = String(sql).replace(/\s+/g, ' ').trim();
    sqlLog.push(text);
    if (text.includes('SELECT t.*') && text.includes('_ktc_audit_max_version')) return executor.pendingReport ? [{ ...executor.pendingReport, _ktc_audit_max_version: 0 }] : [];
    for (const table of ['report_versions', 'report_action_logs', 'activity_logs']) {
      if (text.startsWith('INSERT INTO ' + table + ' ')) {
        assert.ok(executor.pendingReport?.detailsSaved);
        if (failAudit === table) { failAudit = null; throw new Error('synthetic audit failure'); }
        executor.pendingHistory.push({ table, params: [...params] });
        return { affectedRows: 1 };
      }
    }
    if (/SUM\(counted_hours\)/i.test(text)) return [{ counted_hours: 0 }];
    if (/SELECT process_code FROM processes/i.test(text)) return [{ process_code: 'EP' }];
    if (/FROM production_reports_temp/i.test(text) && /client_request_id=\?/i.test(text)) {
      if (lostResponse) {
        assert.ok(connections.every(c => c.released), 'reconciliation must use a released-connection boundary');
        recoveryReads++;
      }
      if (ambiguousCommit === 'partial' && lostResponse) return [{id:100,status:'pending',client_request_id:'child-0',machine_group_request_id:String(params[1])}];
      const row = persisted.find((item) => item.worker_id === Number(params[0]) && item.client_request_id === String(params[1]));
      return row ? [{ id: row.id, status: row.status, client_request_id: row.client_request_id }] : [];
    }
    return [];
  };

  const getConnection = async () => {
    const connection = { pendingReport: null, pendingHistory: [], commits: 0, rollbacks: 0, released: false, release() { assert.equal(this.released, false); this.released = true; } };
    connections.push(connection);
    leaseEvents.push({stage:'acquire',connection});
    return connection;
  };
  const commit = async (connection) => {
    connection.commits++;
    assert.equal(connection.commits, 1);
    if (ambiguousCommit === 'missing' && !lostResponse) {
      lostResponse = true;
      throw Object.assign(new Error('COMMIT response lost'), {commitOutcomeUnknown:true});
    }
    if (connection.pendingReport) persisted.push(connection.pendingReport);
    history.push(...connection.pendingHistory);
    connection.pendingHistory = [];
    connection.pendingReport = null;
    if (['persisted','partial'].includes(ambiguousCommit) && !lostResponse) {
      lostResponse = true;
      throw Object.assign(new Error('COMMIT response lost'), {commitOutcomeUnknown:true});
    }
  };
  const rollback = async (connection) => { connection.rollbacks++; connection.pendingReport = null; connection.pendingHistory = []; return { ok: true }; };
  const createModel = {
    findSimilarTempReport: async () => null,
    findSimilarApprovedReportWithoutRowLock: async () => null,
    lockClientRequestId: async () => {},
    lockLogicalDuplicateKey: async () => {},
    lockMachineCapacityKeys: async () => {},
    create: async (data, connection) => {
      mutationCount++;
      const id = nextId++;
      connection.pendingReport = {
        id, worker_id: Number(data.worker_id),
        client_request_id: String(data.client_request_id),
        status: 'pending', training_percent_snapshot: data.training_percent_snapshot, detailsSaved: false
      };
      return id;
    },
    createMany: async (items, connection) => {
      mutationCount += items.length;
      connection.pendingReport = {id:100,worker_id:7,client_request_id:'child-0',status:'pending',detailsSaved:true};
      return items.map((_,i)=>100+i);
    },
    createDefectsBatch: async () => {},
    createDeductionsBatch: async () => {},
    replaceMachineLinesBatch: async () => {},
    createDefects: async (id, processId, defects, connection) => {
      if (failNextDetails) {
        failNextDetails = false;
        const error = new Error('simulated child detail lock/write failure');
        error.code = 'ER_LOCK_WAIT_TIMEOUT';
        error.errno = 1205;
        throw error;
      }
      if (connection.pendingReport?.id === id) connection.pendingReport.defectsSaved = true;
    },
    createDeductions: async (id, processId, deductions, connection) => {
      if (connection.pendingReport?.id === id) connection.pendingReport.deductionsSaved = true;
    },
    replaceMachineLines: async (id, lines, connection) => {
      if (connection.pendingReport?.id === id) connection.pendingReport.machineLinesSaved = true;
      if (connection.pendingReport?.id === id) connection.pendingReport.detailsSaved = true;
    },
    logAction: async () => {},
  };

  const shared = {
    query, getConnection,
    beginTransaction: async () => {},
    beginReadCommittedTransaction: async (connection) => { leaseEvents.push({stage:'begin',connection}); },
    commit, rollback,
    editableFields: [],
  };
  const audit = {
    loadTempReportSnapshot: async (id) => ({ id }),
    createReportVersion: async () => {},
    logActivity: async () => {},
  };
  const mocks = new Map([
    ['../config/db', db],
    ['./productionTempCreateModel', createModel],
    ['../models/productionTempCreateModel', createModel],
    ['./nonProductWorkCreateService', { createCompleteReport: async () => { throw new Error('unexpected CVK path'); } }],
    ['./productionTempReadModel', {}],
    ['./productionTempHistoryModel', {}],
    ['./productionTempUpdateModel', {}],
    ['./productionTempModelShared', shared],
    ['../services/auditService', audit],
    ['../services/trainingSnapshotService', { resolveInitialTrainingSnapshot: async () => 100 }],
    ['../services/factoryMachineRuleService', { validateMachineWorkerCapacityLocked: async () => ({ valid: true }) }],
    ['../services/logicalDuplicateReportService', { buildLogicalDuplicateKey: () => 'logical-key' }],
    ['../services/duplicateConfirmationService', { verifyDuplicateConfirmation: () => ({ valid: true }) }],
    ['../models/productionTempModelShared', shared],
    ...(ambiguousCommit === 'partial' ? [
      ['./productionMachineReportGrouping', {isMaiProcess:()=>false,shouldSplitMachineReports:()=>true,childRequestId:()=>{throw Error('child request identity must not be recomputed during audit');},splitMachineLinePayload:(data,_lines,_id,i)=>({...data,client_request_id:'child-'+i})}],
      ['./productionTempMasterDetailsService',{resolveMasterDetailsBatch:async(_id,children)=>children.map(()=>({defects:[],deductions:[]}))}],
      ['./productionTempSubmissionAuditService',{createSubmissionAuditWriter:()=>async({tempIds,requestIds,connection})=>{assert.deepEqual(requestIds,['child-0','child-1']);for(const [i,id] of tempIds.entries())connection.pendingHistory.push({id,requestId:requestIds[i]});}}]
    ] : []),
    ['./auditService', audit],
    ['./trainingSnapshotService', { resolveInitialTrainingSnapshot: async ({executor}) => {
      assert.ok(connections.includes(executor), 'training must use the request-owned lease');
      assert.equal(executor.released,false);
      leaseEvents.push({stage:'training',connection:executor});
      if(failTraining)throw Object.assign(new Error('training unavailable'),{code:'TRAINING_SNAPSHOT_WORKER_NOT_FOUND',status:422});
      return 73;
    } }],
    ['./factoryMachineRuleService', { validateMachineWorkerCapacityLocked: async () => ({ valid: true }) }],
    ['./logicalDuplicateReportService', { buildLogicalDuplicateKey: () => 'logical-key' }],
    ['./duplicateConfirmationService', { verifyDuplicateConfirmation: () => ({ valid: true }) }],
    ['../utils/dailyHoursLimit', { DAILY_HOURS_LIMIT: 12, exceedsDailyHoursLimit: (hours) => hours > 12 }],
  ]);

  const originalLoad = Module._load;
  const servicePath = require.resolve('../services/productionTempSubmissionService');
  delete require.cache[servicePath];
  delete require.cache[require.resolve('../services/productionTempSubmissionAuditService')];
  Module._load = function (request, parent, ...rest) {
    if (mocks.has(request)) return mocks.get(request);
    return originalLoad.call(this, request, parent, ...rest);
  };
  let submissionService;
  try { submissionService = require(servicePath); }
  finally { Module._load = originalLoad; }

  return { submissionService, persisted, sqlLog, connections, history, leaseEvents, counters: () => ({mutationCount,recoveryReads}) };
}

const payload = () => ({
  data: {
    worker_id: 7, process_id: 3, work_date: '2026-10-23',
    shift: 'DAY', client_request_id: 'same-request-id',
    actual_time: 1, total_time: 1, deduction_time: 0,
    tt_ok: 10, tt_ng: 0, operation_mode: 'MANUAL',
    product_name: 'P1', extra_data: {}
  },
  defects: [], deductions: [], machineLines: [],
  audit: { userId: 9, note: 'atomicity regression test' }
});

test('child lock/write failure rolls back parent; retry with same request ID creates a complete report', async () => {
  const { submissionService, persisted, sqlLog } = loadSubmissionHarness();

  await assert.rejects(
    () => submissionService.createCompleteReport(payload()),
    (error) => error.code === 'PRODUCTION_SUBMISSION_CONFLICT'
      && error.status === 409
  );

  assert.equal(persisted.length, 0, 'a failed child write must not leave a committed parent report');
  assert.equal(
    sqlLog.some((sql) => /UPDATE production_reports_temp SET status='need_fix'/i.test(sql)),
    false,
    'a storage failure must not mutate the report into a business-review status'
  );

  const retry = await submissionService.createCompleteReport(payload());
  assert.equal(retry.duplicate, false);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].client_request_id, 'same-request-id');
  assert.equal(persisted[0].status, 'pending');
  assert.equal(persisted[0].detailsSaved, true);
  assert.equal(persisted[0].defectsSaved, true);
  assert.equal(persisted[0].deductionsSaved, true);
  assert.equal(persisted[0].machineLinesSaved, true);
});

for (const table of ['report_versions', 'report_action_logs', 'activity_logs']) {
  test('atomic rollback and retry when ' + table + ' fails', async () => {
    const { submissionService, persisted, history, connections } = loadSubmissionHarness({ failDetails: false, auditFailure: table });
    await assert.rejects(() => submissionService.createCompleteReport(payload()), error => error.code === 'REPORT_PERSIST_FAILED' && error.status === 500 && error.isPublic === true && !error.message.includes('synthetic audit failure'));
    assert.equal(persisted.length, 0);
    assert.equal(history.length, 0);
    assert.equal(connections.length, 1);
    assert.equal(connections[0].commits, 0);
    assert.equal(connections[0].rollbacks, 1);
    assert.equal(connections[0].released, true);
    const retry = await submissionService.createCompleteReport(payload());
    assert.equal(retry.duplicate, false);
    assert.equal(persisted.length, 1);
    assert.equal(history.length, 3);
    const snapshot = JSON.parse(history.find(x => x.table === 'report_versions').params[3]);
    assert.equal(snapshot.id, retry.id);
    assert.equal(snapshot.detailsSaved, true);
    const again = await submissionService.createCompleteReport(payload());
    assert.equal(again.duplicate, true);
    assert.equal(again.id, retry.id);
    assert.equal(history.length, 3);
    assert.equal(persisted.length, 1);
    assert.equal(connections.length, 2);
  });
}

test('concurrent identical requests create one report and one CREATE history', async () => {
  const { submissionService, persisted, history, connections } = loadSubmissionHarness({ failDetails: false });
  const results = await Promise.all([submissionService.createCompleteReport(payload()), submissionService.createCompleteReport(payload())]);
  assert.equal(results[0].id, results[1].id);
  assert.equal(results.filter(x => x.duplicate).length, 1);
  assert.equal(persisted.length, 1);
  assert.equal(history.length, 3);
  assert.equal(connections.reduce((sum,x) => sum+x.commits,0),1);
  assert.ok(connections.every(x => x.released && x.commits+x.rollbacks === 1));
});

test('lost COMMIT acknowledgement reconciles committed report and audit without replay', async () => {
  const h=loadSubmissionHarness({failDetails:false,ambiguousCommit:'persisted'});
  const result=await h.submissionService.createCompleteReport(payload());
  assert.equal(result.duplicate,true);
  assert.equal(result.id,h.persisted[0].id);
  assert.equal(h.persisted.length,1);
  assert.equal(h.history.length,3);
  assert.equal(h.counters().mutationCount,1);
  assert.ok(h.counters().recoveryReads>=1);
  assert.equal(h.connections.length,1);
  const again=await h.submissionService.createCompleteReport(payload());
  assert.equal(again.id,result.id);
  assert.equal(h.history.length,3);
  assert.equal(h.counters().mutationCount,1);
});
test('unresolved COMMIT returns dedicated HTTP 409 contract without replay or audit duplication', async () => {
  const h=loadSubmissionHarness({failDetails:false,ambiguousCommit:'missing'});
  await assert.rejects(h.submissionService.createCompleteReport(payload()),{
    code:'PRODUCTION_SUBMISSION_COMMIT_UNKNOWN',status:409,commitOutcomeUnknown:true
  });
  assert.equal(h.persisted.length,0);
  assert.equal(h.history.length,0);
  assert.equal(h.counters().mutationCount,1);
  assert.equal(h.counters().recoveryReads,4);
  assert.equal(h.connections.length,1);
  assert.equal(h.connections[0].released,true);
});

test('ambiguous grouped COMMIT with only one visible child must not confirm success or replay', async () => {
  const h=loadSubmissionHarness({failDetails:false,ambiguousCommit:'partial'});
  const input=payload();
  input.machineLines=[{machine_code:'M1'},{machine_code:'M2'}];
  await assert.rejects(h.submissionService.createCompleteReport(input),{
    code:'PRODUCTION_SUBMISSION_COMMIT_UNKNOWN',status:409,commitOutcomeUnknown:true
  });
  assert.equal(h.counters().mutationCount,2);
  assert.equal(h.counters().recoveryReads,4);
  assert.equal(h.connections.length,1);
  assert.equal(h.connections[0].commits,1);
  assert.equal(h.connections[0].released,true);
  assert.equal(h.history.length,2,'each child audit must be attempted only once');
  assert.deepEqual(h.history.map(x=>x.requestId),['child-0','child-1']);
  assert.equal(h.persisted.length,1,'fault fixture exposes only one child identity');
});


test('submission training shares one pre-BEGIN lease with the transaction, not a pool read', async () => {
  const h=loadSubmissionHarness({failDetails:false});
  const result=await h.submissionService.createCompleteReport(payload());
  assert.equal(result.duplicate,false);
  assert.equal(h.connections.length,1);
  assert.deepEqual(h.leaseEvents.map(x=>x.stage),['acquire','training','begin']);
  assert.ok(h.leaseEvents.every(x=>x.connection===h.connections[0]));
  assert.equal(h.persisted[0].training_percent_snapshot,73);
  assert.equal(h.connections[0].commits,1);
  assert.equal(h.connections[0].released,true);
  assert.equal(h.history.length,3);
});

test('pre-BEGIN training or audit validation failure releases lease without rollback, replay or write',async()=>{
  for(const training of [true,false]){
    const h=loadSubmissionHarness({failDetails:false,failTraining:training});
    const input=payload();if(!training)input.audit.userId=0;
    await assert.rejects(h.submissionService.createCompleteReport(input),{
      code:training?'TRAINING_SNAPSHOT_WORKER_NOT_FOUND':'REPORT_AUDIT_ACTOR_REQUIRED',status:422
    });
    assert.equal(h.connections.length,1);
    assert.deepEqual(h.leaseEvents.map(x=>x.stage),['acquire','training']);
    assert.equal(h.connections[0].commits,0);
    assert.equal(h.connections[0].rollbacks,0);
    assert.equal(h.connections[0].released,true);
    assert.equal(h.counters().mutationCount,0);
    assert.equal(h.counters().recoveryReads,0);
    assert.equal(h.history.length,0);
  }
  console.log('TASK16_SUBMISSION_PREFLIGHT_SINGLE_LEASE_PASS');
});
