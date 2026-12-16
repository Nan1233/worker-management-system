const xlbv = require("../services/xlbvPersistence");
const {discardConnection}=require('../services/unsafeConnectionDiscard');
const { pendingEditableValueChanged, pendingEditableSqlValue } = require("../utils/editPayload");
const {shortageHours,countedNg,validateK2Hours,FIELD}=require('../../shared/inspectionK2Workbook.cjs');
const {preserveFingerprint}=require('../services/submissionRequestFingerprint');
const {parseExtraData,quantityUnits,validProcessQuantity}=require('../../shared/productionMetricPrimitives.cjs');
const {getProcessMachinePolicy}=require('../domain/processMachinePolicy');
const epQuantityError=()=>Object.assign(new Error('Sản lượng Ép không hợp lệ'),{status:422,code:'EP_QUANTITY_INVALID',isPublic:true});
const { mergeFirstObservationEdit } = require("../domain/gcKqdObservations");
const { checkDailyHours } = require("./productionTempDailyHoursPolicy");
const AuditService = require("../services/auditService");
const createModel = require("./productionTempCreateModel");
const { recalculateReportOutput } = require("../utils/productionOutputCalculation");
const { createMachineLineValidator } = require("../services/machineLineValidationService");
const { query, getConnection, beginReadCommittedTransaction, commit, rollback, editableFields } = require("./productionTempModelShared");
const { validateMachineWorkerCapacityLocked } = require("../domain/factoryMachineRuleService");

const { WORKER_EDIT_TIME_LIMIT_ENABLED, WORKER_EDIT_WINDOW_MS, WORKER_EDITABLE_STATUSES, getWorkerEditWindowStart } = require("../utils/workerEditWindowPolicy");

function machineIntervalTimestamp(value) {
    if (value == null || value === "") return null;
    if (value instanceof Date) return value.getTime();
    const raw = String(value).trim();
    if (!raw) return null;
    // GC participation intervals use the shift's local wall time in DATETIME(3).
    // Normalize SQL, ISO-T, optional Z, and fractional-second representations to
    // one epoch value before comparison; the API validator rejects unsupported
    // offsets and invalid calendar values before this helper is reached.
    const iso = raw.replace("T", " ").replace(/Z$/i, "").replace(" ", "T");
    const timestamp = Date.parse(`${iso}Z`);
    return Number.isFinite(timestamp) ? timestamp : `invalid:${raw}`;
}

// CAN-02 stays disabled until the six writers share one activation gate.
const { CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady } = require('../domain/canParticipationActivation');
const {canCapacityScopes}=require('../domain/canCapacityTransaction');
const pendingDay=value=>value instanceof Date?value.toISOString().slice(0,10):String(value??'').slice(0,10);
const pendingCode=value=>String(value??'').trim().toUpperCase();
const pendingValue=(data,current,key)=>Object.prototype.hasOwnProperty.call(data,key)?data[key]:current[key];
function pendingDurationScope(current,data,machineLines,id) {
    return {processId:current.process_id,workerId:Number(pendingValue(data,current,'worker_id')),machineLines,
        workDate:pendingDay(pendingValue(data,current,'work_date')),shift:pendingValue(data,current,'shift'),
        totalTime:pendingValue(data,current,'total_time'),actualTime:pendingValue(data,current,'actual_time'),
        deductionTime:pendingValue(data,current,'deduction_time'),excludeTempReportId:id};
}
// Explicit validated clocks are evidence, not inferred from an old assignment.
// Restore omitted clocks only for the same persisted run.
function preservePendingCanClocks(current,data,stored,normalized) {
    if(stored.length!==1||normalized.length!==1)return normalized;
    const old=stored[0],line=normalized[0];
    if(line.participation_start_at!=null&&line.participation_end_at!=null)return normalized;
    const same=Number(current.worker_id)===Number(pendingValue(data,current,'worker_id')) &&
        pendingDay(current.work_date)===pendingDay(pendingValue(data,current,'work_date')) &&
        pendingCode(current.shift)===pendingCode(pendingValue(data,current,'shift')) &&
        Number(old.machine_id)>0&&Number(old.machine_id)===Number(line.machine_id) &&
        pendingCode(old.machine_code)===pendingCode(line.machine_code) &&
        String(old.product_code??'').trim()===String(line.product_code??'').trim();
    return [{...line,participation_start_at:same?old.participation_start_at??null:null,
        participation_end_at:same?old.participation_end_at??null:null}];
}
// Match only a unique line of this very report, never a different report or
// an event inferred from matching quantities or hours.
function preservePendingGcIdentity(current,data,stored,normalized) {
    const sameScope=Number(current.worker_id)===Number(pendingValue(data,current,'worker_id')) &&
        pendingDay(current.work_date)===pendingDay(pendingValue(data,current,'work_date')) &&
        pendingCode(current.shift)===pendingCode(pendingValue(data,current,'shift'));
    const used=new Set();
    return normalized.map(line=>{
        const matches=sameScope?stored.filter(old=>Number(old.machine_id)>0&&Number(old.machine_id)===Number(line.machine_id)&&
            pendingCode(old.machine_code)===pendingCode(line.machine_code)&&pendingCode(old.product_code)===pendingCode(line.product_code)):[];
        const requested=line.machine_event_id;
        const candidates=requested!=null?matches.filter(old=>Number(old.machine_event_id)===Number(requested)):matches;
        if(candidates.length>1)throw Object.assign(new Error('GC: không xác định duy nhất lượt máy lịch sử'),{status:422,code:'MACHINE_EVENT_AMBIGUOUS',isPublic:true});
        const old=candidates[0];
        if(old&&used.has(old))throw Object.assign(new Error('GC: dòng máy lịch sử bị lặp'),{status:422,code:'MACHINE_EVENT_DUPLICATE',isPublic:true});
        if(old)used.add(old);
        return {...line,machine_event_id:requested??old?.machine_event_id??null,
            participation_start_at:old?.participation_start_at??null,participation_end_at:old?.participation_end_at??null};
    });
}
async function lockAndCheckGcPendingScope(connection,current,data,stored,lines,id) {
    const next=pendingDurationScope(current,data,lines,id);
    if(next.workerId!==Number(current.worker_id))throw Object.assign(new Error('GC: không đổi công nhân qua chỉnh sửa báo cáo'),{status:422,code:'GC_SCOPE_INVALID',isPublic:true});
    const previous=pendingDurationScope(current,{},stored,id);
    // The worker lock is already held. Lock the union of machine masters
    // before any date/shift keys, matching the new submission lock order.
    const codes=[...new Set([...stored,...lines].map(l=>pendingCode(l.machine_code)).filter(Boolean))].sort();
    if(codes.length)await query(connection,`SELECT id FROM machines WHERE process_id=? AND UPPER(TRIM(machine_code)) IN (${codes.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,[current.process_id,...codes]);
    const scopes=[previous,next].sort((a,b)=>(a.workDate+':'+pendingCode(a.shift)).localeCompare(b.workDate+':'+pendingCode(b.shift)));
    for(const scope of scopes)if(scope.machineLines.length)await createModel.lockMachineCapacityKeys(current.process_id,scope.workDate,scope.shift,scope.machineLines,connection);
    const oldEventIds=[...new Set(stored.map(l=>Number(l.machine_event_id)).filter(n=>Number.isSafeInteger(n)&&n>0))].sort((a,b)=>a-b);
    if(oldEventIds.length)await query(connection,`SELECT id FROM machine_production_events WHERE id IN (${oldEventIds.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,oldEventIds);
    const seen=new Set();
    for(const line of lines.filter(l=>l.machine_event_id!=null).sort((a,b)=>Number(a.machine_event_id)-Number(b.machine_event_id))){
        const eventId=Number(line.machine_event_id);
        if(seen.has(eventId))throw Object.assign(new Error('GC: sự kiện máy bị lặp'),{status:422,code:'MACHINE_EVENT_DUPLICATE',isPublic:true});
        seen.add(eventId);
        const retained=stored.some(old=>Number(old.machine_event_id)===eventId&&Number(old.machine_id)===Number(line.machine_id)&&
            pendingCode(old.product_code)===pendingCode(line.product_code)&&previous.workDate===next.workDate&&pendingCode(previous.shift)===pendingCode(next.shift));
        await require('../services/machineProductionEventService').validateGcSubmissionEvent({
            query:(sql,params)=>query(connection,sql,params),processId:current.process_id,workDate:next.workDate,shift:next.shift,
            line,workerId:next.workerId,lock:true,excludeTempReportId:id,retainedExistingEvent:retained
        });
    }
    const result=await validateMachineWorkerCapacityLocked({executor:connection,processCode:'GC',...next});
    if(!result.valid)throw Object.assign(new Error('Gia công: vượt giới hạn máy hoặc tổng thời lượng tham gia trong ngày/ca.'),{
        status:422,code:'MACHINE_WORKER_LIMIT_EXCEEDED',isPublic:true,details:result.errors});
}
async function lockAndCheckCanPendingScope(connection, scope) {
    return require('../domain/canCapacityTransaction').checkCanCapacity({...scope,query:(sql,params)=>query(connection,sql,params)});
}
function machineIntervalSignature(lines) {
    return (Array.isArray(lines) ? lines : []).map((line) => [
        Number(line?.machine_id) || 0,
        String(line?.machine_code || "").trim().toUpperCase(),
        String(line?.product_code || "").trim(),
        machineIntervalTimestamp(line?.participation_start_at),
        machineIntervalTimestamp(line?.participation_end_at)
    ]).map((parts) => JSON.stringify(parts)).sort();
}

const updateModel = {
    async updateReport(id, data, changedBy, reason = null, options = {}) {
        const connection = options.connection || await getConnection();
        const ownsTransaction = !options.connection;
        let finishingTransaction = false;
        let unsafeConnection = false;
        try {
            if (ownsTransaction) await beginReadCommittedTransaction(connection);
            const { isAdmin = false, workerId = null } = options;
            const isWorkerEdit = Number(workerId) > 0;
            const scopeJoin = isAdmin || isWorkerEdit ? "" : "JOIN manager_processes mp ON mp.process_id = pr.process_id";
            const scopeWhere = isAdmin ? "" : isWorkerEdit ? "AND pr.worker_id = ?" : "AND mp.manager_id = ?";
            const gcObservedRows=await query(connection,`SELECT pr.* FROM production_reports_temp pr ${scopeJoin} WHERE pr.id=? ${scopeWhere} AND pr.process_id=1`,isAdmin?[id]:isWorkerEdit?[id,workerId]:[id,changedBy]);
            const gcObserved=gcObservedRows[0];
            if(gcObserved)await query(connection,'SELECT id FROM workers WHERE id=? FOR UPDATE',[Number(gcObserved.worker_id)]);
            let canPendingAdmission = null;
            if (CAN_PARTICIPATION_WRITERS_READY || EP_PARTICIPATION_WRITERS_READY) {
                // Discover under the same authorization predicate, before locking
                // the parent or worker row. Acquire the union once, in A3 order.
                const observedRows = await query(connection, `SELECT pr.* FROM production_reports_temp pr ${scopeJoin} WHERE pr.id = ? ${scopeWhere}`, isAdmin ? [id] : isWorkerEdit ? [id, workerId] : [id, changedBy]);
                const observed = observedRows[0];
                if (observed && participationReady(observed.process_id) && (observed.status === 'pending' || (!isWorkerEdit && observed.status === 'need_fix') || observed.status === 'rejected')) {
                    const stored = await query(connection, 'SELECT * FROM production_temp_machine_lines WHERE temp_report_id=? ORDER BY sort_order,id', [id]);
                    const previousLines = stored.length ? stored : String(observed.machine_no || '').split(',').map(machine_code => ({machine_code:machine_code.trim()})).filter(line => line.machine_code);
                    const requestedLines = Object.prototype.hasOwnProperty.call(data,'machine_lines') ? data.machine_lines : previousLines;
                    // Worker reassignment remains prohibited by the existing pending-edit contract.
                    if(Number(pendingValue(data,observed,'worker_id'))!==Number(observed.worker_id))
                        throw Object.assign(new Error('CAN/EP: không đổi công nhân qua chỉnh sửa báo cáo'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
                    const oldScope = pendingDurationScope(observed,{},previousLines,id);
                    const nextScope = pendingDurationScope(observed,data,requestedLines,id);
                    // Resolve the incoming machine ID from the authoritative master
                    // before locking; do not rely on a client-supplied numeric ID.
                    const resolvedLines = [];
                    for (const line of Array.isArray(requestedLines) ? requestedLines : []) {
                        const matches = await query(connection, "SELECT id,machine_code FROM machines WHERE process_id=? AND UPPER(TRIM(machine_code))=? AND status='active'", [observed.process_id,String(line.machine_code || '').trim().toUpperCase()]);
                        if (matches.length !== 1) {
                            // Unchanged legacy assignments remain editable.
                            if (!Object.prototype.hasOwnProperty.call(data,'machine_lines')) { resolvedLines.push(line); continue; }
                            throw Object.assign(new Error('Cán: máy không hợp lệ'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
                        }
                        resolvedLines.push({...line,machine_id:matches[0].id,machine_code:matches[0].machine_code});
                    }
                    nextScope.machineLines = resolvedLines;
                    const keys = new Set([...canCapacityScopes(oldScope),...canCapacityScopes(nextScope)]);
                    await createModel.lockCanParticipationKeys([oldScope,nextScope],connection);
                    canPendingAdmission = {observed,previousLines,keys};
                }
            }
            const rows = await query(connection, `SELECT pr.* FROM production_reports_temp pr ${scopeJoin} WHERE pr.id = ? ${scopeWhere} FOR UPDATE`, isAdmin ? [id] : isWorkerEdit ? [id, workerId] : [id, changedBy]);
            const current = rows[0];
            if (!current) throw new Error("Không tìm thấy báo cáo hoặc ngoài phạm vi phụ trách");
            if(Number(current.process_id)===1&&(!gcObserved||Number(gcObserved.worker_id)!==Number(current.worker_id)||String(gcObserved.updated_at)!==String(current.updated_at)))
                throw Object.assign(new Error('GC: báo cáo thay đổi trong khi lấy khóa'),{status:409,code:'TEMP_REPORT_VERSION_CONFLICT',isPublic:true});
            if (participationReady(current.process_id) && (current.status === 'pending' || (!isWorkerEdit && current.status === 'need_fix') || current.status === 'rejected')) {
                const observed = canPendingAdmission?.observed;
                if (!observed || Number(observed.worker_id)!==Number(current.worker_id) ||
                    Number(observed.process_id)!==Number(current.process_id) ||
                    String(observed.work_date)!==String(current.work_date) ||
                    String(observed.shift)!==String(current.shift) ||
                    String(observed.machine_no)!==String(current.machine_no) ||
                    String(observed.status)!==String(current.status) ||
                    new Date(observed.updated_at).getTime()!==new Date(current.updated_at).getTime()) {
                    throw Object.assign(new Error('Báo cáo đã thay đổi trong khi lấy khóa'),{status:409,code:'TEMP_REPORT_VERSION_CONFLICT',isPublic:true});
                }
            }
            if (current.status === "approved") throw new Error("Báo cáo đã duyệt không thể sửa ở bảng tạm");
            if (current.status === "deleted") throw Object.assign(new Error("Báo cáo đã xóa không thể chỉnh sửa"), { status: 409, code: "TEMP_REPORT_STATUS_NOT_EDITABLE", isPublic: true });

            // Serialize every daily-hours mutation on the worker row. The lock
            // is shared with create() so concurrent edits/creates cannot both
            // read the same daily total and then push it above 12 hours.
            if (Number.isInteger(Number(current.worker_id)) && Number(current.worker_id) > 0) {
                await query(connection, `SELECT id FROM workers WHERE id=? FOR UPDATE`, [Number(current.worker_id)]);
            }

            if (isWorkerEdit) {
                const status = String(current.status || "").trim().toLowerCase();
                if (!WORKER_EDITABLE_STATUSES.includes(status)) {
                    const error = new Error("Trạng thái báo cáo không cho phép công nhân chỉnh sửa.");
                    error.status = 422; error.code = "TEMP_REPORT_STATUS_NOT_EDITABLE"; error.isPublic = true;
                    throw error;
                }
                // Ownership is enforced in SELECT ... WHERE pr.worker_id = ? FOR UPDATE.
                // Keep the edit-window algorithm for reactivation, but skip its
                // restriction while the temporary policy flag is disabled.
                if (WORKER_EDIT_TIME_LIMIT_ENABLED) {
                    const windowStart = getWorkerEditWindowStart(current);
                    if (!Number.isFinite(windowStart.startMs)) {
                        const error = new Error("Không xác định được thời điểm tạo báo cáo để kiểm tra thời gian sửa.");
                        error.status = 422; error.code = "TEMP_REPORT_EDIT_TIME_INVALID"; error.isPublic = true;
                        throw error;
                    }
                    const remainingMs = windowStart.startMs + WORKER_EDIT_WINDOW_MS - Date.now();
                    if (remainingMs <= 0) {
                        const error = new Error(windowStart.fromRejection
                            ? "Báo cáo bị từ chối chỉ được sửa trong vòng 10 phút kể từ lúc bị từ chối."
                            : "Báo cáo chỉ được sửa trong vòng 10 phút kể từ lúc tạo.");
                        error.status = 422; error.code = "TEMP_REPORT_EDIT_WINDOW_EXPIRED"; error.isPublic = true;
                        error.details = { created_at: current.created_at, window_started_at: windowStart.value, window_from: windowStart.fromRejection ? "rejection" : "creation", edit_window_ms: WORKER_EDIT_WINDOW_MS };
                        throw error;
                    }
                }
            }

            if (!options.expectedUpdatedAt) {
                const error = new Error("Thiếu phiên bản báo cáo. Vui lòng tải lại báo cáo trước khi sửa.");
                error.status = 409; error.code = "TEMP_REPORT_VERSION_REQUIRED"; error.isPublic = true;
                throw error;
            }
            if (options.expectedUpdatedAt && new Date(options.expectedUpdatedAt).getTime() !== new Date(current.updated_at).getTime()) {
                const error = new Error("Báo cáo đã thay đổi sau khi bạn mở. Hãy tải lại dữ liệu trước khi sửa hoặc gửi lại.");
                error.status = 409; error.code = "TEMP_REPORT_VERSION_CONFLICT"; throw error;
            }
            if(Number(current.process_id)===1 && String(current.operation_mode).toUpperCase()==='MACHINE'){
                const gc=require('../services/gcAccountingSnapshotService');
                const group=gc.groupId(current);
                if(['worker_total_hours','worker_deduction_hours','physical_deduction_hours'].some(key=>Object.prototype.hasOwnProperty.call(data,key)))
                    throw Object.assign(new Error('GC: cần chỉnh sửa giờ công qua phiên bản nhóm và khấu trừ máy qua phiên bản event'),{status:409,code:'GC_SHARED_ACCOUNTING_EDIT_REQUIRED',isPublic:true});
                if(group && ['worker_id','process_id','work_date','shift','operation_mode'].some(key=>Object.prototype.hasOwnProperty.call(data,key)&&
                    (key==='work_date'?pendingDay(data[key])!==pendingDay(current[key]):pendingCode(data[key])!==pendingCode(current[key]))))
                    throw Object.assign(new Error('GC: không đổi phạm vi nhóm qua báo cáo riêng'),{status:422,code:'GC_GROUP_SCOPE_INVALID',isPublic:true});
            }
            const resubmittingRejected = isWorkerEdit && current.status === "rejected";
            // The row was just read FOR UPDATE above; reuse it instead of a second identical SELECT.
            const oldSnapshot = await AuditService.loadTempReportSnapshot(id, connection, { report: current });
            if (canPendingAdmission && (current.status !== canPendingAdmission.observed.status ||
                machineIntervalSignature(canPendingAdmission.previousLines).join('|') !==
                machineIntervalSignature(oldSnapshot?.machine_lines?.length ? oldSnapshot.machine_lines : canPendingAdmission.previousLines).join('|'))) {
                throw Object.assign(new Error('Phạm vi máy đã thay đổi trong khi lấy khóa'),{status:409,code:'TEMP_REPORT_VERSION_CONFLICT',isPublic:true});
            }
            const ep=getProcessMachinePolicy(current.process_id).code==='EP';
            const noteOnlyEp=ep && current.status==='pending' && Object.keys(data).length===1 && Object.prototype.hasOwnProperty.call(data,'note');
            if(ep){
                const fields=['tt_ok','tt_ng','actual_output'];
                for(const field of fields) if(Object.prototype.hasOwnProperty.call(data,field)&&!validProcessQuantity(data[field],'EP')) throw epQuantityError();
                if(Object.prototype.hasOwnProperty.call(data,'defects')&&(!Array.isArray(data.defects)||data.defects.some(item=>!validProcessQuantity(item?.quantity,'EP')))) throw epQuantityError();
                if(Object.prototype.hasOwnProperty.call(data,'machine_lines')&&(!Array.isArray(data.machine_lines)||data.machine_lines.length!==1)) throw epQuantityError();
                if(!Object.prototype.hasOwnProperty.call(data,'machine_lines')&&(fields.some(field=>Object.prototype.hasOwnProperty.call(data,field))||Object.prototype.hasOwnProperty.call(data,'defects'))){
                    const merged={...current,...data};
                    if(fields.some(field=>!validProcessQuantity(merged[field],'EP'))||Number(merged.actual_output)!==Number(merged.tt_ok)+Number(merged.tt_ng)) throw epQuantityError();
                    // Quantity changes on a machine report require the authoritative line.
                    if(fields.some(field=>Object.prototype.hasOwnProperty.call(data,field)&&Number(data[field])!==Number(current[field]))||Object.prototype.hasOwnProperty.call(data,'defects')) throw epQuantityError();
                }
            }
            const k2=Number(current.process_id)===5;
            const previousF=k2?shortageHours(current.extra_data):{present:false,valid:true};
            const requestedF=k2&&Object.prototype.hasOwnProperty.call(data,'extra_data')?shortageHours(data.extra_data):{present:false,valid:true};
            if(!previousF.valid||!requestedF.valid)throw Object.assign(new Error('Metadata Kiểm 2 không hợp lệ'),{status:422,code:'INVALID_K2_EXTRA_DATA',isPublic:true});
            const explicitK2=k2&&(requestedF.present||previousF.present);
            if(explicitK2)data.extra_data={...parseExtraData(current.extra_data,true),[FIELD]:requestedF.present?requestedF.value:previousF.value};
            const explicitMachineEdit = explicitK2 && Array.isArray(data.machine_lines) && data.machine_lines.length > 0;
            if (explicitMachineEdit && data.machine_lines.length !== 1) throw Object.assign(new Error("Kiểm 2 chỉ có một dòng máy"), {status:422,isPublic:true});
            if (explicitMachineEdit) {
                data.defects = data.machine_lines[0].defects || [];
                data.deductions = data.machine_lines[0].deductions || [];
            }
            const hasDeductions = Object.prototype.hasOwnProperty.call(data, "deductions");
            const hasDefects = Object.prototype.hasOwnProperty.call(data, "defects");
            const hasMachineLines = Object.prototype.hasOwnProperty.call(data, "machine_lines");
            const deductions = Array.isArray(data.deductions) ? data.deductions : [];
            const defects = Array.isArray(data.defects) ? data.defects : [];
            await require("../services/customReportCategoryService").ensureCustomReportCategories({
                processId: Number(current.process_id), defects, deductions,
                query: (sql, params) => query(connection, sql, params),
            });
            // Resolve all deduction/defect masters in at most one query per table.
            // Per-item SELECTs multiplied TiDB HTTP subrequests and could exhaust
            // the Cloudflare Worker budget before the report version was written.
            const deductionIds = [...new Set(deductions.map((item) => Number(item.deduction_type_id) || 0).filter(Boolean))];
            const deductionNames = [...new Set(deductions.map((item) => String(item.deduction_name || "").trim()).filter(Boolean))];
            const deductionClauses = [];
            const deductionParams = [Number(current.process_id)];
            if (deductionIds.length) { deductionClauses.push(`id IN (${deductionIds.map(() => "?").join(",")})`); deductionParams.push(...deductionIds); }
            if (deductionNames.length) { deductionClauses.push(`deduction_name IN (${deductionNames.map(() => "?").join(",")})`); deductionParams.push(...deductionNames); }
            const deductionMaster = deductionClauses.length
                ? await query(connection, `SELECT id,deduction_name,status FROM deduction_types WHERE process_id=? AND (${deductionClauses.join(" OR ")}) ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END,id`, deductionParams)
                : [];
            const deductionById = new Map(deductionMaster.map((row) => [Number(row.id), row]));
            const deductionByName = new Map();
            for (const row of deductionMaster) {
                const key = String(row.deduction_name || "").trim();
                if (key && !deductionByName.has(key)) deductionByName.set(key, row);
            }
            const normalizedDeductions = deductions.map((item) => {
                const requestedId = Number(item.deduction_type_id) || 0;
                const master = (requestedId && deductionById.get(requestedId)) || deductionByName.get(String(item.deduction_name || "").trim());
                if (!master) throw new Error(`Nội dung thời gian trừ "${String(item.deduction_name || "").trim() || "không xác định"}" không tồn tại trong công đoạn`);
                return { deduction_type_id: Number(master.id), hours: Math.max(0, Number(item.hours) || 0) };
            });

            const defectIds = [...new Set(defects.map((item) => Number(item.defect_type_id) || 0).filter(Boolean))];
            const defectNames = [...new Set(defects.map((item) => String(item.defect_name || "").trim()).filter(Boolean))];
            const defectClauses = [];
            const defectParams = [Number(current.process_id)];
            if (defectIds.length) { defectClauses.push(`id IN (${defectIds.map(() => "?").join(",")})`); defectParams.push(...defectIds); }
            if (defectNames.length) { defectClauses.push(`defect_name IN (${defectNames.map(() => "?").join(",")})`); defectParams.push(...defectNames); }
            const defectMaster = defectClauses.length
                ? await query(connection, `SELECT id,defect_name,defect_code,status FROM defect_types WHERE process_id=? AND (${defectClauses.join(" OR ")}) ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END,id`, defectParams)
                : [];
            const defectById = new Map(defectMaster.map((row) => [Number(row.id), row]));
            const defectByName = new Map();
            for (const row of defectMaster) {
                const key = String(row.defect_name || "").trim();
                if (key && !defectByName.has(key)) defectByName.set(key, row);
            }
            const normalizedDefects = defects.map((item) => {
                const requestedId = Number(item.defect_type_id) || 0;
                const master = (requestedId && defectById.get(requestedId)) || defectByName.get(String(item.defect_name || "").trim());
                if (!master) throw new Error(`Loại NG "${String(item.defect_name || "").trim() || "không xác định"}" không tồn tại trong công đoạn`);
                return { defect_type_id: Number(master.id), quantity: ep ? Number(item.quantity) : Math.max(0, Number(current.process_id) === 8 ? Number(item.quantity) || 0 : Math.trunc(Number(item.quantity) || 0)) };
            });
            const deductionTotals = new Map();
            for (const item of normalizedDeductions) deductionTotals.set(item.deduction_type_id, (deductionTotals.get(item.deduction_type_id) || 0) + item.hours);
            normalizedDeductions.length = 0;
            normalizedDeductions.push(...[...deductionTotals.entries()].filter(([, value]) => value > 0).map(([deduction_type_id, hours]) => ({ deduction_type_id, hours })));
            const defectTotals = new Map();
            for (const item of normalizedDefects) defectTotals.set(item.defect_type_id, (defectTotals.get(item.defect_type_id) || 0) + item.quantity);
            normalizedDefects.length = 0;
            normalizedDefects.push(...[...defectTotals.entries()].filter(([, value]) => value > 0).map(([defect_type_id, quantity]) => ({ defect_type_id, quantity: ep ? quantity : Number(current.process_id) === 8 ? Math.round(quantity * 100) / 100 : Math.trunc(quantity) })));
            if (hasDeductions) {
                data.deduction_time = normalizedDeductions.reduce((sum, item) => sum + item.hours, 0);
                data.actual_time = Math.max(0, Number(Object.prototype.hasOwnProperty.call(data, "actual_time") ? data.actual_time : current.actual_time) || 0);
                if(!explicitK2)data.total_time = data.actual_time + data.deduction_time;
            }
            // Machine reports: NG lives on the machine lines and the controller already set tt_ng to their
            // total. The parent defect list is only the worker-declared list and must not overwrite it
            // (create() stores the controller total as-is; edit must stay consistent with that).
            const machineLinesOwnNg = (hasMachineLines && Array.isArray(data.machine_lines) && data.machine_lines.length > 0)
                || (!hasMachineLines && String(current.operation_mode || "").toUpperCase() === "MACHINE");
            if (hasDefects) {
                if (!explicitK2 && !machineLinesOwnNg) data.tt_ng = Number(current.process_id) === 8 ? normalizedDefects.reduce((sum,item)=>sum+quantityUnits(item.quantity,'CAN'),0)/100 : normalizedDefects.reduce((sum, item) => sum + item.quantity, 0);
                if (!hasMachineLines) {
                    // The normalized defect ids all came from defectMaster above.
                    const calculationDefects = normalizedDefects.map((item) => ({ ...item, defect_code: defectById.get(Number(item.defect_type_id))?.defect_code || null, defect_name: defectById.get(Number(item.defect_type_id))?.defect_name || null }));
                    const output = recalculateReportOutput({ ttOk: Object.prototype.hasOwnProperty.call(data, "tt_ok") ? Number(data.tt_ok || 0) : Number(current.tt_ok || 0), defects: calculationDefects, processCode: Number(current.process_id) === 8 ? 'CAN' : undefined });
                    data.tt_ok = output.ttOk; data.actual_output = output.actualOutput;
                    if(explicitK2){data.tt_ng=countedNg(calculationDefects);data.actual_output=data.tt_ok+data.tt_ng;}
                }
            }
            if(explicitK2){
                if(!validateK2Hours({...current,...data}).valid)throw Object.assign(new Error('Kiểm 2: V-F không khớp W'),{status:422,code:'INVALID_K2_HOURS',isPublic:true});
                if(!machineLinesOwnNg&&!hasDefects&&Object.prototype.hasOwnProperty.call(data,'tt_ok'))data.actual_output=Number(data.tt_ok)+Number(current.tt_ng);
            }
            const gcPendingEdit = getProcessMachinePolicy(current.process_id).code==='GC' && current.status==='pending';
            const nextWorkDate = (canPendingAdmission || gcPendingEdit) ? pendingDay(pendingValue(data,current,'work_date')) : Object.prototype.hasOwnProperty.call(data, "work_date") ? String(data.work_date || "").slice(0,10) : String(current.work_date || "").slice(0,10);
            const nextActualTime = Object.prototype.hasOwnProperty.call(data, "actual_time") ? Math.max(0, Number(data.actual_time) || 0) : Math.max(0, Number(current.actual_time) || 0);
            let normalizedMachineLines = null;
            // The controller already resolved the process code from the same report row; only query when a
            // direct caller did not provide it.
            const processRows = options.processCode
                ? [{ process_code: options.processCode }]
                : await query(connection, `SELECT process_code FROM processes WHERE id=? LIMIT 1`, [Number(current.process_id)]);
            const isParallelMachineProcess = ["GC", "MAI"].includes(String(processRows?.[0]?.process_code || "").trim().toUpperCase());
            if (hasMachineLines) {
                // The controller validated these exact lines moments ago in the same request (options.machineLinesValidated);
                // repeating the master-data reads here only burns Worker subrequests. The locked capacity check below
                // still runs inside the transaction. Direct callers keep the full validation.
                const validation = !canPendingAdmission && options.machineLinesValidated === true && Array.isArray(data.machine_lines)
                    ? { valid: true, lines: data.machine_lines, errors: {} }
                    : await createMachineLineValidator({ query: (sql, params) => query(connection, sql, params) })({ processId: current.process_id, machineLines: Array.isArray(data.machine_lines) ? data.machine_lines : [], operationType: data.operation_type || current.operation_type, operationMode: "MACHINE", maxMachines: 4, workDate: nextWorkDate, report: {...current,...data}, storedCanReport: Number(current.process_id) === 8 ? {...current,machine_lines:oldSnapshot?.machine_lines} : null });
                if (!validation.valid) { const error = new Error("Thông tin máy hoặc thời gian máy không hợp lệ"); error.status = 422; error.code = "MACHINE_LINES_INVALID"; error.isPublic = true; error.details = validation.errors; throw error; }
                normalizedMachineLines = validation.lines;
                if(gcPendingEdit) {
                    normalizedMachineLines=preservePendingGcIdentity(current,data,oldSnapshot?.machine_lines||[],normalizedMachineLines);
                    await lockAndCheckGcPendingScope(connection,current,data,oldSnapshot?.machine_lines||[],normalizedMachineLines,id);
                }
                if (['CAN','EP'].includes(getProcessMachinePolicy(current.process_id).code)) {
                    normalizedMachineLines = preservePendingCanClocks(current,data,oldSnapshot?.machine_lines || [],normalizedMachineLines);
                }
                if(ep){
                    const line=normalizedMachineLines[0];
                    if(normalizedMachineLines.length!==1||!line||!validProcessQuantity(line.ok_quantity,'EP')||!validProcessQuantity(line.ng_quantity,'EP')||!validProcessQuantity(line.counted_output,'EP')||Number(line.counted_output)!==Number(line.ok_quantity)+Number(line.ng_quantity)||!Array.isArray(line.defects)||line.defects.some(item=>!validProcessQuantity(item?.quantity,'EP'))||line.defects.reduce((sum,item)=>sum+Number(item.quantity),0)!==Number(line.ng_quantity)) throw epQuantityError();
                    data.tt_ok=Number(line.ok_quantity);data.tt_ng=Number(line.ng_quantity);data.actual_output=Number(line.counted_output);
                    if(hasDefects&&normalizedDefects.reduce((sum,item)=>sum+item.quantity,0)!==data.tt_ng) throw epQuantityError();
                }
                if (explicitMachineEdit) {
                    const line = normalizedMachineLines[0];
                    if (!line || Math.abs(Number(line.machine_time_hours)-Number(data.total_time ?? current.total_time)) > .02 || Math.abs(Number(line.deduction_time_hours)-Number(data.deduction_time ?? current.deduction_time)) > .02 || Math.abs(Number(line.actual_time_hours)-Number(data.actual_time ?? current.actual_time)) > .02) throw Object.assign(new Error("Giờ dòng máy Kiểm 2 không khớp"),{status:422,isPublic:true});
                    data.tt_ok = Number(line.ok_quantity); data.tt_ng = countedNg(line.defects); data.actual_output = data.tt_ok + data.tt_ng;
                    normalizedDefects.splice(0,normalizedDefects.length,...line.defects.map(d=>({defect_type_id:d.defect_type_id,quantity:d.quantity})));
                    normalizedDeductions.splice(0,normalizedDeductions.length,...line.deductions.map(d=>({deduction_type_id:d.deduction_type_id,hours:d.hours})));
                }
                const nextShift = Object.prototype.hasOwnProperty.call(data, "shift") ? data.shift : current.shift;
                const nextWorkerId = Number(data.worker_id || current.worker_id);
                const previousCodes = Array.isArray(oldSnapshot?.machine_lines)
                    ? oldSnapshot.machine_lines.map(line => String(line?.machine_code || "").trim().toUpperCase()).filter(Boolean).sort()
                    : null;
                const nextCodes = normalizedMachineLines.map(line => String(line?.machine_code || "").trim().toUpperCase()).filter(Boolean).sort();
                const assignmentChanged = !previousCodes
                    || previousCodes.length !== nextCodes.length
                    || previousCodes.some((code, index) => code !== nextCodes[index])
                    || String(current.work_date || "").slice(0, 10) !== nextWorkDate
                    || String(current.shift || "").trim().toUpperCase() !== String(nextShift || "").trim().toUpperCase()
                    || nextWorkerId !== Number(current.worker_id);
                const previousIntervals = machineIntervalSignature(oldSnapshot?.machine_lines);
                const nextIntervals = machineIntervalSignature(normalizedMachineLines);
                const intervalChanged = previousIntervals.length !== nextIntervals.length
                    || previousIntervals.some((signature, index) => signature !== nextIntervals[index]);
                // A note/output-only edit does not create a new machine assignment.
                // Keep historical reports editable without re-checking their legacy sharing state.
                // Interval-only changes alter the occupied time window, and rejected
                // reports release capacity until resubmitted, so both must be checked
                // against current rows while holding the machine-capacity locks.
                if (canPendingAdmission) {
                    if (Object.prototype.hasOwnProperty.call(data,'operation_mode') && String(data.operation_mode).toUpperCase()!=='MACHINE') {
                        throw Object.assign(new Error('Cán: không chuyển sang báo cáo làm tay'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
                    }
                    if (Object.prototype.hasOwnProperty.call(data,'machine_no') && String(data.machine_no??'').trim().toUpperCase()!==String(normalizedMachineLines[0]?.machine_code??'').trim().toUpperCase()) {
                        throw Object.assign(new Error('Cán: máy trên báo cáo không khớp dòng máy'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
                    }
                    const scope = pendingDurationScope(current,data,normalizedMachineLines,id);
                    if (normalizedMachineLines.length !== 1 || nextWorkerId !== Number(current.worker_id) ||
                        canCapacityScopes(scope).some(key => !canPendingAdmission.keys.has(key))) {
                        throw Object.assign(new Error('Cán: phạm vi khóa đã thay đổi'),{status:409,code:'TEMP_REPORT_VERSION_CONFLICT',isPublic:true});
                    }
                    // Every occupying edit rechecks duration, including duration-only edits.
                    if (current.status !== 'rejected' || resubmittingRejected) {
                        const lockedCapacity = await lockAndCheckCanPendingScope(connection,scope);
                        if (!lockedCapacity.valid) throw Object.assign(new Error('CAN/EP: tổng thời lượng không hợp lệ'),{status:422,code:'MACHINE_WORKER_LIMIT_EXCEEDED',isPublic:true,details:lockedCapacity.errors});
                    }
                } else if (!gcPendingEdit && (assignmentChanged || intervalChanged || resubmittingRejected)) {
                    await createModel.lockMachineCapacityKeys(current.process_id, nextWorkDate, nextShift, normalizedMachineLines, connection);
                    const lockedCapacity = await validateMachineWorkerCapacityLocked({
                        executor: connection, processCode: processRows[0]?.process_code,
                        processId: current.process_id, machineLines: normalizedMachineLines,
                        workerId: nextWorkerId, workDate: nextWorkDate, shift: nextShift,
                        excludeTempReportId: id
                    });
                    if (!lockedCapacity.valid) {
                        const error = new Error("Máy đã được công nhân khác đăng ký trong cùng ngày/ca. Mỗi máy chỉ được một công nhân sử dụng trong cùng ca.");
                        error.status = 422; error.code = "MACHINE_WORKER_LIMIT_EXCEEDED";
                        error.isPublic = true; error.details = lockedCapacity.errors; throw error;
                    }
                }
                data.machine_lines = normalizedMachineLines;
            }
            if (!canPendingAdmission && resubmittingRejected && !hasMachineLines && String(current.operation_mode || "").toUpperCase() === "MACHINE") {
                const stored = Array.isArray(oldSnapshot?.machine_lines) ? oldSnapshot.machine_lines : [];
                const capacityLines = stored.length ? stored : String(current.machine_no || "").split(",").map(code => ({ machine_code: code.trim() })).filter(line => line.machine_code);
                if (capacityLines.length) {
                    const nextShift = Object.prototype.hasOwnProperty.call(data, "shift") ? data.shift : current.shift;
                    await createModel.lockMachineCapacityKeys(current.process_id, nextWorkDate, nextShift, capacityLines, connection);
                    const lockedCapacity = await validateMachineWorkerCapacityLocked({
                        executor: connection, processCode: processRows[0]?.process_code,
                        processId: current.process_id, machineLines: capacityLines,
                        workerId: current.worker_id, workDate: nextWorkDate, shift: nextShift,
                        excludeTempReportId: id
                    });
                    if (!lockedCapacity.valid) throw Object.assign(new Error("Máy đã được công nhân khác đăng ký trong cùng ngày/ca."), { status:422, code:"MACHINE_WORKER_LIMIT_EXCEEDED", isPublic:true, details:lockedCapacity.errors });
                }
            }
            if(gcPendingEdit && !hasMachineLines){
                const stored=oldSnapshot?.machine_lines||[];
                if(stored.length){
                    for(const field of ['work_date','shift','machine_no','product_name','operation_mode','worker_id']){
                        if(Object.prototype.hasOwnProperty.call(data,field)&&
                           (field==='work_date'?pendingDay(data[field])!==pendingDay(current[field]):pendingCode(data[field])!==pendingCode(current[field])))
                            throw Object.assign(new Error('GC: đổi phạm vi cần dòng máy hợp lệ'),{status:422,code:'GC_SCOPE_INVALID',isPublic:true});
                    }
                    // Parent-only notes do not rewrite or reassign machine lines.
                    if(['actual_time','total_time','deduction_time'].some(key=>Object.prototype.hasOwnProperty.call(data,key)&&Number(data[key])!==Number(current[key])))
                        await lockAndCheckGcPendingScope(connection,current,data,stored,stored,id);
                }
            }
            // A parent-only change cannot silently move a CAN assignment.
            if (canPendingAdmission && !hasMachineLines) {
                for (const field of ['work_date','shift','machine_no','operation_mode','worker_id']) {
                    if (Object.prototype.hasOwnProperty.call(data,field) && String(data[field]) !== String(current[field])) {
                        throw Object.assign(new Error('Cán: thay đổi phạm vi cần dòng máy hợp lệ'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
                    }
                }
                const machineLines = canPendingAdmission.previousLines;
                if (current.status !== 'rejected' || resubmittingRejected) {
                    const scope=pendingDurationScope(current,data,machineLines,id);
                    if(canCapacityScopes(scope).some(key=>!canPendingAdmission.keys.has(key)))
                        throw Object.assign(new Error('CAN/EP: phạm vi khóa đã thay đổi'),{status:409,code:'TEMP_REPORT_VERSION_CONFLICT',isPublic:true});
                    const lockedCapacity = await lockAndCheckCanPendingScope(connection,scope);
                    if (!lockedCapacity.valid) throw Object.assign(new Error('CAN/EP: tổng thời lượng không hợp lệ'),{status:422,code:'MACHINE_WORKER_LIMIT_EXCEEDED',isPublic:true,details:lockedCapacity.errors});
                }
            }
            let dailyHoursMachineLines = normalizedMachineLines;
            if (isParallelMachineProcess && !Array.isArray(dailyHoursMachineLines)) {
                const storedLines = Array.isArray(oldSnapshot?.machine_lines)
                    ? oldSnapshot.machine_lines
                    : await query(connection, `SELECT machine_code, machine_time_hours, deduction_time_hours FROM production_temp_machine_lines WHERE temp_report_id=?`, [id]);
                dailyHoursMachineLines = storedLines.map(line => ({ machine_code: line.machine_code, machine_time_hours: Number(line.machine_time_hours || 0), deduction_time_hours: Number(line.deduction_time_hours || 0) }));
            }
            if (!noteOnlyEp) await checkDailyHours(connection, { workerId: current.worker_id, workDate: nextWorkDate, incomingActualHours: nextActualTime, incomingMachineLines: dailyHoursMachineLines || [], isParallelMachineProcess, excludeTempReportId: id });
            const processCode = String(processRows?.[0]?.process_code || "").trim().toUpperCase();
            if (processCode === "GC" && (Object.prototype.hasOwnProperty.call(data,"extra_data") || Object.prototype.hasOwnProperty.call(parseExtraData(current.extra_data,true),"gc_kqd_first_v1"))) {
                data.extra_data = await mergeFirstObservationEdit({
                    previous: current.extra_data, incoming: data.extra_data, processCode,
                    processId: current.process_id, operationType: data.operation_type ?? current.operation_type,
                    lines: normalizedMachineLines ?? oldSnapshot?.machine_lines ?? [],
                    productName: data.product_name ?? current.product_name,
                    query: (sql,params) => query(connection,sql,params)
                });
            }
            const xlbvExtra=xlbv.prepare({...current,...data},current,data.extra_data);
            if(xlbvExtra)data.extra_data=xlbvExtra;
            if (Object.prototype.hasOwnProperty.call(data,"extra_data")) {
                data.extra_data = preserveFingerprint(current.extra_data,data.extra_data);
                if(Number(current.process_id)===1)
                    data.extra_data=require('../services/gcAccountingSnapshotService').preserveGroupIdentity(parseExtraData(current.extra_data,true),parseExtraData(data.extra_data,true));
            }
            const changes = editableFields.filter(field => Object.prototype.hasOwnProperty.call(data, field)).filter(field => pendingEditableValueChanged(field, current[field], data[field]));
            const detailChanged = hasDeductions || hasDefects || hasMachineLines;
            if (changes.length === 0 && !detailChanged && !resubmittingRejected) {
                if (ownsTransaction) {
                    finishingTransaction = true;
                    const result = await rollback(connection);
                    if (result?.ok === false) { unsafeConnection = true; throw result.error || new Error("TEMP_REPORT_ROLLBACK_FAILED"); }
                }
                return { changed: false, report: current };
            }
            if (changes.length > 0) {
                const assignments = changes.map(field => `\`${field}\` = ?`).join(", ");
                await query(connection, `UPDATE production_reports_temp SET ${assignments},updated_by=?,updated_at=GREATEST(CURRENT_TIMESTAMP, DATE_ADD(updated_at, INTERVAL 1 SECOND)) ${resubmittingRejected ? ",status='pending',review_note=NULL,reviewed_by=NULL,approved_at=NULL" : ""} WHERE id=?`, [...changes.map(field => pendingEditableSqlValue(field, data[field])), changedBy, id]);
            } else {
                await query(connection, `UPDATE production_reports_temp SET updated_by=?,updated_at=GREATEST(CURRENT_TIMESTAMP, DATE_ADD(updated_at, INTERVAL 1 SECOND)) ${resubmittingRejected ? ",status='pending',review_note=NULL,reviewed_by=NULL,approved_at=NULL" : ""} WHERE id=?`, [changedBy, id]);
            }
            if (hasDeductions) {
                // oldSnapshot was read in this transaction under the report row lock; nothing to delete when it was empty.
                if (!(Array.isArray(oldSnapshot?.deductions) && oldSnapshot.deductions.length === 0)) await query(connection, `DELETE FROM production_temp_deductions WHERE temp_report_id=?`, [id]);
                if (normalizedDeductions.length) {
                    const values = normalizedDeductions.map(() => "(?,?,?)").join(",");
                    const params = normalizedDeductions.flatMap((item) => [id, item.deduction_type_id, item.hours]);
                    await query(connection, `INSERT INTO production_temp_deductions (temp_report_id,deduction_type_id,hours) VALUES ${values}`, params);
                }
            }
            if (hasDefects) {
                if (!(Array.isArray(oldSnapshot?.defects) && oldSnapshot.defects.length === 0)) await query(connection, `DELETE FROM production_temp_defects WHERE temp_report_id=?`, [id]);
                if (normalizedDefects.length) {
                    const values = normalizedDefects.map(() => "(?,?,?)").join(",");
                    const params = normalizedDefects.flatMap((item) => [id, item.defect_type_id, item.quantity]);
                    await query(connection, `INSERT INTO production_temp_defects (temp_report_id,defect_type_id,quantity) VALUES ${values}`, params);
                }
            }
            if (hasMachineLines) {
                const nextShift = Object.prototype.hasOwnProperty.call(data, "shift") ? data.shift : current.shift;
                const preserveEventLinks = !gcPendingEdit && String(nextWorkDate).slice(0,10) === String(current.work_date).slice(0,10) && String(nextShift || "").trim() === String(current.shift || "").trim();
                await createModel.replaceMachineLines(id, normalizedMachineLines || [], connection, { processId: current.process_id, preserveEventLinks, oldLines: Array.isArray(oldSnapshot?.machine_lines) ? oldSnapshot.machine_lines : undefined });
            }
            // Rows this edit did not touch (or touched from empty to empty) are identical to the "before" snapshot read in
            // this same transaction under the report row lock, so they are not read a second time.
            const unchangedDefects = Array.isArray(oldSnapshot?.defects) && (!hasDefects || (!oldSnapshot.defects.length && !normalizedDefects.length));
            const unchangedDeductions = Array.isArray(oldSnapshot?.deductions) && (!hasDeductions || (!oldSnapshot.deductions.length && !normalizedDeductions.length));
            const newSnapshot = await AuditService.loadTempReportSnapshot(id, connection, {
                defects: unchangedDefects ? oldSnapshot.defects : undefined,
                deductions: unchangedDeductions ? oldSnapshot.deductions : undefined
            });
            const changedFieldsForAudit = [...changes, ...(hasDeductions ? ["deductions"] : []), ...(hasDefects ? ["defects"] : []), ...(hasMachineLines ? ["machine_lines"] : []), ...(resubmittingRejected ? ["status","review_note","reviewed_by"] : [])];
            await query(connection, `INSERT INTO report_edit_logs (report_type,report_id,user_id,old_data,new_data,changed_fields,note) VALUES ('temp',?,?,?,?,?,?)`, [id,changedBy,JSON.stringify(oldSnapshot || null),JSON.stringify(newSnapshot || null),JSON.stringify(changedFieldsForAudit),reason || (resubmittingRejected ? "Công nhân sửa và gửi lại báo cáo" : "Cập nhật báo cáo chờ duyệt")]);
            if (newSnapshot) await AuditService.createReportVersion({ reportType:"temp", reportId:id, snapshot:newSnapshot, returnVersionNo:false, reason:reason || (resubmittingRejected ? "Gửi lại sau khi bị từ chối" : "Cập nhật báo cáo chờ duyệt"), userId:changedBy }, connection);
            await this.logAction({ reportType:"temp",reportId:id,userId:changedBy,action:resubmittingRejected ? "RESUBMIT" : "UPDATE",note:reason || `Đã sửa ${changes.length} trường${detailChanged ? " và chi tiết" : ""}` }, connection);
            await AuditService.logActivity({ userId:changedBy,action:resubmittingRejected ? "TEMP_REPORT_RESUBMITTED" : "TEMP_REPORT_UPDATED",entityType:"temp_report",entityId:id,description:resubmittingRejected ? `Gửi lại báo cáo chờ duyệt #${id} sau khi bị từ chối` : `Cập nhật báo cáo chờ duyệt #${id}`,metadata:{changed_fields:changes,deductions_changed:hasDeductions,defects_changed:hasDefects,machine_lines_changed:hasMachineLines,previous_status:current.status,new_status:resubmittingRejected ? "pending" : current.status,reason:reason || null}},connection);
            if (resubmittingRejected) {
                const reviewers = await query(connection, `SELECT DISTINCT u.id,u.role FROM users u LEFT JOIN manager_processes mp ON mp.manager_id=u.id WHERE u.status='active' AND (u.role='admin' OR (u.role IN ('manager','lead') AND mp.process_id=?))`, [current.process_id]);
                const reviewerGroups = { lead:[], manager:[], admin:[] };
                reviewers.forEach((reviewer) => { if (reviewerGroups[reviewer.role]) reviewerGroups[reviewer.role].push(reviewer.id); });
                const notification = { type:"report_resubmitted",title:"Báo cáo đã được sửa và gửi lại",message:`Báo cáo #${id} đã được công nhân chỉnh sửa sau khi bị từ chối và đang chờ duyệt lại.`,entityType:"temp_report",entityId:id };
                for (const [role,linkUrl] of [["lead","/lead/reports"],["manager","/manager/reports"],["admin","/admin/reports"]]) { const ids=reviewerGroups[role]; if (ids.length) await AuditService.notifyUsers(ids,{...notification,linkUrl},connection); }
            }
            finishingTransaction = true;
            if (ownsTransaction) {
                await commit(connection);
                require("../services/managerReportListCache").invalidateManagerReportLists();
            }
            return { changed:true,fields:changes,details:{deductions:hasDeductions,defects:hasDefects,machine_lines:hasMachineLines} };
        } catch (error) {
            const rolledBack = ownsTransaction ? await rollback(connection) : { ok: true };
            unsafeConnection = unsafeConnection || !!error.commitOutcomeUnknown || rolledBack?.ok === false;
            if (rolledBack && rolledBack.ok === false) {
                // COMMIT never ran, so the database discards the open transaction; surface the original error and
                // flag that the explicit ROLLBACK failed (never report it as a clean rollback).
                error.rollbackFailed = true;
                console.error("[KTC] ROLLBACK failed after temp-report edit error", { reportId: id, original: error?.code || error?.message, rollback: rolledBack.error?.code || rolledBack.error?.message });
            }
            if (ownsTransaction && !finishingTransaction && rolledBack?.ok
                && (error.code === "ER_LOCK_DEADLOCK" || Number(error.errno) === 1213)) {
                error.retryableTempReportDeadlock = true;
            }
            throw error;
        }
        finally {
            if (ownsTransaction && unsafeConnection) await discardConnection(connection);
            else if (ownsTransaction) {
                try { await connection.release(); }
                catch (releaseError) {
                    console.error("TEMP_UPDATE_RELEASE_FAILED", releaseError?.code || releaseError?.name);
                    if (typeof connection.destroy === "function") {
                        await discardConnection(connection);
                    }
                }
            }
        }
    }
    ,_getWorkerEditWindowStart: getWorkerEditWindowStart,
    _checkDailyHours: checkDailyHours,
    _WORKER_EDIT_WINDOW_MS: WORKER_EDIT_WINDOW_MS
};

module.exports = {
    ...updateModel,
    async updateReport(id, data, changedBy, reason = null, options = {}) {
        const retryDelays = [25, 75];
        for (let attempt = 0; ; attempt += 1) {
            try {
                // Start from the original payload because the transaction normalizes edit fields in place.
                return await updateModel.updateReport.call(this, id, { ...data }, changedBy, reason, options);
            } catch (error) {
                if (!error.retryableTempReportDeadlock || attempt >= retryDelays.length) throw error;
                // The failed transaction has rolled back and released its connection.
                // Recheck the report version and machine capacity in a new transaction.
                await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]));
            }
        }
    }
};
