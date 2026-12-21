'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');
const { WORKER_CODES } = require('./testSeedWorkers');
const { PROCESS_CODES } = require('./testSeedManagementFixture');
const { createStandardResolver } = require('./standardResolutionService');
const { normalizeMachineGcWorkType } = require('../utils/gcMachineWorkType');
const SHIFTS = ['A','B','C'];
const OFF = new Set(['CAN','EP']);
const MACHINE = new Set(['GC','MAI','DO','K1','K2']);
function fail(reason) { throw new Error('TEST_SEED_PLAN_' + reason); }
function id(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) fail('INVALID_ID');
  return n;
}
const norm = value => String(value ?? '').trim().toUpperCase();
const key = (...parts) => JSON.stringify(parts);
async function buildTestSeedProductionPlan(connection, env = process.env, firstDate = null, slice = null) {
  await assertTestSeedIdentity(connection, env);
  const query = async (sql, params = []) => (await connection.query(sql, params))[0];
  const resolver = createStandardResolver({ query, cacheResults: false });
  const marks = WORKER_CODES.map(() => '?').join(',');
  const workers = await query('SELECT w.id,w.worker_code,w.training_percent,p.id AS process_id,p.process_code FROM workers w JOIN users u ON u.id=w.user_id JOIN worker_processes wp ON wp.worker_id=w.id JOIN processes p ON p.id=wp.process_id WHERE w.status=? AND u.status=? AND u.role=? AND u.username=w.worker_code AND p.status=? AND w.worker_code IN ('+marks+') ORDER BY w.worker_code', ['active','active','worker','active',...WORKER_CODES]);
  if (workers.length !== 30 || new Set(workers.map(w=>id(w.id))).size !== 30) fail('WORKER_SCOPE');
  for (const code of PROCESS_CODES) if (workers.filter(w=>w.process_code===code).length !== 3) fail('PROCESS_SCOPE');
  const dates = await query("SELECT DATE_FORMAT(DATE_SUB(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR), INTERVAL 6 DAY),'%Y-%m-%d') AS first_date");
  const first = firstDate ?? dates[0]?.first_date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(first || '')) fail('DATE');
  const days = Array.from({length:7},(_,i)=>{
    const d = new Date(first+'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+i); return d.toISOString().slice(0,10);
  });
  if (slice && (!PROCESS_CODES.includes(slice.processCode) || !days.includes(slice.workDate))) fail('INVALID_SLICE');
  const occupied = new Set(), workerDays = new Set(), existingSeeds = new Map();
  const existing = await query("SELECT id,worker_id,process_id,DATE_FORMAT(work_date,'%Y-%m-%d') AS work_date,client_request_id,status,JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.machine_group_request_id')) AS machine_group_request_id,JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.gc_group_request_id')) AS gc_group_request_id FROM production_reports_temp WHERE work_date BETWEEN ? AND ? AND (client_request_id LIKE ? OR JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.machine_group_request_id')) LIKE ? OR JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.gc_group_request_id')) LIKE ?)",[days[0],days[6],'ktc-test-v1-%','ktc-test-v1-%','ktc-test-v1-%']);
  for (const row of existing) {
    const aliases = new Set([row.client_request_id,row.machine_group_request_id,row.gc_group_request_id].filter(value=>typeof value==='string' && /^ktc-test-v1-\d{4}-\d{4}-\d{2}-\d{2}$/.test(value)));
    if (aliases.size!==1) fail('AMBIGUOUS_GROUP_REQUEST_ID');
    const requestId = [...aliases][0];
    const group = existingSeeds.get(requestId) || [];
    if (group.some(prior=>id(prior.id)===id(row.id))) fail('DUPLICATE_REPORT_ID');

    group.push(row);
    existingSeeds.set(requestId,group);
  }
  for (const [requestId,group] of existingSeeds) {
    if (group.length>1 && group.some(row=>![row.machine_group_request_id,row.gc_group_request_id].includes(requestId))) fail('DUPLICATE_REQUEST_ID');
  }
  for (const [parent,child,fk,status] of [
    ['production_reports','production_report_machine_lines','report_id','approved'],
    ['production_reports_temp','production_temp_machine_lines','temp_report_id','pending']
  ]) {
    const rows = await query("SELECT r.worker_id,r.process_id,DATE_FORMAT(r.work_date,'%Y-%m-%d') AS work_date,r.shift,r.machine_no,l.machine_code,l.machine_id FROM "+parent+" r LEFT JOIN "+child+" l ON l."+fk+"=r.id WHERE r.work_date BETWEEN ? AND ? AND r.status=?", [days[0],days[6],status]);
    for (const r of rows) {
      workerDays.add(key(id(r.worker_id),r.work_date));
      for (const code of [r.machine_code,...String(r.machine_no || '').split(/[,;/|]+/)]) {
        if (norm(code)) occupied.add(key(id(r.process_id),r.work_date,norm(r.shift),norm(code)));
      }
      if (r.machine_id != null) occupied.add(key('id',id(r.machine_id),r.work_date,norm(r.shift)));
    }
  }
  const plan = [];
  for (const code of PROCESS_CODES) {
    if (slice && code !== slice.processCode) continue;
    const group = workers.filter(w=>w.process_code===code);
    const pid = id(group[0].process_id);
    if (group.some(w=>id(w.process_id)!==pid)) fail('PROCESS_ID');
    const machines = MACHINE.has(code) ? await query('SELECT id,machine_code,is_automatic'+(code==='GC'?',gc_work_type':'')+' FROM machines WHERE process_id=? AND status=? ORDER BY id',[pid,'active']) : [null];
    const products = !OFF.has(code) && code !== 'CVK' ? await query('SELECT id,product_code,work_type FROM product_standards WHERE process_id=? AND status=? ORDER BY id',[pid,'active']) : [null];
    for (const workDate of (slice ? [slice.workDate] : days)) for (const [index,w] of group.entries()) {
      const requestId = 'ktc-test-v1-'+w.worker_code+'-'+workDate;
      const prior = existingSeeds.get(requestId);
      if (prior) {
        if (OFF.has(code) || prior.some(row=>id(row.worker_id)!==id(w.id) || id(row.process_id)!==pid || row.work_date!==workDate || !['pending','approved'].includes(row.status))) fail('EXISTING_SEED_CONFLICT');
        plan.push({worker_id:id(w.id),worker_code:w.worker_code,process_id:pid,process_code:code,work_date:workDate,client_request_id:requestId,enabled:true,existing_temp_ids:prior.map(row=>id(row.id)),resume:true});
        continue;
      }
      if (workerDays.has(key(id(w.id),workDate))) fail('EXISTING_WORKER_DAY');
      let chosen;
      candidate: for (const shift of [...SHIFTS.slice(index),...SHIFTS.slice(0,index)]) for (const machine of machines) {
        const machineId = machine ? id(machine.id) : null;
        const machineCode = machine ? norm(machine.machine_code) : null;
        if (machine && (!machineCode || occupied.has(key(pid,workDate,shift,machineCode)) || occupied.has(key('id',machineId,workDate,shift)))) continue;
        if (code==='GC' && (Number(machine.is_automatic)!==0 || !normalizeMachineGcWorkType(machine.gc_work_type))) continue;
        for (const product of products) {
          let snapshot = null;
          if (product) {
            if (code==='GC' && normalizeMachineGcWorkType(product.work_type)!==normalizeMachineGcWorkType(machine.gc_work_type)) continue;
            if (/-AUTO$/i.test(product.product_code) && (!machine || Number(machine.is_automatic)!==1)) continue;
            try {
              snapshot = await resolver.resolveStandard({processId:pid,productCode:product.product_code,machineId,workDate,workType:code==='GC'?product.work_type:null,operationMode:machine?'MACHINE':'MANUAL'});
            } catch (error) {
              if (error.status===422 && ['HISTORICAL_STANDARD_NOT_FOUND','STANDARD_EFFECTIVE_RANGE_CONFLICT','STANDARD_WORK_TYPE_MISMATCH','GC_WORK_TYPE_MISMATCH','INVALID_STANDARD_VALUE'].includes(error.code)) continue;
              throw error;
            }
            if (snapshot.processId!==pid || snapshot.workDate!==workDate || (snapshot.machineId??null)!==machineId || snapshot.productCode!==String(product.product_code).trim() || (snapshot.productStandardId!=null && snapshot.productStandardId!==id(product.id)) || !Number.isFinite(snapshot.standardOutput) || snapshot.standardOutput<=0) continue;
          }
          chosen = {worker_id:id(w.id),worker_code:w.worker_code,process_id:pid,process_code:code,work_date:workDate,shift,machine_id:machineId,machine_code:machine?.machine_code??null,product_code:product?.product_code??null,work_type:product?.work_type??null,standard_snapshot:snapshot,training_percent_snapshot:w.training_percent,score:null,enabled:!OFF.has(code),client_request_id:'ktc-test-v1-'+w.worker_code+'-'+workDate};
          if (machine) { occupied.add(key(pid,workDate,shift,machineCode)); occupied.add(key('id',machineId,workDate,shift)); }
          break candidate;
        }
      }
      if (!chosen) fail('NO_COMPATIBLE_SLOT:'+code+':'+workDate);
      workerDays.add(key(id(w.id),workDate));
      plan.push(chosen);
    }
  }
  if (plan.length!==(slice ? 3 : 210)) fail('COUNT');
  // OFF entries are reservations only, never submission payloads.
  // Caller must revalidate occupancy and snapshots at write time under existing production locks.
  return plan;
}
module.exports = { buildTestSeedProductionPlan };
