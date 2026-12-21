'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');
const { validateProductionReport } = require('../utils/reportValidation');
const { loadTestSeedProductionFixture } = require('./testSeedProductionFixture');
const { normalizeOperationType } = require('../utils/productionOperationNormalization');
const { gcWorkTypeFromOperationType } = require('../utils/gcMachineWorkType');
const { createStandardResolver } = require('./standardResolutionService');
const { createMachineLineValidator } = require('./machineLineValidationService');
const { getProcessMachinePolicy } = require('./processMachinePolicy');
const { createProcessExtraDataValidator } = require('./processExtraDataValidationService');
const { validateFactoryMachineRules } = require('./factoryMachineRuleService');
const { createMasterDataValidator } = require('./reportBusinessValidationService');
const { buildProductionTempReportPayload } = require('./productionTempReportPayloadService');
const { validateWorkerWorkDate, machineModeError } = require('../controllers/productionTempControllerUtils');

function requireValid(result, stage) {
  if (!result?.valid) throw Object.assign(new Error('TEST_SEED_PAYLOAD_'+stage), { details: result?.errors });
  return result;
}
async function prepareTestSeedProductionPayload(connection, plan, fixture, env = process.env) {
  await assertTestSeedIdentity(connection, env);
  if (!plan?.enabled || ['CAN','EP'].includes(plan.process_code)) throw new Error('TEST_SEED_PROCESS_OFF');
  const policy = getProcessMachinePolicy(plan.process_id);
  if (policy.code !== plan.process_code) throw new Error('TEST_SEED_PROCESS_MISMATCH');
  if (validateWorkerWorkDate(plan.work_date)) throw new Error('TEST_SEED_DATE_INVALID');
  // Fixture supplies measured sample quantities and hours, not business formulas.
  // No invented standard for SX3; a real resolved standard is required by validation.
  if (plan.process_code !== 'CVK' && !plan.standard_snapshot) throw new Error('TEST_SEED_STANDARD_REQUIRED');
  if (fixture == null) fixture = await loadTestSeedProductionFixture(connection, plan, env);
  if (!fixture || typeof fixture !== 'object') throw new Error('TEST_SEED_FIXTURE_REQUIRED');
  for (const item of [...(fixture.defects ?? []), ...(fixture.deductions ?? []), ...(fixture.machine_deductions ?? [])]) {
    if (item.custom_other === true) throw new Error("TEST_SEED_CUSTOM_CATEGORY_FORBIDDEN");
  }
  const snapshot = plan.standard_snapshot;
  const operationMode = plan.machine_id == null ? 'MANUAL' : 'MACHINE';
  const query = async (sql, params = []) => (await connection.query(sql, params))[0];
  const resolver = createStandardResolver({query,cacheResults:false});
  const validateMasterData = createMasterDataValidator({query,standardResolver:resolver});
  const validateMachineLines = createMachineLineValidator({query,standardResolver:resolver});
  const validateProcessExtraData = createProcessExtraDataValidator({query});
  const cvk = plan.process_code === 'CVK';
  const operationType = normalizeOperationType(fixture.operation_type);
  const workType = plan.process_code === 'GC' ? gcWorkTypeFromOperationType(operationType) : fixture.work_type;
  if (plan.process_code === 'GC' && !workType) throw new Error('TEST_SEED_GC_WORK_TYPE');
  if (cvk && (snapshot || plan.machine_id != null || plan.product_code)) throw new Error('TEST_SEED_CVK_IDENTITY');
  const body = {
    process_id: plan.process_id, process_code: plan.process_code,
    work_date: plan.work_date, shift: plan.shift,
    operation_mode: operationMode, operation_type: operationType,
    work_type: workType,
    machine_no: plan.machine_code, product_name: plan.product_code,
    standard_output: snapshot?.standardOutput ?? 0,
    total_time: fixture.total_time, actual_time: fixture.actual_time,
    deduction_time: fixture.deduction_time, actual_output: fixture.actual_output,
    tt_ok: fixture.tt_ok, tt_ng: fixture.tt_ng,
    defects: fixture.defects ?? [], deductions: fixture.deductions ?? [],
    extra_data: fixture.extra_data ?? {},
    client_request_id: plan.client_request_id
  };
  for (const field of ['total_time','actual_time','deduction_time','actual_output','tt_ok','tt_ng']) {
    if (typeof body[field] !== 'number' || !Number.isFinite(body[field])) throw new Error('TEST_SEED_MEASUREMENT_REQUIRED:'+field);
  }
  if (!body.client_request_id || body.client_request_id.length > 64) throw new Error('TEST_SEED_REQUEST_ID');
  body.machine_lines = operationMode === 'MACHINE' ? [{
    machine_code: plan.machine_code, product_code: plan.product_code,
    machine_time_hours: fixture.machine_time_hours,
    actual_quantity: fixture.actual_output,
    ok_quantity: fixture.tt_ok, ng_quantity: fixture.tt_ng,
    defects: fixture.defects ?? [], deductions: fixture.machine_deductions ?? []
  }] : [];
  const validation = requireValid(validateProductionReport(body,{skipActualOutputFormula:body.machine_lines.length>0}),'REPORT');
  const extra = requireValid(await validateProcessExtraData({processCode:policy.code,extraData:body.extra_data}),'EXTRA');
  const modeError = machineModeError({machinePolicy:policy,operationMode,rawMachineLines:body.machine_lines,normalizedMachineNo:body.machine_no || '',isCreate:true,isNonProductWorkWithinProcess:cvk});
  if (modeError) throw Object.assign(new Error('TEST_SEED_PAYLOAD_MODE'),{details:modeError.errors});
  const machineValidation = body.machine_lines.length ? requireValid(await validateMachineLines({
    processId:plan.process_id,machineLines:body.machine_lines,operationType:body.operation_type,
    operationMode,maxMachines:policy.maxMachines || 4,allowZeroQuantity:false,workDate:body.work_date
  }),'MACHINE') : {valid:true,lines:[],totals:null};
  requireValid(await validateFactoryMachineRules({processCode:policy.code,processId:plan.process_id,machineLines:machineValidation.lines}),'FACTORY');
  const masterValidation = requireValid(await validateMasterData({
    workerId:plan.worker_id,processId:plan.process_id,machineNo:body.machine_no,productName:body.product_name,
    defects:validation.normalized.defects,deductions:validation.normalized.deductions,
    ttOk:validation.normalized.tt_ok,actualOutput:validation.normalized.actual_output,
    skipActualOutputValidation:machineValidation.lines.length>0,allowEmptyMachine:operationMode==='MANUAL',
    operationMode,operationType:body.operation_type,workDate:body.work_date,workType:body.work_type,nonProductWork:cvk
  }),'MASTER');
  if (snapshot) {
    const current = await resolver.resolveStandard({processId:plan.process_id,productCode:plan.product_code,machineId:plan.machine_id,workDate:plan.work_date,operationMode,workType});
    const fields = ['processId','productCode','machineId','productStandardId','standardVersionId','machineStandardId','standardOutput','standardTimeSeconds','workDate','source','effectiveFrom','effectiveTo'];
    if (fields.some(k=>(current[k]??null)!==(snapshot[k]??null))) throw new Error('TEST_SEED_SNAPSHOT_CHANGED');
    const line = machineValidation.lines[0];
    const actual = line ? [line.standard_output,line.standard_version_id,line.machine_standard_id,line.product_standard_id,line.machine_id,line.product_code] : [masterValidation.standardOutput,masterValidation.standardVersionId,masterValidation.machineStandardId,masterValidation.productStandardId,null,masterValidation.productCode];
    const expected = [snapshot.standardOutput,snapshot.standardVersionId,snapshot.machineStandardId,snapshot.productStandardId,snapshot.machineId,snapshot.productCode];
    if (actual.some((v,i)=>(v??null)!==(expected[i]??null))) throw new Error('TEST_SEED_SNAPSHOT_CHANGED');
    if (line && (Math.abs(line.machine_time_hours-fixture.machine_time_hours)>0.000001 || line.ok_quantity!==fixture.tt_ok || line.ng_quantity!==fixture.tt_ng)) throw new Error('TEST_SEED_MACHINE_MEASUREMENT_CHANGED');
  }
  const data = buildProductionTempReportPayload({requestBody:body,validation,machineValidation,masterValidation,extraDataInput:extra.extraData,workerId:plan.worker_id,processId:plan.process_id,operationMode,clientRequestId:body.client_request_id});
  data.process_code = plan.process_code;
  return {data,defects:masterValidation.authoritativeDefects,deductions:validation.normalized.deductions,machineLines:machineValidation.lines};
}
// Preparation only: no automatic invocation. The future runner must verify
// the submission service's global DB identity separately before enabling writes.
// createCompleteReport owns its transaction and locks machine capacity.
module.exports = { prepareTestSeedProductionPayload };
