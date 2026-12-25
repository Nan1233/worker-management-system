'use strict';

// Kept as a compatibility adapter for older callers. KQD is an ordinary NG
// defect and is always included in production output.
const { calculateProductionOutput } = require('../../shared/productionOutput.cjs');

const { quantityUnits } = require('../../shared/productionMetricPrimitives.cjs');

function recalculateReportOutput({ ttOk, defects, processId }) {
  if (Number(processId) === 8) {
    const okUnits = quantityUnits(ttOk, 'CAN');
    const ngUnits = (Array.isArray(defects) ? defects : []).reduce((sum, item) => sum + quantityUnits(item.quantity, 'CAN'), 0);
    return { ttOk: okUnits / 100, totalNg: ngUnits / 100, countedNg: ngUnits / 100, actualOutput: (okUnits + ngUnits) / 100 };
  }
  return calculateProductionOutput({ ok: ttOk, defects });
}

module.exports = { recalculateReportOutput };
