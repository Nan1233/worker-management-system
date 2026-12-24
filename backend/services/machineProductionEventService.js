const { invalidateDashboardCache } = require('./dashboardSummaryCache');
const getDb = () => require('../config/db');
const getAuditService = () => require('./auditService');
const { createStandardResolver } = require('./standardResolutionService');
const { calculateProductionOutput } = require('../../shared/productionOutput.cjs');
const { getGcMachineRule } = require('./factoryMachineRuleService');
const { assertProcessScope } = require('./processAuthorizationService');
const { storedStandardSource } = require('../utils/standardSourceCode');



function eventError(status, code, message, details = null) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.isPublic = true;
  if (details) error.details = details;
  return error;
}

async function rollbackEventTransaction(connection, error) {
  try { await connection.rollback(); }
  catch (rollbackError) {
    error.rollbackFailed = true;
    console.error('MACHINE_EVENT_ROLLBACK_FAILED', {
      originalCode: error?.code || null,
      rollbackCode: rollbackError?.code || null
    });
  }
}

function isoDate(value) {
  const text = value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`
    : String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw eventError(422, 'INVALID_WORK_DATE', 'Ngày sản xuất không hợp lệ');
  return text;
}

function normalizeShift(value) {
  const shift = String(value || '').trim();
  if (!shift) throw eventError(422, 'SHIFT_REQUIRED', 'Thiếu ca sản xuất');
  return shift;
}

function positiveHours(value, field = 'machine_time_hours') {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw eventError(422, 'INVALID_MACHINE_TIME', `${field} phải là số dương`);
  return number;
}

function nonNegativeInteger(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || !Number.isInteger(number)) {
    throw eventError(422, 'INVALID_QUANTITY', `${field} phải là số nguyên không âm`);
  }
  return number;
}

function isSharedEventManaged(processCode, machineCode, machine = null) {
  return String(processCode || '').trim().toUpperCase() === 'GC'
    && Number(machine?.max_workers_per_machine) === 2;
}

function q(executor, sql, params = []) {
  if (executor?.promise) return executor.promise().query(sql, params).then(([rows]) => rows);
  const ctor = String(executor?.constructor?.name || '');
  if (ctor.includes('Promise')) return executor.query(sql, params).then(([rows]) => rows);
  return new Promise((resolve, reject) => {
    executor.query(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
  });
}

async function assertActorProcessScope(executor, actor, processId) {
  try {
    await assertProcessScope(actor, processId, { executor, action: 'MACHINE_EVENT_MANAGE' });
    return true;
  } catch (error) {
    if (error?.code === 'PROCESS_SCOPE_FORBIDDEN') {
      throw eventError(403, error.code, error.message, error.details);
    }
    throw error;
  }
}

async function loadEventContext(executor, { processId, machineId = null, machineCode = null, productCode, workDate }) {
  const processRows = await q(executor, `SELECT id, process_code, process_name FROM processes WHERE id=? AND status='active' LIMIT 2`, [Number(processId)]);
  if (processRows.length !== 1) throw eventError(422, 'PROCESS_NOT_FOUND', 'Công đoạn không hợp lệ');
  const process = processRows[0];
  const mId = Number(machineId) || null;
  const mCode = String(machineCode || '').trim();
  const machineRows = await q(executor, `SELECT id, process_id, machine_code, COALESCE(max_workers_per_machine,1) max_workers_per_machine,
      COALESCE(is_automatic,0) is_automatic, COALESCE(output_basis,'PRODUCT') output_basis
      FROM machines WHERE process_id=? AND status='active'
      AND (? IS NULL OR id=?) AND (?='' OR UPPER(TRIM(machine_code))=UPPER(?)) LIMIT 2`,
      [Number(processId), mId, mId, mCode, mCode]);
  if (machineRows.length !== 1) throw eventError(422, 'MACHINE_NOT_FOUND', 'Máy không tồn tại hoặc không thuộc công đoạn');
  const machine = machineRows[0];
  if (!isSharedEventManaged(process.process_code, machine.machine_code, machine)) {
    throw eventError(422, 'MACHINE_EVENT_NOT_REQUIRED', 'Máy này không thuộc nhóm shared-machine event-managed');
  }
  const resolver = createStandardResolver({ query: (sql, params=[]) => q(executor, sql, params) });
  const resolved = await resolver.resolveStandard({
    processId: Number(process.id), productCode: String(productCode || '').trim(), machineId: Number(machine.id), machineCode: machine.machine_code, workDate: isoDate(workDate)
  });
  return { process, machine, resolved };
}

async function authoritativeDefects(executor, processId, defects) {
  const items = Array.isArray(defects) ? defects : [];
  const result = [];
  for (const raw of items) {
    const defectId = Number(raw?.defect_type_id || raw?.defect_id) || null;
    const defectCode = String(raw?.defect_code || '').trim();
    const rows = defectId
      ? await q(executor, `SELECT id, defect_code, defect_name FROM defect_types WHERE id=? AND process_id=? AND status='active' LIMIT 2`, [defectId, Number(processId)])
      : await q(executor, `SELECT id, defect_code, defect_name FROM defect_types WHERE UPPER(TRIM(defect_code))=UPPER(?) AND process_id=? AND status='active' LIMIT 2`, [defectCode, Number(processId)]);
    if (rows.length !== 1) throw eventError(422, 'DEFECT_NOT_FOUND', `Loại NG ${defectCode || defectId || '-'} không hợp lệ`);
    const quantity = nonNegativeInteger(raw?.quantity || 0, 'quantity');
    if (quantity <= 0) continue;
    const responsibleWorkerId = Number(raw?.responsible_worker_id);
    if (!Number.isInteger(responsibleWorkerId) || responsibleWorkerId <= 0) {
      throw eventError(422, 'DEFECT_RESPONSIBLE_WORKER_REQUIRED', 'Mỗi NG vật lý phải có công nhân chịu trách nhiệm');
    }
    result.push({
      defect_type_id: Number(rows[0].id), defect_code: rows[0].defect_code, defect_name: rows[0].defect_name,
      quantity, responsible_worker_id: responsibleWorkerId
    });
  }
  return result;
}

async function participantRows(executor, eventId) {
  return q(executor, `SELECT * FROM (
    SELECT 'temp' source, ml.id machine_line_id, r.id report_id, r.worker_id, r.status report_status,
           r.process_id, r.work_date, r.shift, ml.machine_id, ml.machine_code, ml.product_code,
           ml.counted_output credited_output, ml.machine_time_hours participation_time_hours
      FROM production_temp_machine_lines ml JOIN production_reports_temp r ON r.id=ml.temp_report_id
     WHERE ml.machine_event_id=?
    UNION ALL
    SELECT 'approved' source, ml.id machine_line_id, r.id report_id, r.worker_id, r.status report_status,
           r.process_id, r.work_date, r.shift, ml.machine_id, ml.machine_code, ml.product_code,
           ml.counted_output credited_output, ml.machine_time_hours participation_time_hours
      FROM production_report_machine_lines ml JOIN production_reports r ON r.id=ml.report_id
     WHERE ml.machine_event_id=?
  ) x ORDER BY worker_id, source, machine_line_id`, [Number(eventId), Number(eventId)]);
}

async function assertParticipantLimit(executor, event) {
  const rows = await participantRows(executor, event.id);
  const workers = new Set(rows.map((row) => Number(row.worker_id)).filter(Boolean));
  const machineRows = await q(executor, `SELECT machine_code,max_workers_per_machine,is_automatic,output_basis FROM machines WHERE id=? LIMIT 1`, [Number(event.machine_id)]);
  const rule = getGcMachineRule(event.machine_code, machineRows[0] || null);
  if (workers.size > rule.maxWorkers) throw eventError(422, 'MACHINE_WORKER_LIMIT_EXCEEDED', `Máy ${event.machine_code} chỉ cho phép tối đa ${rule.maxWorkers} người trong cùng ngày/ca`);
  return { rows, workerIds: [...workers], maxWorkers: rule.maxWorkers };
}

async function assertEventDefectWorkers(executor, eventId, defects = null) {
  const participants = await participantRows(executor, eventId);
  const participantIds = new Set(participants.map((row) => Number(row.worker_id)).filter(Boolean));
  const rows = defects || await q(executor, `SELECT responsible_worker_id,quantity FROM machine_production_event_defects WHERE machine_event_id=?`, [Number(eventId)]);
  for (const defect of rows) {
    if (!participantIds.has(Number(defect.responsible_worker_id))) {
      throw eventError(422, 'DEFECT_WORKER_NOT_PARTICIPANT', 'Công nhân chịu trách nhiệm NG phải tham gia production event');
    }
  }
  return participants;
}

async function loadEvent(executor, id, { lock = false } = {}) {
  const rows = await q(executor, `SELECT e.*, p.process_code, p.process_name
    FROM machine_production_events e JOIN processes p ON p.id=e.process_id
    WHERE e.id=? ${lock ? 'FOR UPDATE' : ''}`, [Number(id)]);
  if (!rows[0]) throw eventError(404, 'MACHINE_EVENT_NOT_FOUND', 'Không tìm thấy production event');
  return rows[0];
}

async function lockTempLines(executor, tempLineIds = []) {
  const ids = [...new Set((Array.isArray(tempLineIds) ? tempLineIds : []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(',');
  const rows = await q(executor, `SELECT ml.id, ml.machine_event_id, ml.machine_id, ml.machine_code, ml.product_code,
       r.id report_id, r.worker_id, r.process_id, r.work_date, r.shift, r.status,
       p.process_code, r.extra_data
     FROM production_temp_machine_lines ml
     JOIN production_reports_temp r ON r.id=ml.temp_report_id
     LEFT JOIN processes p ON p.id=r.process_id
     WHERE ml.id IN (${placeholders}) ORDER BY ml.id FOR UPDATE`, ids);
  if (rows.length !== ids.length) throw eventError(422, 'MACHINE_LINE_NOT_FOUND', 'Có dòng máy chờ duyệt không tồn tại');
  const { parseExtraData } = require('../../shared/productionMetricPrimitives.cjs');
  if (rows.some(row => !row.process_code
    || String(row.process_code).trim().toUpperCase() === 'XLBV'
    || Object.prototype.hasOwnProperty.call(parseExtraData(row.extra_data, true), 'xlbv_mapping_v1'))) {
    throw eventError(422, 'XLBV_MACHINE_EVENT_LINK_FORBIDDEN', 'Không liên kết production event vào báo cáo XLBV hoặc báo cáo không xác định công đoạn');
  }
  return rows;
}

function assertTempLinesMatchEvent(rows, event) {
  for (const row of rows) {
    const same = Number(row.process_id) === Number(event.process_id)
      && String(row.machine_code || '').trim().toUpperCase() === String(event.machine_code || '').trim().toUpperCase()
      && String(row.product_code || '').trim().toUpperCase() === String(event.product_code || '').trim().toUpperCase()
      && isoDate(row.work_date) === isoDate(event.work_date)
      && String(row.shift || '').trim().toUpperCase() === String(event.shift || '').trim().toUpperCase();
    if (!same) throw eventError(422, 'MACHINE_EVENT_DIMENSION_MISMATCH', `Dòng máy #${row.id} không khớp công đoạn/máy/sản phẩm/ngày/ca của event`);
  }
}

async function attachLockedTempLines(executor, event, rows) {
  if (!rows.length) return;
  for (const row of rows) {
    const linkedId = Number(row.machine_event_id) || 0;
    if (linkedId && linkedId !== Number(event.id)) {
      throw eventError(409, 'MACHINE_LINE_ALREADY_LINKED', `Dòng máy #${row.id} đã liên kết production event #${linkedId}`);
    }
    if (!linkedId && ['approved', 'deleted', 'rejected'].includes(String(row.status).toLowerCase())) {
      throw eventError(409, 'MACHINE_LINE_NOT_PENDING', `Dòng máy #${row.id} không còn chờ duyệt`);
    }
  }
  const ids = rows.map(row => Number(row.id));
  const placeholders = ids.map(() => '?').join(',');
  await q(executor, `UPDATE production_temp_machine_lines SET machine_event_id=? WHERE id IN (${placeholders})`, [Number(event.id), ...ids]);
  await assertParticipantLimit(executor, event);
}

async function linkTempLines(executor, event, tempLineIds) {
  const rows = await lockTempLines(executor, tempLineIds);
  assertTempLinesMatchEvent(rows, event);
  await attachLockedTempLines(executor, event, rows);
}

function calculateEventPhysical({ physicalOkQuantity, defects, machineTimeHours, standardOutput }) {
  const ok = nonNegativeInteger(physicalOkQuantity || 0, 'physical_ok_quantity');
  // Physical output counts every NG defect, including KQD.
  const output = calculateProductionOutput({ ok, defects });
  return {
    physicalOkQuantity: ok,
    physicalNgQuantity: output.totalNg,
    physicalCountedOutput: output.actualOutput,
    physicalTotalOutput: ok + output.totalNg,
    // Legacy required schema field records the policy actually used for NEW
    // physical truth. KQD is included by calculateProductionOutput; this is
    // not a master-data flag or a fallback for an unknown historical value.
    excludeKqdFromTtSnapshot: 0,
    machineTimeHours: positiveHours(machineTimeHours),
    maximumOutput: Number(standardOutput) * positiveHours(machineTimeHours)
  };
}

// Legacy standalone requests have no pending line to identify a physical run.
// Retain their dimension guard and serialize the check under the machine lock.
async function assertUniquePhysicalEvent(executor, { processId, machineId, productCode, workDate, shift, excludeEventId = 0 }) {
  await q(executor, 'SELECT id FROM machines WHERE id=? FOR UPDATE', [Number(machineId)]);
  const rows = await q(executor, `SELECT id FROM machine_production_events
    WHERE process_id=? AND machine_id=? AND work_date=? AND shift=?
      AND UPPER(TRIM(product_code))=UPPER(TRIM(?))
      AND status IN ('pending','approved') AND id<>?
    LIMIT 2 FOR UPDATE`, [
    Number(processId), Number(machineId), isoDate(workDate), normalizeShift(shift),
    String(productCode || '').trim(), Number(excludeEventId) || 0
  ]);
  if (rows.length) {
    throw eventError(409, 'MACHINE_EVENT_ALREADY_EXISTS',
      'Máy/sản phẩm/ngày/ca đã có production event; hãy sửa event hiện có thay vì ghi sản lượng lần nữa',
      { event_ids: rows.map(row => Number(row.id)) });
  }
}

// Physical deduction belongs to the authorized event writer, never to a participant.
const {netHours:gcNetHours,updatePhysicalDeduction}=require('../models/gcAccountingModel');
function explicitPhysicalDeduction(data) {
  return Object.prototype.hasOwnProperty.call(data||{},'physical_deduction_hours');
}
async function createEvent({ actor, data, req = null }) {
  const connection = await getDb().promise().getConnection();
  let commitAttempted = false;
  let discardConnection = false;
  try {
    await connection.beginTransaction();
    const workDate = isoDate(data.work_date);
    const shift = normalizeShift(data.shift);
    const ctx = await loadEventContext(connection, { processId:data.process_id, machineId:data.machine_id, machineCode:data.machine_code, productCode:data.product_code, workDate });
    await assertActorProcessScope(connection, actor, ctx.process.id);
    const requestedLines = data.temp_machine_line_ids;
    if (requestedLines != null && (!Array.isArray(requestedLines)
      || requestedLines.some(id => !Number.isSafeInteger(Number(id)) || Number(id) <= 0))) {
      throw eventError(422, 'MACHINE_LINE_IDS_INVALID', 'ID dòng máy phải là số nguyên dương');
    }
    let lines = [];
    if (requestedLines?.length) {
      lines = await lockTempLines(connection, requestedLines);
      assertTempLinesMatchEvent(lines, {
        process_id: ctx.process.id, machine_code: ctx.machine.machine_code,
        product_code: ctx.resolved.productCode, work_date: workDate, shift
      });
      // The locked pending line carries the run identity even when a product repeats.
      const linkedIds = new Set(lines.map(line => Number(line.machine_event_id) || 0));
      if (!(linkedIds.size === 1 && linkedIds.has(0))) {
        if (linkedIds.size !== 1) {
          throw eventError(409, 'MACHINE_LINE_ALREADY_LINKED', 'Các dòng máy đã liên kết event khác nhau hoặc chỉ liên kết một phần');
        }
        const [eventId] = linkedIds;
        if(explicitPhysicalDeduction(data)){
          const existing=await loadEvent(connection,eventId,{lock:true});
          const requested=data.physical_deduction_hours;
          gcNetHours(existing.machine_time_hours,requested,99999999.9999);
          if((existing.physical_deduction_hours==null)!==(requested===null) ||
             (requested!==null && Number(existing.physical_deduction_hours)!==Number(requested)))
            throw eventError(409,'MACHINE_EVENT_VERSION_CONFLICT','Khấu trừ event đã tồn tại; hãy sửa qua phiên bản event');
        }
        commitAttempted = true;
    await connection.commit();
        return readCommittedEvent(eventId, actor);
      }
    } else {
      await assertUniquePhysicalEvent(connection, { processId: ctx.process.id, machineId: ctx.machine.id, productCode: ctx.resolved.productCode, workDate, shift });
    }
    const defects = await authoritativeDefects(connection, ctx.process.id, data.defects);
    const calc = calculateEventPhysical({ physicalOkQuantity:data.physical_ok_quantity, defects, machineTimeHours:data.machine_time_hours, standardOutput:ctx.resolved.standardOutput });
    const physicalDeduction=explicitPhysicalDeduction(data)?data.physical_deduction_hours:null;
    if(Number(ctx.process.id)===1)gcNetHours(calc.machineTimeHours,physicalDeduction,99999999.9999);
    else if(explicitPhysicalDeduction(data))throw eventError(422,'GC_EVENT_SCOPE_INVALID','Khấu trừ vật lý này chỉ áp dụng Gia công');
    const [insert] = await connection.query(`INSERT INTO machine_production_events
      (process_id,machine_id,machine_code,product_code,work_date,shift,physical_ok_quantity,physical_ng_quantity,
       physical_counted_output,physical_total_output,machine_time_hours,maximum_output,standard_output,standard_version_id,
       machine_standard_id,standard_source,exclude_kqd_from_tt_snapshot,status,created_by,updated_by)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`, [
      ctx.process.id,ctx.machine.id,ctx.machine.machine_code,ctx.resolved.productCode,workDate,shift,
      calc.physicalOkQuantity,calc.physicalNgQuantity,calc.physicalCountedOutput,calc.physicalTotalOutput,calc.machineTimeHours,calc.maximumOutput,
      ctx.resolved.standardOutput,ctx.resolved.standardVersionId,ctx.resolved.machineStandardId,storedStandardSource(ctx.resolved.source),
      calc.excludeKqdFromTtSnapshot,Number(actor.id),Number(actor.id)
    ]);
    if(Number(ctx.process.id)===1 && explicitPhysicalDeduction(data))
      await updatePhysicalDeduction(connection,Number(insert.insertId),physicalDeduction);
    const event = await loadEvent(connection, insert.insertId, { lock:true });
    await attachLockedTempLines(connection, event, lines);
    const participants = await participantRows(connection, event.id);
    const participantIds = new Set(participants.map((row)=>Number(row.worker_id)));
    for (const defect of defects) {
      if (!participantIds.has(defect.responsible_worker_id)) throw eventError(422,'DEFECT_WORKER_NOT_PARTICIPANT','Công nhân chịu trách nhiệm NG phải là participant của event');
      await connection.query(`INSERT INTO machine_production_event_defects(machine_event_id,defect_type_id,defect_code,defect_name,quantity,responsible_worker_id)
        VALUES(?,?,?,?,?,?)`, [event.id,defect.defect_type_id,defect.defect_code,defect.defect_name,defect.quantity,defect.responsible_worker_id]);
    }
    await getAuditService().logActivity({userId:actor.id,action:'MACHINE_EVENT_CREATED',entityType:'machine_production_event',entityId:event.id,
      description:`Tạo production event máy ${event.machine_code} / ${event.product_code}`,metadata:{physical_counted_output:calc.physicalCountedOutput,...(Number(ctx.process.id)===1?{physical_deduction_hours:physicalDeduction}:{}),participant_count:new Set(participants.map((r)=>Number(r.worker_id))).size},req }, connection);
    commitAttempted = true;
    await connection.commit();
    try { invalidateDashboardCache(); } catch (error) { console.error('MACHINE_EVENT_POST_COMMIT_CACHE_FAILED', error); }
    return readCommittedEvent(event.id, actor);
  } catch (error) { if (commitAttempted) {
      discardConnection = true;
      const conflict = eventError(409, 'MACHINE_EVENT_COMMIT_OUTCOME_UNKNOWN', 'Chưa xác nhận được kết quả COMMIT event; hãy kiểm tra trạng thái trước khi thử lại.');
      conflict.cause = error;
      throw conflict;
    }
    await rollbackEventTransaction(connection, error);
    if (error.rollbackFailed) {
      discardConnection = true;
      const conflict = eventError(409, 'MACHINE_EVENT_ROLLBACK_UNCONFIRMED', 'Chưa xác nhận được ROLLBACK event; hãy kiểm tra trạng thái trước khi thử lại.');
      conflict.cause = error;
      throw conflict;
    }
    throw error; }
  finally { if (discardConnection || connection.__ktcTransactionOutcomeUnknown) {
      if (typeof connection.destroy === 'function') connection.destroy();
    } else connection.release(); }
}

function assertExpectedEventVersion(event, expectedUpdatedAt) {
  if (expectedUpdatedAt === undefined || expectedUpdatedAt === null || String(expectedUpdatedAt).trim() === '') {
    throw eventError(409, 'MACHINE_EVENT_VERSION_REQUIRED', 'Thiếu phiên bản event; hãy tải lại trước khi sửa');
  }
  // Compare timestamps at the precision actually supplied by the DB. A
  // malformed or stale token must fail closed; never silently accept it.
  const parse = (value) => {
    if (value instanceof Date) return value.getTime();
    const raw = String(value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?$/.test(raw)) return NaN;
    const iso = raw.replace(' ', 'T');
    return Date.parse(/(?:Z|[+-]\\d{2}:?\\d{2})$/.test(iso) ? iso : iso + 'Z');
  };
  const expected = parse(expectedUpdatedAt);
  const current = parse(event.updated_at);
  if (!Number.isFinite(expected) || !Number.isFinite(current) || expected !== current) {
    throw eventError(409, 'MACHINE_EVENT_VERSION_CONFLICT', 'Event đã thay đổi; hãy tải lại dữ liệu trước khi sửa');
  }
}

async function updateEvent({ id, actor, patch, req = null }) {
  const connection=await getDb().promise().getConnection();
  let commitAttempted = false;
  let discardConnection = false;
  try {
    await connection.beginTransaction();
    const before = await loadEvent(connection, id, {lock:true});
    await assertActorProcessScope(connection, actor, before.process_id);
    assertExpectedEventVersion(before, patch?.expected_updated_at);
    if (String(before.status).toLowerCase()==='approved' && ['process_id','machine_id','machine_code','product_code','work_date','shift'].some((k)=>Object.prototype.hasOwnProperty.call(patch||{},k))) {
      throw eventError(422,'APPROVED_EVENT_DIMENSIONS_IMMUTABLE','Không đổi công đoạn/máy/sản phẩm/ngày/ca của event đã duyệt');
    }
    const dimensionsChanged=['process_id','machine_id','machine_code','product_code','work_date','shift'].some((k)=>Object.prototype.hasOwnProperty.call(patch||{},k) && String(patch[k]??'')!==String(before[k]??''));
    const linked=await participantRows(connection,before.id);
    if(dimensionsChanged && linked.length) throw eventError(422,'EVENT_DIMENSION_CHANGE_WITH_PARTICIPANTS','Không đổi dimensions khi event đã có participant; hãy tạo event mới');
    const { expected_updated_at: _expectedVersion, ...safePatch } = patch || {};
    const resulting={...before,...safePatch};
    const ctx=await loadEventContext(connection,{processId:resulting.process_id,machineId:resulting.machine_id,machineCode:resulting.machine_code,productCode:resulting.product_code,workDate:resulting.work_date});
    if (dimensionsChanged) await assertUniquePhysicalEvent(connection, { processId: ctx.process.id, machineId: ctx.machine.id, productCode: ctx.resolved.productCode, workDate: resulting.work_date, shift: resulting.shift, excludeEventId: before.id });
    const defects=Object.prototype.hasOwnProperty.call(patch||{},'defects')
      ? await authoritativeDefects(connection,ctx.process.id,patch.defects)
      : await q(connection,`SELECT defect_type_id,defect_code,defect_name,quantity,responsible_worker_id FROM machine_production_event_defects WHERE machine_event_id=? ORDER BY id`,[before.id]);
    const calc=calculateEventPhysical({physicalOkQuantity:resulting.physical_ok_quantity,defects,machineTimeHours:resulting.machine_time_hours,standardOutput:ctx.resolved.standardOutput});
    const physicalDeduction=explicitPhysicalDeduction(patch)?patch.physical_deduction_hours:(before.physical_deduction_hours??null);
    if(Number(ctx.process.id)===1)gcNetHours(calc.machineTimeHours,physicalDeduction,99999999.9999);
    else if(explicitPhysicalDeduction(patch))throw eventError(422,'GC_EVENT_SCOPE_INVALID','Khấu trừ vật lý này chỉ áp dụng Gia công');
    if(linked.length){const participantIds=new Set(linked.map((r)=>Number(r.worker_id)));for(const d of defects)if(!participantIds.has(Number(d.responsible_worker_id)))throw eventError(422,'DEFECT_WORKER_NOT_PARTICIPANT','Công nhân chịu trách nhiệm NG phải tham gia event');}
    // Some schemas store timestamps at second precision. Advance the version
    // even when two saves arrive within the same second.
    await connection.query(`UPDATE machine_production_events SET process_id=?,machine_id=?,machine_code=?,product_code=?,work_date=?,shift=?,
      physical_ok_quantity=?,physical_ng_quantity=?,physical_counted_output=?,physical_total_output=?,machine_time_hours=?,maximum_output=?,
      standard_output=?,standard_version_id=?,machine_standard_id=?,standard_source=?,updated_by=?,updated_at=GREATEST(NOW(), updated_at + INTERVAL 1 SECOND) WHERE id=?`,[
      ctx.process.id,ctx.machine.id,ctx.machine.machine_code,ctx.resolved.productCode,isoDate(resulting.work_date),normalizeShift(resulting.shift),calc.physicalOkQuantity,calc.physicalNgQuantity,
      calc.physicalCountedOutput,calc.physicalTotalOutput,calc.machineTimeHours,calc.maximumOutput,ctx.resolved.standardOutput,ctx.resolved.standardVersionId,
      ctx.resolved.machineStandardId,storedStandardSource(ctx.resolved.source),Number(actor.id),before.id]);
    if(Number(ctx.process.id)===1 && explicitPhysicalDeduction(patch))
      await updatePhysicalDeduction(connection,Number(before.id),physicalDeduction);
    if(Object.prototype.hasOwnProperty.call(patch||{},'defects')){
      await connection.query('DELETE FROM machine_production_event_defects WHERE machine_event_id=?',[before.id]);
      for(const d of defects) await connection.query(`INSERT INTO machine_production_event_defects(machine_event_id,defect_type_id,defect_code,defect_name,quantity,responsible_worker_id) VALUES(?,?,?,?,?,?)`,[before.id,d.defect_type_id,d.defect_code,d.defect_name,d.quantity,d.responsible_worker_id]);
    }
    await getAuditService().logActivity({userId:actor.id,action:'MACHINE_EVENT_UPDATED',entityType:'machine_production_event',entityId:before.id,description:`Cập nhật production event #${before.id}`,metadata:{physical_counted_output:calc.physicalCountedOutput,...(Number(ctx.process.id)===1?{reason:typeof patch.reason==='string'?patch.reason.trim().slice(0,500):null,previous_physical_deduction_hours:before.physical_deduction_hours??null,physical_deduction_hours:physicalDeduction}:{})},req},connection);
    commitAttempted = true;
    await connection.commit();
    try { invalidateDashboardCache(); } catch (error) { console.error('MACHINE_EVENT_POST_COMMIT_CACHE_FAILED', error); }
    return readCommittedEvent(before.id,actor);
  }catch(error){if (commitAttempted) {
      discardConnection = true;
      const conflict = eventError(409, 'MACHINE_EVENT_COMMIT_OUTCOME_UNKNOWN', 'Chưa xác nhận được kết quả COMMIT event; hãy kiểm tra trạng thái trước khi thử lại.');
      conflict.cause = error;
      throw conflict;
    }
    await rollbackEventTransaction(connection, error);
    if (error.rollbackFailed) {
      discardConnection = true;
      const conflict = eventError(409, 'MACHINE_EVENT_ROLLBACK_UNCONFIRMED', 'Chưa xác nhận được ROLLBACK event; hãy kiểm tra trạng thái trước khi thử lại.');
      conflict.cause = error;
      throw conflict;
    }
    throw error;}finally{if (discardConnection || connection.__ktcTransactionOutcomeUnknown) {
      if (typeof connection.destroy === 'function') connection.destroy();
    } else connection.release();}
}

async function linkParticipants({ id, actor, tempMachineLineIds, req = null }) {
  const connection=await getDb().promise().getConnection();
  let commitAttempted = false;
  let discardConnection = false;
  try{await connection.beginTransaction();const event=await loadEvent(connection,id,{lock:true});await assertActorProcessScope(connection,actor,event.process_id);await linkTempLines(connection,event,tempMachineLineIds);
    await assertEventDefectWorkers(connection,event.id);
    await getAuditService().logActivity({userId:actor.id,action:'MACHINE_EVENT_PARTICIPANTS_LINKED',entityType:'machine_production_event',entityId:event.id,description:`Liên kết participant cho event #${event.id}`,metadata:{temp_machine_line_ids:tempMachineLineIds},req},connection);
    commitAttempted = true;
    await connection.commit();try { invalidateDashboardCache(); } catch (error) { console.error('MACHINE_EVENT_POST_COMMIT_CACHE_FAILED', error); }return readCommittedEvent(event.id,actor);}catch(error){if (commitAttempted) {
      discardConnection = true;
      const conflict = eventError(409, 'MACHINE_EVENT_COMMIT_OUTCOME_UNKNOWN', 'Chưa xác nhận được kết quả COMMIT event; hãy kiểm tra trạng thái trước khi thử lại.');
      conflict.cause = error;
      throw conflict;
    }
    await rollbackEventTransaction(connection, error);
    if (error.rollbackFailed) {
      discardConnection = true;
      const conflict = eventError(409, 'MACHINE_EVENT_ROLLBACK_UNCONFIRMED', 'Chưa xác nhận được ROLLBACK event; hãy kiểm tra trạng thái trước khi thử lại.');
      conflict.cause = error;
      throw conflict;
    }
    throw error;}finally{if (discardConnection || connection.__ktcTransactionOutcomeUnknown) {
      if (typeof connection.destroy === 'function') connection.destroy();
    } else connection.release();}
}

async function approveEvent({ id, actor, req = null }) {
  const connection=await getDb().promise().getConnection();
  let commitAttempted = false;
  let discardConnection = false;
  try{await connection.beginTransaction();const event=await loadEvent(connection,id,{lock:true});await assertActorProcessScope(connection,actor,event.process_id);
    // FOR UPDATE serializes approvals of the same physical event. A second
    // approval must not write another transition or audit an additional run.
    if (String(event.status || '').toLowerCase() !== 'pending') {
      throw eventError(409, 'MACHINE_EVENT_ALREADY_REVIEWED', 'Production event đã được duyệt hoặc không còn chờ duyệt');
    }
    const participantInfo=await assertParticipantLimit(connection,event);
    if(!participantInfo.workerIds.length) throw eventError(422,'MACHINE_EVENT_PARTICIPANTS_REQUIRED','Event phải có ít nhất một worker participant trước khi duyệt');
    await assertEventDefectWorkers(connection,event.id);
    const defectRows=await q(connection,'SELECT quantity FROM machine_production_event_defects WHERE machine_event_id=?',[event.id]);
    const defectTotal=defectRows.reduce((s,r)=>s+Number(r.quantity||0),0);
    if(defectTotal!==Number(event.physical_ng_quantity||0)) throw eventError(422,'MACHINE_EVENT_DEFECT_TOTAL_MISMATCH','Tổng NG event không khớp chi tiết NG');
    const [transition] = await connection.query(`UPDATE machine_production_events SET status='approved',updated_by=?,updated_at=GREATEST(NOW(), updated_at + INTERVAL 1 SECOND) WHERE id=? AND status='pending'`,[Number(actor.id),event.id]);
    if (Number(transition.affectedRows) !== 1) {
      throw eventError(409, 'MACHINE_EVENT_ALREADY_REVIEWED', 'Production event đã được duyệt đồng thời');
    }
    await getAuditService().logActivity({userId:actor.id,action:'MACHINE_EVENT_APPROVED',entityType:'machine_production_event',entityId:event.id,description:`Duyệt production event #${event.id}`,metadata:{participant_count:participantInfo.workerIds.length},req},connection);
    commitAttempted = true;
    await connection.commit();try { invalidateDashboardCache(); } catch (error) { console.error('MACHINE_EVENT_POST_COMMIT_CACHE_FAILED', error); }return readCommittedEvent(event.id,actor);}catch(error){if (commitAttempted) {
      discardConnection = true;
      const conflict = eventError(409, 'MACHINE_EVENT_COMMIT_OUTCOME_UNKNOWN', 'Chưa xác nhận được kết quả COMMIT event; hãy kiểm tra trạng thái trước khi thử lại.');
      conflict.cause = error;
      throw conflict;
    }
    await rollbackEventTransaction(connection, error);
    if (error.rollbackFailed) {
      discardConnection = true;
      const conflict = eventError(409, 'MACHINE_EVENT_ROLLBACK_UNCONFIRMED', 'Chưa xác nhận được ROLLBACK event; hãy kiểm tra trạng thái trước khi thử lại.');
      conflict.cause = error;
      throw conflict;
    }
    throw error;}finally{if (discardConnection || connection.__ktcTransactionOutcomeUnknown) {
      if (typeof connection.destroy === 'function') connection.destroy();
    } else connection.release();}
}

// Readback is deliberately outside the transaction error path (returned promise).
async function readCommittedEvent(id, actor) {
  try {
    return await getEvent(id, actor);
  } catch (error) {
    const conflict = eventError(409, 'MACHINE_EVENT_COMMITTED_READ_FAILED', 'Event đã COMMIT nhưng chưa tải lại được; hãy tải lại dữ liệu, không gửi lại thao tác.', { event_id: id, committed: true });
    conflict.cause = error;
    throw conflict;
  }
}

async function getEvent(id, actor) {
  const runtimeDb=getDb();const event=await loadEvent(runtimeDb,id);await assertActorProcessScope(runtimeDb,actor,event.process_id);
  const [defects,participants]=await Promise.all([q(runtimeDb,'SELECT * FROM machine_production_event_defects WHERE machine_event_id=? ORDER BY id',[event.id]),participantRows(runtimeDb,event.id)]);
  return {...event,defects,participants};
}

async function listEvents({ actor, filters = {} }) {
  const role=String(actor?.role||'').toLowerCase();if(!['admin','manager','lead'].includes(role)) throw eventError(403,'MACHINE_EVENT_FORBIDDEN','Không có quyền xem production event');
  const clauses=[];const params=[];
  if(filters.from){clauses.push('e.work_date>=?');params.push(isoDate(filters.from));}
  if(filters.to){clauses.push('e.work_date<=?');params.push(isoDate(filters.to));}
  if(filters.process_id){clauses.push('e.process_id=?');params.push(Number(filters.process_id));}
  if(filters.machine_id){clauses.push('e.machine_id=?');params.push(Number(filters.machine_id));}
  if(filters.status){clauses.push('e.status=?');params.push(String(filters.status));}
  if(role!=='admin'){clauses.push('EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.manager_id=? AND mp.process_id=e.process_id)');params.push(Number(actor.id));}
  return q(getDb(),`SELECT e.*,p.process_code,p.process_name FROM machine_production_events e JOIN processes p ON p.id=e.process_id ${clauses.length?'WHERE '+clauses.join(' AND '):''} ORDER BY e.work_date DESC,e.id DESC LIMIT 500`,params);
}

function normalizeBusinessCode(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, '');
}

function productCandidates(report, line) {
  const values = [
    line?.product_code,
    line?.product_name,
    report?.product_code,
    report?.product_name
  ];
  const result = [];
  for (const value of values) {
    const normalized = normalizeBusinessCode(value);
    if (normalized && !result.includes(normalized)) result.push(normalized);
  }
  return result;
}

// Per-report lookup context for assertApprovedEventForTempLine. A Cloudflare Worker invocation is capped
// at 50 subrequests and every SQL statement is one, so the process code, the linked events and the
// candidate-event list are read once per report instead of once per machine line.
async function prepareApprovedEventContext(executor,{report,lines}){
  const context={processCode:undefined,eventsById:new Map(),candidateRows:undefined};
  if(report.process_code!==undefined&&report.process_code!==null) context.processCode=report.process_code;
  else{
    const processRows=await q(executor,'SELECT process_code FROM processes WHERE id=? LIMIT 1',[Number(report.process_id)]);
    context.processCode=processRows[0]?.process_code;
  }
  const machineCodes=[...new Set((lines||[]).map(line=>String(line.machine_code||'').trim().toUpperCase()).filter(Boolean))];
  // Approval's machine-line read joins the master capacity in the same DB round trip.
  // Keep the fallback for callers with preloaded/legacy line objects that lack it.
  const linesCarryCapacity=(lines||[]).every(line=>Object.prototype.hasOwnProperty.call(line,'max_workers_per_machine'));
  const machines=linesCarryCapacity
    ? (lines||[]).map(line=>({machine_code:line.machine_code,max_workers_per_machine:line.max_workers_per_machine}))
    : (machineCodes.length ? await q(executor,`SELECT machine_code,max_workers_per_machine FROM machines WHERE process_id=? AND UPPER(TRIM(machine_code)) IN (${machineCodes.map(()=>'?').join(',')})`,[Number(report.process_id),...machineCodes]) : []);
  context.machineByCode=new Map((machines||[]).map(row=>[String(row.machine_code).trim().toUpperCase(),row]));
  const linkedIds=[...new Set((lines||[])
    .filter((line)=>isSharedEventManaged(context.processCode,line.machine_code,context.machineByCode.get(String(line.machine_code||'').trim().toUpperCase())))
    .map((line)=>Number(line.machine_event_id))
    .filter((id)=>Number.isInteger(id)&&id>0))];
  if(linkedIds.length){
    const rows=await q(executor,`SELECT id,process_id,machine_id,machine_code,product_code,work_date,shift,status
      FROM machine_production_events WHERE id IN (${linkedIds.map(()=>'?').join(',')})`,linkedIds);
    for(const row of rows||[]) context.eventsById.set(Number(row.id),row);
  }
  context.prefetched=true;
  return context;
}

async function lockUnclaimedApprovedEvent(executor, eventId) {
  // Lock the event and use current reads for both claims. Reusing the
  // candidate snapshot can miss a concurrent approval of an unlinked run.
  const [locked] = await q(executor, `SELECT e.id,
    (EXISTS (SELECT 1 FROM production_temp_machine_lines t WHERE t.machine_event_id=e.id LIMIT 1 FOR UPDATE)
      OR EXISTS (SELECT 1 FROM production_report_machine_lines a WHERE a.machine_event_id=e.id LIMIT 1 FOR UPDATE)) AS has_participants
    FROM machine_production_events e
    WHERE e.id=? AND e.status='approved' FOR UPDATE`, [eventId]);
  return Boolean(locked && !Number(locked.has_participants));
}

async function assertApprovedEventForTempLine(executor,{report,line,context=null}){
  let processCode;
  if(context&&context.processCode!==undefined) processCode=context.processCode;
  else{
    const processRows=await q(executor,'SELECT process_code FROM processes WHERE id=? LIMIT 1',[Number(report.process_id)]);
    processCode=processRows[0]?.process_code;
  }
  const machine = context?.machineByCode?.get(String(line.machine_code||'').trim().toUpperCase())
    || (await q(executor,`SELECT max_workers_per_machine FROM machines WHERE process_id=? AND (? IS NULL OR id=?) AND UPPER(TRIM(machine_code))=UPPER(TRIM(?)) LIMIT 1`,[Number(report.process_id),Number(line.machine_id)||null,Number(line.machine_id)||null,String(line.machine_code||'').trim()]))[0];
  if(!isSharedEventManaged(processCode,line.machine_code,machine)) return true;
  // A saved XLBV classification must never be relinked through a GC event,
  // even if the report's process identity has drifted since submission.
  const { parseExtraData } = require('../../shared/productionMetricPrimitives.cjs');
  if (Object.prototype.hasOwnProperty.call(parseExtraData(report.extra_data, true), 'xlbv_mapping_v1')) {
    throw eventError(422, 'XLBV_MACHINE_EVENT_LINK_FORBIDDEN', 'Báo cáo có mapping XLBV không được liên kết production event GC');
  }

  const processId = Number(report.process_id);
  const machineId = Number(line.machine_id) || null;
  const machineCode = String(line.machine_code || '').trim();
  const workDate = isoDate(report.work_date);
  const shift = String(report.shift || '').trim();
  const normalizedMachine = canonicalMachineNumber(machineCode);
  const normalizedProducts = productCandidates(report, line);

  let event = null;
  let eventId = Number(line.machine_event_id) || null;

  if (eventId) {
    let candidate = null;
    if (context && context.prefetched) candidate = context.eventsById.get(eventId) || null;
    else {
      const rows=await q(executor,`SELECT id,process_id,machine_id,machine_code,product_code,work_date,shift,status
        FROM machine_production_events WHERE id=? LIMIT 1`,[eventId]);
      candidate = rows[0] || null;
    }
    const candidateMachine = canonicalMachineNumber(candidate?.machine_code);
    const candidateProduct = normalizeBusinessCode(candidate?.product_code);
    const linkedMatches = candidate && String(candidate.status).toLowerCase()==='approved'
      && Number(candidate.process_id)===processId
      && (!machineId || Number(candidate.machine_id)===machineId || candidateMachine===normalizedMachine)
      && normalizedProducts.includes(candidateProduct)
      && isoDate(candidate.work_date)===workDate
      && String(candidate.shift||'').trim().toUpperCase()===shift.toUpperCase();
    if (linkedMatches) event = candidate;
    else throw eventError(422, 'MACHINE_EVENT_REQUIRED', 'Event đã liên kết phải được duyệt và khớp dòng máy worker');
  }

  if (!event) {
    // Query by indexed/simple dimensions, then perform canonical machine/product matching in JS.
    // This avoids the TiDB prepared-statement syntax failure from nested REPLACE(...)+IN(?).
    let rows;
    if (context && context.candidateRows) rows = context.candidateRows;
    else {
      rows = await q(executor,`SELECT id,process_id,machine_id,machine_code,product_code,work_date,shift,status,
        (EXISTS (SELECT 1 FROM production_temp_machine_lines t WHERE t.machine_event_id=e.id)
          OR EXISTS (SELECT 1 FROM production_report_machine_lines a WHERE a.machine_event_id=e.id)) AS has_participants
      FROM machine_production_events e
      WHERE status='approved'
        AND process_id=?
        AND work_date=?
        AND UPPER(TRIM(shift))=UPPER(TRIM(?))
      ORDER BY id DESC
      LIMIT 50`,[processId,workDate,shift]);
      if (context) context.candidateRows = rows;
    }

    const matchingRows = (rows || []).filter((candidate) => {
      const candidateMachine = canonicalMachineNumber(candidate?.machine_code);
      const candidateProduct = normalizeBusinessCode(candidate?.product_code);
      const machineMatches = candidateMachine === normalizedMachine
        || (machineId && Number(candidate?.machine_id) === machineId);
      const productMatches = normalizedProducts.includes(candidateProduct);
      return machineMatches && productMatches;
    });

    if (matchingRows.length > 1) {
      throw eventError(409,'AMBIGUOUS_MACHINE_EVENT',`Có nhiều production event đã duyệt trùng máy ${machineCode}, sản phẩm ${normalizedProducts[0] || '-'}, ngày ${workDate}, ca ${shift}; không thể tự xác định event`,{
        process_id: processId,
        machine_id: machineId,
        machine_code: machineCode,
        product_candidates: normalizedProducts,
        work_date: workDate,
        shift,
        event_ids: matchingRows.map((row)=>Number(row.id))
      });
    }

    if (matchingRows.length === 1 && !Number(matchingRows[0].has_participants)) {
      const candidate = matchingRows[0];
      if (await lockUnclaimedApprovedEvent(executor, Number(candidate.id))) {
        event = candidate;
        eventId = Number(event.id);
      }
    }
  }

  if(!event) {
    throw eventError(422,'MACHINE_EVENT_REQUIRED',`Máy ${line.machine_code} cần production event vật lý đã duyệt trước khi duyệt báo cáo worker`,{
      process_id: processId,
      machine_code: machineCode,
      machine_number: normalizedMachine,
      product_candidates: normalizedProducts,
      work_date: workDate,
      shift
    });
  }

  const eventMachineMatches = (machineId && Number(event.machine_id) === machineId)
    || canonicalMachineNumber(event.machine_code) === normalizedMachine;
  const same=String(event.status).toLowerCase()==='approved'
    && Number(event.process_id)===processId
    && eventMachineMatches
    && normalizedProducts.includes(normalizeBusinessCode(event.product_code))
    && isoDate(event.work_date)===workDate
    && String(event.shift||'').trim().toUpperCase()===shift.toUpperCase();
  if(!same) throw eventError(422,'MACHINE_EVENT_DIMENSION_MISMATCH','Production event không khớp dòng máy worker');

  if (Number(line.machine_event_id) !== Number(event.id)) {
    await q(executor,`UPDATE production_temp_machine_lines SET machine_event_id=? WHERE id=? AND temp_report_id=?`,[
      Number(event.id), Number(line.id), Number(report.id)
    ]);
    line.machine_event_id = Number(event.id);
  }
  return true;
}


 // Explicit event identity only. The worker submission caller already enforces
 // report ownership/process authorization; this check never grants event-management rights.
 async function validateGcSubmissionEvent({query,processId,workDate,shift,line,workerId=null,lock=false,excludeTempReportId=null,retainedExistingEvent=false}) {
   const raw=line.machine_event_id;
   if(raw==null)return null;
   const id=Number(raw);
   if((typeof raw!=='number'&&(typeof raw!=='string'||!/^\d+$/.test(raw)))||!Number.isSafeInteger(id)||id<=0)
     throw eventError(422,'MACHINE_EVENT_INVALID','Định danh sự kiện máy không hợp lệ');
   const rows=await query(`SELECT e.id,e.process_id,e.machine_id,e.machine_code,e.product_code,
     DATE_FORMAT(e.work_date,'%Y-%m-%d') work_date,e.shift,e.status,m.max_workers_per_machine
     FROM machine_production_events e JOIN machines m ON m.id=e.machine_id
     WHERE e.id=? AND m.process_id=e.process_id AND m.status='active' ${lock?'FOR UPDATE':''}`,[id]);
   const event=rows[0],code=value=>String(value??'').trim().toUpperCase();
   if(rows.length!==1||!event||Number(event.process_id)!==Number(processId)||
      Number(event.machine_id)!==Number(line.machine_id)||!Number(line.machine_id)||
      code(event.machine_code)!==code(line.machine_code)||code(event.product_code)!==code(line.product_code)||
      isoDate(event.work_date)!==isoDate(workDate)||!code(shift)||code(event.shift)!==code(shift)||
      Number(event.max_workers_per_machine)!==2||(code(event.status)!=='PENDING'&&!(lock&&retainedExistingEvent&&excludeTempReportId!=null&&code(event.status)==='APPROVED')))
     throw eventError(422,'MACHINE_EVENT_DIMENSION_MISMATCH','Sự kiện phải đang chờ duyệt, thuộc máy dùng chung và đúng công đoạn, sản phẩm, ngày, ca');
   if(lock){
     if(!Number.isSafeInteger(Number(workerId))||Number(workerId)<=0)throw eventError(422,'MACHINE_EVENT_INVALID','Thiếu công nhân tham gia');
     const workers=new Set([Number(workerId)]);
     for(const temp of [true,false]){
       const table=temp?'production_reports_temp':'production_reports';
       const child=temp?'production_temp_machine_lines':'production_report_machine_lines';
       const fk=temp?'temp_report_id':'report_id';
       const status=temp?"r.status NOT IN ('approved','deleted','rejected')":"r.status='approved'";
       const participants=await query(`SELECT r.worker_id FROM ${child} l JOIN ${table} r ON r.id=l.${fk}
         WHERE l.machine_event_id=? AND ${status} ${temp&&excludeTempReportId!=null?'AND r.id<>?':''} FOR UPDATE`,[id,...(temp&&excludeTempReportId!=null?[Number(excludeTempReportId)]:[])]);
       for(const row of participants)workers.add(Number(row.worker_id));
     }
     if(workers.size>2)throw eventError(422,'MACHINE_WORKER_LIMIT_EXCEEDED','Sự kiện máy đã đủ công nhân');
   }
   return id;
 }

module.exports={validateGcSubmissionEvent,eventError,isSharedEventManaged,calculateEventPhysical,assertUniquePhysicalEvent,createEvent,updateEvent,linkParticipants,approveEvent,getEvent,listEvents,assertApprovedEventForTempLine,prepareApprovedEventContext,participantRows};
