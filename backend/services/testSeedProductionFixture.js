'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');
const { calculateProductionOutput } = require('../../shared/productionOutput.cjs');
const { normalizeMachineGcWorkType } = require('../utils/gcMachineWorkType');

// Synthetic observations only; standards always come from the plan resolver.
// Optional nonzero observations require active, process-scoped catalogue rows.
function buildTestSeedProductionFixture(plan, catalogue = {}) {
  if (!plan?.enabled || ['CAN','EP'].includes(plan.process_code)) throw new Error('TEST_SEED_PROCESS_OFF');
  const code = plan.process_code;
  if (!['GC','MAI','DO','K1','K2','XLBV','SX3','CVK'].includes(code)) throw new Error('TEST_SEED_FIXTURE_PROCESS');
  const cvk = code === 'CVK';
  const machine = plan.machine_id != null;
  const snapshot = plan.standard_snapshot;
  if (!cvk && (!snapshot || !Number.isFinite(snapshot.standardOutput) || snapshot.standardOutput <= 0)) throw new Error('TEST_SEED_FIXTURE_STANDARD_REQUIRED');
  if (cvk && (machine || plan.product_code || snapshot)) throw new Error('TEST_SEED_CVK_IDENTITY');
  const gcMachine = code === 'GC' && machine;
  const workType = code === 'GC' ? normalizeMachineGcWorkType(plan.work_type) : cvk ? 'KHO' : null;
  if (code === 'GC' && !workType) throw new Error('TEST_SEED_GC_WORK_TYPE_REQUIRED');
  const variant = Number(String(plan.worker_code).slice(-2)) + Number(String(plan.work_date).slice(-2));
  if (!Number.isSafeInteger(variant)) throw new Error('TEST_SEED_FIXTURE_VARIANT');
  function select(rows, kind) {
    const row = (rows || []).find(r => Number(r.process_id) === Number(plan.process_id) && r.status === 'active' && Number.isSafeInteger(Number(r.id)) && Number(r.id) > 0 && String(r[kind+'_code'] || '').trim() && String(r[kind+'_name'] || '').trim());
    if (!row) throw new Error('TEST_SEED_FIXTURE_CATEGORY_REQUIRED:'+kind);
    return { [kind+'_type_id']:Number(row.id), [kind+'_code']:row[kind+'_code'], [kind+'_name']:row[kind+'_name'] };
  }
  // GC category eligibility also depends on Cắt/Lồng; leave it to a later
  // work-type-specific catalogue adapter rather than selecting arbitrary NG.
  const diverse = !cvk && code !== 'GC' && variant % 3 === 0;
  const defects = diverse ? [{...select(catalogue.defects,'defect'),quantity:1}] : [];
  const deductions = diverse ? [{...select(catalogue.deductions,'deduction'),hours:0.25}] : [];
  const deductionHours = deductions.reduce((sum,row)=>sum+row.hours,0);
  const ttOk = cvk ? 0 : 2 + variant % 5;
  const output = calculateProductionOutput({ok:ttOk,defects});
  return {
    operation_type: code === 'GC' ? workType : null,
    work_type: workType,
    total_time: gcMachine ? 0 : 1 + deductionHours,
    actual_time: gcMachine ? 0 : 1,
    deduction_time: gcMachine ? 0 : deductionHours,
    machine_time_hours: machine ? 1 + deductionHours : null,
    tt_ok: ttOk, tt_ng: output.totalNg, actual_output: Number(output.actualOutput),
    defects, deductions, machine_deductions: machine ? deductions.map(row=>({...row})) : [],
    extra_data: cvk ? {non_product_work:true,work_type:workType} : {}
  };
}
async function loadTestSeedProductionFixture(connection, plan, env = process.env) {
  await assertTestSeedIdentity(connection, env);
  if (!plan?.enabled || ['CAN','EP'].includes(plan.process_code)) throw new Error('TEST_SEED_PROCESS_OFF');
  const pid = Number(plan.process_id);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('TEST_SEED_FIXTURE_PROCESS_ID');
  const [processes] = await connection.query('SELECT process_code FROM processes WHERE id=? AND status=?',[pid,'active']);
  if (processes.length !== 1 || processes[0].process_code !== plan.process_code) throw new Error('TEST_SEED_FIXTURE_PROCESS_MISMATCH');
  const [defects] = await connection.query('SELECT id,process_id,defect_code,defect_name,status FROM defect_types WHERE process_id=? AND status=? ORDER BY sort_order,id',[pid,'active']);
  const [deductions] = await connection.query('SELECT id,process_id,deduction_code,deduction_name,status FROM deduction_types WHERE process_id=? AND status=? ORDER BY sort_order,id',[pid,'active']);
  return buildTestSeedProductionFixture(plan,{defects,deductions});
}
module.exports = { buildTestSeedProductionFixture, loadTestSeedProductionFixture };
