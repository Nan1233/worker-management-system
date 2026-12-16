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

  // Validate machine report snapshots before any approval copy occurs.
  function createMissingMachineSnapshotError(reportId) {
    const error = new Error(`Báo cáo máy #${reportId} không có dòng máy để xác minh định mức`);
    error.status = 422;
    error.code = "STANDARD_SNAPSHOT_MISSING";
    error.isPublic = true;
    return error;
  }

  async function validateMachineApprovalSnapshot(item, connection, standardResolver, tempLinesCache) {
    const tempLines = tempLinesCache?.get(Number(item.id)) ?? await getTempMachineLines(item.id, connection);
    if (tempLinesCache) tempLinesCache.set(Number(item.id), tempLines);
    if (!tempLines.length) {
      throw createMissingMachineSnapshotError(item.id);
    }
    if(Number(item.process_id)===1){
      const gc=require('./gcAccountingSnapshotService');
      const accounting=await gc.loadGcAccounting(connection,item,tempLines,{lock:true});
      if(accounting?.worker_group){
        const {worker_total_hours,worker_deduction_hours}=accounting.worker_group;
        require('../models/gcAccountingModel').netHours(worker_total_hours,worker_deduction_hours);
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
      const resolved = await standardResolver.resolveStandard(buildMachineStandardResolutionInput(item, line));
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
      // GC manual (no machine): the report's saved Cắt/Lồng choice; null for every other process.
      workType: explicitGcWorkType({ isGc: Number(item.process_id) === 1, operationType: item.operation_type }),
    };
  }

  function isMachineApprovalReport(item) {
    return String(item.operation_mode || "").toUpperCase() === "MACHINE";
  }

  async function validateApprovalSnapshot(item, connection, standardResolver, tempLinesCache = null) {
    const isMachineReport = isMachineApprovalReport(item);
    if (!isMachineReport && isParentProcessNonProductWork(item)) {
      assertNonProductWorkSnapshot(item);
      return;
    }
    if (isMachineReport) {
      await validateMachineApprovalSnapshot(item, connection, standardResolver, tempLinesCache);
      return;
    }

    const resolved = await standardResolver.resolveStandard(buildReportStandardResolutionInput(item));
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
