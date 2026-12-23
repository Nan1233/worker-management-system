'use strict';

// Pure production-rate calculation. Machine snapshots override worker-level
// training calculations and must remain authoritative for shared machines.
function calculateProductionRates({
  adjustedOutput,
  enteredOutput,
  actualTime,
  standard,
  factor,
  applyTrainingPercent,
  outputPerHourFormula,
  achievementFormula,
  hasMachinePerformance,
  machinePerformance,
  asNumber
}) {
  const canCalculatePlan = standard !== null
    && actualTime !== null
    && (!applyTrainingPercent || factor !== null);
  let plannedOutput = canCalculatePlan
    ? standard * actualTime * (applyTrainingPercent ? factor : 1)
    : null;

  let outputPerHour = null;
  let achievement = null;

  let physicalOutput = null;
  let physicalCapacity = null;
  if (hasMachinePerformance && achievementFormula !== 'OUTPUT_DIV_PLANNED_OUTPUT') {
    // Physical machine snapshots take precedence over worker-level formulas.
    adjustedOutput = asNumber(machinePerformance.counted_output);
    plannedOutput = asNumber(machinePerformance.maximum_output);
    outputPerHour = actualTime && adjustedOutput !== null
      ? adjustedOutput / actualTime
      : null;
    achievement = plannedOutput && adjustedOutput !== null ? adjustedOutput / plannedOutput : null;
  } else {
    if (hasMachinePerformance) {
      physicalOutput = asNumber(machinePerformance.counted_output);
      physicalCapacity = asNumber(machinePerformance.maximum_output);
    }
    const perHourNumerator = outputPerHourFormula === 'ENTERED_OUTPUT_DIV_ACTUAL_TIME'
      ? enteredOutput
      : adjustedOutput;

    outputPerHour = actualTime && perHourNumerator !== null
      ? perHourNumerator / actualTime
      : null;

    achievement = achievementFormula === 'OUTPUT_PER_HOUR_DIV_STANDARD'
      && outputPerHour !== null
      && standard
      ? outputPerHour / standard
      : achievementFormula === 'OUTPUT_DIV_PLANNED_OUTPUT'
        && Number.isFinite(adjustedOutput) && adjustedOutput >= 0
        && Number.isFinite(plannedOutput) && plannedOutput > 0
        ? adjustedOutput / plannedOutput : null;
  }

  return { adjustedOutput, plannedOutput, outputPerHour, achievement, physicalOutput, physicalCapacity };
}

module.exports = { calculateProductionRates };
