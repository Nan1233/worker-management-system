const { shortageHours, validateK2Hours } = require('../../shared/inspectionK2Workbook.cjs');
const { validProcessQuantity } = require('../../shared/productionMetricPrimitives.cjs');
'use strict';

// Inject the transaction-bound line reader instead of importing the approval model.
function createApprovalSnapshotValidator({ getTempMachineLines }) {
  const { explicitGcWorkType } = require('../utils/gcMachineWorkType');
  const { assertStandardSnapshotConsistency } = require('./standardResolutionService');
  const { assertApprovedEventForTempLine, prepareApprovedEventContext } = require('./machineProductionEventService');

  function getExtraDataObject(value) {
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    if (typeof value === "string") {
      try { const parsed = JSON.parse(value); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; }
      catch { return {}; }
    }
    return {};
  }

  function isParentProcessNonProductWork(item) {
    const extra = getExtraDataObject(item?.extra_data);
    return extra.non_product_work === true
      && Number(item?.process_id) !== 30002
      && Number(item?.process_id) !== 60006;
  }

  // Shared zero-standard predicate; each caller retains its own public error message.
  function hasNonProductSnapshotMismatch(item) {
    const output = Number(item?.standard_output || 0);
    const versionId = Number(item?.standard_version_id || 0);
    const machineStandardId = Number(item?.machine_standard_id || 0);
    return output !== 0 || versionId !== 0 || machineStandardId !== 0;
  }

  function createNonProductSnapshotMismatchError(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = "NON_PRODUCT_WORK_SNAPSHOT_MISMATCH";
    error.isPublic = true;
    return error;
  }

  function assertNonProductWorkSnapshot(item) {
    if (hasNonProductSnapshotMismatch(item)) {
      throw createNonProductSnapshotMismatchError("Ảnh chụp công việc khác trong công đoạn không hợp lệ; cần kiểm tra lại báo cáo");
    }
  }

  // Keep standard resolver warm-up input aligned with each saved machine line.
  function buildMachineStandardWarmUpItems(tempLines) {
    return tempLines.map((line) => ({
      machineId: line.machine_id,
      machineCode: line.machine_code,
      productCode: line.product_code,
    }));
  }

  // Preserve the saved machine-line standard identity used for approval checks.
  function buildMachineStandardResolutionInput(item, line) {
    return {
      processId: item.process_id,
      productCode: line.product_code,
      machineId: line.machine_id,
      machineCode: line.machine_code,
      workDate: item.work_date,
      standardVersionId: line.standard_version_id,
      machineStandardId: line.machine_standard_id,
      ...(Number(item.process_id) === 1 ? { operationMode: "MACHINE", workType: explicitGcWorkType({ isGc: true, operationType: item.operation_type }) } : {}),
    };
  }

  // Keep the saved standard snapshot fields identical for machine lines and reports.
  function buildStandardSnapshotConsistencyInput(saved, resolved) {
    return {
      resolved,
      standardOutput: saved.standard_output,
      standardVersionId: saved.standard_version_id,
      machineStandardId: saved.machine_standard_id,
    };
  }

  function assertCanQuantities(values) {
    if (!values.every(value => validProcessQuantity(value, 'CAN'))) {
      throw Object.assign(new Error('Snapshot sản lượng Cán không hợp lệ'), {status:422,code:'INVALID_CAN_APPROVAL_SNAPSHOT',isPublic:true});
    }
  }

  // GC legacy catalogue snapshots have no version IDs. Keep the saved positive
  // rate only when the resolver explicitly reports missing historical data.
  // Other failures (including conflicting versions and invalid identities) propagate.
  async function resolveSavedApprovalStandard(item, saved, input, standardResolver) {
    try {
      return await standardResolver.resolveStandard(input);
    } catch (error) {
      if (Number(item.process_id) !== 1 ||
          saved.standard_version_id != null || saved.machine_standard_id != null ||
          error.code !== "HISTORICAL_STANDARD_NOT_FOUND" ||
          !Number.isFinite(Number(saved.standard_output)) || Number(saved.standard_output) <= 0) throw error;
      return null;
    }
  }

  // Validate machine report snapshots before any approval copy occurs.
  function createMissingMachineSnapshotError(reportId) {
    const error = new Error(`Báo cáo máy #${reportId} không có dòng máy để xác minh định mức`);
    error.status = 422;
    error.code = "STANDARD_SNAPSHOT_MISSING";
    error.isPublic = true;
    return error;
  }

  async function validateMachineApprovalSnapshot(item, connection, standardResolver, tempLinesCache) {
    const tempLines = await getTempMachineLines(item.id, connection);
    if (tempLinesCache) tempLinesCache.set(Number(item.id), tempLines);
    if (!tempLines.length) {
      throw createMissingMachineSnapshotError(item.id);
    }
    if (Number(item.process_id) === 8) {
      for (const line of tempLines) assertCanQuantities([line.ok_quantity, line.ng_quantity, line.counted_output]);
    }
    const gc = require('./gcAccountingSnapshotService');
    if (gc.isGcMachine(item)) {
      const groupId = gc.groupId(item);
      if (groupId) {
        const { readWorkerGroup, netHours } = require('../models/gcAccountingModel');
        const group = await readWorkerGroup(connection,item.worker_id,groupId,{lock:true});
        if (group) {
          const day = value=>value instanceof Date?value.toISOString().slice(0,10):String(value??'').slice(0,10);
          if(Number(group.process_id)!==Number(item.process_id)||day(group.work_date)!==day(item.work_date)||group.shift!==item.shift)
            throw Object.assign(new Error('GC: phạm vi nhóm giờ công không khớp báo cáo'),{status:409,code:'GC_GROUP_SCOPE_INVALID',isPublic:true});
          netHours(group.worker_total_hours,group.worker_deduction_hours);
        }
      }
    }
    const eventContext = await prepareApprovedEventContext(connection, { report: item, lines: tempLines });
    await standardResolver.warmUp({
      processId: item.process_id,
      workDate: item.work_date,
      items: buildMachineStandardWarmUpItems(tempLines),
    });
    for (const line of tempLines) {
      await assertApprovedEventForTempLine(connection, { report: item, line, context: eventContext });
      const resolved = await resolveSavedApprovalStandard(item, line, buildMachineStandardResolutionInput(item, line), standardResolver);
      assertStandardSnapshotConsistency(buildStandardSnapshotConsistencyInput(line, resolved));
    }
    return;
  }

  // Resolve the report-level saved standard, including the manual GC Cắt/Lồng choice.
  function buildReportStandardResolutionInput(item) {
    return {
      processId: item.process_id,
      productCode: item.product_name,
      workDate: item.work_date,
      standardVersionId: item.standard_version_id,
      machineStandardId: item.machine_standard_id,
      ...(Number(item.process_id) === 1 ? { operationMode: "MANUAL" } : {}),
      // GC manual (no machine): the report's saved Cắt/Lồng choice; null for every other process.
      workType: explicitGcWorkType({ isGc: Number(item.process_id) === 1, operationType: item.operation_type }),
    };
  }

  function isMachineApprovalReport(item) {
    return String(item.operation_mode || "").toUpperCase() === "MACHINE";
  }

  async function validateApprovalSnapshot(item, connection, standardResolver, tempLinesCache = null) {
    // An explicitly saved XLBV v1 mapping must still match the report fields
    // at approval time. Historical unmapped rows remain unresolved rather
    // than being silently classified or backfilled.
    const extra=getExtraDataObject(item?.extra_data);
    const approvedProcessCode = String(item?.process_code || '').trim().toUpperCase();
    // A saved XLBV mapping must never be approved under a different process,
    // even if the JSON numbers are internally consistent.
    if (approvedProcessCode !== 'XLBV' && extra.xlbv_mapping_v1 !== undefined) {
      throw Object.assign(new Error('Mapping XLBV không khớp công đoạn khi duyệt'), {
        status:422,code:'XLBV_APPROVAL_PROCESS_MAPPING_CONFLICT',isPublic:true
      });
    }
    if (approvedProcessCode === 'XLBV' && extra.xlbv_mapping_v1 === undefined) {
      throw Object.assign(new Error('Báo cáo XLBV thiếu mapping phân loại được xác nhận'), {
        status:422,code:'XLBV_APPROVAL_MAPPING_REQUIRED',isPublic:true
      });
    }
    if (extra.xlbv_mapping_v1 !== undefined) {
      const {savedMapping}=require('../../shared/xlbvSavedSummary.cjs');
      if (!savedMapping(item)) {
        throw Object.assign(new Error('Snapshot mapping XLBV không khớp báo cáo'),{
          status:422,code:'INVALID_XLBV_APPROVAL_MAPPING',isPublic:true
        });
      }
    }
    if (Number(item.process_id) === 5) {
      const f = shortageHours(item.extra_data);
      if (!f.valid || (f.present && (!validateK2Hours(item).valid ||
        ![item.tt_ok,item.tt_ng,item.actual_output].every(v=>validProcessQuantity(v,'K2')) ||
        Number(item.actual_output)!==Number(item.tt_ok)+Number(item.tt_ng)))) {
        throw Object.assign(new Error('Snapshot Kiểm 2 không hợp lệ'),{status:422,code:'INVALID_K2_APPROVAL_SNAPSHOT',isPublic:true});
      }
    }
    if (Number(item.process_id) === 8) assertCanQuantities([item.tt_ok, item.tt_ng, item.actual_output]);
    const isMachineReport = isMachineApprovalReport(item);
    if (!isMachineReport && isParentProcessNonProductWork(item)) {
      assertNonProductWorkSnapshot(item);
      return;
    }
    if (isMachineReport) {
      await validateMachineApprovalSnapshot(item, connection, standardResolver, tempLinesCache);
      return;
    }

    const resolved = await resolveSavedApprovalStandard(item, item, buildReportStandardResolutionInput(item), standardResolver);
    // CVK "Công việc khác" reports intentionally have no product standard.
    // Their valid snapshot is zero output with no product/machine standard IDs.
    if (resolved?.nonProductWork) {
      if (hasNonProductSnapshotMismatch(item)) {
        throw createNonProductSnapshotMismatchError("Ảnh chụp công việc khác không hợp lệ; cần kiểm tra lại báo cáo");
      }
      return;
    }

    assertStandardSnapshotConsistency(buildStandardSnapshotConsistencyInput(item, resolved));
  }

  // Public validation entry point.
  return { validateApprovalSnapshot };
}

module.exports = { createApprovalSnapshotValidator };
