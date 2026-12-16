const xlbv = require("./xlbvPersistence");
const {shortageHours,countedNg}=require('../../shared/inspectionK2Workbook.cjs');
const {validProcessQuantity,quantityUnits}=require('../../shared/productionMetricPrimitives.cjs');
const db = require('../config/db');
const { createApprovedReportRestoreService } = require('./approvedReportRestoreService');
const { withApprovedReportTransaction: runApprovedTransaction } = require('./approvedReportTransaction');
const withApprovedReportTransaction = (db, id, execute) => runApprovedTransaction(db, id, execute, { invalidateDashboard: true });
const approvedReportData = require('../models/approvedReportSnapshotDataModel');
const AuditService = require('./auditService');
const { normalizeApprovedReportPatch, getApprovedReportChangedFields } = require('../utils/approvedReportEditData');
const { validateProductionReport } = require('../utils/reportValidation');
const { PROCESS_IDS, normalizeProcessId } = require('../domain/processMachinePolicy');
const { mergeFirstObservationEdit } = require('../domain/gcKqdObservations');
const { validateMasterData } = require('./reportBusinessValidationService');
const { recalculateReportOutput } = require('./productionOutputCalculationService');
const { assertProcessScope } = require('./processAuthorizationService');
const { hasPermission } = require('./permissionService');
const { validateMachineWorkerCapacityLocked } = require('../domain/factoryMachineRuleService');
const productionTempCreateModel = require('../models/productionTempCreateModel');
const {
  createApprovedReportVersion,
  parseSnapshotJson,
  loadApprovedAggregateSnapshot,
  validateApprovedVersionSnapshot,
  assertApprovedVersionSnapshotSafe,
  approvedSnapshotsEqual,
  REPORT_FIELDS,
  MACHINE_LINE_FIELDS
} = require('./approvedVersionSnapshotService');

function loadApprovedSnapshot(reportId, executor = db) {
  return approvedReportData.loadApprovedSnapshot(reportId, executor);
}

function timestampsEqual(expected, actual) {
  if (!expected) return true;
  const a = new Date(expected).getTime();
  const b = new Date(actual || 0).getTime();
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
}

function httpError(status, code, message, details) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.isPublic = true;
  if (details) error.details = details;
  return error;
}

// GC line hours are participation budgets. Shared physical hours belong to
// machine_production_events; only the existing event writer may change them.
function buildGcApprovedDurationUpdates(storedLines,patchLines) {
  const fail=message=>{throw httpError(422,'MACHINE_DURATION_INVALID',message);};
  const hours=value=>{
    if((typeof value!=='number'&&(typeof value!=='string'||!/^\d+(?:\.\d+)?$/.test(value.trim())))||!Number.isFinite(Number(value))||Number(value)<0||Number(value)>12)fail('GC: thời lượng phải từ 0 đến 12 giờ.');
    return Number(value);
  };
  if(!Array.isArray(patchLines)||!storedLines.length||patchLines.length!==storedLines.length)fail('GC: danh sách dòng máy không khớp.');
  const seen=new Set();
  return patchLines.map(patch=>{
    const stored=storedLines.find(line=>Number(line.id)===Number(patch?.id));
    if(!stored||seen.has(Number(stored.id))||Object.keys(patch||{}).some(key=>!['id','machine_time_hours','deduction_time_hours','machine_deductions'].includes(key)))fail('GC: chỉ sửa thời lượng dòng máy, không đổi định danh hoặc thời điểm.');
    seen.add(Number(stored.id));
    const gross=hours(patch.machine_time_hours===undefined?stored.machine_time_hours:patch.machine_time_hours);
    const deduction=hours(patch.deduction_time_hours===undefined?stored.deduction_time_hours:patch.deduction_time_hours);
    if(gross<=0||deduction>=gross)fail('GC: giờ thực tế phải dương.');
    const previousGross=hours(stored.machine_time_hours),previousDeduction=hours(stored.deduction_time_hours);
    if(stored.machine_event_id!=null && (deduction!==previousDeduction||patch.machine_deductions!==undefined))
      throw httpError(422,'MACHINE_EVENT_EDIT_REQUIRED','Khấu trừ vật lý của máy dùng chung phải chỉnh sửa qua sự kiện máy.');
    if(deduction!==previousDeduction||patch.machine_deductions!==undefined)
      throw httpError(422,'GC_DEDUCTION_EDIT_REQUIRES_CONTRACT','GC: cần hợp đồng cập nhật khấu trừ máy và công nhân độc lập.');
    const details=stored.deductions_json;
    const rate=Number(stored.standard_output);
    if(!Number.isFinite(rate)||rate<=0||!Number.isFinite(Number(stored.ok_quantity))||Number(stored.ok_quantity)>2*rate*gross+0.0001)fail('GC: thời lượng không phù hợp định mức và sản lượng lịch sử.');
    return {...stored,machine_time_hours:gross,deduction_time_hours:deduction,deductions_json:details,
      maximum_output:rate*gross,previous_machine_time_hours:previousGross,previous_deduction_time_hours:previousDeduction,
      previous_maximum_output:stored.maximum_output,previous_deductions_json:stored.deductions_json};
  });
}

// Staged CAN-05: activate only with all CAN writers.
const { CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady } = require('../domain/canParticipationActivation');
async function lockCanApprovedScopes(connection, scopes) {
  await require('../models/productionTempCreateModel').lockCanParticipationKeys(scopes,connection);
}
async function checkCanApprovedScope(connection, scope) {
  return require('../domain/canCapacityTransaction').checkCanCapacity({...scope,query:async(sql,params)=>(await connection.query(sql,params))[0]});
}
async function updateApprovedReport({ reportId, patch, reason, userId, actor, req = null, expectedUpdatedAt = null, source = 'web', sourceMeta = null }) {
  if (!(await hasPermission(actor, 'REPORT_APPROVED_EDIT'))) {
    throw httpError(403, 'PERMISSION_DENIED', 'Bạn không có quyền sửa báo cáo đã duyệt');
  }
  if (!Number.isInteger(Number(reportId)) || Number(reportId) <= 0) {
    throw httpError(422, 'INVALID_REPORT_ID', 'ID báo cáo không hợp lệ');
  }
  const changeReason = String(reason || '').trim().slice(0, 500);
  if (!changeReason) throw httpError(422, 'CHANGE_REASON_REQUIRED', 'Vui lòng nhập lý do chỉnh sửa báo cáo đã duyệt');

  if (source === 'excel' && (typeof expectedUpdatedAt !== 'string' ||
      !expectedUpdatedAt.trim() || !Number.isFinite(Date.parse(expectedUpdatedAt)))) {
    throw httpError(422, 'EXCEL_REPORT_VERSION_REQUIRED', 'Thiếu phiên bản báo cáo hợp lệ. Hãy xuất lại Excel từ hệ thống.');
  }

  return withApprovedReportTransaction(db, reportId, async (connection) => {
    // Discover the GC machine scope without locking the report. Submit takes
    // machine master/shift locks first; taking the parent first can deadlock
    // with its locking occupancy read. Recheck the parent after acquiring them.
    const [observedRows] = await connection.query('SELECT * FROM production_reports WHERE id=?', [Number(reportId)]);
    const observed = observedRows[0];
    if (!observed) throw httpError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo');
    if (Number(observed.process_id) === PROCESS_IDS.GC && String(observed.operation_mode || '').toUpperCase() === 'MACHINE') {
      await assertProcessScope(actor, observed.process_id, {executor:connection, action:'REPORT_APPROVED_EDIT'});
      const [scopeLines] = await connection.query('SELECT machine_id,machine_code FROM production_report_machine_lines WHERE report_id=? ORDER BY machine_id,id', [Number(reportId)]);
      const workDate = observed.work_date instanceof Date ? observed.work_date.toISOString().slice(0,10) : String(observed.work_date).slice(0,10);
      await connection.query('SELECT id FROM workers WHERE id=? FOR UPDATE',[Number(observed.worker_id)]);
      await productionTempCreateModel.lockMachineCapacityKeys(observed.process_id, workDate, observed.shift, scopeLines, connection);
    }
    let canEditScope = null;
    if (participationReady(observed.process_id)) {
      await assertProcessScope(actor, observed.process_id, {executor:connection,action:'REPORT_APPROVED_EDIT'});
      const [machineLines] = await connection.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY sort_order,id', [Number(reportId)]);
      canEditScope = {workerId:observed.worker_id,machineLines,identityOnly:true};
      await lockCanApprovedScopes(connection,[canEditScope]);
    }
    const [lockedRows] = await connection.query('SELECT * FROM production_reports WHERE id=? FOR UPDATE', [Number(reportId)]);
    if ((Number(observed.process_id) === PROCESS_IDS.GC || canEditScope) && lockedRows[0] &&
        (Number(lockedRows[0].process_id) !== Number(observed.process_id) ||
         Number(lockedRows[0].worker_id) !== Number(observed.worker_id) ||
         String(lockedRows[0].work_date) !== String(observed.work_date) ||
         String(lockedRows[0].shift) !== String(observed.shift) ||
         String(lockedRows[0].status) !== String(observed.status) ||
         String(lockedRows[0].operation_mode) !== String(observed.operation_mode) ||
         (canEditScope && (String(lockedRows[0].machine_no)!==String(observed.machine_no) || String(lockedRows[0].source_temp_id)!==String(observed.source_temp_id))) ||
         !timestampsEqual(observed.updated_at || observed.created_at, lockedRows[0].updated_at || lockedRows[0].created_at))) {
      throw httpError(409, 'REPORT_VERSION_CONFLICT', 'Báo cáo đã thay đổi trong khi lấy khóa. Hãy tải lại báo cáo.');
    }
    if (!lockedRows[0]) throw httpError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo');
    await assertProcessScope(actor, lockedRows[0].process_id, { executor: connection, action: source === 'excel' ? 'REPORT_APPROVED_EDIT_EXCEL' : 'REPORT_APPROVED_EDIT' });

    const before = await loadApprovedSnapshot(Number(reportId), connection);
    if (expectedUpdatedAt && !timestampsEqual(expectedUpdatedAt, before.updated_at || before.created_at)) {
      const conflictMessage = source === 'excel'
        ? 'Báo cáo đã thay đổi sau khi file Excel được tạo. Hãy đồng bộ Excel mới rồi sửa lại.'
        : 'Báo cáo đã được người khác cập nhật. Vui lòng tải lại dữ liệu trước khi lưu.';
      throw httpError(409, 'REPORT_VERSION_CONFLICT', conflictMessage, {
        expected_updated_at: expectedUpdatedAt,
        current_updated_at: before.updated_at || before.created_at || null
      });
    }
    const inputPatch = patch && typeof patch === 'object' ? patch : {};
    if (Object.prototype.hasOwnProperty.call(inputPatch, 'process_id') && Number(inputPatch.process_id) !== Number(before.process_id)) {
      throw httpError(422, 'PROCESS_CHANGE_NOT_SUPPORTED', 'Không hỗ trợ chuyển báo cáo đã duyệt sang công đoạn khác');
    }
    const isMachineReport = String(before.operation_mode || '').toUpperCase() === 'MACHINE';
    let gcApprovedDurationUpdates = null;
    let quantityUpdates = null;
    const isMaiDo = [PROCESS_IDS.MAI, PROCESS_IDS.DO].includes(Number(before.process_id));
    const isExplicitK2Machine = isMachineReport && Number(before.process_id)===5 && shortageHours(before.extra_data).present;
    const isCan = Number(before.process_id)===8;
    if (participationReady(before.process_id)) {
      if (!canEditScope || String(before.status)!=='approved') throw httpError(409,'REPORT_VERSION_CONFLICT','Cán: trạng thái báo cáo đã thay đổi');
      // Existing approved quantity/note edits do not authorize machine, date,
      // shift, worker or interval reassignment. Restore is a distinct writer.
      const dateKey = value => value instanceof Date ? value.toISOString().slice(0,10) : String(value??'').slice(0,10);
      for (const key of ['worker_id','machine_no','work_date','shift','operation_mode']) {
        const normalize = key==='work_date' ? dateKey : value=>String(value??'').trim();
        if (Object.prototype.hasOwnProperty.call(inputPatch,key) && normalize(inputPatch[key])!==normalize(before[key])) {
          throw httpError(422,'CAN_CAPACITY_SCOPE_INVALID','Cán: không thay đổi phạm vi qua sửa sản lượng đã duyệt');
        }
      }
      const [machineLines] = await connection.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY sort_order,id FOR UPDATE',[Number(reportId)]);
      const {canIdentityKeys} = require('../domain/canCapacityTransaction');
      const {canInterval,parseCanTime} = require('../domain/canParticipationPolicy');
      const scope = {processId:before.process_id,workerId:before.worker_id,machineLines,workDate:before.work_date,shift:before.shift,totalTime:before.total_time,actualTime:before.actual_time,deductionTime:before.deduction_time,excludeApprovedReportId:Number(reportId),excludeTempReportId:lockedRows[0].source_temp_id};
      const lockedKeys = canIdentityKeys(canEditScope);
      const signature = lines => lines.map(line=>JSON.stringify([Number(line.id),Number(line.machine_id)||0,String(line.machine_code),String(parseCanTime(line.participation_start_at)),String(parseCanTime(line.participation_end_at))])).sort().join('|');
      if (machineLines.length!==1 || canIdentityKeys(scope).some(key=>!lockedKeys.includes(key)) || signature(machineLines)!==signature(canEditScope.machineLines)) {
        throw httpError(409,'REPORT_VERSION_CONFLICT','Cán: dòng máy đã thay đổi trong khi lấy khóa');
      }
      // Retain historical unknown intervals for non-assignment edits, never
      // manufacture a timestamp. Known intervals still require admission.
      {
        const capacity = await checkCanApprovedScope(connection,scope);
        if (!capacity.valid) throw httpError(422,'MACHINE_WORKER_LIMIT_EXCEEDED','Cán: khoảng tham gia bị chồng lấn',capacity.errors);
      }
    }
    if (isMachineReport && (isMaiDo || isExplicitK2Machine || isCan) && Object.prototype.hasOwnProperty.call(inputPatch, 'machine_lines')) {
      if (source === 'excel' || !expectedUpdatedAt || !Number.isFinite(new Date(expectedUpdatedAt).getTime())) {
        throw httpError(422, 'MACHINE_EDIT_VERSION_REQUIRED', 'Cần phiên bản báo cáo hợp lệ và màn hình chỉnh sửa chi tiết.');
      }
      if (Object.keys(inputPatch).some(key => !['machine_lines','note','process_id','reason','expected_updated_at'].includes(key))) {
        throw httpError(422, 'MACHINE_LINES_EDIT_INVALID', 'Chỉ sửa sản lượng dòng máy và ghi chú.');
      }
      const [storedLines] = await connection.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY sort_order,id FOR UPDATE', [Number(reportId)]);
      if (!Array.isArray(inputPatch.machine_lines) || !storedLines.length || inputPatch.machine_lines.length !== storedLines.length) {
        throw httpError(422, 'MACHINE_LINES_EDIT_INVALID', 'Danh sách dòng máy không khớp.');
      }
      const [masterDefects] = await connection.query("SELECT id,defect_code,defect_name FROM defect_types WHERE process_id=? AND status='active'", [before.process_id]);
      const masterById = new Map(masterDefects.map(d => [Number(d.id), d]));
      const seen = new Set();
      quantityUpdates = [];
      const integer = value => isCan ? validProcessQuantity(value,'CAN') && Number(value)<=2147483647 : (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) && Number.isSafeInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 2147483647;
      for (const item of inputPatch.machine_lines) {
        const stored = storedLines.find(line => Number(line.id) === Number(item?.id));
        if (!stored || seen.has(Number(stored.id)) || stored.machine_event_id != null || Object.keys(item || {}).some(key => !['id','ok_quantity','ng_quantity','actual_quantity','defects'].includes(key))) {
          throw httpError(422, 'MACHINE_LINES_EDIT_INVALID', 'Dòng máy không hợp lệ hoặc liên kết sự kiện vật lý.');
        }
        seen.add(Number(stored.id));
        if (![item.ok_quantity,item.ng_quantity,item.actual_quantity].every(integer) || !Array.isArray(item.defects)) {
          throw httpError(422, 'MACHINE_QUANTITY_INVALID', 'Sản lượng phải là số nguyên không âm.');
        }
        const ok = Number(item.ok_quantity), ng = Number(item.ng_quantity), actual = Number(item.actual_quantity);
        const rate = Number(stored.standard_output), gross = Number(stored.machine_time_hours);
        if (!(rate > 0 && gross > 0) || !stored.standard_version_id || (isCan ? quantityUnits(actual,'CAN') !== quantityUnits(ok,'CAN')+quantityUnits(ng,'CAN') : actual !== ok + ng) || actual <= 0 || ok > 2 * rate * gross + 0.0001) {
          throw httpError(422, 'MACHINE_QUANTITY_INVALID', 'Sản lượng hoặc định mức lịch sử không hợp lệ.');
        }
        const defects = [], defectIds = new Set();
        for (const detail of item.defects) {
          const master = masterById.get(Number(detail?.defect_type_id));
          if (!master || defectIds.has(Number(master.id)) || !integer(detail.quantity) || Number(detail.quantity) <= 0) {
            throw httpError(422, 'MACHINE_DEFECT_INVALID', 'Chi tiết lỗi không hợp lệ hoặc bị trùng.');
          }
          defectIds.add(Number(master.id));
          defects.push({defect_type_id:Number(master.id),defect_code:master.defect_code,defect_name:master.defect_name,quantity:Number(detail.quantity)});
        }
        if (isCan ? defects.reduce((n,d)=>n+quantityUnits(d.quantity,'CAN'),0)!==quantityUnits(ng,'CAN') : (isExplicitK2Machine ? countedNg(defects) : defects.reduce((n,d)=>n+d.quantity,0)) !== ng) throw httpError(422, 'MACHINE_DEFECT_INVALID', 'Tổng chi tiết lỗi phải bằng NG.');
        quantityUpdates.push({id:Number(stored.id),ok,ng,actual,earned:actual/rate,defects,before:{ok:stored.ok_quantity,ng:stored.ng_quantity,actual:stored.counted_output,defects:stored.defects_json}});
      }
    }
    if (!quantityUpdates && Object.prototype.hasOwnProperty.call(inputPatch, 'machine_lines')) {
      if (!isMachineReport || Number(before.process_id)!==PROCESS_IDS.GC)
        throw httpError(422,'MACHINE_LINES_EDIT_NOT_SUPPORTED','Chỉ hỗ trợ sửa thời lượng dòng máy Gia công đã duyệt.');
      if(source==='excel'||!expectedUpdatedAt||!Number.isFinite(Date.parse(expectedUpdatedAt))||String(before.status??lockedRows[0].status)!=='approved')
        throw httpError(422,'MACHINE_EDIT_VERSION_REQUIRED','Cần phiên bản báo cáo đã duyệt hợp lệ và màn hình chỉnh sửa chi tiết.');
      if(Object.keys(inputPatch).some(key=>!['machine_lines','note','process_id','reason','expected_updated_at'].includes(key)))
        throw httpError(422,'MACHINE_LINES_EDIT_INVALID','GC: chỉ sửa thời lượng dòng máy và ghi chú.');
      const [storedLines]=await connection.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY sort_order,id FOR UPDATE',[Number(reportId)]);
      gcApprovedDurationUpdates=buildGcApprovedDurationUpdates(storedLines,inputPatch.machine_lines);
      const capacity=await validateMachineWorkerCapacityLocked({
        executor:connection,processCode:'GC',processId:before.process_id,workerId:before.worker_id,
        workDate:before.work_date instanceof Date?before.work_date.toISOString().slice(0,10):String(before.work_date).slice(0,10),
        shift:before.shift,machineLines:gcApprovedDurationUpdates,excludeApprovedReportId:Number(reportId),
        excludeTempReportId:lockedRows[0].source_temp_id
      });
      if(!capacity.valid)throw httpError(422,'MACHINE_WORKER_LIMIT_EXCEEDED','GC: vượt giới hạn máy hoặc thời lượng trong ngày/ca.',capacity.errors);
      if(gcApprovedDurationUpdates.some(l=>l.deduction_time_hours!==l.previous_deduction_time_hours||JSON.stringify(l.deductions_json)!==JSON.stringify(l.previous_deductions_json)))
        throw httpError(422,'GC_DEDUCTION_EDIT_REQUIRES_CONTRACT','GC: cần hợp đồng cập nhật khấu trừ máy và công nhân độc lập.');
      // Parent attendance is an independent historical snapshot. Validate known
      // values without inferring attendance or deductions from machine lines.
      const knownHours=value=>value==null||(String(value).trim()!==''&&Number.isFinite(Number(value))&&Number(value)>=0);
      if(![before.total_time,before.actual_time,before.deduction_time].every(knownHours))
        throw httpError(422,'GC_DURATION_LAYOUT_UNSUPPORTED','GC: dữ liệu giờ công lịch sử không hợp lệ.');

    }
    const aggregateKeys = ['standard_output', 'actual_output', 'tt_ok', 'tt_ng', 'machine_no', 'product_name', 'defects', 'deductions', 'total_time', 'actual_time', 'deduction_time'];
    if (isMachineReport && aggregateKeys.some((key) => Object.prototype.hasOwnProperty.call(inputPatch, key))) {
      throw httpError(422, 'MACHINE_AGGREGATE_READ_ONLY', 'Báo cáo Máy chỉ cho phép sửa % học việc và ghi chú trong Excel; dữ liệu máy phải sửa từ màn hình báo cáo chi tiết.');
    }
    if (isExplicitK2Machine && Object.prototype.hasOwnProperty.call(inputPatch,"extra_data")) {
      const oldF=shortageHours(before.extra_data), newF=shortageHours(inputPatch.extra_data);
      if (!newF.valid || (newF.present && newF.value!==oldF.value)) throw httpError(422,"MACHINE_AGGREGATE_READ_ONLY","Không thay đổi F qua chỉnh sửa sản lượng dòng máy đã duyệt.");
    }
    const normalizedPatch = normalizeApprovedReportPatch(inputPatch, before, isMachineReport);

    const payload = {
      ...before,
      ...normalizedPatch,
      defects: normalizedPatch.defects ?? before.defects,
      deductions: normalizedPatch.deductions ?? before.deductions
    };
    if(gcApprovedDurationUpdates){
      // Do not derive parent attendance from machine participation.
      for(const key of ['total_time','actual_time','deduction_time'])payload[key]=before[key];
    }
    let gcExtra = null;
    if (Number(before.process_id) === PROCESS_IDS.GC) {
      const {parseExtraData} = require('../../shared/productionMetricPrimitives.cjs');
      const previous = parseExtraData(before.extra_data,true);
      const incoming = parseExtraData(inputPatch.extra_data,true);
      if (Object.prototype.hasOwnProperty.call(previous,'gc_kqd_first_v1') || Object.prototype.hasOwnProperty.call(incoming,'gc_kqd_first_v1')) {
        const [lines] = isMachineReport ? await connection.query('SELECT machine_code,product_code FROM production_report_machine_lines WHERE report_id=?',[Number(reportId)]) : [[]];
        const patch = Object.prototype.hasOwnProperty.call(incoming,'gc_kqd_first_v1') ? {gc_kqd_first_v1:incoming.gc_kqd_first_v1} : {};
        gcExtra = await mergeFirstObservationEdit({previous,incoming:patch,processCode:'GC',processId:before.process_id,operationType:payload.operation_type,lines,productName:payload.product_name,query:async(sql,params)=>(await connection.query(sql,params))[0]});
        payload.extra_data = gcExtra;
      }
    }
    const explicitK2=Number(before.process_id)===5&&shortageHours(payload.extra_data).present;
    if(explicitK2&&!isMachineReport&&Array.isArray(normalizedPatch.defects)){
      const [catalogue]=await connection.query("SELECT id,defect_name FROM defect_types WHERE process_id=? AND status='active'",[before.process_id]);
      const names=new Map(catalogue.map(x=>[Number(x.id),x.defect_name]));
      if(payload.defects.some(x=>!names.has(Number(x.defect_type_id))))throw httpError(422,'MASTER_DATA_INVALID','Loại lỗi Kiểm 2 không hợp lệ');
      payload.tt_ng=countedNg(payload.defects.map(x=>({...x,defect_name:names.get(Number(x.defect_type_id))})));
      payload.actual_output=Number(payload.tt_ok)+payload.tt_ng;
    }else if(explicitK2&&!isMachineReport&&Object.prototype.hasOwnProperty.call(normalizedPatch,'tt_ok')){
      payload.actual_output=Number(payload.tt_ok)+Number(payload.tt_ng);
    }
    if (quantityUpdates) {
      const totals = new Map();
      const units = value => isCan ? quantityUnits(value,'CAN') : value;
      const fromUnits = value => isCan ? value/100 : value;
      for (const line of quantityUpdates) for (const d of line.defects) totals.set(d.defect_type_id,(totals.get(d.defect_type_id)||0)+units(d.quantity));
      payload.tt_ok = fromUnits(quantityUpdates.reduce((n,l)=>n+units(l.ok),0));
      payload.tt_ng = fromUnits(quantityUpdates.reduce((n,l)=>n+units(l.ng),0));
      payload.actual_output = fromUnits(quantityUpdates.reduce((n,l)=>n+units(l.actual),0));
      if (![payload.tt_ok,payload.tt_ng,payload.actual_output].every(n=>(isCan?validProcessQuantity(n,'CAN'):Number.isSafeInteger(n))&&n<=2147483647)) throw httpError(422,'MACHINE_QUANTITY_INVALID','Tổng sản lượng vượt giới hạn.');
      payload.defects = [...totals].map(([defect_type_id,quantity])=>({defect_type_id,quantity:fromUnits(quantity)}));
    }
    if (isMachineReport) {
      // Machine reports keep their time/standards on production_report_machine_lines (GC stores parent
      // actual_time = 0). The validator only waives the parent-time rule when machine lines are present,
      // so hand it the stored lines (validation input only; they are never written here).
      const [storedLines] = explicitK2
        ? await connection.query('SELECT id,machine_time_hours,deduction_time_hours FROM production_report_machine_lines WHERE report_id=?', [Number(reportId)])
        : await connection.query('SELECT id FROM production_report_machine_lines WHERE report_id=?', [Number(reportId)]);
      if (explicitK2) {
        const f = shortageHours(payload.extra_data);
        if (!f.valid || !f.present || storedLines.length !== 1) {
          throw httpError(422, 'INVALID_K2_HOURS', 'Dữ liệu giờ máy Kiểm 2 không hợp lệ');
        }
        // The persisted line schema stores gross V and deductions E, not W.
        // Derive W independently from stored V and F, never from parent W.
        const line = storedLines[0];
        const gross = line.machine_time_hours == null ? NaN : Number(line.machine_time_hours);
        const deduction = line.deduction_time_hours == null ? NaN : Number(line.deduction_time_hours);
        const actual = gross - f.value;
        const same = (value, expected) => value != null && value !== '' && Number.isFinite(Number(value)) && Math.abs(Number(value)-expected)<=.02;
        if (![gross,deduction,actual].every(n=>Number.isFinite(n)&&n>=0&&n<=12) ||
            actual<=0 || !same(payload.total_time,gross) ||
            !same(payload.actual_time,actual) || !same(payload.deduction_time,deduction)) {
          throw httpError(422,'INVALID_K2_HOURS','Giờ dòng máy Kiểm 2 không khớp V/W/E đã lưu');
        }
        line.actual_time_hours = actual;
      }
      payload.machine_lines = Array.isArray(storedLines) ? storedLines : [];
    }
    const validation = validateProductionReport(payload, {
      enforceBackDate: false,
      skipActualOutputFormula: true,
      // Split GC machine snapshots store gross line time on the parent and use
      // zero parent actual_time. Existing machine totals are read-only here.
      allowStoredGcParentTime: isMachineReport
    });
    if (!validation.valid) throw httpError(422, 'REPORT_VALIDATION_FAILED', 'Dữ liệu báo cáo không hợp lệ', validation.errors);
    await require("./customReportCategoryService").ensureCustomReportCategories({
      processId: Number(before.process_id),
      defects: validation.normalized.defects,
      deductions: validation.normalized.deductions,
      query: async (sql, params) => (await connection.query(sql, params))[0],
    });
    // Master data (machine/product/standard lookups) only matters when the patch can change something it
    // governs. A note/shift-style edit must not be blocked because the stored values (for example a
    // multi-machine "M05, M06" list or a product whose standard has since ended) no longer resolve today.
    const MASTER_RELEVANT_KEYS = ['product_name', 'machine_no', 'work_date', 'operation_type', 'operation_mode', 'defects', 'deductions', 'tt_ok', 'tt_ng', 'actual_output', 'actual_time', 'total_time', 'deduction_time', 'standard_output'];
    const masterRelevant = MASTER_RELEVANT_KEYS.some((key) => {
      if (!Object.prototype.hasOwnProperty.call(inputPatch, key)) return false;
      // An unchanged full-form field must not force a historical report to resolve
      // against today's master data. Collections are validated when explicitly edited.
      if (key === 'defects' || key === 'deductions') return true;
      const beforeValue = before[key];
      const nextValue = validation.normalized[key];
      if (key === 'work_date') {
        const dateKey = (value) => value instanceof Date
          ? value.toISOString().slice(0, 10)
          : String(value ?? '').trim().slice(0, 10);
        return dateKey(beforeValue) !== dateKey(nextValue);
      }
      const numericKeys = ['tt_ok','tt_ng','actual_output','actual_time','total_time','deduction_time','standard_output'];
      if (numericKeys.includes(key)) return Number(beforeValue) !== Number(nextValue);
      return String(beforeValue ?? '').trim() !== String(nextValue ?? '').trim();
    });
    const master = !masterRelevant ? { valid: true, authoritativeDefects: [] } : await validateMasterData({
      workerId: before.worker_id,
      processId: before.process_id,
      machineNo: validation.normalized.machine_no,
      productName: validation.normalized.product_name,
      defects: validation.normalized.defects,
      deductions: validation.normalized.deductions,
      operationType: validation.normalized.operation_type ?? payload.operation_type,
      workDate: validation.normalized.work_date
    }, { query: async (sql, params) => (await connection.query(sql, params))[0] });
    if (!master.valid) throw httpError(422, 'MASTER_DATA_INVALID', 'Dữ liệu danh mục không hợp lệ', master.errors);

    // Full-form edits may resend unchanged authority fields. Preserve the historical snapshot.
    const authorityValue = (key, value) => {
      if (value == null) return '';
      if (key === 'work_date' && value instanceof Date) return value.toISOString().slice(0, 10);
      const normalized = String(value).trim();
      return key === 'work_date' ? normalized.slice(0, 10) : normalized;
    };
    const authorityChanged = ['product_name','machine_no','work_date'].some((key) =>
      Object.prototype.hasOwnProperty.call(inputPatch, key) &&
      authorityValue(key, validation.normalized[key]) !== authorityValue(key, before[key])
    );
    validation.normalized.standard_output = authorityChanged ? Number(master.standardOutput) : Number(before.standard_output);
    validation.normalized.standard_version_id = authorityChanged ? master.standardVersionId : (before.standard_version_id || null);
    validation.normalized.machine_standard_id = authorityChanged ? master.machineStandardId : (before.machine_standard_id || null);
    const needsOutputRecalculation = !isMachineReport && (
      Array.isArray(normalizedPatch.defects)
      || Object.prototype.hasOwnProperty.call(normalizedPatch, 'tt_ok')
      || authorityChanged
    );
    if (needsOutputRecalculation) {
      const output = explicitK2 ? {ttOk:validation.normalized.tt_ok,totalNg:validation.normalized.tt_ng,actualOutput:Number(validation.normalized.tt_ok)+Number(validation.normalized.tt_ng)} : recalculateReportOutput({
        ttOk: validation.normalized.tt_ok,
        processCode: isCan ? 'CAN' : undefined,
        defects: masterRelevant ? master.authoritativeDefects : validation.normalized.defects,
      });
      validation.normalized.tt_ok = output.ttOk;
      validation.normalized.tt_ng = output.totalNg;
      validation.normalized.actual_output = output.actualOutput;
    }

    // A CAN/EP/XLBV note-only edit is not an accounting mutation. Keep the existing
    // report/child identities and historical values, while still passing through
    // authorization, capacity validation, version locking, transaction and audit.
    const canEpNoteOnly = [PROCESS_IDS.CAN,PROCESS_IDS.EP,PROCESS_IDS.XLBV].includes(normalizeProcessId(before.process_id)) &&
      Object.keys(inputPatch).every(key=>key==='note'||key==='reason'||key==='expected_updated_at'||key==='process_id') &&
      Object.prototype.hasOwnProperty.call(inputPatch, 'note');
    const allowed = canEpNoteOnly ? ['note'] : ['machine_no','product_name','note','shift','work_date','operation_type','operation_mode','total_time','actual_time','deduction_time','standard_output','standard_version_id','machine_standard_id','actual_output','tt_ok','tt_ng'];
    await createApprovedReportVersion({ reportId: Number(reportId), reason: changeReason, userId }, connection);
    const values = allowed.map((key) => gcApprovedDurationUpdates && ['total_time','actual_time','deduction_time'].includes(key) ? before[key] : validation.normalized[key]);
    // Production databases may predate production_reports.updated_by. Preserve
    // compatibility without changing schema: audit/version records still capture
    // the actor, and updated_at remains the optimistic-concurrency timestamp.
    const [updatedByColumn] = await connection.query(
      `SELECT 1 AS present
         FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'production_reports'
          AND column_name = 'updated_by'
        LIMIT 1`
    );
    const hasUpdatedBy = Array.isArray(updatedByColumn) && updatedByColumn.length > 0;
    const updateColumns = [...allowed.map((key) => `${key}=?`)];
    const updateValues = [...values];
    const xlbvExtra=xlbv.prepare({...before,...validation.normalized,process_id:before.process_id,training_percent_snapshot:before.training_percent_snapshot},before,inputPatch.extra_data);
    if(xlbvExtra){updateColumns.push('extra_data=?');updateValues.push(JSON.stringify(xlbvExtra));}
    // K1 form metadata is editable, but never accept arbitrary extra_data keys
    // that could change the process or non-product-work classification.
    if (Number(before.process_id) === 4 && Object.prototype.hasOwnProperty.call(inputPatch, 'extra_data')) {
      const { parseExtraData } = require('../../shared/productionMetricPrimitives.cjs');
      const incoming = inputPatch.extra_data;
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        throw httpError(422, 'INVALID_K1_EXTRA_DATA', 'Thông tin riêng Kiểm 1 không hợp lệ');
      }
      const extra = parseExtraData(before.extra_data, true);
      for (const key of ['press_date','press_box_shift','k1_deduction_work','deduction_work']) {
        if (!Object.prototype.hasOwnProperty.call(incoming, key)) continue;
        const raw = incoming[key];
        if (raw !== null && typeof raw !== 'string') throw httpError(422, 'INVALID_K1_EXTRA_DATA', 'Thông tin riêng Kiểm 1 phải là văn bản');
        const value = String(raw ?? '').trim();
        if (value.length > 500) throw httpError(422, 'INVALID_K1_EXTRA_DATA', 'Thông tin riêng Kiểm 1 quá dài');
        if (key === 'press_date' && value) {
          const date = new Date(value + 'T00:00:00Z');
          if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) {
            throw httpError(422, 'INVALID_K1_EXTRA_DATA', 'Ngày tháng Ép không hợp lệ');
          }
        }
        if (key === 'k1_deduction_work' || key === 'deduction_work') {
          extra.k1_deduction_work = value;
          extra.deduction_work = value;
        } else extra[key] = value;
      }
      updateColumns.push('extra_data=?');
      updateValues.push(JSON.stringify(extra));
    }
    if (gcExtra && Object.prototype.hasOwnProperty.call(inputPatch,'extra_data')) { updateColumns.push('extra_data=?'); updateValues.push(JSON.stringify(gcExtra)); }
    if (explicitK2 && Object.prototype.hasOwnProperty.call(normalizedPatch,'extra_data')) {
      updateColumns.push('extra_data=?');updateValues.push(JSON.stringify(normalizedPatch.extra_data));
    }
    if (hasUpdatedBy) {
      updateColumns.push('updated_by=?');
      updateValues.push(userId);
    }
    updateColumns.push('updated_at=GREATEST(NOW(), updated_at + INTERVAL 1 SECOND)');
    await connection.query(
      `UPDATE production_reports SET ${updateColumns.join(',')} WHERE id=?`,
      [...updateValues, Number(reportId)]
    );

    if (quantityUpdates) {
      for (const line of quantityUpdates) {
        await connection.query('UPDATE production_report_machine_lines SET ok_quantity=?,ng_quantity=?,counted_output=?,earned_standard_hours=?,defects_json=? WHERE id=? AND report_id=?',[line.ok,line.ng,line.actual,line.earned,JSON.stringify(line.defects),line.id,Number(reportId)]);
        await connection.query('DELETE FROM production_report_machine_defects WHERE machine_line_id=?',[line.id]);
        for (const d of line.defects) await connection.query('INSERT INTO production_report_machine_defects(machine_line_id,defect_type_id,defect_code,defect_name,quantity) VALUES(?,?,?,?,?)',[line.id,d.defect_type_id,d.defect_code,d.defect_name,d.quantity]);
      }
    }
    if(gcApprovedDurationUpdates){
      for(const line of gcApprovedDurationUpdates){
        const [updated]=await connection.query('UPDATE production_report_machine_lines SET machine_time_hours=?,maximum_output=? WHERE id=? AND report_id=?',
          [line.machine_time_hours,line.maximum_output,line.id,Number(reportId)]);
        if(Number(updated?.affectedRows)!==1)throw httpError(409,'MACHINE_LINE_VERSION_CONFLICT','Dòng máy đã thay đổi.');
      }
    }

    if (!canEpNoteOnly && !gcApprovedDurationUpdates) {
      await connection.query('DELETE FROM production_report_defects WHERE report_id=?', [Number(reportId)]);
      for (const item of validation.normalized.defects) {
        await connection.query('INSERT INTO production_report_defects(report_id,defect_type_id,quantity) VALUES(?,?,?)', [Number(reportId), item.defect_type_id, item.quantity]);
      }
      await connection.query('DELETE FROM production_report_deductions WHERE report_id=?', [Number(reportId)]);
      for (const item of validation.normalized.deductions) {
        await connection.query('INSERT INTO production_report_deductions(report_id,deduction_type_id,hours) VALUES(?,?,?)', [Number(reportId), item.deduction_type_id, item.hours]);
      }
    }

    const after = await loadApprovedSnapshot(Number(reportId), connection);
    const versionNo = await createApprovedReportVersion({ reportId: Number(reportId), reason: changeReason, userId }, connection);
    const changedFields = getApprovedReportChangedFields(before, after);
    if (quantityUpdates) changedFields.machine_line_quantities = {
      before: quantityUpdates.map(l=>({id:l.id,...l.before})),
      after: quantityUpdates.map(l=>({id:l.id,ok:l.ok,ng:l.ng,actual:l.actual,defects:l.defects}))
    };
    if(gcApprovedDurationUpdates?.length)changedFields.machine_line_durations={
      before:gcApprovedDurationUpdates.map(l=>({id:l.id,machine_time_hours:l.previous_machine_time_hours,maximum_output:l.previous_maximum_output})),
      after:gcApprovedDurationUpdates.map(l=>({id:l.id,machine_time_hours:l.machine_time_hours,maximum_output:l.maximum_output}))
    };
    await AuditService.logActivity({
      userId,
      action: source === 'excel' ? 'REPORT_UPDATED_FROM_EXCEL' : 'REPORT_UPDATED',
      entityType: 'approved_report',
      entityId: Number(reportId),
      description: `Cập nhật báo cáo phiên bản ${versionNo}${source === 'excel' ? ' từ Excel' : ''}`,
      metadata: { reason: changeReason, source, source_file: sourceMeta?.file || null, source_sheet: sourceMeta?.sheet || null, process_code: sourceMeta?.process_code || null, changed_fields: changedFields },
      req
    }, connection);
    return { report: after, version: versionNo, before };
  });
}

const { restoreApprovedReportVersion, normalizeVersionSnapshot, validateRestoreEventLinks, replaceApprovedChildrenFromSnapshot } =
  createApprovedReportRestoreService({
    db, withApprovedReportTransaction, approvedReportData, AuditService,
    assertProcessScope, hasPermission, createApprovedReportVersion,
    parseSnapshotJson, loadApprovedAggregateSnapshot, validateApprovedVersionSnapshot,
    assertApprovedVersionSnapshotSafe, approvedSnapshotsEqual, REPORT_FIELDS,
    MACHINE_LINE_FIELDS, timestampsEqual, httpError
  });

const { createApprovedEditGuard } = require('./approvedEditConcurrency');
const withApprovedEditConcurrency = createApprovedEditGuard();

const updateApprovedReportSafe = withApprovedEditConcurrency(updateApprovedReport, 'Cập nhật báo cáo đã duyệt');
const restoreApprovedReportVersionSafe = withApprovedEditConcurrency(restoreApprovedReportVersion, 'Khôi phục phiên bản báo cáo');

module.exports = { updateApprovedReport: updateApprovedReportSafe, loadApprovedSnapshot, restoreApprovedReportVersion: restoreApprovedReportVersionSafe, normalizeVersionSnapshot, validateRestoreEventLinks, replaceApprovedChildrenFromSnapshot };
