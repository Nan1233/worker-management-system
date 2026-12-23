'use strict';

// Pure calculation for the optional daily working-hours policy.
// GC MACHINE has independent worker attendance. Mài keeps its existing parallel machine policy.
const {netHours}=require('../models/gcAccountingModel');
function incomingDailyWorkHours(data, machineLines = [], processCode = '') {
  const mode = String(data?.operation_mode ?? data?.operationMode ?? '').trim().toUpperCase();
  if (processCode === 'GC' && (mode === 'MACHINE' || (!mode && machineLines.length))) {
    return netHours(data?.worker_total_hours ?? null,data?.worker_deduction_hours ?? null);
  }
  const isParallelMachineProcess = processCode === 'MAI';
  if (!isParallelMachineProcess || !machineLines.length) {
    // Never let a negative legacy/input duration reduce the already-counted day total.
    return Math.max(0, Number(data?.actual_time) || 0);
  }

  const netHoursByMachine = new Map();
  for (const line of machineLines) {
    const machine = String(line?.machine_code || line?.machine_id || '')
      .trim().toUpperCase() || '__UNKNOWN__';
    const grossHours = Number(line?.machine_time_hours ?? line?.actual_time_hours) || 0;
    const deductionHours = Number(line?.deduction_time_hours ?? line?.deduction_time ?? 0) || 0;
    const netHours = Math.max(0, grossHours - deductionHours);
    netHoursByMachine.set(machine, (netHoursByMachine.get(machine) || 0) + netHours);
  }

  return Math.max(0, ...netHoursByMachine.values());
}

module.exports = { incomingDailyWorkHours };
