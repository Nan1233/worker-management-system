'use strict';
const {getProcessMachinePolicy}=require('../domain/processMachinePolicy');
const {shortageHours,FIELD}=require('../../shared/inspectionK2Workbook.cjs');
const {parseExtraData,validProcessQuantity,quantityUnits}=require('../../shared/productionMetricPrimitives.cjs');

// Normalize manual report edits without mutating the submitted patch or snapshot.
function normalizeApprovedReportPatch(inputPatch, before, isMachineReport) {
  const normalizedPatch = { ...inputPatch };
  delete normalizedPatch.standard_output;
  delete normalizedPatch.standard_version_id;
  delete normalizedPatch.machine_standard_id;
  const k2=getProcessMachinePolicy(before.process_id).code==='K2';
  const can=Number(before.process_id)===8;
  if(can && Array.isArray(normalizedPatch.defects) && normalizedPatch.defects.some(item=>!validProcessQuantity(item?.quantity,'CAN'))) throw Object.assign(new Error('Chi tiết NG Cán không hợp lệ'),{status:422,code:'NG_DETAIL_QUANTITY_INVALID',isPublic:true});
  if(k2){
    const old=shortageHours(before.extra_data);
    const incoming=Object.prototype.hasOwnProperty.call(inputPatch,'extra_data')?shortageHours(inputPatch.extra_data):{present:false,valid:true};
    if(!incoming.valid||!old.valid)throw Object.assign(new Error('Metadata Kiểm 2 không hợp lệ'),{status:422,code:'INVALID_K2_EXTRA_DATA',isPublic:true});
    if(incoming.present)normalizedPatch.extra_data={...parseExtraData(before.extra_data,true),[FIELD]:incoming.value};
    else delete normalizedPatch.extra_data;
    const next=incoming.present?incoming:old;
    if(next.present&&!isMachineReport){
      if(Array.isArray(normalizedPatch.deductions))normalizedPatch.deduction_time=normalizedPatch.deductions.reduce((s,x)=>s+Number(x.hours||0),0);
      // Explicit F is independent of E; preserve V unless the caller edits V/W.
      if(!Object.prototype.hasOwnProperty.call(normalizedPatch,'total_time')&&Object.prototype.hasOwnProperty.call(normalizedPatch,'actual_time'))normalizedPatch.total_time=Number(normalizedPatch.actual_time)+next.value;
      return normalizedPatch;
    }
  }
  if (!isMachineReport) {
    if (Array.isArray(normalizedPatch.deductions)) {
      normalizedPatch.deduction_time = normalizedPatch.deductions.reduce((sum, item) => sum + Number(item?.hours || 0), 0);
    }
    if (Array.isArray(normalizedPatch.defects)) {
      normalizedPatch.tt_ng = can ? normalizedPatch.defects.reduce((sum,item)=>sum+quantityUnits(item.quantity,'CAN'),0)/100 : normalizedPatch.defects.reduce((sum, item) => sum + Number(item?.quantity || 0), 0);
    }
    const nextActualTime = Object.prototype.hasOwnProperty.call(normalizedPatch, 'actual_time') ? Number(normalizedPatch.actual_time || 0) : Number(before.actual_time || 0);
    const nextDeductionTime = Object.prototype.hasOwnProperty.call(normalizedPatch, 'deduction_time') ? Number(normalizedPatch.deduction_time || 0) : Number(before.deduction_time || 0);
    normalizedPatch.total_time = nextActualTime + nextDeductionTime;

  }
  return normalizedPatch;
}

// Preserve the audit field order and existing null/empty-array semantics.
function getApprovedReportChangedFields(before, after) {
  const trackedKeys = ['work_date','shift','operation_type','operation_mode','machine_no','product_name','training_percent_snapshot','actual_time','total_time','deduction_time','actual_output','tt_ok','tt_ng','note','extra_data'];
  const changedFields = {};
  for (const key of trackedKeys) {
    if (JSON.stringify(before?.[key] ?? null) !== JSON.stringify(after?.[key] ?? null)) {
      changedFields[key] = { before: before?.[key] ?? null, after: after?.[key] ?? null };
    }
  }
  if (JSON.stringify(before?.defects || []) !== JSON.stringify(after?.defects || [])) {
    changedFields.defects = { before: before?.defects || [], after: after?.defects || [] };
  }
  if (JSON.stringify(before?.deductions || []) !== JSON.stringify(after?.deductions || [])) {
    changedFields.deductions = { before: before?.deductions || [], after: after?.deductions || [] };
  }
  return changedFields;
}

module.exports = { normalizeApprovedReportPatch, getApprovedReportChangedFields };
