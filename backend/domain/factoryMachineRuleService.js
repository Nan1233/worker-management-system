const GC_AUTOMATIC_MACHINE_NUMBERS = Object.freeze([
  1, 2, 10, 11, 4, 3, 9, 8, 25, 26, 14, 17, 23, 24, 16
]);

// These GC machines use a physical production-event snapshot. This is not permission
// for multiple workers to share the machine in the same date/shift.
const GC_EVENT_MANAGED_MACHINE_NUMBERS = Object.freeze([5, 6, 7, 11]);
const GC_SHARED_MACHINE_NUMBERS = GC_EVENT_MANAGED_MACHINE_NUMBERS;

// New GC rule: one worker per physical machine in a work date/shift.
const DEFAULT_GC_WORKERS_PER_MACHINE = 1;
const DEFAULT_SHARED_WORKERS_PER_MACHINE = DEFAULT_GC_WORKERS_PER_MACHINE;
const { MAX_MACHINES_PER_WORKER, MAX_MAI_MACHINES_PER_WORKER, getMaxMachinesPerWorker } = require("../domain/processMachinePolicy");
const MULTI_MACHINE_PROCESS_CODES = new Set(["GC", "MAI", "DO", "CAN", "EP"]);
// Legacy constant retained for non-GC machine policy compatibility.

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

  // Override stale legacy DB values (historically 2 or 4).
  const maxWorkers = DEFAULT_GC_WORKERS_PER_MACHINE;

  const outputBasis = String(
    dbRow?.output_basis ||
    ((automatic || GC_SHARED_MACHINE_NUMBERS.includes(machineNumber))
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
      // Gia công: one worker per machine in the same date/shift, regardless
      // of legacy max_workers_per_machine metadata in the database.
      maxWorkersPerMachine: code === "GC"
        ? DEFAULT_GC_WORKERS_PER_MACHINE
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

const validateMachineWorkerCapacityLocked = async ({
  executor, processCode, processId, machineLines, workerId, workDate, shift,
  excludeTempReportId = null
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
    const excludeId = Number(excludeTempReportId) > 0 ? Number(excludeTempReportId) : null;
    const tempExcludeSql = excludeId ? "AND r.id<>?" : "";
    const params = [
      Number(processId), String(workDate).slice(0, 10), String(shift).trim().toUpperCase(),
      ...(excludeId ? [excludeId] : []),
      Number(processId), String(workDate).slice(0, 10), String(shift).trim().toUpperCase(),
      Number(workerId), ...machineIds, ...uniqueCodes
    ];
    const rows = await queryRows(executor, `SELECT occupied.worker_id, occupied.machine_code
      FROM (
        SELECT r.worker_id, ml.machine_id, ml.machine_code
          FROM production_temp_machine_lines ml
          JOIN production_reports_temp r ON r.id=ml.temp_report_id
         WHERE r.process_id=? AND r.work_date=? AND UPPER(TRIM(r.shift))=?
           AND r.status NOT IN ('deleted','rejected') ${tempExcludeSql}
        UNION ALL
        SELECT r.worker_id, ml.machine_id, ml.machine_code
          FROM production_report_machine_lines ml
          JOIN production_reports r ON r.id=ml.report_id
         WHERE r.process_id=? AND r.work_date=? AND UPPER(TRIM(r.shift))=?
           AND r.status<>'deleted'
      ) occupied
      WHERE occupied.worker_id<>?
        AND ${identityClause}
      LIMIT 1`, params);
    if (rows.length) {
      const machine = rows[0].machine_code || uniqueCodes[0];
      return {
        valid: false,
        errors: {
          machine_lines: `Máy ${machine} đã được công nhân khác đăng ký trong cùng ngày/ca. Mỗi máy chỉ được một công nhân sử dụng trong cùng ca.`
        }
      };
    }
  }
  return { valid: true, errors: {} };
};

module.exports = {
  GC_AUTOMATIC_MACHINE_NUMBERS,
  GC_SHARED_MACHINE_NUMBERS,
  GC_EVENT_MANAGED_MACHINE_NUMBERS,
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
