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

// SQL DATETIME is a wall-clock interval. Snapshot JSON can serialize the
// same value as ISO with a trailing Z; never append a second timezone suffix.
const parseParticipationTime = value => {
  if (value instanceof Date) return value.getTime();
  const raw = String(value ?? '').trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z?$/.test(raw)) return NaN;
  return Date.parse(raw.endsWith('Z') ? raw : raw + 'Z');
};

const validateMachineWorkerCapacityLocked = async ({
  executor, processCode, processId, machineLines, workerId, workDate, shift,
  excludeTempReportId = null, excludeApprovedReportId = null
}) => {
  const code = String(processCode || "").trim().toUpperCase();
  const lines = Array.isArray(machineLines)
    ? machineLines.filter((line) => String(line?.machine_code || "").trim())
    : [];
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
    for (const machineCode of uniqueCodes) {
      const configured = configByCode.get(machineCode) ?? 1;
      if (![1, 2].includes(configured)) return { valid:false, errors:{ machine_lines:`Máy ${machineCode} có cấu hình số người không hợp lệ; GC chỉ nhận 1 hoặc 2.` } };
      const incoming = lines.filter(line => normalizeMachineCode(line.machine_code) === machineCode);
      for (const line of incoming) {
        const start = parseParticipationTime(line.participation_start_at || '');
        const end = parseParticipationTime(line.participation_end_at || '');
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
          return { valid:false, errors:{ machine_lines:`Máy ${machineCode} cần khoảng thời gian tham gia hợp lệ để kiểm tra chồng lấn.` } };
        }
      }
    }
    // Use current reads of occupancy after acquiring machine master and
    // shift locks. A transaction may already have established a snapshot
    // while loading the report being edited or restored.
    const readOccupancy = async (temp) => {
      const reportTable = temp ? 'production_reports_temp' : 'production_reports';
      const lineTable = temp ? 'production_temp_machine_lines' : 'production_report_machine_lines';
      const foreignKey = temp ? 'temp_report_id' : 'report_id';
      const excluded = temp ? excludeId : excludeApprovedId;
      const status = temp ? "r.status NOT IN ('deleted','rejected')" : "r.status<>'deleted'";
      return queryRows(executor, `SELECT r.worker_id, occupied.machine_id, occupied.machine_code,
        CAST(occupied.participation_start_at AS CHAR) participation_start_at,
        CAST(occupied.participation_end_at AS CHAR) participation_end_at
        FROM ${lineTable} occupied JOIN ${reportTable} r ON r.id=occupied.${foreignKey}
        WHERE r.process_id=? AND r.work_date=? AND UPPER(TRIM(r.shift))=?
          AND ${status} ${excluded ? 'AND r.id<>?' : ''} AND ${identityClause}
        FOR UPDATE`,
        [Number(processId), String(workDate).slice(0,10), String(shift).trim().toUpperCase(),
          ...(excluded ? [excluded] : []), ...machineIds, ...uniqueCodes]);
    };
    const rows = [...await readOccupancy(true), ...await readOccupancy(false)];
    for (const line of lines) {
      const machineCode = normalizeMachineCode(line.machine_code);
      const machineId = Number(line.machine_id) || 0;
      const start = parseParticipationTime(line.participation_start_at);
      const end = parseParticipationTime(line.participation_end_at);
      const configured = configByCode.get(machineCode) ?? 1;
      const overlapping = rows.filter(row => {
        const sameMachine = (machineId && Number(row.machine_id) === machineId)
          || normalizeMachineCode(row.machine_code) === machineCode;
        if (!sameMachine) return false;
        if (!row.participation_start_at || !row.participation_end_at) return true;
        const oldStart = parseParticipationTime(row.participation_start_at);
        const oldEnd = parseParticipationTime(row.participation_end_at);
        if (!Number.isFinite(oldStart) || !Number.isFinite(oldEnd) || oldEnd <= oldStart) return true;
        return oldStart < end && start < oldEnd;
      });
      if (overlapping.some(row => Number(row.worker_id) === Number(workerId))) {
        return { valid:false, errors:{ machine_lines:`Công nhân đã có khoảng tham gia chồng lấn trên máy ${machineCode}.` } };
      }
      // Count simultaneous participation, not the union of everyone who
      // intersects the incoming interval. A worker may hand the other slot
      // over to another worker during this interval on a two-person machine.
      // Missing or invalid legacy intervals conservatively occupy the whole
      // incoming interval; duplicate temp/approved rows count by worker ID.
      const intervals = overlapping.map(row => {
        const from = parseParticipationTime(row.participation_start_at || '');
        const to = parseParticipationTime(row.participation_end_at || '');
        const known = Number.isFinite(from) && Number.isFinite(to) && to > from;
        return { worker: Number(row.worker_id), start: known ? Math.max(start, from) : start, end: known ? Math.min(end, to) : end };
      }).filter(item => item.worker > 0 && item.start < item.end);
      const boundaries = [...new Set([start, ...intervals.map(item => item.start)])];
      const exceedsCapacity = boundaries.some(at => new Set(intervals.filter(item => item.start <= at && at < item.end).map(item => item.worker)).size + 1 > configured);
      if (exceedsCapacity) {
        return { valid:false, errors:{ machine_lines:`Máy ${machineCode} đã đủ ${configured} công nhân trong khoảng thời gian này.` } };
      }
    }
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
