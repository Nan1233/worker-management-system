'use strict';
const { calculateProductionOutput } = require('../../shared/productionOutput.cjs');
const { normalizeMachineGcWorkType } = require('../utils/gcMachineWorkType');

// Synthetic observations only; standards always come from the plan resolver.
// Zero NG and zero deductions deliberately avoid inventing category identities.
function buildTestSeedProductionFixture(plan) {
  if (!plan?.enabled || ['CAN','EP'].includes(plan.process_code)) throw new Error('TEST_SEED_PROCESS_OFF');
  const code = plan.process_code;
  if (!['GC','MAI','DO','K1','K2','XLBV','SX3','CVK'].includes(code)) throw new Error('TEST_SEED_FIXTURE_PROCESS');
  const cvk = code === 'CVK';
  const machine = plan.machine_id != null;
  const snapshot = plan.standard_snapshot;
  if (!cvk && (!snapshot || !Number.isFinite(snapshot.standardOutput) || snapshot.standardOutput <= 0)) throw new Error('TEST_SEED_FIXTURE_STANDARD_REQUIRED');
  if (cvk && (machine || plan.product_code || snapshot)) throw new Error('TEST_SEED_CVK_IDENTITY');
  const gcMachine = code === 'GC' && machine;
  const workType = code === 'GC' ? normalizeMachineGcWorkType(plan.work_type) : null;
  if (code === 'GC' && !workType) throw new Error('TEST_SEED_GC_WORK_TYPE_REQUIRED');
  const defects = [];
  const ttOk = cvk ? 0 : 1;
  const output = calculateProductionOutput({ok:ttOk,defects});
  return {
    operation_type: workType,
    work_type: workType,
    total_time: gcMachine ? 0 : 1,
    actual_time: gcMachine ? 0 : 1,
    deduction_time: 0,
    machine_time_hours: machine ? 1 : null,
    tt_ok: ttOk, tt_ng: 0, actual_output: Number(output.actualOutput),
    defects, deductions: [], machine_deductions: [],
    extra_data: cvk ? {non_product_work:true} : {}
  };
}
module.exports = { buildTestSeedProductionFixture };
