const xlbv = require("./xlbvPersistence");
'use strict';

// Dependencies are supplied by the edit facade to preserve one concurrency
// guard and avoid capturing a second pool or stale test doubles.
// Staged CAN-06: activate only with all CAN writers.
const { CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady } = require('../domain/canParticipationActivation');
async function lockCanApprovedScopes(connection, scopes) {
  await require('../models/productionTempCreateModel').lockCanParticipationKeys(scopes,connection);
}
async function checkCanApprovedScope(connection, scope) {
  return require('../domain/canCapacityTransaction').checkCanCapacity({...scope,query:async(sql,params)=>(await connection.query(sql,params))[0]});
}
function createApprovedReportRestoreService({
  db, withApprovedReportTransaction, approvedReportData, AuditService,
  assertProcessScope, hasPermission, createApprovedReportVersion,
  parseSnapshotJson, loadApprovedAggregateSnapshot, validateApprovedVersionSnapshot,
  assertApprovedVersionSnapshotSafe, approvedSnapshotsEqual, REPORT_FIELDS,
  MACHINE_LINE_FIELDS, timestampsEqual, httpError
}) {
  function normalizeVersionSnapshot(value) {
    const parsed = parseSnapshotJson(value);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.report && typeof parsed.report === 'object') {
      return {
        ...parsed.report,
        product_name: parsed.report.product_name ?? parsed.report.product_code ?? null,
        defects: Array.isArray(parsed.defects) ? parsed.defects : [],
        deductions: Array.isArray(parsed.deductions) ? parsed.deductions : []
      };
    }
    return {
      ...parsed,
      product_name: parsed.product_name ?? parsed.product_code ?? null,
      defects: Array.isArray(parsed.defects) ? parsed.defects : [],
      deductions: Array.isArray(parsed.deductions) ? parsed.deductions : []
    };
  }

  function normalizeDateValue(value) {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
  }

  function dbJson(value) {
    if (value === null || value === undefined || value === '') return null;
    return typeof value === 'string' ? value : JSON.stringify(value);
  }

  function restoreConflict(expectedUpdatedAt, current) {
    return httpError(409, 'REPORT_VERSION_CONFLICT', 'Báo cáo đã thay đổi sau khi màn hình lịch sử được mở. Hãy tải lại lịch sử trước khi khôi phục.', {
      expected_updated_at: expectedUpdatedAt,
      current_updated_at: current?.updated_at || current?.created_at || null
    });
  }

  function unsafeSnapshotError(validation) {
    const structural = validation?.issues?.some((issue) => issue.code === 'ROLLBACK_SNAPSHOT_INVALID' || issue.code === 'ROLLBACK_UNSUPPORTED_SCHEMA_VERSION');
    return httpError(
      422,
      structural ? 'ROLLBACK_SNAPSHOT_INVALID' : 'ROLLBACK_VERSION_UNSAFE',
      structural ? 'Snapshot phiên bản không hợp lệ' : 'Phiên bản báo cáo chưa đủ dữ liệu lịch sử để khôi phục an toàn',
      validation?.issues || []
    );
  }

  // Keep public helpers and transaction ownership in this service.
  function validateRestoreEventLinks(args) {
    return approvedReportData.validateRestoreEventLinks({ ...args, normalizeDateValue, httpError });
  }

  function replaceApprovedChildrenFromSnapshot(args) {
    return approvedReportData.replaceApprovedChildrenFromSnapshot({ ...args, machineLineFields: MACHINE_LINE_FIELDS, dbJson, httpError });
  }

  async function restoreApprovedReportVersion({ reportId, versionNo, reason, userId, actor, req = null, expectedUpdatedAt = null }) {
    if (!(await hasPermission(actor, 'REPORT_APPROVED_EDIT'))) {
      throw httpError(403, 'PERMISSION_DENIED', 'Bạn không có quyền khôi phục báo cáo đã duyệt');
    }
    const id = Number(reportId);
    const version = Number(versionNo);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(version) || version <= 0) {
      throw httpError(422, 'INVALID_REPORT_VERSION', 'Phiên bản báo cáo không hợp lệ');
    }
    const changeReason = String(reason || '').trim().slice(0, 500);
    if (!changeReason) throw httpError(422, 'CHANGE_REASON_REQUIRED', 'Vui lòng nhập lý do khôi phục phiên bản');

    return withApprovedReportTransaction(db, reportId, async (connection) => {
      await AuditService.ensureSchema();

      // Discover the immutable target and current scope before any parent lock.
      const [observedRows] = await connection.query('SELECT * FROM production_reports WHERE id=?', [id]);
      const observed = observedRows[0];
      if (!observed) throw httpError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo');
      await assertProcessScope(actor, observed.process_id, { executor: connection, action: 'REPORT_VERSION_RESTORE' });
      const [versionRows] = await connection.query(
        `SELECT snapshot_json
           FROM report_versions
          WHERE report_type='approved' AND report_id=? AND version_no=?
          LIMIT 1`,
        [id, version]
      );
      if (!versionRows[0]) throw httpError(404, 'REPORT_VERSION_NOT_FOUND', 'Không tìm thấy phiên bản cần khôi phục');

      const target = parseSnapshotJson(versionRows[0].snapshot_json);
      const validation = validateApprovedVersionSnapshot(target);
      if (!validation.valid) throw unsafeSnapshotError(validation);
      assertApprovedVersionSnapshotSafe(target);
      xlbv.validateStored(target.report);


      if (Number(target.report.id) !== id || Number(target.report.process_id) !== Number(observed.process_id)) {
        throw httpError(422, 'ROLLBACK_SNAPSHOT_INVALID', 'Snapshot không thuộc phạm vi báo cáo hiện tại');
      }
      let canRestoreKeys = null;
      if (participationReady(observed.process_id)) {
        const [currentLines] = await connection.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY sort_order,id',[id]);
        const targetLines = target.machineLines.map(entry=>entry.line);
        const {canIdentityKeys} = require('../domain/canCapacityTransaction');
        const oldScope = {workerId:observed.worker_id,machineLines:currentLines,identityOnly:true};
        const nextScope = {workerId:target.report.worker_id,machineLines:targetLines,identityOnly:true};
        canRestoreKeys = new Set([...canIdentityKeys(oldScope),...canIdentityKeys(nextScope)]);
        await lockCanApprovedScopes(connection,[oldScope,nextScope]);
      }
      if (Number(observed.process_id) === 1) {
        const workers = [...new Set([Number(observed.worker_id), Number(target.report.worker_id)])].sort((a,b)=>a-b);
        if (workers.some(worker=>!Number.isSafeInteger(worker)||worker<=0))
          throw httpError(422,'ROLLBACK_SNAPSHOT_INVALID','Snapshot GC thiếu công nhân hợp lệ');
        await connection.query(`SELECT id FROM workers WHERE id IN (${workers.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,workers);
        const [currentLines] = await connection.query('SELECT machine_id,machine_code FROM production_report_machine_lines WHERE report_id=? ORDER BY machine_id,id', [id]);
        const targetLines = target.machineLines.map(entry => entry.line);
        const model = require('../models/productionTempCreateModel');
        // Worker locks precede machine master locks, then ordered day/shift locks.
        const allLines = [...currentLines, ...targetLines];
        const scopes = [observed,target.report].map(row=>({
          date:normalizeDateValue(row.work_date),shift:String(row.shift??'').trim().toUpperCase()
        })).sort((a,b)=>(a.date+':'+a.shift).localeCompare(b.date+':'+b.shift));
        if(scopes.some(scope=>!scope.date||!['A','B','C','D'].includes(scope.shift)))
          throw httpError(422,'ROLLBACK_SNAPSHOT_INVALID','Snapshot GC thiếu ngày hoặc ca hợp lệ');
        const seen = new Set();
        for(const scope of scopes){
          const key=scope.date+':'+scope.shift;
          if(seen.has(key))continue;
          seen.add(key);
          await model.lockMachineCapacityKeys(observed.process_id,scope.date,scope.shift,allLines,connection);
        }
      }
      const [currentRows] = await connection.query('SELECT * FROM production_reports WHERE id=? FOR UPDATE', [id]);
      const currentRow = currentRows[0];
      if (!currentRow) throw httpError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo');
      if (Number(currentRow.process_id) !== Number(observed.process_id) ||
          Number(currentRow.worker_id) !== Number(observed.worker_id) ||
          normalizeDateValue(currentRow.work_date) !== normalizeDateValue(observed.work_date) ||
          String(currentRow.shift) !== String(observed.shift) ||
          String(currentRow.status) !== String(observed.status) ||
          String(currentRow.operation_mode) !== String(observed.operation_mode) ||
          !timestampsEqual(observed.updated_at || observed.created_at, currentRow.updated_at || currentRow.created_at)) {
        throw restoreConflict(observed.updated_at || observed.created_at, currentRow);
      }
      const [lockedVersion] = await connection.query(
        "SELECT snapshot_json FROM report_versions WHERE report_type='approved' AND report_id=? AND version_no=? FOR UPDATE", [id, version]);
      if (!lockedVersion[0] || JSON.stringify(parseSnapshotJson(lockedVersion[0].snapshot_json)) !== JSON.stringify(target)) {
        throw restoreConflict(expectedUpdatedAt, currentRow);
      }

      await assertProcessScope(actor, currentRow.process_id, { executor: connection, action: 'REPORT_VERSION_RESTORE' });
      if (expectedUpdatedAt && !timestampsEqual(expectedUpdatedAt, currentRow.updated_at || currentRow.created_at)) {
        throw restoreConflict(expectedUpdatedAt, currentRow);
      }

      if (Number(target.report.id) !== id) {
        throw httpError(422, 'ROLLBACK_SNAPSHOT_INVALID', 'Snapshot không thuộc report hiện tại');
      }
      if (Number(target.report.process_id) !== Number(currentRow.process_id)) {
        await assertProcessScope(actor, target.report.process_id, { executor: connection, action: 'REPORT_VERSION_RESTORE_TARGET' });
        throw httpError(422, 'PROCESS_CHANGE_NOT_SUPPORTED', 'Không hỗ trợ đổi công đoạn qua khôi phục phiên bản');
      }

      const current = await loadApprovedAggregateSnapshot({ reportId: id, executor: connection });
      if (!current) throw httpError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy aggregate báo cáo hiện tại');

      if (canRestoreKeys) {
        const {canIdentityKeys} = require('../domain/canCapacityTransaction');
        const {canProductionInterval} = require('../domain/canParticipationPolicy');
        const currentLines = current.machineLines.map(entry=>entry.line);
        const machineLines = target.machineLines.map(entry=>entry.line);
        const scope = {processId:target.report.process_id,workerId:target.report.worker_id,machineLines,workDate:target.report.work_date,shift:target.report.shift,totalTime:target.report.total_time,actualTime:target.report.actual_time,deductionTime:target.report.deduction_time,excludeApprovedReportId:id,excludeTempReportId:currentRow.source_temp_id};
        const currentScope = {workerId:currentRow.worker_id,machineLines:currentLines};
        if (currentRow.status!=='approved' || target.report.status!=='approved' ||
            String(target.report.source_temp_id)!==String(currentRow.source_temp_id) ||
            [...canIdentityKeys(currentScope),...canIdentityKeys(scope)].some(key=>!canRestoreKeys.has(key))) {
          throw restoreConflict(expectedUpdatedAt,currentRow);
        }
        // A restore is a new occupancy decision. Unknown historical
        // intervals cannot be promoted to an invented reservation.
        if (machineLines.length!==1 || ([machineLines[0].participation_start_at,machineLines[0].participation_end_at].every(v=>v!=null) && !canProductionInterval(machineLines[0],target.report.work_date,target.report.shift))) throw httpError(422,'CAN_CAPACITY_SCOPE_INVALID','Cán: phiên bản khôi phục có khoảng tham gia, ngày sản xuất hoặc ca không hợp lệ');
        const capacity = await checkCanApprovedScope(connection,scope);
        if (!capacity.valid) throw httpError(422,'MACHINE_WORKER_LIMIT_EXCEEDED','Cán: phiên bản khôi phục bị chồng lấn',capacity.errors);
      }

      // A restored GC duration is a new capacity decision, not an exemption
      // from today's master policy. Validate before version or audit writes.
      if (Number(target.report.process_id) === 1 && target.machineLines.length) {
        const machineLines = target.machineLines.map(entry => entry.line);
        const workDate = normalizeDateValue(target.report.work_date);
        const shift = target.report.shift;
        const { validateMachineWorkerCapacityLocked } = require('../domain/factoryMachineRuleService');
        const capacity = await validateMachineWorkerCapacityLocked({
          executor: connection,
          processCode: 'GC',
          processId: target.report.process_id,
          machineLines,
          workerId: target.report.worker_id,
          workDate,
          shift,
          excludeApprovedReportId: id,
          excludeTempReportId: currentRow.source_temp_id
        });
        if (!capacity.valid) {
          throw httpError(422, 'MACHINE_WORKER_LIMIT_EXCEEDED', 'Phiên bản khôi phục không đáp ứng giới hạn tham gia máy Gia công', capacity.errors);
        }
      }

      if(Number(currentRow.process_id)===1){
        const gc=require('./gcAccountingSnapshotService');
        const locked=await gc.loadGcAccounting(connection,currentRow,current.machineLines.map(entry=>entry.line),{lock:true});
        gc.assertSharedAccountingUnchanged(target.gc_accounting,locked);
      }
      // Validate every F05 reference before any destructive child replacement.
      await validateRestoreEventLinks({ snapshot: target, executor: connection });

      const preRestoreVersion = await createApprovedReportVersion({
        reportId: id,
        reason: `Trước khi khôi phục V${version}: ${changeReason}`,
        userId
      }, connection);

      const parentFields = REPORT_FIELDS.filter((field) => !['id'].includes(field));
      const parentValues = parentFields.map((field) => {
        if (field === 'extra_data') return dbJson(target.report[field]);
        return target.report[field] ?? null;
      });
      await connection.query(
        `UPDATE production_reports SET ${parentFields.map((field) => `${field}=?`).join(',')}, updated_at=GREATEST(NOW(), updated_at + INTERVAL 1 SECOND) WHERE id=?`,
        [...parentValues, id]
      );

      await replaceApprovedChildrenFromSnapshot({ reportId: id, snapshot: target, executor: connection });

      const after = await loadApprovedAggregateSnapshot({ reportId: id, executor: connection });
      const afterValidation = validateApprovedVersionSnapshot(after);
      if (!afterValidation.valid) {
        throw httpError(422, 'ROLLBACK_RESTORE_MISMATCH', 'Aggregate sau khôi phục không còn là snapshot v2 hợp lệ', afterValidation.issues);
      }
      if (!approvedSnapshotsEqual(target, after)) {
        throw httpError(422, 'ROLLBACK_RESTORE_MISMATCH', 'Aggregate sau khôi phục không khớp phiên bản đích');
      }

      const newVersion = await createApprovedReportVersion({
        reportId: id,
        reason: `Khôi phục từ V${version}: ${changeReason}`,
        userId
      }, connection);

      await AuditService.logActivity({
        userId,
        action: 'REPORT_RESTORED',
        entityType: 'approved_report',
        entityId: id,
        description: `Khôi phục toàn bộ aggregate báo cáo #${id} từ phiên bản ${version} thành phiên bản ${newVersion}`,
        metadata: {
          restored_from_version: version,
          pre_restore_version: preRestoreVersion,
          new_version: newVersion,
          reason: changeReason,
          work_date: normalizeDateValue(target.report.work_date)
        },
        req
      }, connection);

      return {
        report: after.report,
        aggregate: after,
        version: newVersion,
        pre_restore_version: preRestoreVersion,
        restored_from_version: version,
        before: current.report,
        beforeAggregate: current
      };
    });
  }
  return { restoreApprovedReportVersion, normalizeVersionSnapshot, validateRestoreEventLinks, replaceApprovedChildrenFromSnapshot };
}

module.exports = { createApprovedReportRestoreService };
