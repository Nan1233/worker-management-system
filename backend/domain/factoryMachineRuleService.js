const GC_AUTOMATIC_MACHINE_NUMBERS = Object.freeze([
  1, 2, 10, 11, 4, 3, 9, 8, 25, 26, 14, 17, 23, 24, 16
]);

// GC sharing is configured per machine by max_workers_per_machine (1 or 2).
const DEFAULT_GC_WORKERS_PER_MACHINE = 1;
const { MAX_MACHINES_PER_WORKER, MAX_MAI_MACHINES_PER_WORKER, getMaxMachinesPerWorker } = require("../domain/processMachinePolicy");
const MULTI_MACHINE_PROCESS_CODES = new Set(["GC", "MAI", "DO", "CAN", "EP"]);
// Preserve the historical fallback for non-GC machine policies.
const DEFAULT_SHARED_WORKERS_PER_MACHINE = 4;

const canonicalMachineNumber = (value) => {
  const raw = String(value || "").trim().toUpperCase().replace(/\s+/g, "");
  if (!raw) return null;

  // Physical GC machines can be persisted in several equivalent forms
  // (6, M6, MAY6, MACHINE6, GC6, GC-6, ...). The business identity is
  // the physical machine number, not the display prefix.
  const patterns = [
    /^(?:MÁY|MAY|MACHINE|M|GC|G)[-_]?(\d{1,2})$/i,
    /^(\d{1,2})$/
  ];

  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match) return Number(match[1]);
  }

  return null;
};

const getGcMachineRule = (machineCode, dbRow = null) => {
  const machineNumber = canonicalMachineNumber(machineCode);
  const automatic = dbRow?.is_automatic != null
    ? Number(dbRow.is_automatic) === 1
    : GC_AUTOMATIC_MACHINE_NUMBERS.includes(machineNumber);

  const configuredWorkers = Number(dbRow?.max_workers_per_machine);
  const maxWorkers = Number.isInteger(configuredWorkers) && configuredWorkers >= 1 && configuredWorkers <= 2
    ? configuredWorkers : DEFAULT_GC_WORKERS_PER_MACHINE;

  const outputBasis = String(
    dbRow?.output_basis ||
    (automatic
      ? "MACHINE"
      : "PRODUCT")
  ).toUpperCase();

  return {
    machineNumber,
    automatic,
    maxWorkers: Math.max(1, maxWorkers || 1),
    outputBasis
  };
};

const getProcessMachineRule = (processCode, machineCode, dbRow = null) => {
  const code = String(processCode || "").trim().toUpperCase();

  if (MULTI_MACHINE_PROCESS_CODES.has(code)) {
    return {
      maxMachinesPerWorker: getMaxMachinesPerWorker(code),
      maxWorkersPerMachine: code === "GC"
        ? getGcMachineRule(machineCode, dbRow).maxWorkers
        : (dbRow?.max_workers_per_machine != null
          ? Math.max(1, Number(dbRow.max_workers_per_machine) || 1)
          : DEFAULT_SHARED_WORKERS_PER_MACHINE),
      automatic: dbRow?.is_automatic != null
        ? Number(dbRow.is_automatic) === 1
        : code === "GC" ? GC_AUTOMATIC_MACHINE_NUMBERS.includes(canonicalMachineNumber(machineCode)) : false,
      outputBasis: String(dbRow?.output_basis || "PRODUCT").toUpperCase()
    };
  }

  return {
    maxMachinesPerWorker: 1,
    maxWorkersPerMachine: Number(dbRow?.max_workers_per_machine || 1) || 1,
    automatic: Number(dbRow?.is_automatic || 0) === 1,
    outputBasis: String(dbRow?.output_basis || "PRODUCT").toUpperCase()
  };
};

const validateFactoryMachineRules = async ({
  processCode,
  processId,
  machineLines,
  machineRows = null
}) => {
  const code = String(processCode || "").trim().toUpperCase();
  const lines = Array.isArray(machineLines)
    ? machineLines.filter((line) => String(line?.machine_code || "").trim())
    : [];

  if (!lines.length) return { valid: true, errors: {}, rules: [] };

  const uniqueCodes = new Set(lines.map(line => String(line.machine_code).trim().toUpperCase()));
  if (MULTI_MACHINE_PROCESS_CODES.has(code) && uniqueCodes.size > getMaxMachinesPerWorker(code)) {
    return { valid: false, errors: { machine_lines: `Một công nhân chỉ được chạy tối đa ${getMaxMachinesPerWorker(code)} máy trong công đoạn ${code}.` } };
  }
  // The locked validator below performs the authoritative cross-report check.
  // This pure validator keeps the per-worker machine-count rule.
  return { valid: true, errors: {} };
};

// Both entry points enforce the same per-worker rule, without a per-machine headcount cap.
const validateMachineWorkerCapacity = async (options) => validateFactoryMachineRules(options);

const queryRows = async (executor, sql, params = []) => {
  if (executor?.promise) {
    const [rows] = await executor.promise().query(sql, params);
    return rows || [];
  }
  if (typeof executor?.query !== "function") return [];
  if (executor.query.length >= 3) {
    return new Promise((resolve, reject) => {
      executor.query(sql, params, (error, rows) => error ? reject(error) : resolve(rows || []));
    });
  }
  const result = await executor.query(sql, params);
  return Array.isArray(result?.[0]) ? result[0] : (Array.isArray(result) ? result : []);
};

const normalizeMachineCode = (value) => String(value || "").trim().toUpperCase();
// Staged CAN policy: do not call from live write paths until all callers
// acquire the same capacity locks and preserve intervals.
const {checkCanDuration}=require('./canParticipationPolicy');

// GC admission uses gross participation durations per worker/machine/shift.
 // It cannot establish actual overlap. Physical shared-machine hours remain
 // event-owned; this policy never sums participant hours as physical hours.
const gcDuration = value => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
  const n=Number(value);
  return Number.isFinite(n)&&n>=0&&n<=12?n:null;
};
const gcMachineIdentity = line => Number(line.machine_id)>0 ? 'id:'+Number(line.machine_id) : 'code:'+normalizeMachineCode(line.machine_code);
function validateGcDurationCapacity({lines,rows,workerId,configByCode,maxMachines}) {
  const fail=message=>({valid:false,errors:{machine_lines:message}});
  const ownMachines=new Set();
  const seen=new Set();
  const all=[];
  for(const row of rows){
    const key=row.source&&row.line_id!=null?row.source+':'+row.line_id:null;
    if(key&&seen.has(key))continue;
    if(key)seen.add(key);
    all.push(row);
  }
  all.push(...lines.map(line=>({...line,worker_id:workerId})));
  // Resolve historical code-only identities to the current physical ID where known.
  const idsByCode=new Map();
  for(const row of all)if(Number(row.machine_id)>0)idsByCode.set(normalizeMachineCode(row.machine_code),Number(row.machine_id));
  const identity=row=>gcMachineIdentity({...row,machine_id:Number(row.machine_id)||idsByCode.get(normalizeMachineCode(row.machine_code))});
  const incomingMachines=new Set(lines.map(identity));
  const buckets=new Map();
  for(const row of all){
    const key=identity(row),worker=Number(row.worker_id);
    if(worker===Number(workerId))ownMachines.add(key);
    if(!incomingMachines.has(key))continue;
    const gross=gcDuration(row.machine_time_hours);
    const deduction=row.deduction_time_hours==null?null:gcDuration(row.deduction_time_hours);
    if(!Number.isSafeInteger(worker)||worker<=0||gross===null||(row.deduction_time_hours!=null&&(deduction===null||deduction>gross+1e-9)))return fail('GC: thiếu hoặc sai dữ liệu thời lượng máy.');
    if(!buckets.has(key))buckets.set(key,new Map());
    const workers=buckets.get(key);
    workers.set(worker,(workers.get(worker)||0)+gross);
  }
  if(ownMachines.size>maxMachines)return fail('Một công nhân chỉ được chạy tối đa '+maxMachines+' máy GC trong ngày/ca.');
  for(const line of lines){
    const workers=buckets.get(identity(line));
    const configured=configByCode.get(normalizeMachineCode(line.machine_code));
    if(![1,2].includes(configured))return fail('GC: cấu hình số công nhân trên máy không hợp lệ.');
    const totals=[...workers.values()];
    if(totals.some(n=>n>12+1e-9)||totals.reduce((a,b)=>a+b,0)>configured*12+1e-9)
      return fail('GC: vượt tổng thời lượng tham gia cho phép trên máy '+normalizeMachineCode(line.machine_code)+'.');
  }
  return {valid:true,errors:{}};
}

const validateMachineWorkerCapacityLocked = async ({
  executor, processCode, processId, machineLines, workerId, workDate, shift,
  excludeTempReportId = null, excludeApprovedReportId = null
}) => {
  const code = String(processCode || "").trim().toUpperCase();
  const lines = Array.isArray(machineLines)
    ? machineLines.filter((line) => String(line?.machine_code || "").trim())
    : [];
  if (code === 'GC' && lines.length && (!executor || !workerId || !workDate || !shift)) return {valid:false,errors:{machine_lines:'GC: thiếu phạm vi kiểm tra thời lượng.'}};
  if (!executor || !lines.length || !workerId || !workDate || !shift) {
    return { valid: true, errors: {} };
  }

  const uniqueCodes = [...new Set(lines.map((line) => normalizeMachineCode(line.machine_code)))];
  const maxMachines = getMaxMachinesPerWorker(code);
  if (MULTI_MACHINE_PROCESS_CODES.has(code) && uniqueCodes.length > maxMachines) {
    return {
      valid: false,
      errors: { machine_lines: `Một công nhân chỉ được chạy tối đa ${maxMachines} máy trong công đoạn ${code}.` }
    };
  }

  if (code === "GC") {
    // Callers acquire deterministic machine-capacity locks before this query.
    const machineIds = [...new Set(lines.map(line => Number(line.machine_id)).filter(id => Number.isInteger(id) && id > 0))];
    const machineIdClause = machineIds.length
      ? `occupied.machine_id IN (${machineIds.map(() => "?").join(",")}) OR `
      : "";
    const machineCodeClause = `UPPER(TRIM(occupied.machine_code)) IN (${uniqueCodes.map(() => "?").join(",")})`;
    const identityClause = `(${machineIdClause}${machineCodeClause})`;
    const machineConfigIdentity = `(${machineIds.length ? `id IN (${machineIds.map(() => "?").join(",")}) OR ` : ""}UPPER(TRIM(machine_code)) IN (${uniqueCodes.map(() => "?").join(",")}))`;
    const excludeId = Number(excludeTempReportId) > 0 ? Number(excludeTempReportId) : null;
    const excludeApprovedId = Number(excludeApprovedReportId) > 0 ? Number(excludeApprovedReportId) : null;
    const machineConfigRows = await queryRows(executor, `SELECT machine_code, COALESCE(max_workers_per_machine,1) max_workers_per_machine
      FROM machines WHERE process_id=? AND status='active' AND ${machineConfigIdentity} ORDER BY id FOR UPDATE`,
      [Number(processId), ...machineIds, ...uniqueCodes]);
    const configByCode = new Map(machineConfigRows.map(row => [normalizeMachineCode(row.machine_code), Number(row.max_workers_per_machine)]));
    // Use current reads of occupancy after acquiring machine master and
    // shift locks. A transaction may already have established a snapshot
    // while loading the report being edited or restored.
    const readOccupancy = async (temp) => {
      const reportTable = temp ? 'production_reports_temp' : 'production_reports';
      const lineTable = temp ? 'production_temp_machine_lines' : 'production_report_machine_lines';
      const foreignKey = temp ? 'temp_report_id' : 'report_id';
      const excluded = temp ? excludeId : excludeApprovedId;
      const status = temp ? "r.status NOT IN ('deleted','rejected','approved')" : "r.status='approved'";
      return queryRows(executor, `SELECT '${temp?'temp':'approved'}' source, occupied.id line_id, r.worker_id, occupied.machine_id, occupied.machine_code,
        occupied.machine_time_hours, occupied.deduction_time_hours
        FROM ${lineTable} occupied JOIN ${reportTable} r ON r.id=occupied.${foreignKey}
        WHERE r.process_id=? AND r.work_date=? AND UPPER(TRIM(r.shift))=?
          AND ${status} ${excluded ? 'AND r.id<>?' : ''} AND (r.worker_id=? OR ${identityClause})
        FOR UPDATE`,
        [Number(processId), String(workDate).slice(0,10), String(shift).trim().toUpperCase(),
          ...(excluded ? [excluded] : []), Number(workerId), ...machineIds, ...uniqueCodes]);
    };
    const rows = [...await readOccupancy(true), ...await readOccupancy(false)];
    return validateGcDurationCapacity({lines,rows,workerId,configByCode,maxMachines});
  }
  return { valid: true, errors: {} };
};

// Export a pure occupancy decision for the subsequent transactional integration.
const validateCanParticipation = ({machineLines,workerId,occupied=[],workDate,shift,totalTime,actualTime,deductionTime,excludeTempReportId=null,excludeApprovedReportId=null}) => {
  if (!Array.isArray(machineLines)||machineLines.length!==1) return {valid:false,reason:'DURATION_SCOPE_INVALID',errors:{machine_lines:'CAN/EP yêu cầu đúng một máy mỗi lượt báo cáo.'}};
  const line=machineLines[0];
  if (!line) return {valid:false,reason:'DURATION_SCOPE_INVALID',errors:{machine_lines:'CAN/EP: thiếu dòng máy.'}};
  // Parent worker duration is independent of physical machine duration.
  // Explicit null remains invalid; omitted values may come from a saved row.
  const incoming={...line,
    total_time:totalTime===undefined?line.total_time:totalTime,
    actual_time:actualTime===undefined?line.actual_time:actualTime,
    deduction_time:deductionTime===undefined?line.deduction_time:deductionTime};
  const result=checkCanDuration({incoming,workerId,rows:occupied,workDate,shift,excludeTempReportId,excludeApprovedReportId});
  return {...result,errors:result.valid?{}:{machine_lines:result.reason==='DURATION_LIMIT_EXCEEDED'?'CAN/EP: tổng giờ máy hoặc công nhân vượt 12 giờ trong ngày/ca.':'CAN/EP: thiếu hoặc không nhất quán dữ liệu thời lượng ('+result.reason+').'}};
};
module.exports = {
  validateCanParticipation,
  GC_AUTOMATIC_MACHINE_NUMBERS,
  GC_SHARED_MACHINE_NUMBERS: Object.freeze([]),
  GC_EVENT_MANAGED_MACHINE_NUMBERS: Object.freeze([]),
  MULTI_MACHINE_PROCESS_CODES,
  MAX_MACHINES_PER_WORKER,
  MAX_MAI_MACHINES_PER_WORKER,
  DEFAULT_SHARED_WORKERS_PER_MACHINE,
  DEFAULT_GC_WORKERS_PER_MACHINE,
  canonicalMachineNumber,
  getGcMachineRule,
  getProcessMachineRule,
  validateFactoryMachineRules,
  validateMachineWorkerCapacity,
  validateMachineWorkerCapacityLocked
};
