const { invalidateDashboardCache } = require("./dashboardSummaryCache");
const { shortageHours, countedNg } = require('../../shared/inspectionK2Workbook.cjs');
const { validProcessQuantity, quantityUnits } = require('../../shared/productionMetricPrimitives.cjs');
const db = require('../config/db');
const AuditService = require('./auditService');
const { validateProductionReport } = require('../utils/reportValidation');
const { validateMasterData } = require('./reportBusinessValidationService');
const { calculateProductionOutput } = require('../../shared/productionOutput.cjs');
const { validateMachineLines } = require('./machineLineValidationService');
const { validateFactoryMachineRules, validateMachineWorkerCapacityLocked } = require('./factoryMachineRuleService');
const productionTempCreateModel = require('../models/productionTempCreateModel');
const ReportGovernanceService = require('./reportGovernanceService');
const { assertProcessScope } = require('./processAuthorizationService');
const { createApprovedReportVersion, loadApprovedAggregateSnapshot } = require('./approvedVersionSnapshotService');
const { buildLogicalDuplicateKey } = require('./logicalDuplicateReportService');

function httpError(status, code, message, details) {
  const e = new Error(message); e.status=status; e.code=code; e.isPublic=true; if(details)e.details=details; return e;
}
const text=(v)=>String(v??'').trim();
const mode=(v)=>{const x=text(v).toUpperCase(); return ['MÁY','MAY','MACHINE'].includes(x)?'MACHINE':['TAY','MANUAL','THỦ CÔNG','THU CONG'].includes(x)?'MANUAL':x||'MANUAL';};
const opType=(v)=>{const x=text(v).toUpperCase(); return ['CẮT','CAT','CUT'].includes(x)?'CUT':['LỒNG','LONG','NEST'].includes(x)?'NEST':x||null;};

async function createApprovedReportFromExcel({ data, userId, actor, req=null, sourceMeta=null }) {
  const workerCode=text(data?.worker_code), processCode=text(data?.process_code).toUpperCase();
  if(!workerCode || !processCode) throw httpError(422,'EXCEL_CREATE_IDENTITY_REQUIRED','Dòng mới thiếu Mã NV hoặc công đoạn');
  // XLBV requires worker-selected classification and a server-validated mapping.
  // Excel create bypasses the temp submission producer; fail closed rather than
  // insert an approved report with no authoritative xlbv_mapping_v1.
  if (Object.hasOwn(require('../../shared/productionMetricPrimitives.cjs').parseExtraData(data?.extra_data, true), 'xlbv_mapping_v1')) {
    throw httpError(422, 'XLBV_EXCEL_MAPPING_NOT_ACCEPTED', 'Excel không được tự tạo mapping XLBV');
  }
  if (processCode === 'XLBV') throw httpError(422, 'XLBV_EXCEL_CREATE_REQUIRES_WORKER_MAPPING', 'XLBV phải được công nhân nhập và phân loại trước khi phê duyệt; không hỗ trợ tạo mới trực tiếp từ Excel');
  // The generic Excel create path has a product-based duplicate identity and
  // does not enforce CVK's canonical work type. Use the existing CVK producer.
  if (processCode === 'CVK') throw httpError(422, 'CVK_EXCEL_CREATE_REQUIRES_WORK_TYPE', 'Tạo CVK từ màn hình công việc khác để giữ đúng loại công việc và chống trùng');
  const [[workers],[processes]] = await Promise.all([
    db.promise().query(`SELECT w.id FROM workers w WHERE TRIM(w.worker_code)=? AND COALESCE(w.status,'active')='active' LIMIT 2`,[workerCode]),
    db.promise().query(`SELECT id,process_code FROM processes WHERE UPPER(TRIM(process_code))=? AND COALESCE(status,'active')='active' LIMIT 2`,[processCode])
  ]);
  if(workers.length!==1) throw httpError(422,'WORKER_NOT_FOUND','Mã nhân viên không tồn tại hoặc không duy nhất');
  if(processes.length!==1) throw httpError(422,'PROCESS_NOT_FOUND','Công đoạn Excel không tồn tại trong DB');
  const workerId=Number(workers[0].id), processId=Number(processes[0].id);
  await assertProcessScope(actor, processId, { action: 'REPORT_APPROVED_CREATE_EXCEL' });
  const operationMode=mode(data.operation_mode), operationType=opType(data.operation_type);
  if(processCode==='GC' && !['CUT','NEST'].includes(operationType||'')) throw httpError(422,'GC_OPERATION_TYPE_REQUIRED','Cắt/Lồng phải chọn Loại thao tác CẮT hoặc LỒNG');
  const deductions=Array.isArray(data.deductions)?data.deductions:[];
  const defects=Array.isArray(data.defects)?data.defects:[];
  const deductionTime=deductions.reduce((s,x)=>s+Number(x?.hours||0),0);
  const can = processCode === 'CAN';
  if (can && ![data.tt_ok, ...defects.map(x => x?.quantity)].every(v => validProcessQuantity(v, 'CAN'))) throw httpError(422,'INVALID_CAN_QUANTITY','Sản lượng Cán phải hợp lệ đến hai chữ số thập phân');
  let ttNg=can ? defects.reduce((s,x)=>s+quantityUnits(x.quantity,'CAN'),0)/100 : defects.reduce((s,x)=>s+Number(x?.quantity||0),0);
  const actualTime=Number(data.actual_time||0), ttOk=Number(data.tt_ok||0);
  const machineNo=text(data.machine_no)||null, productName=text(data.product_name)||null;
  if(machineNo && machineNo.includes(',')) throw httpError(422,'EXCEL_MULTI_MACHINE_NOT_SUPPORTED','Dòng Excel mới chỉ hỗ trợ một máy. Báo cáo nhiều máy hãy tạo trên màn hình chi tiết.');

  let master = await validateMasterData({workerId,processId,machineNo,productName,defects,deductions,allowEmptyMachine:operationMode==='MANUAL',operationType,workDate:data.work_date});
  if(!master.valid) throw httpError(422,'MASTER_DATA_INVALID','Dữ liệu danh mục không hợp lệ',master.errors);
  let standardOutput=Number(master.standardOutput||0);
  
  let actualOutput=calculateProductionOutput({ok:ttOk,defects:master.authoritativeDefects}).actualOutput;
  if (can) {
    ttNg = master.authoritativeDefects.reduce((s,x)=>s+quantityUnits(x.quantity,'CAN'),0)/100;
    actualOutput = (quantityUnits(ttOk,'CAN')+quantityUnits(ttNg,'CAN'))/100;
  }
  const k2 = Number(processId)===5 ? shortageHours(data.extra_data) : {present:false,valid:true};
  if (!k2.valid) throw httpError(422,'INVALID_K2_EXTRA_DATA','Metadata Kiểm 2 không hợp lệ');
  if (processCode === 'K2' && !k2.present) throw httpError(422,'K2_SHORTAGE_HOURS_REQUIRED','Thiếu thời gian thiếu sản lượng Kiểm 2 (F)');
  const totalTime = k2.present ? actualTime+k2.value : actualTime+deductionTime;
  if(k2.present){ttNg=countedNg(master.authoritativeDefects);actualOutput=ttOk+ttNg;}
  let machineLine=null;
  if(operationMode==='MACHINE') {
    if(!machineNo) throw httpError(422,'MACHINE_REQUIRED','Chế độ Máy phải nhập máy');
    const mv=await validateMachineLines({processId,machineLines:[{machine_code:machineNo,product_code:productName,machine_time_hours:k2.present?totalTime:actualTime,ok_quantity:ttOk,ng_quantity:ttNg,defects,...(k2.present?{actual_time_hours:actualTime,deduction_time_hours:deductionTime,deductions}:{})}],operationType,operationMode:'MACHINE',maxMachines:1,workDate:data.work_date,report:{...data,total_time:totalTime,actual_time:actualTime,deduction_time:deductionTime}});
    if(!mv.valid) throw httpError(422,'MACHINE_DATA_INVALID','Thông tin máy không hợp lệ',mv.errors);
    machineLine=mv.lines[0]; standardOutput=Number(machineLine.standard_output||standardOutput); actualOutput=Number(machineLine.counted_output??actualOutput)
    const fr=await validateFactoryMachineRules({processCode,processId,machineLines:[machineLine]});
    if(!fr.valid) throw httpError(422,'FACTORY_MACHINE_RULE_INVALID','Cách sử dụng máy không đúng quy tắc xưởng',fr.errors);
  }
  const candidate={...data,worker_id:workerId,process_id:processId,operation_type:operationType,operation_mode:operationMode,machine_no:operationMode==='MANUAL'?null:machineNo,product_name:master.productCode||productName,deduction_time:deductionTime,total_time:totalTime,standard_output:standardOutput,standard_version_id:operationMode==='MACHINE'?null:master.standardVersionId,machine_standard_id:operationMode==='MACHINE'?null:master.machineStandardId,actual_output:actualOutput,tt_ng:ttNg,defects,deductions};
  const validation=validateProductionReport(candidate,{enforceBackDate:false});
  if(!validation.valid) throw httpError(422,'REPORT_VALIDATION_FAILED','Dữ liệu báo cáo không hợp lệ',validation.errors);

  const conn=await db.promise().getConnection();
  try{
    await conn.beginTransaction();
    const trainingSnapshot = await require('./trainingSnapshotService').resolveInitialTrainingSnapshot({
      workerId, query: async (sql, params) => { const [rows] = await conn.query(sql, params); return rows; }
    });
    const logicalDuplicateKey = buildLogicalDuplicateKey({
      workerId, processId, workDate: validation.normalized.work_date, shift: validation.normalized.shift,
      operationMode, machineNo: validation.normalized.machine_no, productName: validation.normalized.product_name,
      machineLines: machineLine ? [{ machine_code: machineLine.machine_code, product_code: machineLine.product_code }] : []
    });
    await conn.query(`INSERT INTO production_report_duplicate_locks(logical_key,last_used_at) VALUES(?,NOW()) ON DUPLICATE KEY UPDATE last_used_at=last_used_at`,[logicalDuplicateKey]);
    await conn.query(`SELECT logical_key FROM production_report_duplicate_locks WHERE logical_key=? FOR UPDATE`,[logicalDuplicateKey]);
    if (machineLine && String(processCode || '').trim().toUpperCase() === 'GC') {
      await productionTempCreateModel.lockMachineCapacityKeys(
        processId, validation.normalized.work_date, validation.normalized.shift, [machineLine], conn
      );
      const capacity = await validateMachineWorkerCapacityLocked({
        executor: conn, processCode, processId, machineLines: [machineLine],
        workerId, workDate: validation.normalized.work_date, shift: validation.normalized.shift
      });
      if (!capacity.valid) {
        throw httpError(422, 'MACHINE_WORKER_LIMIT_EXCEEDED',
          'Máy đã được công nhân khác đăng ký trong cùng ngày/ca. Mỗi máy chỉ được một công nhân sử dụng trong cùng ca.',
          capacity.errors);
      }
    }
    const [dups]=await conn.query(`SELECT id FROM production_reports WHERE worker_id=? AND process_id=? AND work_date=? AND shift=? AND machine_no <=> ? AND product_name <=> ? AND status <> 'deleted' LIMIT 1`,[workerId,processId,validation.normalized.work_date,validation.normalized.shift,validation.normalized.machine_no,validation.normalized.product_name]);
    if(dups.length) throw httpError(409,'DUPLICATE_PRODUCTION_REPORT',`Đã có báo cáo #${dups[0].id} cùng công nhân/ngày/ca/máy/sản phẩm`);
    const [ins]=await conn.query(`INSERT INTO production_reports (source_temp_id,worker_id,process_id,work_date,entry_date,shift,operation_type,operation_mode,machine_no,product_name,total_time,actual_time,deduction_time,standard_output,standard_version_id,machine_standard_id,actual_output,tt_ok,tt_ng,note,extra_data,training_percent_snapshot,status,reviewed_by,approved_at,updated_by) VALUES (NULL,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'approved',?,NOW(),?)`,[
      workerId,processId,validation.normalized.work_date,new Date().toISOString().slice(0,10),validation.normalized.shift,operationType,operationMode,validation.normalized.machine_no,validation.normalized.product_name,validation.normalized.total_time,validation.normalized.actual_time,validation.normalized.deduction_time,validation.normalized.standard_output,candidate.standard_version_id||null,candidate.machine_standard_id||null,validation.normalized.actual_output,validation.normalized.tt_ok,validation.normalized.tt_ng,validation.normalized.note,JSON.stringify(data.extra_data||{}),trainingSnapshot,userId,userId]);
    const id=Number(ins.insertId);
    if (validation.normalized.defects.length) {
      const values = validation.normalized.defects.flatMap((d) => [id, d.defect_type_id, d.quantity]);
      const placeholders = validation.normalized.defects.map(() => '(?,?,?)').join(',');
      await conn.query(`INSERT INTO production_report_defects(report_id,defect_type_id,quantity) VALUES ${placeholders}`, values);
    }
    if (validation.normalized.deductions.length) {
      const values = validation.normalized.deductions.flatMap((d) => [id, d.deduction_type_id, d.hours]);
      const placeholders = validation.normalized.deductions.map(() => '(?,?,?)').join(',');
      await conn.query(`INSERT INTO production_report_deductions(report_id,deduction_type_id,hours) VALUES ${placeholders}`, values);
    }
    if(machineLine){
      const [ml] = await conn.query(`INSERT INTO production_report_machine_lines(report_id,machine_id,machine_code,product_standard_id,standard_version_id,machine_standard_id,product_code,machine_time_hours,standard_time_seconds,standard_output,standard_source,ok_quantity,ng_quantity,maximum_output,counted_output,earned_standard_hours,defects_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[id,machineLine.machine_id||null,machineLine.machine_code,machineLine.product_standard_id||null,machineLine.standard_version_id||null,machineLine.machine_standard_id||null,machineLine.product_code,machineLine.machine_time_hours,machineLine.standard_time_seconds||null,machineLine.standard_output,machineLine.standard_source||'PRODUCT',machineLine.ok_quantity,machineLine.ng_quantity,machineLine.maximum_output,machineLine.counted_output||0,machineLine.earned_standard_hours||0,JSON.stringify(machineLine.defects||[])]);
      const machineDefects = machineLine.defects || [];
      if (machineDefects.length) {
        const machineLineId = Number(ml.insertId);
        const values = machineDefects.flatMap((defect) => [
          machineLineId,
          defect.defect_type_id || null,
          text(defect.defect_code) || `ID_${defect.defect_type_id || 0}`,
          text(defect.defect_name) || null,
          Number(defect.quantity || 0)
        ]);
        const placeholders = machineDefects.map(() => '(?,?,?,?,?)').join(',');
        await conn.query(`INSERT INTO production_report_machine_defects(machine_line_id,defect_type_id,defect_code,defect_name,quantity) VALUES ${placeholders}`, values);
      }
    }
    const version=await createApprovedReportVersion({reportId:id,reason:`Tạo mới từ Excel: ${sourceMeta?.file||'Desktop'}`,userId},conn);
    const snapshot=await loadApprovedAggregateSnapshot({reportId:id,executor:conn});
    await AuditService.logActivity({userId,action:'REPORT_CREATED_FROM_EXCEL',entityType:'approved_report',entityId:id,description:`Tạo báo cáo chính thức #${id} từ Excel`,metadata:{source_file:sourceMeta?.file||null,source_sheet:sourceMeta?.sheet||null,source_row:sourceMeta?.row||null,process_code:processCode,worker_code:workerCode,version},req},conn);
    await conn.commit(); invalidateDashboardCache(); return {report:snapshot,version};
  }catch(e){
    try { await conn.rollback(); }
    catch (rollbackError) {
      e.rollbackFailed = true;
      console.error('EXCEL_CREATE_ROLLBACK_FAILED', { originalCode: e?.code || null, rollbackCode: rollbackError?.code || null });
    }
    throw e;
  }finally{conn.release();}
}
module.exports={createApprovedReportFromExcel};
