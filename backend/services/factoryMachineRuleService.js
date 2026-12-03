const GC_AUTOMATIC_MACHINE_NUMBERS = Object.freeze([
  1, 2, 10, 11, 4, 3, 9, 8, 25, 26, 14, 17, 23, 24, 16
]);

const GC_SHARED_MACHINE_NUMBERS = Object.freeze([5, 6, 7, 11]);

// Business rule: limit machines per worker, not workers per machine/day/shift.
// Legacy master capacity metadata is retained for compatibility.
const { MAX_MACHINES_PER_WORKER, MAX_MAI_MACHINES_PER_WORKER, getMaxMachinesPerWorker } = require("../domain/processMachinePolicy");
const MULTI_MACHINE_PROCESS_CODES = new Set(["GC", "MAI", "DO", "CAN", "EP"]);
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

  const maxWorkers = dbRow?.max_workers_per_machine != null
    ? Number(dbRow.max_workers_per_machine)
    : (GC_SHARED_MACHINE_NUMBERS.includes(machineNumber)
      ? DEFAULT_SHARED_WORKERS_PER_MACHINE
      : 1);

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
      // All machines in Gia công (GC) may be shared by workers in the same day/shift.
      // Keep the existing 4-worker cap consistently across C* and ML* machines.
      maxWorkersPerMachine: code === "GC"
        ? DEFAULT_SHARED_WORKERS_PER_MACHINE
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
  // `machineRows`: rows the caller already loaded for exactly these machines of this process in the same request.
  // Multiple workers may use the same machine during one work date/shift,
  // across every process. Keep the per-worker machine-count check above.
  return { valid: true, errors: {} };
};

// Both entry points enforce the same per-worker rule, without a per-machine headcount cap.
const validateMachineWorkerCapacity = async (options) => validateFactoryMachineRules(options);

const validateMachineWorkerCapacityLocked = async ({
  executor,
  processCode,
  processId,
  machineLines,
  workerId,
  workDate,
  shift,
  excludeTempReportId = null
}) => {
  const code = String(processCode || "").trim().toUpperCase();
  const lines = Array.isArray(machineLines)
    ? machineLines.filter((line) => String(line?.machine_code || "").trim())
    : [];

  if (!executor || !lines.length || !workerId || !workDate || !shift) {
    return { valid: true, errors: {} };
  }

  const uniqueCodes = [...new Set(
    lines.map((line) => String(line.machine_code).trim().toUpperCase())
  )];

  const maxMachines = getMaxMachinesPerWorker(code);
  if (MULTI_MACHINE_PROCESS_CODES.has(code) &&
      uniqueCodes.length > maxMachines) {
    return {
      valid: false,
      errors: {
        machine_lines: `Một công nhân chỉ được chạy tối đa ${maxMachines} máy trong công đoạn ${code}.`
      }
    };
  }

  // Do not cap distinct workers per machine/day/shift. The submission
  // transaction still enforces request idempotency and logical duplicates.
  return { valid: true, errors: {} };
};

module.exports = {
  GC_AUTOMATIC_MACHINE_NUMBERS,
  GC_SHARED_MACHINE_NUMBERS,
  MULTI_MACHINE_PROCESS_CODES,
  MAX_MACHINES_PER_WORKER,
  MAX_MAI_MACHINES_PER_WORKER,
  DEFAULT_SHARED_WORKERS_PER_MACHINE,
  canonicalMachineNumber,
  getGcMachineRule,
  getProcessMachineRule,
  validateFactoryMachineRules,
  validateMachineWorkerCapacity,
  validateMachineWorkerCapacityLocked
};
